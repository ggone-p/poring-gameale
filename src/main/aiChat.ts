import { BrowserWindow, app, dialog, ipcMain, safeStorage } from 'electron'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import {
  BUILTIN_AI_CHAT_PROJECTS,
  DEFAULT_AI_CHAT_SETTINGS,
  DEFAULT_CHARACTER_REF_DIR,
  DEFAULT_CHAT_BASE_URL,
  DEFAULT_PLAYBOOK_DIR,
  MODEL_SLOT_META,
  deriveSmartSessionTitle,
  extractAiTitleTag,
  formatSessionDatePrefix,
  isBoilerplateSessionTitle,
  type AiCharacterAsset,
  type AiCharacterLibraryResponse,
  type AiChatAttachment,
  type AiChatMessage,
  type AiChatModelSlot,
  type AiChatQuotaInfo,
  type AiChatSession,
  type AiChatSettings,
  type AiChatSkill,
  type AiHarnessSendPayload,
  type AiHarnessSnapshot
} from '../shared/aiChat'

const execFileAsync = promisify(execFile)

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi'])
const TEXT_EXTS = new Set(['.txt', '.md', '.srt', '.vtt', '.csv', '.json', '.ass', '.jsx', '.ts', '.js'])
const MAX_TEXT_CHARS = 60_000
const MAX_NATIVE_VIDEO_BYTES = 18 * 1024 * 1024

interface LocalUsageStore {
  byDay: Record<string, { requests: number; tokens: number }>
  byWeek: Record<string, { requests: number; tokens: number }>
  totalRequests: number
  totalTokens: number
}

// ============================================================================
// Lightweight Main-Process Agent Harness Store (survives tab/window switches)
// ============================================================================
let harnessInitialized = false
let sessionsStore: AiChatSession[] = []
let cachedQuota: AiChatQuotaInfo | null = null
const sessionAbortControllers = new Map<string, AbortController>()
const charThumbCache = new Map<string, { mtimeMs: number; size: number; thumbDataUrl: string }>()
let charThumbDiskLoaded = false
let syncTimer: NodeJS.Timeout | null = null

function userDataFile(name: string): string {
  return join(app.getPath('userData'), name)
}

async function readJsonSafe<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await readFile(filePath, 'utf8')
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

async function writeJsonSafe(filePath: string, data: unknown): Promise<void> {
  await writeFile(filePath, JSON.stringify(data, null, 2), 'utf8')
}

function normalizeBaseUrl(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, '')
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return DEFAULT_CHAT_BASE_URL
  return trimmed.endsWith('/v1') ? trimmed : `${trimmed}/v1`
}

function normalizeModelId(raw: string | undefined, fallback: string): string {
  const trimmed = (raw || '').trim()
  if (!trimmed) return fallback
  if (trimmed.toLowerCase() === 'neon') return 'gemini-4-neon'
  if (trimmed.toLowerCase() === 'carbon') return 'gemini-4-carbon'
  return trimmed
}

async function loadSettings(): Promise<AiChatSettings> {
  const saved = await readJsonSafe<Partial<AiChatSettings>>(userDataFile('ai-chat-settings.json'), {})
  const weeklyLimit =
    typeof saved.weeklyRequestLimit === 'number' && Number.isFinite(saved.weeklyRequestLimit)
      ? Math.max(1, Math.min(10000, Math.round(saved.weeklyRequestLimit)))
      : DEFAULT_AI_CHAT_SETTINGS.weeklyRequestLimit
  const weeklyLimitUsd =
    typeof saved.weeklyLimitUsd === 'number' && Number.isFinite(saved.weeklyLimitUsd)
      ? Math.max(0.5, Math.min(10000, Number(saved.weeklyLimitUsd.toFixed(2))))
      : DEFAULT_AI_CHAT_SETTINGS.weeklyLimitUsd
  const videoExtractFps =
    typeof saved.videoExtractFps === 'number' && Number.isFinite(saved.videoExtractFps)
      ? Math.max(1, Math.min(8, Math.round(saved.videoExtractFps)))
      : DEFAULT_AI_CHAT_SETTINGS.videoExtractFps
  return {
    ...DEFAULT_AI_CHAT_SETTINGS,
    ...saved,
    baseUrl: normalizeBaseUrl(saved.baseUrl || DEFAULT_CHAT_BASE_URL),
    neonModelId: normalizeModelId(saved.neonModelId, DEFAULT_AI_CHAT_SETTINGS.neonModelId),
    carbonModelId: normalizeModelId(saved.carbonModelId, DEFAULT_AI_CHAT_SETTINGS.carbonModelId),
    characterRefDir:
      typeof saved.characterRefDir === 'string' &&
      saved.characterRefDir.trim() &&
      !saved.characterRefDir.includes('Poring图片助手\\角色参考图')
        ? saved.characterRefDir.trim()
        : DEFAULT_CHARACTER_REF_DIR,
    playbookDir:
      typeof saved.playbookDir === 'string' && saved.playbookDir.trim()
        ? saved.playbookDir.trim()
        : DEFAULT_PLAYBOOK_DIR,
    weeklyLimitUsd,
    videoExtractFps,
    weeklyRequestLimit: weeklyLimit
  }
}

async function decryptKeyFile(fileName: string): Promise<string> {
  if (!safeStorage.isEncryptionAvailable()) return ''
  try {
    const buf = await readFile(userDataFile(fileName))
    if (buf.length === 0) return ''
    return safeStorage.decryptString(buf).trim()
  } catch {
    return ''
  }
}

async function resolveApiKey(settings?: AiChatSettings): Promise<{ key: string; source: AiChatQuotaInfo['keySource'] }> {
  const cfg = settings ?? (await loadSettings())
  const dedicated = await decryptKeyFile('ai-chat-key.bin')
  if (dedicated) return { key: dedicated, source: 'dedicated' }
  if (cfg.reuseVariantsKey) {
    const shared = await decryptKeyFile('ai-variants-key.bin')
    if (shared) return { key: shared, source: 'shared-variants' }
  }
  const envKey = process.env.PORING_CHAT_API_KEY?.trim() || process.env.PORING_IMAGE_API_KEY?.trim() || ''
  if (envKey) return { key: envKey, source: 'env' }
  return { key: '', source: 'none' }
}

