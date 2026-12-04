import { BrowserWindow, app, ipcMain, shell } from 'electron'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { promisify } from 'node:util'
import type {
  DreaminaAuthStatus,
  DreaminaCatalog,
  DreaminaConfirmRunRequest,
  DreaminaJobState,
  DreaminaModeFlagSpec,
  DreaminaModelItem,
  DreaminaModelModeSpec,
  DreaminaPrepareRequest,
  DreaminaRefInput,
  DreaminaSyncSnapshot,
  DreaminaVoiceItem
} from '../shared/dreamina'

const execFileAsync = promisify(execFile)

interface PersistedSessionCanvas {
  projectId: string
  webUrl: string
  name: string
  /** Keyed by local file fingerprint -> uploaded Dreamina resourceId + image nodeId */
  uploadedRefs: Record<string, { resourceId: string; nodeId: string; tag: string }>
}

interface PersistedDreaminaStore {
  sessionCanvases: Record<string, PersistedSessionCanvas>
  jobs: Record<string, DreaminaJobState>
}

interface CliEnvelope<T = unknown> {
  schemaVersion?: string
  ok: boolean
  exitCode: number
  data?: T
  error?: {
    code?: string
    class?: string
    reason?: string
    message?: string
    retryable?: boolean
    requiredAction?: string
  }
  creditConfirmation?: {
    reason?: string
    minimumCreditCeiling?: number
  }
  partialData?: unknown
}

let storeLoaded = false
let persistedStore: PersistedDreaminaStore = {
  sessionCanvases: {},
  jobs: {}
}

let cachedAuth: DreaminaAuthStatus = {
  installed: false,
  binPath: '',
  loggedIn: false
}
let cachedCatalog: DreaminaCatalog | null = null
let activeLoginWaitPromise: Promise<void> | null = null
const openedCanvasIds = new Set<string>()
const activeJobRunners = new Set<string>()

function userDataPath(...segs: string[]): string {
  return join(app.getPath('userData'), ...segs)
}

function resolveDreaminaBin(): string {
  const candidates = [
    process.env.DREAMINA_CANVAS_BIN || '',
    join(homedir(), 'bin', process.platform === 'win32' ? 'dreamina-canvas.exe' : 'dreamina-canvas'),
    join(
      process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'),
      'Programs',
      'dreamina-canvas',
      'dreamina-canvas.exe'
    )
  ].filter(Boolean)

  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  return process.platform === 'win32' ? 'dreamina-canvas.exe' : 'dreamina-canvas'
}

async function ensureStoreLoaded(): Promise<void> {
  if (storeLoaded) return
  storeLoaded = true
  try {
    const raw = await readFile(userDataPath('dreamina-state-v1.json'), 'utf8')
    const parsed = JSON.parse(raw) as Partial<PersistedDreaminaStore>
    persistedStore = {
      sessionCanvases: parsed.sessionCanvases || {},
      jobs: parsed.jobs || {}
    }
    // Any interrupted preparing state resets cleanly; running jobs keep submitId for safe resume
    for (const job of Object.values(persistedStore.jobs)) {
      if (job.phase === 'preparing') {
        job.phase = 'idle'
        job.statusText = '上次准备未完成，可重新计价'
      }
    }
  } catch {
    persistedStore = { sessionCanvases: {}, jobs: {} }
  }
}

async function persistStore(): Promise<void> {
  const safeJobs: Record<string, DreaminaJobState> = {}
  const entries = Object.entries(persistedStore.jobs).slice(-160)
  for (const [k, v] of entries) {
    safeJobs[k] = v
  }
  persistedStore.jobs = safeJobs
  await writeFile(
    userDataPath('dreamina-state-v1.json'),
    JSON.stringify(persistedStore, null, 2),
    { encoding: 'utf8', mode: 0o600 }
  ).catch(() => undefined)
}

function getSnapshot(): DreaminaSyncSnapshot {
  return {
    auth: cachedAuth,
    catalog: cachedCatalog,
    jobs: persistedStore.jobs
  }
}

function broadcastDreaminaSync(): void {
  const snap = getSnapshot()
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('dreamina:sync', snap)
    }
  }
}

