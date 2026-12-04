import http from 'node:http'
import { createReadStream, createWriteStream, existsSync, statSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import sharp from 'sharp'
import { createServer as createViteServer } from 'vite'
import react from '@vitejs/plugin-react'

const PORT = Number(process.env.SIM_PORT || 18380)
const ROOT_DIR = resolve(import.meta.dirname, '..')
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const SAMPLE_VIDEO_PATH =
  'E:\\project_p\\设计\\GOV135_原版风格5版\\01_预览成片(含接实录)\\V01_烈焰猩红_ULTRA_SPEED_MAX_ASPD_preview.mp4'

let apiKey = (process.env.PORING_CHAT_API_KEY || process.env.PORING_IMAGE_API_KEY || '').trim()
let settings = {
  baseUrl: 'https://aigc-newapi.gastudio.cn/v1',
  defaultModelSlot: 'neon',
  neonModelId: 'gemini-4-neon',
  carbonModelId: 'gemini-4-carbon',
  reuseVariantsKey: true,
  characterRefDir: '\\\\nas-publish.gastudio.cn\\发行运营中心\\RO-GO\\03_UA素材\\07_角色模板',
  playbookDir: '\\\\nas-publish.gastudio.cn\\发行运营中心\\RO-GO\\03_UA素材\\08_爆款经验库',
  userLabel: '',
  weeklyLimitUsd: 20,
  videoExtractFps: 3,
  weeklyRequestLimit: 200,
  temperature: 0.75,
  videoFrameCount: 8,
  promptModules: {},
  projectPrompts: {}
}

let sessions = []
let weekRequests = 0
let cachedQuota = null
const sseClients = new Set()
const abortMap = new Map()
const thumbCache = new Map()

function currentWeekMonday() {
  const d = new Date()
  const day = d.getDay()
  const diff = day === 0 ? -6 : 1 - day
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate() + diff)
  return `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}-${String(m.getDate()).padStart(2, '0')}`
}

async function refreshQuota() {
  const wk = currentWeekMonday()
  const weeklyLimitUsd = Number(settings.weeklyLimitUsd || 20)
  const base = {
    hasKey: Boolean(apiKey),
    keySource: apiKey ? 'dedicated' : 'none',
    remoteSupported: false,
    weekKey: wk,
    weekUsedUsd: 0,
    weeklyLimitUsd,
    weekRemainingUsd: weeklyLimitUsd,
    weekExceeded: false,
    weekRequests,
    weekTokens: 0,
    weeklyRequestLimit: 200,
    weekRemaining: Math.max(0, 200 - weekRequests),
    todayRequests: weekRequests,
    todayTokens: 0,
    totalRequests: weekRequests,
    totalTokens: 0
  }
  if (!apiKey) {
    cachedQuota = base
    return base
  }
  try {
    const headers = { Authorization: `Bearer ${apiKey}` }
    const now = new Date()
    const tmr = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    const endDate = `${tmr.getFullYear()}-${String(tmr.getMonth() + 1).padStart(2, '0')}-${String(tmr.getDate()).padStart(2, '0')}`
    const yearStart = `${now.getFullYear()}-01-01`
    const [subRes, wRes, yRes] = await Promise.all([
      fetch(`${settings.baseUrl}/dashboard/billing/subscription`, { headers, signal: AbortSignal.timeout(5000) }),
      fetch(`${settings.baseUrl}/dashboard/billing/usage?start_date=${wk}&end_date=${endDate}`, { headers, signal: AbortSignal.timeout(5000) }),
      fetch(`${settings.baseUrl}/dashboard/billing/usage?start_date=${yearStart}&end_date=${endDate}`, { headers, signal: AbortSignal.timeout(5000) })
    ])
    if (subRes.ok) {
      const sub = await subRes.json()
      const hardLimitUsd = sub.hard_limit_usd ?? sub.system_hard_limit_usd
      const wData = wRes.ok ? await wRes.json() : {}
      const yData = yRes.ok ? await yRes.json() : {}
      const weekUsedUsd = typeof wData.total_usage === 'number' ? Number((wData.total_usage / 100).toFixed(2)) : 0
      const usedUsd = typeof yData.total_usage === 'number' ? Number((yData.total_usage / 100).toFixed(2)) : undefined
      const remainingUsd = typeof hardLimitUsd === 'number' && typeof usedUsd === 'number' ? Math.max(0, Number((hardLimitUsd - usedUsd).toFixed(2))) : undefined
      const weekRemainingUsd = Math.max(0, Number((weeklyLimitUsd - weekUsedUsd).toFixed(2)))
      cachedQuota = {
        ...base,
        remoteSupported: true,
        hardLimitUsd,
        usedUsd,
        remainingUsd,
        weekUsedUsd,
        weeklyLimitUsd,
        weekRemainingUsd,
        weekExceeded: weekUsedUsd >= weeklyLimitUsd
      }
      return cachedQuota
    }
  } catch {
    // ignore
  }
  cachedQuota = base
  return base
}