function todayKey(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function currentWeekKey(): string {
  const d = new Date()
  const day = d.getDay()
  const diffToMonday = day === 0 ? -6 : 1 - day
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() + diffToMonday)
  return `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`
}

async function loadUsageStore(): Promise<LocalUsageStore> {
  const raw = await readJsonSafe<Partial<LocalUsageStore>>(userDataFile('ai-chat-usage.json'), {})
  return {
    byDay: raw.byDay ?? {},
    byWeek: raw.byWeek ?? {},
    totalRequests: raw.totalRequests ?? 0,
    totalTokens: raw.totalTokens ?? 0
  }
}

async function recordUsage(tokens: number): Promise<void> {
  const store = await loadUsageStore()
  const day = todayKey()
  const week = currentWeekKey()
  const safeTokens = Math.max(0, Math.round(tokens))

  const dayEntry = store.byDay[day] ?? { requests: 0, tokens: 0 }
  dayEntry.requests += 1
  dayEntry.tokens += safeTokens
  store.byDay[day] = dayEntry

  const weekEntry = store.byWeek[week] ?? { requests: 0, tokens: 0 }
  weekEntry.requests += 1
  weekEntry.tokens += safeTokens
  store.byWeek[week] = weekEntry

  store.totalRequests += 1
  store.totalTokens += safeTokens
  await writeJsonSafe(userDataFile('ai-chat-usage.json'), store)
}