function setJobState(taskKey: string, patch: Partial<DreaminaJobState> & { kind?: DreaminaJobState['kind']; title?: string }): DreaminaJobState {
  const prev = persistedStore.jobs[taskKey]
  const next: DreaminaJobState = {
    taskKey,
    kind: patch.kind ?? prev?.kind ?? 'video',
    title: patch.title ?? prev?.title ?? '即梦生成任务',
    phase: patch.phase ?? prev?.phase ?? 'idle',
    statusText: patch.statusText ?? prev?.statusText ?? '',
    sessionId: patch.sessionId ?? prev?.sessionId,
    projectId: patch.projectId ?? prev?.projectId,
    canvasUrl: patch.canvasUrl ?? prev?.canvasUrl,
    nodeId: 'nodeId' in patch ? patch.nodeId : prev?.nodeId,
    submitId: 'submitId' in patch ? patch.submitId : prev?.submitId,
    quotedCredits: 'quotedCredits' in patch ? patch.quotedCredits : prev?.quotedCredits,
    confirmationRequired:
      'confirmationRequired' in patch ? patch.confirmationRequired : prev?.confirmationRequired,
    resourceId: 'resourceId' in patch ? patch.resourceId : prev?.resourceId,
    localFilePath: 'localFilePath' in patch ? patch.localFilePath : prev?.localFilePath,
    error: 'error' in patch ? patch.error : prev?.error,
    updatedAt: Date.now()
  }
  persistedStore.jobs[taskKey] = next
  broadcastDreaminaSync()
  void persistStore()
  return next
}

async function runDreaminaCli<T = unknown>(
  args: string[],
  timeoutMs = 60_000
): Promise<CliEnvelope<T>> {
  const bin = resolveDreaminaBin()
  const stateDir = userDataPath('dreamina-cli-state')
  await mkdir(stateDir, { recursive: true }).catch(() => undefined)

  const fullArgs = [...args, '--format', 'json', '--non-interactive']
  try {
    const { stdout } = await execFileAsync(bin, fullArgs, {
      timeout: timeoutMs,
      maxBuffer: 25 * 1024 * 1024,
      windowsHide: true,
      env: {
        ...process.env,
        DREAMINA_CANVAS_STATE_DIR: stateDir
      }
    })
    const parsed = JSON.parse(stdout.trim()) as Omit<CliEnvelope<T>, 'exitCode'>
    return { ...parsed, exitCode: 0 }
  } catch (err: unknown) {
    const e = err as {
      code?: number | string
      stdout?: string
      stderr?: string
      message?: string
    }
    const exitCode = typeof e.code === 'number' ? e.code : 1
    const rawOut = (e.stdout || e.stderr || '').trim()
    if (rawOut.startsWith('{')) {
      try {
        const parsed = JSON.parse(rawOut) as Omit<CliEnvelope<T>, 'exitCode'>
        return { ...parsed, exitCode }
      } catch {
        // fall through
      }
    }
    if (e.code === 'ENOENT') {
      return {
        ok: false,
        exitCode: 127,
        error: {
          code: 'cli.not_installed',
          message: '本机未检测到 dreamina-canvas CLI，请先安装即梦 CLI。'
        }
      }
    }
    return {
      ok: false,
      exitCode,
      error: {
        code: 'cli.exec_error',
        message: e.message || '调用 dreamina-canvas 失败'
      }
    }
  }
}

function friendlyCliError(env: CliEnvelope<unknown>, fallback: string): string {
  const code = env.error?.code || ''
  const reqAct = env.error?.requiredAction || ''
  if (reqAct === 'login' || code.includes('auth')) {
    return '即梦账号尚未登录或授权已过期，请先点击「登录即梦」。'
  }
  if (code.includes('vip') || (env.error?.message || '').toLowerCase().includes('vip')) {
    return '当前所选模型或分辨率需要即梦会员权限，请切换其他模型或分辨率档位。'
  }
  if (code.includes('credit') || (env.error?.message || '').toLowerCase().includes('credit')) {
    return env.error?.message || '即梦积分不足或需重新确认积分上限。'
  }
  return env.error?.message || fallback
}

export async function refreshDreaminaAuthStatus(): Promise<DreaminaAuthStatus> {
  await ensureStoreLoaded()
  const bin = resolveDreaminaBin()
  const res = await runDreaminaCli<{
    loggedIn?: boolean
    expiresAt?: string
    version?: string
  }>(['auth', 'status'], 12_000)

  if (res.exitCode === 127) {
    cachedAuth = {
      installed: false,
      binPath: bin,
      loggedIn: false,
      error: '未找到 dreamina-canvas 可执行文件'
    }
    broadcastDreaminaSync()
    return cachedAuth
  }

  if (!res.ok || !res.data) {
    cachedAuth = {
      installed: true,
      binPath: bin,
      loggedIn: false,
      pendingAuthUrl: cachedAuth.pendingAuthUrl,
      error: res.error?.message
    }
    broadcastDreaminaSync()
    return cachedAuth
  }

  const wasLoggedIn = cachedAuth.loggedIn
  cachedAuth = {
    installed: true,
    binPath: bin,
    version: res.data.version,
    loggedIn: Boolean(res.data.loggedIn),
    expiresAt: res.data.expiresAt,
    pendingAuthUrl: res.data.loggedIn ? undefined : cachedAuth.pendingAuthUrl
  }
  broadcastDreaminaSync()

  if (cachedAuth.loggedIn && (!cachedCatalog || !wasLoggedIn)) {
    void refreshDreaminaCatalog()
  }
  return cachedAuth
}