await refreshQuota()

function broadcast() {
  const payload = `data: ${JSON.stringify({ sessions, quota: cachedQuota })}\n\n`
  for (const res of sseClients) {
    res.write(payload)
  }
}

async function buildApiMessageContent(msg) {
  const textWithQuote = msg.quote
    ? `> 引用内容：\n> ${msg.quote.split('\n').join('\n> ')}\n\n${msg.content}`
    : msg.content
  if (!msg.attachments || !msg.attachments.length) return textWithQuote

  const parts = []
  const extra = []
  for (const att of msg.attachments) {
    if (att.kind === 'text' && att.textContent) {
      extra.push(`[附带文本: ${att.name}]\n\`\`\`\n${att.textContent.slice(0, 60000)}\n\`\`\``)
    } else if (att.kind === 'video') {
      const hasDiskVideo = att.path && !att.path.startsWith('blob:') && existsSync(att.path) && statSync(att.path).size <= 18 * 1024 * 1024
      extra.push(
        [
          `[附带视频信息: ${att.name}]`,
          `- 时长: ${att.durationSec ? `${att.durationSec.toFixed(1)}秒` : '未知'}`,
          `- 分辨率: ${att.width && att.height ? `${att.width}×${att.height}` : '未知'}`,
          att.contactSheets?.length
            ? `- 已按 ${att.extractFps || 3}fps（共 ${att.extractedFrameCount || att.contactSheets.length * 6} 帧）提取高清时间轴宫格图（每格左上角印有精确秒数水印）${
                att.videoDataUrl || hasDiskVideo ? '，并同步附带完整原声音轨视频流' : ''
              }，请结合音轨人声与每帧画面细节精准拆解。`
            : att.videoDataUrl || hasDiskVideo
              ? '- 已直接附带完整原生视频与音轨流，请同时听取人声口播/对白并观察全部镜头切换与屏幕花字。'
              : ''
        ]
          .filter(Boolean)
          .join('\n')
      )
    }
  }
  const combined = [...extra, textWithQuote].filter(Boolean).join('\n\n')
  if (combined) parts.push({ type: 'text', text: combined })

  for (const att of msg.attachments) {
    if (att.kind === 'image' && att.dataUrl) {
      if (att.characterTag) {
        parts.push({
          type: 'text',
          text: `[下方图像为选定角色参考图：@${att.characterTag}${
            att.replaceTarget ? `，用于在脚本中替换/饰演：${att.replaceTarget}` : ''
          }（脚本开头用 @${att.characterTag} 声明，正文时间轴内严禁重复描写其五官与固定服饰）]`
        })
      }
      parts.push({ type: 'image_url', image_url: { url: att.dataUrl } })
    } else if (att.kind === 'video') {
      if (att.videoDataUrl) {
        parts.push({ type: 'image_url', image_url: { url: att.videoDataUrl } })
      } else if (att.path && !att.path.startsWith('blob:') && existsSync(att.path) && statSync(att.path).size <= 18 * 1024 * 1024) {
        const vBuf = await readFile(att.path)
        parts.push({ type: 'image_url', image_url: { url: `data:video/mp4;base64,${vBuf.toString('base64')}` } })
      }
      if (att.contactSheets?.length) {
        for (const sheetUrl of att.contactSheets) {
          if (sheetUrl) parts.push({ type: 'image_url', image_url: { url: sheetUrl } })
        }
      } else if (!att.videoDataUrl && att.frames?.length) {
        for (const f of att.frames) {
          if (f.dataUrl) parts.push({ type: 'image_url', image_url: { url: f.dataUrl } })
        }
      }
    }
  }
  return parts.length ? parts : textWithQuote
}