async function fetchQuotaInfo(): Promise<AiChatQuotaInfo> {
  const settings = await loadSettings()
  const { key, source } = await resolveApiKey(settings)
  const store = await loadUsageStore()
  const dayEntry = store.byDay[todayKey()] ?? { requests: 0, tokens: 0 }
  const wk = currentWeekKey()
  const weekEntry = store.byWeek[wk] ?? { requests: 0, tokens: 0 }
  const weeklyLimit = settings.weeklyRequestLimit
  const weekRemaining = Math.max(0, weeklyLimit - weekEntry.requests)
  // Fallback token-based USD estimate (~$3 / 1M tokens) if gateway billing is unreachable
  const localEstUsd = Number(((weekEntry.tokens / 1_000_000) * 3).toFixed(2))
  const weeklyLimitUsd = settings.weeklyLimitUsd

  const base: AiChatQuotaInfo = {
    hasKey: Boolean(key),
    keySource: source,
    remoteSupported: false,
    weekKey: wk,
    weekUsedUsd: localEstUsd,
    weeklyLimitUsd,
    weekRemainingUsd: Math.max(0, Number((weeklyLimitUsd - localEstUsd).toFixed(2))),
    weekExceeded: localEstUsd >= weeklyLimitUsd,
    weekRequests: weekEntry.requests,
    weekTokens: weekEntry.tokens,
    weeklyRequestLimit: weeklyLimit,
    weekRemaining,
    todayRequests: dayEntry.requests,
    todayTokens: dayEntry.tokens,
    totalRequests: store.totalRequests,
    totalTokens: store.totalTokens
  }

  if (!key) {
    cachedQuota = base
    return base
  }

  try {
    const baseUrl = settings.baseUrl
    const headers = { Authorization: `Bearer ${key}` }
    const now = new Date()
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    const endDate = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`
    const yearStart = `${now.getFullYear()}-01-01`

    const [subRes, weekUsageRes, totalUsageRes] = await Promise.all([
      fetch(`${baseUrl}/dashboard/billing/subscription`, { headers, signal: AbortSignal.timeout(5_000) }),
      fetch(`${baseUrl}/dashboard/billing/usage?start_date=${wk}&end_date=${endDate}`, {
        headers,
        signal: AbortSignal.timeout(5_000)
      }),
      fetch(`${baseUrl}/dashboard/billing/usage?start_date=${yearStart}&end_date=${endDate}`, {
        headers,
        signal: AbortSignal.timeout(5_000)
      })
    ])

    if (!subRes.ok) {
      cachedQuota = { ...base, remoteMessage: '已绑定独立 Key' }
      return cachedQuota
    }

    const subData = (await subRes.json()) as {
      hard_limit_usd?: number
      system_hard_limit_usd?: number
    }
    const hardLimitUsd =
      typeof subData.hard_limit_usd === 'number'
        ? subData.hard_limit_usd
        : typeof subData.system_hard_limit_usd === 'number'
          ? subData.system_hard_limit_usd
          : undefined

    let weekUsedUsd = localEstUsd
    if (weekUsageRes.ok) {
      const wData = (await weekUsageRes.json()) as { total_usage?: number }
      if (typeof wData.total_usage === 'number') {
        weekUsedUsd = Number((wData.total_usage / 100).toFixed(2))
      }
    }

    let usedUsd: number | undefined
    if (totalUsageRes.ok) {
      const usageData = (await totalUsageRes.json()) as { total_usage?: number }
      if (typeof usageData.total_usage === 'number') {
        usedUsd = Number((usageData.total_usage / 100).toFixed(2))
      }
    }

    const remainingUsd =
      typeof hardLimitUsd === 'number' && typeof usedUsd === 'number'
        ? Math.max(0, Number((hardLimitUsd - usedUsd).toFixed(2)))
        : undefined
    const effectiveWeekCap =
      typeof remainingUsd === 'number' ? Math.min(weeklyLimitUsd, weekUsedUsd + remainingUsd) : weeklyLimitUsd
    const weekRemainingUsd = Math.max(0, Number((effectiveWeekCap - weekUsedUsd).toFixed(2)))

    cachedQuota = {
      ...base,
      remoteSupported: true,
      hardLimitUsd,
      usedUsd,
      remainingUsd,
      weekUsedUsd,
      weeklyLimitUsd,
      weekRemainingUsd,
      weekExceeded: weekUsedUsd >= weeklyLimitUsd || (typeof remainingUsd === 'number' && remainingUsd <= 0)
    }
    return cachedQuota
  } catch {
    cachedQuota = { ...base, remoteMessage: '已绑定独立 Key' }
    return cachedQuota
  }
}

async function ensureHarnessLoaded(): Promise<void> {
  if (harnessInitialized) return
  harnessInitialized = true
  const loaded = await readJsonSafe<AiChatSession[]>(userDataFile('ai-chat-sessions.json'), [])
  // Clean up any stale runState and auto-beautify legacy boilerplate titles
  sessionsStore = loaded.map((s) => {
    const firstUser = s.messages.find((m) => m.role === 'user')
    const firstAssistant = s.messages.find((m) => m.role === 'assistant' && m.content)
    const shouldUpgradeTitle =
      !s.customTitle &&
      (isBoilerplateSessionTitle(s.title) || !/^\d{2}-\d{2}\s*·/.test(s.title || ''))
    const upgradedTitle = shouldUpgradeTitle
      ? deriveSmartSessionTitle({
          createdAt: s.createdAt,
          userContent: firstUser?.content,
          attachments: firstUser?.attachments,
          assistantReply: firstAssistant?.content
        })
      : s.title

    return {
      ...s,
      title: upgradedTitle,
      projectId: s.projectId || 'ro-go',
      runState: 'idle',
      messages: s.messages.map((m) =>
        m.status === 'thinking' || m.status === 'streaming'
          ? { ...m, status: m.content ? 'stopped' : 'error', error: m.content ? undefined : '上次会话意外中断' }
          : m
      )
    }
  })
  cachedQuota = await fetchQuotaInfo()
}

async function persistSessionsToDisk(): Promise<void> {
  // Keep compact JPEG keyframes (<= 150KB each) for recent turns so multi-turn follow-ups retain vision!
  const toSave = sessionsStore.slice(0, 40).map((session, sIdx) => ({
    ...session,
    runState: 'idle' as const,
    messages: session.messages.slice(-50).map((msg, mIdx, arr) => {
      const isRecentSession = sIdx < 8
      const isRecentTurn = mIdx >= arr.length - 8
      return {
        ...msg,
        attachments: msg.attachments?.map((att) => ({
          ...att,
          videoDataUrl: undefined,
          contactSheets: isRecentSession && isRecentTurn ? att.contactSheets : undefined,
          dataUrl:
            isRecentSession && att.dataUrl && att.dataUrl.length < 350_000 ? att.dataUrl : undefined,
          frames:
            isRecentSession && isRecentTurn
              ? att.frames?.slice(0, 36).filter((f) => Boolean(f.dataUrl))
              : undefined
        }))
      }
    })
  }))
  await writeJsonSafe(userDataFile('ai-chat-sessions.json'), toSave).catch(() => undefined)
}

function broadcastHarnessSync(immediate = false): void {
  const flush = (): void => {
    syncTimer = null
    const snapshot: AiHarnessSnapshot = {
      sessions: sessionsStore,
      quota:
        cachedQuota ?? {
          hasKey: false,
          keySource: 'none',
          remoteSupported: false,
          weekKey: currentWeekKey(),
          weekUsedUsd: 0,
          weeklyLimitUsd: 20,
          weekRemainingUsd: 20,
          weekExceeded: false,
          weekRequests: 0,
          weekTokens: 0,
          weeklyRequestLimit: 200,
          weekRemaining: 200,
          todayRequests: 0,
          todayTokens: 0,
          totalRequests: 0,
          totalTokens: 0
        }
    }
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('ai-chat:harness-sync', snapshot)
      }
    }
  }

  if (immediate) {
    if (syncTimer) {
      clearTimeout(syncTimer)
      syncTimer = null
    }
    flush()
    return
  }
  if (!syncTimer) {
    syncTimer = setTimeout(flush, 45)
  }
}

function updateSessionInStore(sessionId: string, updater: (session: AiChatSession) => AiChatSession): void {
  sessionsStore = sessionsStore.map((s) => (s.id === sessionId ? updater(s) : s))
}

function resolveModelId(settings: AiChatSettings, slot: AiChatModelSlot): string {
  return slot === 'carbon' ? settings.carbonModelId : settings.neonModelId
}

function formatDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec)) return '未知'
  const m = Math.floor(sec / 60)
  const s = Math.round(sec % 60)
  return m > 0 ? `${m}分${String(s).padStart(2, '0')}秒` : `${sec.toFixed(1)}秒`
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function guessAspectRatio(w: number, h: number): string {
  if (!w || !h) return ''
  const r = w / h
  if (Math.abs(r - 1) < 0.06) return '1:1'
  if (Math.abs(r - 9 / 16) < 0.06) return '9:16'
  if (Math.abs(r - 16 / 9) < 0.08) return '16:9'
  if (Math.abs(r - 4 / 5) < 0.06) return '4:5'
  if (Math.abs(r - 1.91) < 0.08) return '1.91:1'
  if (Math.abs(r - 3 / 4) < 0.06) return '3:4'
  return `${w}:${h}`
}

/** Optional main-process ffprobe + ffmpeg extractor if available on PATH (handles HEVC/H.265/.mov) */
async function tryFfmpegExtract(
  filePath: string,
  frameCount: number
): Promise<Partial<AiChatAttachment> | null> {
  const tempDir = join(tmpdir(), `poring-vf-${randomUUID()}`)
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height:format=duration',
        '-of',
        'json',
        filePath
      ],
      { timeout: 8_000, windowsHide: true }
    )
    const info = JSON.parse(stdout) as {
      streams?: Array<{ width?: number; height?: number }>
      format?: { duration?: string }
    }
    const width = info.streams?.[0]?.width || 0
    const height = info.streams?.[0]?.height || 0
    const duration = Number(info.format?.duration || 0)
    if (!duration || !width || !height) return null

    await mkdir(tempDir, { recursive: true })
    const count = Math.max(3, Math.min(10, frameCount || 6))
    const frames: Array<{ timestampSec: number; dataUrl: string }> = []

    for (let i = 0; i < count; i++) {
      const ts = Math.min(Math.max(0.08, duration - 0.1), (duration * (i + 0.4)) / count)
      const outPath = join(tempDir, `f-${i}.jpg`)
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-ss',
          ts.toFixed(2),
          '-i',
          filePath,
          '-frames:v',
          '1',
          '-vf',
          "scale='min(640,iw)':-2",
          '-q:v',
          '5',
          outPath
        ],
        { timeout: 8_000, windowsHide: true }
      )
      const buf = await readFile(outPath)
      frames.push({
        timestampSec: Number(ts.toFixed(1)),
        dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}`
      })
    }

    return {
      width,
      height,
      durationSec: duration,
      aspectRatio: guessAspectRatio(width, height),
      frames
    }
  } catch {
    return null
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function inspectLocalFiles(filePaths: string[]): Promise<AiChatAttachment[]> {
  const settings = await loadSettings()
  const results: AiChatAttachment[] = []
  for (const filePath of filePaths) {
    try {
      const info = await stat(filePath)
      if (!info.isFile()) continue
      const ext = extname(filePath).toLowerCase()
      const name = basename(filePath)
      if (IMAGE_EXTS.has(ext)) {
        const image = sharp(filePath).rotate()
        const meta = await image.metadata()
        const resized = await image
          .resize({ width: 1500, height: 1500, fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 84 })
          .toBuffer()
        results.push({
          id: randomUUID(),
          kind: 'image',
          name,
          path: filePath,
          sizeBytes: info.size,
          width: meta.width,
          height: meta.height,
          dataUrl: `data:image/jpeg;base64,${resized.toString('base64')}`
        })
      } else if (VIDEO_EXTS.has(ext)) {
        const ffExtracted = await tryFfmpegExtract(filePath, settings.videoFrameCount)
        let videoDataUrl: string | undefined
        if (info.size <= MAX_NATIVE_VIDEO_BYTES && (ext === '.mp4' || ext === '.mov' || ext === '.webm')) {
          const mime = ext === '.webm' ? 'video/webm' : ext === '.mov' ? 'video/quicktime' : 'video/mp4'
          const vBuf = await readFile(filePath)
          videoDataUrl = `data:${mime};base64,${vBuf.toString('base64')}`
        }
        results.push({
          id: randomUUID(),
          kind: 'video',
          name,
          path: filePath,
          sizeBytes: info.size,
          videoDataUrl,
          ...(ffExtracted ?? {})
        })
      } else if (TEXT_EXTS.has(ext)) {
        const raw = await readFile(filePath, 'utf8')
        results.push({
          id: randomUUID(),
          kind: 'text',
          name,
          path: filePath,
          sizeBytes: info.size,
          textContent: raw.slice(0, MAX_TEXT_CHARS)
        })
      }
    } catch {
      // Skip unreadable file
    }
  }
  return results
}

function buildApiMessageContent(
  msg: AiChatMessage
): string | Array<Record<string, unknown>> {
  const textWithQuote = msg.quote
    ? `> 引用内容：\n> ${msg.quote.split('\n').join('\n> ')}\n\n${msg.content}`
    : msg.content

  if (!msg.attachments || msg.attachments.length === 0) return textWithQuote

  const parts: Array<Record<string, unknown>> = []
  const extraTextBlocks: string[] = []

  for (const att of msg.attachments) {
    if (att.kind === 'text' && att.textContent) {
      extraTextBlocks.push(
        `[附带文本文件: ${att.name} (${formatBytes(att.sizeBytes)})]\n\`\`\`\n${att.textContent.slice(0, MAX_TEXT_CHARS)}\n\`\`\``
      )
    } else if (att.kind === 'video') {
      const validFrames = att.frames?.filter((f) => Boolean(f.dataUrl)) ?? []
      const metaLines = [
        `[附带视频信息: ${att.name}]`,
        `- 时长: ${formatDuration(att.durationSec)}`,
        `- 分辨率: ${att.width && att.height ? `${att.width}×${att.height}` : '未知'}${att.aspectRatio ? ` (${att.aspectRatio})` : ''}`,
        `- 文件大小: ${formatBytes(att.sizeBytes)}`
      ]
      if (att.contactSheets?.length) {
        const fpsUsed = att.extractFps ?? 3
        const colsPerSheet = fpsUsed === 3 ? 6 : 4
        metaLines.push(
          `- 已按 ${fpsUsed}fps（共 ${att.extractedFrameCount ?? att.contactSheets.length * colsPerSheet} 帧）提取高清时间轴宫格图（每格左上角印有精确秒数水印）${
            att.videoDataUrl ? '，并同步附带完整原声音轨视频流' : ''
          }，请结合音轨人声与逐帧画面细节精准拆解。`
        )
      } else if (att.videoDataUrl) {
        metaLines.push('- 已直接附带完整原生视频与音轨流，请同时听取人声口播/对白并观察全部镜头切换与屏幕花字。')
      } else if (validFrames.length > 0) {
        metaLines.push(
          `- 已按时间轴均匀抽取 ${validFrames.length} 张真实关键帧画面（时间点：${validFrames
            .map((f) => `${f.timestampSec.toFixed(1)}s`)
            .join(' / ')}），紧随其后附带图像，请仔细观察每帧画面、动作与屏幕文字。`
        )
      }
      extraTextBlocks.push(metaLines.join('\n'))
    }
  }

  const combinedText = [...extraTextBlocks, textWithQuote].filter(Boolean).join('\n\n')
  if (combinedText) {
    parts.push({ type: 'text', text: combinedText })
  }

  for (const att of msg.attachments) {
    if (att.kind === 'image' && att.dataUrl) {
      if (att.characterTag) {
        parts.push({
          type: 'text',
          text: `[下方图像为选定的角色参考图：@${att.characterTag}${
            att.replaceTarget ? `，用于在脚本中替换/出演：${att.replaceTarget}` : ''
          }（脚本开头请用 @${att.characterTag} 引用，时间轴正文内勿重复描述其五官与固定服饰）]`
        })
      }
      parts.push({
        type: 'image_url',
        image_url: { url: att.dataUrl }
      })
    } else if (att.kind === 'video') {
      if (att.videoDataUrl) {
        parts.push({
          type: 'image_url',
          image_url: { url: att.videoDataUrl }
        })
      }
      if (att.contactSheets?.length) {
        for (const sheetUrl of att.contactSheets) {
          if (sheetUrl) {
            parts.push({
              type: 'image_url',
              image_url: { url: sheetUrl }
            })
          }
        }
      } else if (!att.videoDataUrl && att.frames?.length) {
        for (const frame of att.frames) {
          if (frame.dataUrl) {
            parts.push({
              type: 'image_url',
              image_url: { url: frame.dataUrl }
            })
          }
        }
      }
    }
  }

  return parts.length > 0 ? parts : textWithQuote
}

function friendlyHttpError(status: number, rawMessage: string): string {
  const lower = rawMessage.toLowerCase()
  if (status === 401) return 'API Key 无效或已过期，请在右上角「设置」中检查。'
  if (status === 402 || lower.includes('quota') || lower.includes('insufficient') || lower.includes('balance')) {
    return '当前 API Key 额度已用尽，请联系管理员补充额度。'
  }
  if (status === 429) return '请求过于频繁触发限流，请稍后重试。'
  if (status === 404 || status === 503 || lower.includes('no available channel') || lower.includes('model_not_found')) {
    return `当前模型通道暂不可用（HTTP ${status}）：${rawMessage.slice(0, 140)}`
  }
  return `网关返回错误（HTTP ${status}）：${rawMessage.slice(0, 180) || '请稍后重试'}`
}

async function loadWinningPlaybookSnippet(projectId: string, settings: AiChatSettings): Promise<string> {
  const proj = BUILTIN_AI_CHAT_PROJECTS.find((p) => p.id === projectId)
  if (!proj?.playbookPath || !settings.playbookDir) return ''
  try {
    const raw = await readFile(join(settings.playbookDir, proj.playbookPath), 'utf8')
    const trimmed = raw.trim().slice(0, 6000)
    return trimmed ? `\n\n【最新每周高消耗爆款复盘库（优先参考其中验证卖点与高频画面）】\n${trimmed}` : ''
  } catch {
    return ''
  }
}

/** Background Harness Runner: executes independently of UI component mount/focus */
async function executeBackgroundRun(
  sessionId: string,
  assistantMsgId: string,
  modelSlot: AiChatModelSlot,
  systemPrompt: string
): Promise<void> {
  const settings = await loadSettings()
  const { key } = await resolveApiKey(settings)
  if (!key) {
    updateSessionInStore(sessionId, (s) => ({
      ...s,
      runState: 'idle',
      messages: s.messages.map((m) =>
        m.id === assistantMsgId ? { ...m, status: 'error', error: '尚未配置 API Key，请点击右上角「设置」填入密钥。' } : m
      )
    }))
    broadcastHarnessSync(true)
    return
  }

  const latestQuota = cachedQuota ?? (await fetchQuotaInfo())
  if (latestQuota.weekExceeded) {
    updateSessionInStore(sessionId, (s) => ({
      ...s,
      runState: 'idle',
      messages: s.messages.map((m) =>
        m.id === assistantMsgId
          ? {
              ...m,
              status: 'error',
              error: `本周额度已达上限（已用 $${latestQuota.weekUsedUsd.toFixed(2)} / $${latestQuota.weeklyLimitUsd.toFixed(2)}），每周一自动重置。`
            }
          : m
      )
    }))
    broadcastHarnessSync(true)
    return
  }

  // Cancel any prior run in this same session
  sessionAbortControllers.get(sessionId)?.abort()
  const controller = new AbortController()
  sessionAbortControllers.set(sessionId, controller)

  const session = sessionsStore.find((s) => s.id === sessionId)
  if (!session) return

  const msgIndex = session.messages.findIndex((m) => m.id === assistantMsgId)
  const historySlice = session.messages
    .slice(0, msgIndex)
    .filter((m) => m.status !== 'error' && !m.error && (m.content || m.attachments?.length))
    .slice(-16)

  const apiMessages: Array<{ role: string; content: unknown }> = []
  if (systemPrompt.trim()) {
    const playbookAddon = await loadWinningPlaybookSnippet(session.projectId, settings)
    apiMessages.push({ role: 'system', content: `${systemPrompt.trim()}${playbookAddon}` })
  }
  for (const m of historySlice) {
    apiMessages.push({
      role: m.role,
      content: buildApiMessageContent(m)
    })
  }

  const resolvedModel = resolveModelId(settings, modelSlot)
  const startedAt = Date.now()
  let firstContentAt = 0
  let outputChars = 0
  let reportedUsage: AiChatMessage['usage']

  try {
    const response = await fetch(`${settings.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json'
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: resolvedModel,
        messages: apiMessages,
        temperature: settings.temperature,
        stream: true,
        stream_options: { include_usage: true }
      })
    })

    if (!response.ok || !response.body) {
      let rawError = ''
      try {
        const errJson = (await response.json()) as { error?: { message?: string } }
        rawError = errJson.error?.message || ''
      } catch {
        rawError = await response.text().catch(() => '')
      }
      updateSessionInStore(sessionId, (s) => ({
        ...s,
        runState: 'idle',
        updatedAt: Date.now(),
        messages: s.messages.map((m) =>
          m.id === assistantMsgId
            ? { ...m, status: 'error', error: friendlyHttpError(response.status, rawError) }
            : m
        )
      }))
      broadcastHarnessSync(true)
      await persistSessionsToDisk()
      return
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let buffer = ''

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed || !trimmed.startsWith('data:')) continue
        const dataStr = trimmed.slice(5).trim()
        if (dataStr === '[DONE]') continue
        try {
          const parsed = JSON.parse(dataStr) as {
            choices?: Array<{
              delta?: {
                content?: string
                reasoning_content?: string
                thought?: string
              }
            }>
            usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
          }
          if (parsed.usage) {
            reportedUsage = {
              promptTokens: parsed.usage.prompt_tokens,
              completionTokens: parsed.usage.completion_tokens,
              totalTokens: parsed.usage.total_tokens
            }
          }
          const deltaObj = parsed.choices?.[0]?.delta
          const reasoningDelta = deltaObj?.reasoning_content || deltaObj?.thought || ''
          const contentDelta = deltaObj?.content || ''

          if (reasoningDelta) {
            updateSessionInStore(sessionId, (s) => ({
              ...s,
              runState: 'thinking',
              updatedAt: Date.now(),
              messages: s.messages.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      status: 'thinking',
                      reasoning: (m.reasoning || '') + reasoningDelta,
                      thinkingMs: Date.now() - startedAt
                    }
                  : m
              )
            }))
            broadcastHarnessSync(false)
          }

          if (contentDelta) {
            if (!firstContentAt) firstContentAt = Date.now()
            outputChars += contentDelta.length
            const frozenThinkingMs = firstContentAt - startedAt
            updateSessionInStore(sessionId, (s) => ({
              ...s,
              runState: 'streaming',
              updatedAt: Date.now(),
              messages: s.messages.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      status: 'streaming',
                      content: m.content + contentDelta,
                      thinkingMs: m.thinkingMs ?? frozenThinkingMs,
                      elapsedMs: Date.now() - startedAt
                    }
                  : m
              )
            }))
            broadcastHarnessSync(false)
          }
        } catch {
          // Ignore partial SSE chunk
        }
      }
    }

    const totalElapsed = Date.now() - startedAt
    const estimatedTokens =
      reportedUsage?.totalTokens ??
      Math.max(1, Math.round((JSON.stringify(historySlice).length * 0.2 + outputChars) / 2))
    await recordUsage(estimatedTokens)
    await fetchQuotaInfo()

    updateSessionInStore(sessionId, (s) => {
      const targetMsg = s.messages.find((m) => m.id === assistantMsgId)
      const aiTopic = targetMsg?.content ? extractAiTitleTag(targetMsg.content) : undefined
      let nextTitle = s.title
      if (!s.customTitle && targetMsg?.content) {
        if (aiTopic) {
          nextTitle = `${formatSessionDatePrefix(s.createdAt)} · ${aiTopic.slice(0, 15)}`
        } else if (isBoilerplateSessionTitle(s.title)) {
          const firstUser = s.messages.find((m) => m.role === 'user')
          nextTitle = deriveSmartSessionTitle({
            createdAt: s.createdAt,
            userContent: firstUser?.content,
            attachments: firstUser?.attachments,
            assistantReply: targetMsg.content
          })
        }
      }
      return {
        ...s,
        title: nextTitle,
        runState: 'idle',
        updatedAt: Date.now(),
        messages: s.messages.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                status: 'done',
                thinkingMs: m.thinkingMs ?? (firstContentAt ? firstContentAt - startedAt : totalElapsed),
                elapsedMs: totalElapsed,
                usage: reportedUsage ?? m.usage
              }
            : m
        )
      }
    })
    broadcastHarnessSync(true)
    await persistSessionsToDisk()
  } catch (error) {
    if (controller.signal.aborted) {
      updateSessionInStore(sessionId, (s) => ({
        ...s,
        runState: 'idle',
        updatedAt: Date.now(),
        messages: s.messages.map((m) =>
          m.id === assistantMsgId ? { ...m, status: 'stopped', elapsedMs: Date.now() - startedAt } : m
        )
      }))
    } else {
      const msg = error instanceof Error ? error.message : String(error)
      updateSessionInStore(sessionId, (s) => ({
        ...s,
        runState: 'idle',
        updatedAt: Date.now(),
        messages: s.messages.map((m) =>
          m.id === assistantMsgId ? { ...m, status: 'error', error: `请求中断：${msg}` } : m
        )
      }))
    }
    broadcastHarnessSync(true)
    await persistSessionsToDisk()
  } finally {
    if (sessionAbortControllers.get(sessionId) === controller) {
      sessionAbortControllers.delete(sessionId)
    }
  }
}

const FOLDER_SEGMENT_PRIORITY: Record<string, number> = {
  真人: 1,
  角色: 2,
  像素: 3,
  游戏资源: 4,
  MVP: 5,
  宠物: 6,
  怪物: 7
}

function compareFolderSegments(a: string, b: string): number {
  const pa = FOLDER_SEGMENT_PRIORITY[a] ?? 99
  const pb = FOLDER_SEGMENT_PRIORITY[b] ?? 99
  if (pa !== pb) return pa - pb
  return a.localeCompare(b, 'zh-CN', { numeric: true })
}

function compareFolderPaths(a: string, b: string): number {
  const partsA = a.split('/').filter(Boolean)
  const partsB = b.split('/').filter(Boolean)
  const len = Math.min(partsA.length, partsB.length)
  for (let i = 0; i < len; i++) {
    const cmp = compareFolderSegments(partsA[i], partsB[i])
    if (cmp !== 0) return cmp
  }
  return partsA.length - partsB.length
}

async function ensureCharThumbCacheLoaded(): Promise<void> {
  if (charThumbDiskLoaded) return
  charThumbDiskLoaded = true
  const diskObj = await readJsonSafe<
    Record<string, { mtimeMs: number; size: number; thumbDataUrl: string }>
  >(userDataFile('ai-char-thumbs-v1.json'), {})
  for (const [k, v] of Object.entries(diskObj)) {
    if (v && typeof v.thumbDataUrl === 'string' && v.thumbDataUrl) {
      charThumbCache.set(k, v)
    }
  }
}

async function persistCharThumbCache(): Promise<void> {
  // Cap persisted entries at 2500 most recent to keep JSON compact
  const entries = Array.from(charThumbCache.entries()).slice(-2500)
  const out: Record<string, { mtimeMs: number; size: number; thumbDataUrl: string }> = {}
  for (const [k, v] of entries) out[k] = v
  await writeJsonSafe(userDataFile('ai-char-thumbs-v1.json'), out)
}

async function collectCharacterTree(
  currentDir: string,
  relSlashPath: string,
  depth: number,
  foldersOut: Set<string>,
  filesOut: Array<{ filePath: string; folderPath: string }>
): Promise<void> {
  if (depth > 6 || filesOut.length >= 3000) return
  const entries = await readdir(currentDir, { withFileTypes: true }).catch(() => [])
  entries.sort((a, b) => compareFolderSegments(a.name, b.name))
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const lower = entry.name.toLowerCase()
    if (lower === 'thumbs.db' || lower === 'desktop.ini') continue
    const full = join(currentDir, entry.name)
    if (entry.isDirectory()) {
      const nextRel = relSlashPath ? `${relSlashPath}/${entry.name}` : entry.name
      foldersOut.add(nextRel)
      await collectCharacterTree(full, nextRel, depth + 1, foldersOut, filesOut)
    } else if (entry.isFile() && IMAGE_EXTS.has(extname(entry.name).toLowerCase())) {
      filesOut.push({ filePath: full, folderPath: relSlashPath })
    }
  }
}

async function scanCharacterLibrary(customDir?: string): Promise<AiCharacterLibraryResponse> {
  const settings = await loadSettings()
  const rootDir = (customDir ?? settings.characterRefDir).trim()
  if (!rootDir) return { rootDir: '', folders: [], assets: [] }

  await ensureCharThumbCacheLoaded()

  const foldersSet = new Set<string>()
  const candidates: Array<{ filePath: string; folderPath: string }> = []
  await collectCharacterTree(rootDir, '', 0, foldersSet, candidates)

  const sortedFolders = Array.from(foldersSet).sort(compareFolderPaths)
  if (!candidates.length) {
    return { rootDir, folders: sortedFolders, assets: [] }
  }

  let cacheDirty = false
  const results: Array<AiCharacterAsset | null> = new Array(candidates.length).fill(null)
  let cursor = 0
  const CONCURRENCY = 8

  const worker = async (): Promise<void> => {
    while (true) {
      const idx = cursor++
      if (idx >= candidates.length) break
      const item = candidates[idx]
      try {
        const info = await stat(item.filePath)
        const cached = charThumbCache.get(item.filePath)
        let thumbDataUrl =
          cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size
            ? cached.thumbDataUrl
            : ''
        if (!thumbDataUrl) {
          const buf = await sharp(item.filePath)
            .rotate()
            .resize({ width: 240, height: 240, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 80 })
            .toBuffer()
          thumbDataUrl = `data:image/webp;base64,${buf.toString('base64')}`
          charThumbCache.set(item.filePath, {
            mtimeMs: info.mtimeMs,
            size: info.size,
            thumbDataUrl
          })
          cacheDirty = true
        }
        const cleanName = basename(item.filePath, extname(item.filePath)).trim()
        const category = item.folderPath
          ? item.folderPath.split('/').join(' / ')
          : '根目录'
        results[idx] = {
          path: item.filePath,
          name: cleanName,
          folderPath: item.folderPath,
          category,
          thumbDataUrl
        }
      } catch {
        results[idx] = null
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, candidates.length) }, () => worker())
  )

  if (cacheDirty) {
    void persistCharThumbCache()
  }

  const assets = results
    .filter((r): r is AiCharacterAsset => r !== null)
    .sort((a, b) => {
      const folderCmp = compareFolderPaths(a.folderPath || '', b.folderPath || '')
      if (folderCmp !== 0) return folderCmp
      return a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
    })

  return { rootDir, folders: sortedFolders, assets }
}

async function listCharacterAssets(customDir?: string): Promise<AiCharacterAsset[]> {
  const lib = await scanCharacterLibrary(customDir)
  return lib.assets
}

export function registerAiChatHandlers(): void {
  ipcMain.handle('ai-chat:get-settings', () => loadSettings())

  ipcMain.handle('ai-chat:save-settings', async (_, patch: Partial<AiChatSettings>) => {
    const current = await loadSettings()
    const weeklyLimit =
      typeof patch.weeklyRequestLimit === 'number' && Number.isFinite(patch.weeklyRequestLimit)
        ? Math.max(1, Math.min(10000, Math.round(patch.weeklyRequestLimit)))
        : current.weeklyRequestLimit
    const next: AiChatSettings = {
      ...current,
      ...patch,
      baseUrl: normalizeBaseUrl(patch.baseUrl ?? current.baseUrl),
      neonModelId: normalizeModelId(patch.neonModelId ?? current.neonModelId, DEFAULT_AI_CHAT_SETTINGS.neonModelId),
      carbonModelId: normalizeModelId(patch.carbonModelId ?? current.carbonModelId, DEFAULT_AI_CHAT_SETTINGS.carbonModelId),
      weeklyRequestLimit: weeklyLimit
    }
    await writeJsonSafe(userDataFile('ai-chat-settings.json'), next)
    await fetchQuotaInfo()
    broadcastHarnessSync(true)
    return next
  })

  ipcMain.handle('ai-chat:set-key', async (_, rawInput: string) => {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('系统加密不可用，无法保存 API Key。')
    }
    const trimmed = rawInput.trim()
    if (!trimmed) {
      await writeFile(userDataFile('ai-chat-key.bin'), Buffer.alloc(0), { mode: 0o600 }).catch(() => undefined)
      await fetchQuotaInfo()
      broadcastHarnessSync(true)
      return
    }
    let extractedKey = trimmed
    let extractedUrl = ''
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as { key?: string; apiKey?: string; url?: string; baseUrl?: string }
        if (typeof parsed.key === 'string' && parsed.key.trim()) extractedKey = parsed.key.trim()
        else if (typeof parsed.apiKey === 'string' && parsed.apiKey.trim()) extractedKey = parsed.apiKey.trim()
        if (typeof parsed.url === 'string' && parsed.url.trim()) extractedUrl = parsed.url.trim()
        else if (typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()) extractedUrl = parsed.baseUrl.trim()
      } catch {
        throw new Error('JSON 连接串格式有误，请粘贴完整的 JSON 或 sk-... 密钥。')
      }
    }
    if (/[\s\r\n]/.test(extractedKey)) {
      throw new Error('API Key 不能包含空格或换行。')
    }
    const encrypted = safeStorage.encryptString(extractedKey)
    await writeFile(userDataFile('ai-chat-key.bin'), encrypted, { mode: 0o600 })
    await writeFile(userDataFile('ai-variants-key.bin'), encrypted, { mode: 0o600 }).catch(() => undefined)
    if (extractedUrl) {
      const current = await loadSettings()
      await writeJsonSafe(userDataFile('ai-chat-settings.json'), {
        ...current,
        baseUrl: normalizeBaseUrl(extractedUrl)
      })
    }
    await fetchQuotaInfo()
    broadcastHarnessSync(true)
  })

  ipcMain.handle('ai-chat:quota', () => fetchQuotaInfo())

  ipcMain.handle('ai-chat:get-state', async (): Promise<AiHarnessSnapshot> => {
    await ensureHarnessLoaded()
    const quota = cachedQuota ?? (await fetchQuotaInfo())
    return { sessions: sessionsStore, quota }
  })

  ipcMain.handle('ai-chat:send-turn', async (_, payload: AiHarnessSendPayload): Promise<{ sessionId: string }> => {
    await ensureHarnessLoaded()
    const now = Date.now()
    const modelName = MODEL_SLOT_META[payload.modelSlot].name

    if (payload.regenerateMessageId && payload.sessionId) {
      const existing = sessionsStore.find((s) => s.id === payload.sessionId)
      if (!existing) throw new Error('会话不存在')
      const idx = existing.messages.findIndex((m) => m.id === payload.regenerateMessageId)
      const baseMessages = idx > 0 ? existing.messages.slice(0, idx) : existing.messages
      const assistantMsgId = `a-${now}`
      const newAssistant: AiChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        createdAt: now,
        model: modelName,
        status: 'thinking'
      }
      updateSessionInStore(existing.id, (s) => ({
        ...s,
        projectId: payload.projectId,
        skillId: payload.skillId,
        modelSlot: payload.modelSlot,
        runState: 'thinking',
        runStartedAt: now,
        updatedAt: now,
        messages: [...baseMessages, newAssistant]
      }))
      broadcastHarnessSync(true)
      void executeBackgroundRun(existing.id, assistantMsgId, payload.modelSlot, payload.systemPrompt)
      return { sessionId: existing.id }
    }

    const userMsg: AiChatMessage = {
      id: `u-${now}`,
      role: 'user',
      content: payload.content,
      quote: payload.quote,
      attachments: payload.attachments?.length ? payload.attachments : undefined,
      createdAt: now,
      status: 'done'
    }
    const assistantMsgId = `a-${now + 1}`
    const assistantMsg: AiChatMessage = {
      id: assistantMsgId,
      role: 'assistant',
      content: '',
      createdAt: now + 1,
      model: modelName,
      status: 'thinking'
    }

    let targetSessionId = payload.sessionId
    if (targetSessionId && sessionsStore.some((s) => s.id === targetSessionId)) {
      updateSessionInStore(targetSessionId, (s) => ({
        ...s,
        projectId: payload.projectId,
        skillId: payload.skillId,
        modelSlot: payload.modelSlot,
        runState: 'thinking',
        runStartedAt: now,
        updatedAt: now,
        messages: [...s.messages, userMsg, assistantMsg]
      }))
    } else {
      targetSessionId = `s-${now}`
      const cleanTitle = deriveSmartSessionTitle({
        createdAt: now,
        userContent: payload.content,
        attachments: payload.attachments
      })
      const created: AiChatSession = {
        id: targetSessionId,
        title: cleanTitle,
        projectId: payload.projectId,
        skillId: payload.skillId,
        modelSlot: payload.modelSlot,
        runState: 'thinking',
        runStartedAt: now,
        messages: [userMsg, assistantMsg],
        createdAt: now,
        updatedAt: now
      }
      sessionsStore = [created, ...sessionsStore]
    }

    broadcastHarnessSync(true)
    void persistSessionsToDisk()
    void executeBackgroundRun(targetSessionId, assistantMsgId, payload.modelSlot, payload.systemPrompt)
    return { sessionId: targetSessionId }
  })

  ipcMain.handle('ai-chat:abort-session', (_, sessionId: string) => {
    const controller = sessionAbortControllers.get(sessionId)
    if (controller) {
      controller.abort()
      sessionAbortControllers.delete(sessionId)
    }
  })

  ipcMain.handle('ai-chat:delete-session', async (_, sessionId: string) => {
    await ensureHarnessLoaded()
    sessionAbortControllers.get(sessionId)?.abort()
    sessionAbortControllers.delete(sessionId)
    sessionsStore = sessionsStore.filter((s) => s.id !== sessionId)
    broadcastHarnessSync(true)
    await persistSessionsToDisk()
  })

  ipcMain.handle('ai-chat:patch-session', async (_, sessionId: string, patch: Partial<AiChatSession>) => {
    await ensureHarnessLoaded()
    updateSessionInStore(sessionId, (s) => ({ ...s, ...patch }))
    broadcastHarnessSync(true)
    await persistSessionsToDisk()
  })

  ipcMain.handle('ai-chat:load-custom-skills', async () => {
    return readJsonSafe<AiChatSkill[]>(userDataFile('ai-chat-custom-skills.json'), [])
  })

  ipcMain.handle('ai-chat:save-custom-skills', async (_, skills: AiChatSkill[]) => {
    await writeJsonSafe(userDataFile('ai-chat-custom-skills.json'), skills)
  })

  ipcMain.handle('ai-chat:list-characters', (_, customDir?: string) => listCharacterAssets(customDir))
  ipcMain.handle('ai-chat:get-character-library', (_, customDir?: string) =>
    scanCharacterLibrary(customDir)
  )

  ipcMain.handle('ai-chat:pick-images', async () => {
    const result = await dialog.showOpenDialog({
      title: '选择角色或画面参考图',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '参考图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
    })
    if (result.canceled || !result.filePaths.length) return []
    return inspectLocalFiles(result.filePaths)
  })

  ipcMain.handle('ai-chat:pick-files', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: '图片 / 视频 / 文本',
          extensions: ['png', 'jpg', 'jpeg', 'webp', 'mp4', 'mov', 'm4v', 'webm', 'txt', 'md', 'srt', 'vtt', 'csv', 'json']
        },
        { name: '所有文件', extensions: ['*'] }
      ]
    })
    if (result.canceled || !result.filePaths.length) return []
    return inspectLocalFiles(result.filePaths)
  })

  ipcMain.handle('ai-chat:inspect-files', async (_, filePaths: string[]) => {
    return inspectLocalFiles(filePaths)
  })
}