export async function startDreaminaLogin(): Promise<DreaminaAuthStatus> {
  await ensureStoreLoaded()
  const current = await refreshDreaminaAuthStatus()
  if (!current.installed) return current
  if (current.loggedIn) return current

  const loginRes = await runDreaminaCli<{
    status?: string
    state?: { loggedIn?: boolean; expiresAt?: string }
    challenge?: {
      deviceCode: string
      userCode: string
      verificationUri: string
      verificationUriComplete?: string
    }
    version?: string
  }>(['auth', 'login'], 20_000)

  if (!loginRes.ok || !loginRes.data) {
    cachedAuth = {
      ...cachedAuth,
      error: friendlyCliError(loginRes, '启动即梦登录失败')
    }
    broadcastDreaminaSync()
    return cachedAuth
  }

  if (loginRes.data.state?.loggedIn) {
    cachedAuth = {
      installed: true,
      binPath: resolveDreaminaBin(),
      version: loginRes.data.version,
      loggedIn: true,
      expiresAt: loginRes.data.state.expiresAt
    }
    broadcastDreaminaSync()
    void refreshDreaminaCatalog()
    return cachedAuth
  }

  const ch = loginRes.data.challenge
  if (ch) {
    const authUrl = ch.verificationUriComplete || ch.verificationUri
    cachedAuth = {
      ...cachedAuth,
      installed: true,
      loggedIn: false,
      pendingAuthUrl: authUrl,
      error: undefined
    }
    broadcastDreaminaSync()
    if (authUrl) {
      void shell.openExternal(authUrl)
    }

    if (!activeLoginWaitPromise) {
      activeLoginWaitPromise = (async () => {
        try {
          for (let attempt = 0; attempt < 3; attempt++) {
            const w = await runDreaminaCli<{ state?: { loggedIn?: boolean } }>(
              ['auth', 'wait', '--device-code', ch.deviceCode, '--timeout', '10m'],
              615_000
            )
            if (w.ok || !w.error?.retryable) break
            await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)))
          }
        } finally {
          activeLoginWaitPromise = null
          await refreshDreaminaAuthStatus()
        }
      })()
    }
  }

  return cachedAuth
}

function buildFriendlyModelDisplayName(
  canonical: string,
  aliases: string[] | undefined
): string {
  const cleanAliases = (aliases || []).map((a) => a.trim()).filter(Boolean)
  const preferred =
    cleanAliases.find((a) => /[\u4e00-\u9fa5]|seedance|seedream|jimeng|\d+\.\d+/i.test(a)) ||
    cleanAliases[0]
  if (!preferred || preferred.toLowerCase() === canonical.toLowerCase()) {
    return canonical
  }
  return `${preferred} (${canonical})`
}

interface RawModelListItem {
  type: 'image' | 'video' | 'audio'
  model: string
  aliases?: string[]
  modes: Array<{
    name: string
    flags?: Array<{
      flag: string
      required: boolean
      values?: string[]
      min?: number
      max?: number
      step?: number
    }>
    references?: {
      min: number
      max: number
    }
    vipRequired?: boolean
  }>
}

function mapRawModelItems(items: RawModelListItem[] | undefined): DreaminaModelItem[] {
  if (!Array.isArray(items)) return []
  return items.map((it) => {
    const modes: DreaminaModelModeSpec[] = (it.modes || []).map((m) => {
      const flags: DreaminaModeFlagSpec[] = (m.flags || []).map((f) => ({
        flag: f.flag,
        required: Boolean(f.required),
        values: f.values,
        min: f.min,
        max: f.max,
        step: f.step
      }))
      return {
        name: m.name,
        flags,
        minRefs: m.references?.min,
        maxRefs: m.references?.max,
        vipRequired: m.vipRequired
      }
    })
    return {
      type: it.type,
      model: it.model,
      displayName: buildFriendlyModelDisplayName(it.model, it.aliases),
      aliases: it.aliases || [],
      modes
    }
  })
}