async function runStream(sessionId, assistantMsgId, modelSlot, systemPrompt) {
  if (!apiKey) {
    sessions = sessions.map((s) =>
      s.id !== sessionId
        ? s
        : {
            ...s,
            runState: 'idle',
            messages: s.messages.map((m) =>
              m.id === assistantMsgId ? { ...m, status: 'error', error: '请先点击右上角「Key」填入 API Key' } : m
            )
          }
    )
    broadcast()
    return
  }

  abortMap.get(sessionId)?.abort()
  const controller = new AbortController()
  abortMap.set(sessionId, controller)

  const session = sessions.find((s) => s.id === sessionId)
  if (!session) return
  const idx = session.messages.findIndex((m) => m.id === assistantMsgId)
  const hist = session.messages
    .slice(0, idx)
    .filter((m) => m.status !== 'error' && !m.error && (m.content || m.attachments?.length))
    .slice(-16)

  const apiMessages = []
  if (systemPrompt?.trim()) {
    let addon = ''
    try {
      const pbFile =
        session.projectId === 'ro-go'
          ? 'RO-GO_爆款复盘库.md'
          : session.projectId === 'ror-apac'
            ? 'ROR_爆款复盘库.md'
            : session.projectId === 'ror-global'
              ? 'ROR欧美_爆款复盘库.md'
              : ''
      if (pbFile && settings.playbookDir) {
        const pbPath = join(settings.playbookDir, pbFile)
        if (existsSync(pbPath)) {
          const raw = (await readFile(pbPath, 'utf8')).trim().slice(0, 6000)
          if (raw) addon = `\n\n【最新每周高消耗爆款复盘库（优先参考其中验证卖点与高频画面）】\n${raw}`
        }
      }
    } catch {
      // ignore
    }
    apiMessages.push({ role: 'system', content: `${systemPrompt.trim()}${addon}` })
  }
  for (const m of hist) {
    apiMessages.push({ role: m.role, content: await buildApiMessageContent(m) })
  }

  const model = modelSlot === 'carbon' ? settings.carbonModelId : settings.neonModelId
  const startedAt = Date.now()
  let firstContentAt = 0

  try {
    const response = await fetch(`${settings.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        messages: apiMessages,
        temperature: settings.temperature,
        stream: true,
        stream_options: { include_usage: true }
      })
    })

    if (!response.ok || !response.body) {
      const errTxt = await response.text().catch(() => '')
      sessions = sessions.map((s) =>
        s.id !== sessionId
          ? s
          : {
              ...s,
              runState: 'idle',
              messages: s.messages.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, status: 'error', error: `HTTP ${response.status}: ${errTxt.slice(0, 180)}` }
                  : m
              )
            }
      )
      broadcast()
      return
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let buf = ''
    let lastEmit = 0

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      const lines = buf.split(/\r?\n/)
      buf = lines.pop() ?? ''

      for (const line of lines) {
        const t = line.trim()
        if (!t.startsWith('data:')) continue
        const dataStr = t.slice(5).trim()
        if (dataStr === '[DONE]') continue
        try {
          const parsed = JSON.parse(dataStr)
          const d = parsed.choices?.[0]?.delta
          const rDelta = d?.reasoning_content || d?.thought || ''
          const cDelta = d?.content || ''
          if (rDelta) {
            sessions = sessions.map((s) =>
              s.id !== sessionId
                ? s
                : {
                    ...s,
                    runState: 'thinking',
                    messages: s.messages.map((m) =>
                      m.id === assistantMsgId
                        ? {
                            ...m,
                            status: 'thinking',
                            reasoning: (m.reasoning || '') + rDelta,
                            thinkingMs: Date.now() - startedAt
                          }
                        : m
                    )
                  }
            )
          }
          if (cDelta) {
            if (!firstContentAt) firstContentAt = Date.now()
            sessions = sessions.map((s) =>
              s.id !== sessionId
                ? s
                : {
                    ...s,
                    runState: 'streaming',
                    messages: s.messages.map((m) =>
                      m.id === assistantMsgId
                        ? {
                            ...m,
                            status: 'streaming',
                            content: m.content + cDelta,
                            thinkingMs: m.thinkingMs ?? firstContentAt - startedAt,
                            elapsedMs: Date.now() - startedAt
                          }
                        : m
                    )
                  }
            )
          }
          if (Date.now() - lastEmit > 45) {
            lastEmit = Date.now()
            broadcast()
          }
        } catch {
          // ignore
        }
      }
    }

    weekRequests += 1
    await refreshQuota()
    sessions = sessions.map((s) => {
      if (s.id !== sessionId) return s
      const target = s.messages.find((m) => m.id === assistantMsgId)
      const tm = target?.content ? /<<<TITLE\s*[:：]?\s*([^\n>]{2,28}?)\s*(?:TITLE>>>|>>>)/u.exec(target.content) : null
      const d = new Date(s.createdAt)
      const mmdd = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      const nextTitle = !s.customTitle && tm?.[1] ? `${mmdd} · ${tm[1].trim().slice(0, 15)}` : s.title
      return {
        ...s,
        title: nextTitle,
        runState: 'idle',
        messages: s.messages.map((m) =>
          m.id === assistantMsgId
            ? { ...m, status: 'done', elapsedMs: Date.now() - startedAt }
            : m
        )
      }
    })
    broadcast()
  } catch (err) {
    sessions = sessions.map((s) =>
      s.id !== sessionId
        ? s
        : {
            ...s,
            runState: 'idle',
            messages: s.messages.map((m) =>
              m.id === assistantMsgId
                ? controller.signal.aborted
                  ? { ...m, status: 'stopped' }
                  : { ...m, status: 'error', error: String(err) }
                : m
            )
          }
    )
    broadcast()
  }
}

const FOLDER_SEGMENT_PRIORITY = { 真人: 1, 角色: 2, 像素: 3, 游戏资源: 4, MVP: 5, 宠物: 6, 怪物: 7 }
function compareSeg(a, b) {
  const pa = FOLDER_SEGMENT_PRIORITY[a] ?? 99
  const pb = FOLDER_SEGMENT_PRIORITY[b] ?? 99
  return pa !== pb ? pa - pb : a.localeCompare(b, 'zh-CN', { numeric: true })
}
function comparePaths(a, b) {
  const pa = a.split('/').filter(Boolean)
  const pb = b.split('/').filter(Boolean)
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const c = compareSeg(pa[i], pb[i])
    if (c !== 0) return c
  }
  return pa.length - pb.length
}

async function collectChars(currentDir, relSlash, depth, foldersOut, out) {
  if (depth > 6 || out.length >= 3000) return
  const entries = await readdir(currentDir, { withFileTypes: true }).catch(() => [])
  entries.sort((a, b) => compareSeg(a.name, b.name))
  for (const e of entries) {
    if (e.name.startsWith('.')) continue
    const lower = e.name.toLowerCase()
    if (lower === 'thumbs.db' || lower === 'desktop.ini') continue
    const full = join(currentDir, e.name)
    if (e.isDirectory()) {
      const nextRel = relSlash ? `${relSlash}/${e.name}` : e.name
      foldersOut.add(nextRel)
      await collectChars(full, nextRel, depth + 1, foldersOut, out)
    } else if (e.isFile() && IMAGE_EXTS.has(extname(e.name).toLowerCase())) {
      out.push({ filePath: full, folderPath: relSlash })
    }
  }
}

async function readBodyJson(req) {
  const chunks = []
  for await (const c of req) chunks.push(c)
  if (!chunks.length) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

const vite = await createViteServer({
  root: resolve(ROOT_DIR, 'src/renderer'),
  plugins: [react()],
  server: { middlewareMode: true }
})

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`)

  if (url.pathname === '/api/sim/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    })
    res.write(`data: ${JSON.stringify({ sessions, quota: cachedQuota })}\n\n`)
    sseClients.add(res)
    req.on('close', () => sseClients.delete(res))
    return
  }

  if (url.pathname === '/api/sim/upload-temp' && req.method === 'POST') {
    const rawName = url.searchParams.get('name') || 'clip.mp4'
    const ext = extname(rawName) || '.mp4'
    const dest = join(tmpdir(), `poring-sim-${randomUUID()}${ext}`)
    await pipeline(req, createWriteStream(dest))
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify({ path: dest }))
    return
  }

  if (url.pathname === '/api/sim/media') {
    const filePath = url.searchParams.get('path') || ''
    if (!filePath || !existsSync(filePath)) {
      res.writeHead(404).end()
      return
    }
    const st = statSync(filePath)
    const ext = extname(filePath).toLowerCase()
    const mime = ext === '.webm' ? 'video/webm' : ext === '.mov' ? 'video/quicktime' : 'video/mp4'
    const range = req.headers.range
    if (range) {
      const m = /bytes=(\d+)-(\d*)/.exec(range)
      const start = m ? Number(m[1]) : 0
      const end = m && m[2] ? Number(m[2]) : st.size - 1
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${st.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': mime
      })
      createReadStream(filePath, { start, end }).pipe(res)
    } else {
      res.writeHead(200, { 'Content-Length': st.size, 'Content-Type': mime, 'Accept-Ranges': 'bytes' })
      createReadStream(filePath).pipe(res)
    }
    return
  }

  if (url.pathname.startsWith('/api/sim/')) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    if (url.pathname === '/api/sim/settings') {
      if (req.method === 'POST') {
        const patch = await readBodyJson(req)
        settings = { ...settings, ...patch }
        await refreshQuota()
        broadcast()
      }
      res.end(JSON.stringify(settings))
      return
    }
    if (url.pathname === '/api/sim/key') {
      const { key } = await readBodyJson(req)
      const trimmed = (key || '').trim()
      if (trimmed.startsWith('{')) {
        const p = JSON.parse(trimmed)
        if (p.key) apiKey = p.key.trim()
        if (p.url) settings.baseUrl = p.url.replace(/\/+$/, '') + '/v1'
      } else {
        apiKey = trimmed
      }
      await refreshQuota()
      broadcast()
      res.end(JSON.stringify({ ok: true }))
      return
    }
    if (url.pathname === '/api/sim/quota') {
      res.end(JSON.stringify(await refreshQuota()))
      return
    }
    if (url.pathname === '/api/sim/state') {
      res.end(JSON.stringify({ sessions, quota: cachedQuota || (await refreshQuota()) }))
      return
    }
    if (url.pathname === '/api/sim/reset') {
      sessions = []
      broadcast()
      res.end(JSON.stringify({ ok: true }))
      return
    }
    if (url.pathname === '/api/sim/sample-video') {
      if (existsSync(SAMPLE_VIDEO_PATH)) {
        const st = statSync(SAMPLE_VIDEO_PATH)
        res.end(
          JSON.stringify({
            attachment: {
              id: randomUUID(),
              kind: 'video',
              name: basename(SAMPLE_VIDEO_PATH),
              path: SAMPLE_VIDEO_PATH,
              sizeBytes: st.size
            }
          })
        )
      } else {
        res.end(JSON.stringify({}))
      }
      return
    }
    if (url.pathname === '/api/sim/characters' || url.pathname === '/api/sim/character-library') {
      const foldersSet = new Set()
      const list = []
      await collectChars(settings.characterRefDir, '', 0, foldersSet, list)
      const assets = new Array(list.length).fill(null)
      let cursor = 0
      const worker = async () => {
        while (true) {
          const idx = cursor++
          if (idx >= list.length) break
          const item = list[idx]
          try {
            const info = await stat(item.filePath)
            let thumb = thumbCache.get(item.filePath)?.mtimeMs === info.mtimeMs ? thumbCache.get(item.filePath).url : ''
            if (!thumb) {
              const b = await sharp(item.filePath).rotate().resize({ width: 240, height: 240, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer()
              thumb = `data:image/webp;base64,${b.toString('base64')}`
              thumbCache.set(item.filePath, { mtimeMs: info.mtimeMs, url: thumb })
            }
            const category = item.folderPath ? item.folderPath.split('/').join(' / ') : '根目录'
            assets[idx] = {
              path: item.filePath,
              name: basename(item.filePath, extname(item.filePath)),
              folderPath: item.folderPath,
              category,
              thumbDataUrl: thumb
            }
          } catch {
            assets[idx] = null
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(8, list.length || 1) }, () => worker()))
      const cleanAssets = assets.filter(Boolean).sort((a, b) => comparePaths(a.folderPath || '', b.folderPath || '') || a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
      if (url.pathname === '/api/sim/character-library') {
        res.end(JSON.stringify({ rootDir: settings.characterRefDir, folders: Array.from(foldersSet).sort(comparePaths), assets: cleanAssets }))
      } else {
        res.end(JSON.stringify(cleanAssets))
      }
      return
    }
    if (url.pathname === '/api/sim/inspect') {
      const { paths } = await readBodyJson(req)
      const out = []
      for (const p of paths || []) {
        try {
          const info = await stat(p)
          const ext = extname(p).toLowerCase()
          if (IMAGE_EXTS.has(ext)) {
            const b = await sharp(p).rotate().resize({ width: 1500, height: 1500, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 84 }).toBuffer()
            out.push({ id: randomUUID(), kind: 'image', name: basename(p), path: p, sizeBytes: info.size, dataUrl: `data:image/jpeg;base64,${b.toString('base64')}` })
          }
        } catch {
          // ignore
        }
      }
      res.end(JSON.stringify(out))
      return
    }
    if (url.pathname === '/api/sim/send-turn') {
      const payload = await readBodyJson(req)
      const now = Date.now()
      const modelName = payload.modelSlot === 'carbon' ? 'Carbon' : 'Neon'
      if (payload.regenerateMessageId && payload.sessionId) {
        const ex = sessions.find((s) => s.id === payload.sessionId)
        if (ex) {
          const idx = ex.messages.findIndex((m) => m.id === payload.regenerateMessageId)
          const base = idx > 0 ? ex.messages.slice(0, idx) : ex.messages
          const aId = `a-${now}`
          sessions = sessions.map((s) =>
            s.id !== ex.id
              ? s
              : {
                  ...s,
                  runState: 'thinking',
                  runStartedAt: now,
                  messages: [...base, { id: aId, role: 'assistant', content: '', createdAt: now, model: modelName, status: 'thinking' }]
                }
          )
          broadcast()
          void runStream(ex.id, aId, payload.modelSlot, payload.systemPrompt)
          res.end(JSON.stringify({ sessionId: ex.id }))
          return
        }
      }

      const uMsg = {
        id: `u-${now}`,
        role: 'user',
        content: payload.content,
        quote: payload.quote,
        attachments: payload.attachments,
        createdAt: now,
        status: 'done'
      }
      const aId = `a-${now + 1}`
      const aMsg = { id: aId, role: 'assistant', content: '', createdAt: now + 1, model: modelName, status: 'thinking' }
      let sid = payload.sessionId
      if (sid && sessions.some((s) => s.id === sid)) {
        sessions = sessions.map((s) =>
          s.id !== sid
            ? s
            : { ...s, projectId: payload.projectId, modelSlot: payload.modelSlot, runState: 'thinking', runStartedAt: now, messages: [...s.messages, uMsg, aMsg] }
        )
      } else {
        sid = `s-${now}`
        const dNow = new Date(now)
        const mmdd = `${String(dNow.getMonth() + 1).padStart(2, '0')}-${String(dNow.getDate()).padStart(2, '0')}`
        const att0 = payload.attachments?.[0]
        const initTopic = att0
          ? att0.name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_-]+/g, ' ').slice(0, 15)
          : (payload.content || '').replace(/\s+/g, ' ').slice(0, 14) || '创意对话'
        sessions = [
          {
            id: sid,
            title: `${mmdd} · ${initTopic}`,
            projectId: payload.projectId || 'ro-go',
            skillId: 'unified',
            modelSlot: payload.modelSlot || 'neon',
            runState: 'thinking',
            runStartedAt: now,
            messages: [uMsg, aMsg],
            createdAt: now,
            updatedAt: now
          },
          ...sessions
        ]
      }
      broadcast()
      void runStream(sid, aId, payload.modelSlot, payload.systemPrompt)
      res.end(JSON.stringify({ sessionId: sid }))
      return
    }
    if (url.pathname === '/api/sim/abort') {
      const { sessionId } = await readBodyJson(req)
      abortMap.get(sessionId)?.abort()
      res.end(JSON.stringify({ ok: true }))
      return
    }
    if (url.pathname === '/api/sim/delete') {
      const { sessionId } = await readBodyJson(req)
      abortMap.get(sessionId)?.abort()
      sessions = sessions.filter((s) => s.id !== sessionId)
      broadcast()
      res.end(JSON.stringify({ ok: true }))
      return
    }
    if (url.pathname === '/api/sim/patch') {
      const { sessionId, patch } = await readBodyJson(req)
      sessions = sessions.map((s) => (s.id === sessionId ? { ...s, ...patch } : s))
      broadcast()
      res.end(JSON.stringify({ ok: true }))
      return
    }
  }

  vite.middlewares(req, res, async () => {
    try {
      const rawHtml = await readFile(resolve(ROOT_DIR, 'src/renderer/index.html'), 'utf8')
      const transformed = await vite.transformIndexHtml(url.pathname, rawHtml)
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(transformed)
    } catch (e) {
      res.writeHead(500).end(String(e))
    }
  })
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Poring Agent Simulator ready at http://127.0.0.1:${PORT}`)
})