export async function refreshDreaminaCatalog(): Promise<DreaminaCatalog | null> {
  const status = cachedAuth.loggedIn ? cachedAuth : await refreshDreaminaAuthStatus()
  if (!status.installed || !status.loggedIn) return null

  const [videoRes, imageRes, audioRes, voiceRes] = await Promise.all([
    runDreaminaCli<{ items?: RawModelListItem[] }>(['model', 'list', '--type', 'video'], 25_000),
    runDreaminaCli<{ items?: RawModelListItem[] }>(['model', 'list', '--type', 'image'], 25_000),
    runDreaminaCli<{ items?: RawModelListItem[] }>(['model', 'list', '--type', 'audio'], 25_000),
    runDreaminaCli<{
      models?: Record<
        string,
        {
          items?: Array<{ voiceName: string }>
          hasMore?: boolean
          nextOffset?: number
        }
      >
    }>(['voice', 'list', '--offset', '0', '--count', '100'], 25_000)
  ])

  const voices: DreaminaVoiceItem[] = []
  const seenVoice = new Set<string>()
  if (voiceRes.ok && voiceRes.data?.models) {
    for (const [groupName, groupData] of Object.entries(voiceRes.data.models)) {
      for (const v of groupData.items || []) {
        if (v.voiceName && !seenVoice.has(v.voiceName)) {
          seenVoice.add(v.voiceName)
          voices.push({ voiceName: v.voiceName, group: groupName })
        }
      }
    }
  }

  cachedCatalog = {
    videoModels: videoRes.ok ? mapRawModelItems(videoRes.data?.items) : [],
    imageModels: imageRes.ok ? mapRawModelItems(imageRes.data?.items) : [],
    audioModels: audioRes.ok ? mapRawModelItems(audioRes.data?.items) : [],
    voices,
    fetchedAt: Date.now()
  }
  broadcastDreaminaSync()
  return cachedCatalog
}

async function materializeRefLocalFile(ref: DreaminaRefInput): Promise<{ filePath: string; key: string } | null> {
  if (ref.filePath && existsSync(ref.filePath)) {
    const st = await stat(ref.filePath).catch(() => null)
    const key = `${ref.filePath}|${st?.mtimeMs ?? 0}|${st?.size ?? 0}`
    return { filePath: ref.filePath, key }
  }
  if (ref.dataUrl && ref.dataUrl.startsWith('data:image/')) {
    const match = /^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/.exec(ref.dataUrl)
    if (!match) return null
    const ext = match[1].includes('png') ? '.png' : match[1].includes('webp') ? '.webp' : '.jpg'
    const buf = Buffer.from(match[2], 'base64')
    const hash = createHash('sha1').update(buf).digest('hex').slice(0, 16)
    const tempDir = userDataPath('dreamina-ref-staging')
    await mkdir(tempDir, { recursive: true })
    const dest = join(tempDir, `${hash}${ext}`)
    if (!existsSync(dest)) {
      await writeFile(dest, buf)
    }
    return { filePath: dest, key: `data:${hash}` }
  }
  return null
}

async function ensureSessionCanvas(
  sessionId: string,
  sessionTitle: string,
  openInBrowser = true
): Promise<PersistedSessionCanvas> {
  const existing = persistedStore.sessionCanvases[sessionId]
  if (existing?.projectId) {
    if (openInBrowser && existing.webUrl && !openedCanvasIds.has(existing.projectId)) {
      openedCanvasIds.add(existing.projectId)
      void shell.openExternal(existing.webUrl)
    }
    return existing
  }

  const cleanName = (sessionTitle || '波利Agent创作画布').replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 40) || '波利Agent创作画布'
  const createRes = await runDreaminaCli<{
    project?: { projectId: string; name: string; webUrl: string }
  }>(['canvas', 'create', cleanName, '--use'], 25_000)

  if (!createRes.ok || !createRes.data?.project?.projectId) {
    throw new Error(friendlyCliError(createRes, '创建即梦画布失败'))
  }

  const canvas: PersistedSessionCanvas = {
    projectId: createRes.data.project.projectId,
    webUrl: createRes.data.project.webUrl,
    name: createRes.data.project.name || cleanName,
    uploadedRefs: {}
  }
  persistedStore.sessionCanvases[sessionId] = canvas
  await persistStore()

  if (openInBrowser && canvas.webUrl && !openedCanvasIds.has(canvas.projectId)) {
    openedCanvasIds.add(canvas.projectId)
    void shell.openExternal(canvas.webUrl)
  }
  return canvas
}

async function ensureRefNodesOnCanvas(
  canvas: PersistedSessionCanvas,
  refs: DreaminaRefInput[]
): Promise<Array<{ tag: string; nodeId: string; resourceId: string }>> {
  const resolved: Array<{ tag: string; nodeId: string; resourceId: string }> = []

  for (const ref of refs) {
    const cleanTag = ref.tag.replace(/^@+/, '').trim() || '参考图'
    const local = await materializeRefLocalFile(ref)
    if (!local) continue

    const cached = canvas.uploadedRefs[local.key]
    if (cached?.nodeId && cached?.resourceId) {
      resolved.push({ tag: cleanTag, nodeId: cached.nodeId, resourceId: cached.resourceId })
      continue
    }

    const upRes = await runDreaminaCli<{ resourceId: string; mediaType: string }>(
      [
        'resource',
        'upload',
        '--project-id',
        canvas.projectId,
        '--file',
        local.filePath,
        '--name',
        `@${cleanTag}`,
        '--import-kind',
        'local_upload'
      ],
      60_000
    )
    if (!upRes.ok || !upRes.data?.resourceId) {
      throw new Error(friendlyCliError(upRes, `上传角色参考图 @${cleanTag} 失败`))
    }

    const nodeRes = await runDreaminaCli<{ node?: { nodeId: string } }>(
      [
        'node',
        'create',
        'image',
        '--project-id',
        canvas.projectId,
        '--title',
        `@${cleanTag}`,
        '--resource-id',
        upRes.data.resourceId,
        '--import-kind',
        'local_upload'
      ],
      30_000
    )
    if (!nodeRes.ok || !nodeRes.data?.node?.nodeId) {
      throw new Error(friendlyCliError(nodeRes, `在即梦画布创建参考图节点 @${cleanTag} 失败`))
    }

    const entry = {
      resourceId: upRes.data.resourceId,
      nodeId: nodeRes.data.node.nodeId,
      tag: cleanTag
    }
    canvas.uploadedRefs[local.key] = entry
    await persistStore()
    resolved.push(entry)
  }

  return resolved
}

function injectNodePlaceholdersIntoPrompt(
  rawPrompt: string,
  boundNodes: Array<{ tag: string; nodeId: string }>
): string {
  // Escape any literal '{{' first per dreamina-canvas prompt spec
  let text = rawPrompt.replace(/\{\{/g, '\\{{').trim()
  if (!boundNodes.length) return text

  // Sort by longest tag first so '@恶魔女仆' replaces before '@恶魔'
  const sorted = [...boundNodes].sort((a, b) => b.tag.length - a.tag.length)
  for (const item of sorted) {
    const escapedTag = item.tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`@${escapedTag}(?![A-Za-z0-9_\\u4e00-\\u9fa5])`, 'g')
    text = text.replace(re, `{{node:${item.nodeId}}}`)
  }
  return text
}

export async function prepareAndQuoteDreaminaJob(
  req: DreaminaPrepareRequest
): Promise<DreaminaJobState> {
  await ensureStoreLoaded()
  const auth = cachedAuth.loggedIn ? cachedAuth : await refreshDreaminaAuthStatus()
  if (!auth.installed) {
    throw new Error('本机尚未安装 dreamina-canvas CLI')
  }
  if (!auth.loggedIn) {
    await startDreaminaLogin()
    throw new Error('请先在刚弹出的浏览器页面完成即梦账号登录授权，然后再点一次生成。')
  }

  const prevJob = persistedStore.jobs[req.taskKey]
  // Only reuse draft nodeId if it hasn't been submitted yet
  const reusableDraftNodeId =
    prevJob && prevJob.nodeId && !prevJob.submitId && prevJob.kind === req.kind
      ? prevJob.nodeId
      : undefined

  setJobState(req.taskKey, {
    sessionId: req.sessionId,
    kind: req.kind,
    title: req.title,
    phase: 'preparing',
    statusText: '正在同步即梦画布与角色参考图…',
    error: undefined
  })

  try {
    const sessionKey = req.sessionId || 'global-default'
    const canvas = await ensureSessionCanvas(
      sessionKey,
      req.sessionTitle || req.title,
      req.openCanvasInBrowser !== false
    )

    let boundNodes: Array<{ tag: string; nodeId: string; resourceId: string }> = []
    if ((req.kind === 'video' || req.kind === 'image') && req.refs?.length) {
      setJobState(req.taskKey, {
        projectId: canvas.projectId,
        canvasUrl: canvas.webUrl,
        statusText: `正在上传并绑定 ${req.refs.length} 张参考图到即梦画布…`
      })
      boundNodes = await ensureRefNodesOnCanvas(canvas, req.refs)
    }

    const updateId = randomUUID()
    let targetNodeId = reusableDraftNodeId

    const buildSaveArgs = (verb: 'create' | 'edit', subType: 'video' | 'image' | 'audio'): string[] => {
      const base = [
        'node',
        verb,
        subType,
        '--project-id',
        canvas.projectId,
        '--update-id',
        updateId,
        '--title',
        req.title.slice(0, 50)
      ]
      if (verb === 'edit' && targetNodeId) {
        base.push('--node-id', targetNodeId)
      }

      if (subType === 'video') {
        const hasRefs = boundNodes.length > 0
        let chosenMode = req.mode || (hasRefs ? 'm2v' : 't2v')
        if (!hasRefs && chosenMode !== 't2v') chosenMode = 't2v'
        if (hasRefs && chosenMode === 't2v') chosenMode = 'm2v'

        const effectiveNodes =
          chosenMode === 'first_last_frame' ? boundNodes.slice(0, 2) : boundNodes
        const finalPrompt =
          chosenMode === 't2v'
            ? req.prompt.replace(/\{\{/g, '\\{{').trim()
            : injectNodePlaceholdersIntoPrompt(req.prompt, effectiveNodes)

        base.push('--mode', chosenMode, '--prompt', finalPrompt)
        if (req.model) base.push('--model', req.model)
        if (req.ratio && chosenMode !== 'first_last_frame') base.push('--ratio', req.ratio)
        if (req.resolution) base.push('--resolution', req.resolution)
        if (typeof req.duration === 'number' && req.duration > 0) {
          base.push('--duration', String(req.duration))
        }
        if (chosenMode !== 't2v') {
          for (const bn of effectiveNodes) {
            base.push('--ref', `node:${bn.nodeId}`)
          }
        }
      } else if (subType === 'image') {
        const hasRefs = boundNodes.length > 0
        let chosenMode = req.mode || (hasRefs ? 'i2i' : 't2i')
        if (!hasRefs && chosenMode !== 't2i') chosenMode = 't2i'

        const finalPrompt =
          chosenMode === 't2i'
            ? req.prompt.replace(/\{\{/g, '\\{{').trim()
            : injectNodePlaceholdersIntoPrompt(req.prompt, boundNodes)

        base.push('--mode', chosenMode, '--prompt', finalPrompt)
        if (req.model) base.push('--model', req.model)
        if (req.ratio) base.push('--ratio', req.ratio)
        if (req.resolution) base.push('--resolution', req.resolution)
        if (chosenMode === 'i2i') {
          for (const bn of boundNodes) {
            base.push('--ref', `node:${bn.nodeId}`)
          }
        }
      } else {
        // audio: tts or music
        const audioMode = req.kind === 'music' ? 'music' : 'tts'
        base.push('--mode', audioMode, '--prompt', req.prompt.trim())
        if (audioMode === 'tts') {
          if (!req.voiceName) throw new Error('请先选择一个配音音色')
          base.push('--voice-name', req.voiceName)
        } else {
          if (req.model) base.push('--model', req.model)
          if (typeof req.duration === 'number' && req.duration > 0) {
            base.push('--duration', String(req.duration))
          }
        }
      }
      return base
    }

    const subType: 'video' | 'image' | 'audio' =
      req.kind === 'video' ? 'video' : req.kind === 'image' ? 'image' : 'audio'

    setJobState(req.taskKey, {
      projectId: canvas.projectId,
      canvasUrl: canvas.webUrl,
      statusText: '正在保存画布节点并计算积分消耗…'
    })

    let saveRes: CliEnvelope<{ node?: { nodeId: string } }>
    if (targetNodeId) {
      saveRes = await runDreaminaCli<{ node?: { nodeId: string } }>(
        buildSaveArgs('edit', subType),
        35_000
      )
      if (!saveRes.ok) {
        targetNodeId = undefined
        saveRes = await runDreaminaCli<{ node?: { nodeId: string } }>(
          buildSaveArgs('create', subType),
          35_000
        )
      }
    } else {
      saveRes = await runDreaminaCli<{ node?: { nodeId: string } }>(
        buildSaveArgs('create', subType),
        35_000
      )
    }

    if (!saveRes.ok || !saveRes.data?.node?.nodeId) {
      throw new Error(friendlyCliError(saveRes, '保存即梦生成节点失败'))
    }
    targetNodeId = saveRes.data.node.nodeId

    const quoteRes = await runDreaminaCli<{
      totalMaxCredits?: number
      confirmationRequired?: boolean
      items?: Array<{
        nodeId: string
        maxCredits?: number
        error?: { message?: string; validation?: { detail?: string } }
      }>
    }>(['node', 'quote', '--project-id', canvas.projectId, '--node-id', targetNodeId], 25_000)

    if (!quoteRes.ok || !quoteRes.data) {
      throw new Error(friendlyCliError(quoteRes, '查询即梦积分报价失败'))
    }

    const itemErr = quoteRes.data.items?.[0]?.error
    if (itemErr) {
      throw new Error(itemErr.validation?.detail || itemErr.message || '当前节点参数未通过即梦校验')
    }

    const totalCredits = quoteRes.data.totalMaxCredits ?? quoteRes.data.items?.[0]?.maxCredits ?? 0
    return setJobState(req.taskKey, {
      phase: 'quoted',
      projectId: canvas.projectId,
      canvasUrl: canvas.webUrl,
      nodeId: targetNodeId,
      submitId: undefined,
      resourceId: undefined,
      localFilePath: undefined,
      quotedCredits: totalCredits,
      confirmationRequired: Boolean(quoteRes.data.confirmationRequired ?? totalCredits > 0),
      statusText:
        totalCredits > 0
          ? `画布节点已就绪，预计最多消耗 ${totalCredits} 积分`
          : '画布节点已就绪，点击确认即可开始生成',
      error: undefined
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return setJobState(req.taskKey, {
      phase: 'failed',
      statusText: '准备失败',
      error: msg
    })
  }
}

async function waitAndFinalizeDreaminaJob(taskKey: string): Promise<DreaminaJobState> {
  if (activeJobRunners.has(taskKey)) {
    return persistedStore.jobs[taskKey]
  }
  const job = persistedStore.jobs[taskKey]
  if (!job?.projectId || !job.submitId || !job.nodeId) {
    throw new Error('缺少即梦任务恢复标识，请重新发起准备')
  }

  activeJobRunners.add(taskKey)
  try {
    setJobState(taskKey, {
      phase: 'running',
      statusText: '正在即梦云端生成中（可自由切换会话，后台自动拉取成片）…',
      error: undefined
    })

    const waitRes = await runDreaminaCli<{
      state?: string
      resources?: Array<{ resourceId: string; state: string; format?: string }>
      submissionError?: { message?: string; validation?: { detail?: string } }
    }>(
      [
        'operation',
        'wait',
        job.submitId,
        '--project-id',
        job.projectId,
        '--timeout',
        '10m',
        '--interval',
        '5s'
      ],
      620_000
    )

    if (!waitRes.ok) {
      if (waitRes.exitCode === 20 || waitRes.error?.requiredAction === 'resume') {
        return setJobState(taskKey, {
          phase: 'running',
          statusText: '即梦云端仍在渲染中，可点击「继续同步进度」或打开画布查看',
          error: '生成耗时超过 10 分钟，任务仍在云端运行，切勿重复扣分提交，点「继续同步进度」即可。'
        })
      }
      throw new Error(friendlyCliError(waitRes, '等待即梦生成结果失败'))
    }

    if (waitRes.data?.submissionError) {
      throw new Error(
        waitRes.data.submissionError.validation?.detail ||
          waitRes.data.submissionError.message ||
          '即梦云端拒绝了本次生成参数'
      )
    }

    const resources = waitRes.data?.resources || []
    let succeededRes = resources.find(
      (r) => r.state?.toLowerCase() === 'succeeded' || r.state?.toLowerCase() === 'success'
    )

    // Fallback: inspect node show to read finalized resources[]
    if (!succeededRes) {
      const showRes = await runDreaminaCli<{
        nodes?: Array<{
          node?: {
            resources?: Array<{ resourceId: string; status: string }>
          }
        }>
      }>(['node', 'show', '--project-id', job.projectId, '--node-id', job.nodeId], 20_000)
      const nodeResList = showRes.data?.nodes?.[0]?.node?.resources || []
      const matched = nodeResList.find(
        (r) => r.status?.toLowerCase() === 'succeeded' || r.status?.toLowerCase() === 'success'
      )
      if (matched) {
        succeededRes = { resourceId: matched.resourceId, state: matched.status }
      }
    }

    if (!succeededRes?.resourceId) {
      throw new Error('生成任务已结束，但未找到可用的成片资源，请打开即梦画布查看详情。')
    }

    setJobState(taskKey, {
      phase: 'running',
      resourceId: succeededRes.resourceId,
      statusText: '云端已出片，正在下载回本地预览…'
    })

    const outDir = userDataPath('dreamina-outputs')
    await mkdir(outDir, { recursive: true })
    const extHint =
      succeededRes.format
        ? `.${succeededRes.format.replace(/^\./, '')}`
        : job.kind === 'video'
          ? '.mp4'
          : job.kind === 'image'
            ? '.png'
            : '.mp3'
    const safeTitle = basename(job.title).replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 28) || 'dreamina'
    const destPath = join(outDir, `${safeTitle}_${succeededRes.resourceId.slice(0, 8)}${extHint}`)

    const dlRes = await runDreaminaCli<{ path?: string; size?: number }>(
      [
        'resource',
        'download',
        succeededRes.resourceId,
        '--project-id',
        job.projectId,
        '--output',
        destPath
      ],
      120_000
    )

    const finalPath = dlRes.data?.path || destPath
    if (!dlRes.ok || !existsSync(finalPath)) {
      return setJobState(taskKey, {
        phase: 'succeeded',
        resourceId: succeededRes.resourceId,
        statusText: '已在即梦画布生成完成（本地下载未完成，可直接打开画布查看）'
      })
    }

    const fileInfo = await stat(finalPath).catch(() => null)
    if (!fileInfo || fileInfo.size <= 0) {
      return setJobState(taskKey, {
        phase: 'succeeded',
        resourceId: succeededRes.resourceId,
        statusText: '已在即梦画布生成完成（请打开画布查看）'
      })
    }

    return setJobState(taskKey, {
      phase: 'succeeded',
      resourceId: succeededRes.resourceId,
      localFilePath: finalPath,
      statusText: '生成完成',
      error: undefined
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return setJobState(taskKey, {
      phase: 'failed',
      statusText: '生成未完成',
      error: msg
    })
  } finally {
    activeJobRunners.delete(taskKey)
  }
}

export async function confirmAndRunDreaminaJob(
  req: DreaminaConfirmRunRequest
): Promise<DreaminaJobState> {
  await ensureStoreLoaded()
  const job = persistedStore.jobs[req.taskKey]
  if (!job?.projectId || !job.nodeId) {
    throw new Error('未找到待确认的画布节点，请先重新准备并计价')
  }

  // If submitId already exists (e.g. timeout resume), NEVER create a new submitId — just observe it!
  if (job.submitId) {
    void waitAndFinalizeDreaminaJob(req.taskKey)
    return persistedStore.jobs[req.taskKey]
  }

  const ceiling = Math.max(0, Math.ceil(req.approvedCeiling))
  let creditToken = ''

  if (ceiling > 0 || job.confirmationRequired) {
    const confirmRes = await runDreaminaCli<{
      creditConfirmationToken?: string
    }>(
      [
        'node',
        'confirm',
        '--project-id',
        job.projectId,
        '--node-id',
        job.nodeId,
        '--credit-ceiling',
        String(Math.max(1, ceiling))
      ],
      20_000
    )
    if (!confirmRes.ok || !confirmRes.data?.creditConfirmationToken) {
      throw new Error(friendlyCliError(confirmRes, '确认即梦积分上限失败'))
    }
    creditToken = confirmRes.data.creditConfirmationToken
  }

  // Freeze submitId BEFORE calling node run for strict idempotency
  const submitId = randomUUID()
  setJobState(req.taskKey, {
    submitId,
    phase: 'running',
    statusText: '正在提交即梦云端渲染任务…',
    error: undefined
  })

  const runArgs = [
    'node',
    'run',
    '--project-id',
    job.projectId,
    '--node-id',
    job.nodeId,
    '--submit-id',
    submitId
  ]
  if (creditToken) {
    runArgs.push('--credit-token', creditToken)
  }

  const runRes = await runDreaminaCli<{
    items?: Array<{
      nodeId: string
      submitId: string
      state: string
      error?: { message?: string; validation?: { detail?: string } }
    }>
  }>(runArgs, 35_000)

  if (!runRes.ok) {
    const errMsg = friendlyCliError(runRes, '提交即梦生成任务失败')
    // Clear submitId ONLY if CLI rejected locally before submission; keep if uncertain
    const clearSubmit = runRes.exitCode === 2 || runRes.error?.code?.startsWith('cli.invalid')
    return setJobState(req.taskKey, {
      submitId: clearSubmit ? undefined : submitId,
      phase: 'failed',
      statusText: '提交失败',
      error: errMsg
    })
  }

  const firstItem = runRes.data?.items?.[0]
  if (firstItem?.error) {
    return setJobState(req.taskKey, {
      submitId: undefined,
      phase: 'failed',
      statusText: '参数被拒绝',
      error: firstItem.error.validation?.detail || firstItem.error.message || '即梦拒绝了该生成请求'
    })
  }

  // Poll operation wait asynchronously in the main process so UI never freezes!
  void waitAndFinalizeDreaminaJob(req.taskKey)
  return persistedStore.jobs[req.taskKey]
}

export function registerDreaminaHandlers(): void {
  ipcMain.handle('dreamina:get-state', async (): Promise<DreaminaSyncSnapshot> => {
    await ensureStoreLoaded()
    await refreshDreaminaAuthStatus()
    return getSnapshot()
  })

  ipcMain.handle('dreamina:login', async (): Promise<DreaminaAuthStatus> => {
    return startDreaminaLogin()
  })

  ipcMain.handle('dreamina:refresh-catalog', async (): Promise<DreaminaCatalog | null> => {
    await refreshDreaminaAuthStatus()
    return refreshDreaminaCatalog()
  })

  ipcMain.handle('dreamina:prepare-job', async (_, req: DreaminaPrepareRequest): Promise<DreaminaJobState> => {
    return prepareAndQuoteDreaminaJob(req)
  })

  ipcMain.handle('dreamina:confirm-run', async (_, req: DreaminaConfirmRunRequest): Promise<DreaminaJobState> => {
    return confirmAndRunDreaminaJob(req)
  })

  ipcMain.handle('dreamina:resume-wait', async (_, taskKey: string): Promise<DreaminaJobState> => {
    await ensureStoreLoaded()
    void waitAndFinalizeDreaminaJob(taskKey)
    return persistedStore.jobs[taskKey]
  })

  ipcMain.handle('dreamina:open-canvas', async (_, url: string): Promise<void> => {
    if (url && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url)
    }
  })
}
