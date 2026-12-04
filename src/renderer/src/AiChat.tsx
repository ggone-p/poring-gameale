import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent
} from 'react'
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  Film,
  FolderOpen,
  Globe,
  ImagePlus,
  Loader2,
  Maximize2,
  MessageSquarePlus,
  Paperclip,
  Play,
  Quote,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Square,
  Trash2,
  UserRound,
  WandSparkles,
  X
} from 'lucide-react'
import {
  BUILTIN_AI_CHAT_PROJECTS,
  DEFAULT_AI_CHAT_SETTINGS,
  MODEL_SLOT_META,
  QUICK_STARTER_PROMPTS,
  assembleAgentSystemPrompt,
  deriveSmartSessionTitle,
  extractSpokenDialogueFromVoicePrompt,
  formatCapCutShortSubtitles,
  formatSessionDatePrefix,
  isBoilerplateSessionTitle,
  type AiCharacterAsset,
  type AiChatAttachment,
  type AiChatMessage,
  type AiChatModelSlot,
  type AiChatQuotaInfo,
  type AiChatSession,
  type AiChatSettings,
  type QuickPromptStarter
} from '../../shared/aiChat'
import type { DreaminaRefInput, DreaminaSyncSnapshot } from '../../shared/dreamina'
import { DreaminaCardStudio, detectDreaminaCardKind } from './DreaminaCardStudio'
import './aiChat.css'

const api = (): Window['assetUploader'] => window.assetUploader

interface ParsedHookItem {
  label: string
  kind: 'pick_image' | 'send'
  prompt: string
}

const PRESET_ROLE_TARGETS = [
  '原图C位主视觉角色',
  '原图副视觉 / 看板娘',
  '出镜口播主播',
  '主角 / 新手玩家',
  '反派 / 挑衅恶霸',
  '满级大佬 / 救援队友',
  'BOSS / 怪物对手',
  '随行宠物 / 召唤物',
  '街头提问主持人',
  '受访玩家 / 路人'
]

function splitContentAndHooks(raw: string): {
  cleanContent: string
  roles: string[]
  hooks: ParsedHookItem[]
} {
  // Strip <<<TITLE:...>>> (including incomplete streaming <<<TITLE)
  let working = raw
    .replace(/<<<TITLE\s*[:：]?[^\n>]*?(?:TITLE>>>|>>>)/gu, '')
    .replace(/<<<TITLE[^\n]*$/gu, '')
    .trim()
  const roles: string[] = []

  // Strip and extract <<<ROLES ... ROLES>>> (including incomplete streaming blocks)
  const rolesOpen = working.indexOf('<<<ROLES')
  if (rolesOpen !== -1) {
    const afterRoles = working.slice(rolesOpen + '<<<ROLES'.length)
    const rolesClose = afterRoles.indexOf('ROLES>>>')
    if (rolesClose === -1) {
      working = working.slice(0, rolesOpen).trimEnd()
    } else {
      const roleBlock = afterRoles.slice(0, rolesClose).trim()
      for (const line of roleBlock.split(/\r?\n/)) {
        const cleaned = line.replace(/^[-*\d.)\s]+/, '').trim()
        if (cleaned && cleaned.length <= 36 && !roles.includes(cleaned)) {
          roles.push(cleaned)
        }
      }
      working = (
        working.slice(0, rolesOpen).trimEnd() +
        '\n' +
        afterRoles.slice(rolesClose + 'ROLES>>>'.length).trimStart()
      ).trim()
    }
  }

  const openIdx = working.indexOf('<<<HOOKS')
  if (openIdx === -1) {
    // Hide dangling partial tag like `<<<` at end while streaming
    const cleanTail = working.replace(/<<<[A-Z]*$/g, '').trimEnd()
    return { cleanContent: cleanTail, roles, hooks: [] }
  }

  const cleanContent = working.slice(0, openIdx).trimEnd()
  const afterOpen = working.slice(openIdx + '<<<HOOKS'.length)
  const closeIdx = afterOpen.indexOf('HOOKS>>>')
  if (closeIdx === -1) {
    return { cleanContent, roles, hooks: [] }
  }

  const block = afterOpen.slice(0, closeIdx).trim()
  const hooks: ParsedHookItem[] = []
  for (const line of block.split(/\r?\n/)) {
    const trimmed = line.replace(/^[-*\d.)\s]+/, '').trim()
    if (!trimmed) continue
    const pipeIdx = trimmed.indexOf('|')
    if (pipeIdx === -1) {
      hooks.push({ label: trimmed, kind: 'send', prompt: trimmed })
      continue
    }
    const label = trimmed.slice(0, pipeIdx).trim()
    const action = trimmed.slice(pipeIdx + 1).trim()
    if (!label) continue
    if (action.startsWith('pick_image:')) {
      hooks.push({
        label,
        kind: 'pick_image',
        prompt: action.slice('pick_image:'.length).trim() || label
      })
    } else if (action.startsWith('send:')) {
      hooks.push({
        label,
        kind: 'send',
        prompt: action.slice('send:'.length).trim() || label
      })
    } else {
      hooks.push({ label, kind: 'send', prompt: action || label })
    }
  }
  return { cleanContent, roles, hooks }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec)) return ''
  const m = Math.floor(sec / 60)
  const s = Math.round(sec % 60)
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${sec.toFixed(1)}s`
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

function StarterIcon({ kind }: { kind: QuickPromptStarter['icon'] }): JSX.Element {
  if (kind === 'video') return <Film size={14} style={{ color: '#2563eb' }} />
  if (kind === 'user') return <UserRound size={14} style={{ color: '#7c3aed' }} />
  if (kind === 'globe') return <Globe size={14} style={{ color: '#059669' }} />
  return <WandSparkles size={14} style={{ color: '#d97706' }} />
}

async function extractVideoInfoAndFrames(
  att: AiChatAttachment,
  fpsSetting: number,
  directBlobUrl?: string,
  onProgress?: (done: number, total: number) => void
): Promise<AiChatAttachment> {
  if (att.kind !== 'video' || (!att.path && !directBlobUrl)) return att
  if (att.contactSheets && att.contactSheets.length > 0 && att.durationSec) return att

  try {
    const url = directBlobUrl || (await api().mediaUrlForFile(att.path!))
    return await new Promise<AiChatAttachment>((resolve) => {
      const video = document.createElement('video')
      video.crossOrigin = 'anonymous'
      video.muted = true
      video.playsInline = true
      video.preload = 'auto'
      video.src = url

      let settled = false
      const finish = (result: AiChatAttachment): void => {
        if (settled) return
        settled = true
        video.pause()
        video.removeAttribute('src')
        video.load()
        resolve(result)
      }

      const overallTimeout = window.setTimeout(() => finish(att), 45_000)

      video.onerror = () => {
        window.clearTimeout(overallTimeout)
        finish(att)
      }

      video.onloadeddata = async () => {
        try {
          const duration = Number.isFinite(video.duration) ? video.duration : 0
          const width = video.videoWidth || 0
          const height = video.videoHeight || 0
          const aspectRatio = guessAspectRatio(width, height)
          const targetFps = Math.max(1, Math.min(8, fpsSetting || 3))

          const previewFrames: Array<{ timestampSec: number; dataUrl: string }> = []
          const contactSheets: string[] = []
          let totalSampled = 0

          if (duration > 0 && width > 0 && height > 0) {
            // Sample at exact targetFps (default 3fps = 1s/3帧), safety-capped at 240 frames
            const idealTotal = Math.max(1, Math.ceil(duration * targetFps))
            totalSampled = Math.min(240, idealTotal)
            const stepSec = idealTotal <= 240 ? 1 / targetFps : duration / totalSampled

            // Grid layout: 3x2 (6 frames = 2s, 1 exact second per row) when 3fps, else 2x2
            const sheetCols = targetFps === 3 ? 3 : 2
            const sheetRows = 2
            const cellsPerSheet = sheetCols * sheetRows

            const cellScale = Math.min(1, (sheetCols === 3 ? 320 : 380) / Math.max(width, height))
            const cellW = Math.max(2, Math.round(width * cellScale))
            const cellH = Math.max(2, Math.round(height * cellScale))

            const sheetCanvas = document.createElement('canvas')
            sheetCanvas.width = cellW * sheetCols
            sheetCanvas.height = cellH * sheetRows
            const sheetCtx = sheetCanvas.getContext('2d')

            // Small UI preview thumbnail canvas
            const thumbScale = Math.min(1, 200 / Math.max(width, height))
            const thumbW = Math.max(2, Math.round(width * thumbScale))
            const thumbH = Math.max(2, Math.round(height * thumbScale))
            const thumbCanvas = document.createElement('canvas')
            thumbCanvas.width = thumbW
            thumbCanvas.height = thumbH
            const thumbCtx = thumbCanvas.getContext('2d')

            // Keep ~32 evenly spaced thumbnails for UI seek strip so DOM stays light
            const uiStride = Math.max(1, Math.floor(totalSampled / 32))

            if (sheetCtx) {
              sheetCtx.fillStyle = '#09090b'
              sheetCtx.fillRect(0, 0, sheetCanvas.width, sheetCanvas.height)

              for (let i = 0; i < totalSampled; i++) {
                const rawTs = i * stepSec + 0.08
                const seekTime = Math.min(Math.max(0.08, duration - 0.05), rawTs)

                await Promise.race([
                  new Promise<void>((resSeek) => {
                    const onSeeked = (): void => {
                      video.removeEventListener('seeked', onSeeked)
                      resSeek()
                    }
                    video.addEventListener('seeked', onSeeked)
                    video.currentTime = seekTime
                  }),
                  new Promise<void>((resTimeout) => window.setTimeout(resTimeout, 1200))
                ])

                const slot = i % cellsPerSheet
                const ox = (slot % sheetCols) * cellW
                const oy = Math.floor(slot / sheetCols) * cellH
                sheetCtx.drawImage(video, ox, oy, cellW, cellH)

                // Burn crisp timestamp watermark onto top-left of cell
                const label = `${seekTime.toFixed(2)}s`
                sheetCtx.fillStyle = 'rgba(0, 0, 0, 0.72)'
                sheetCtx.fillRect(ox + 4, oy + 4, 54, 18)
                sheetCtx.fillStyle = '#facc15'
                sheetCtx.font = 'bold 11px ui-monospace, monospace'
                sheetCtx.fillText(label, ox + 8, oy + 16)

                if (thumbCtx && (i % uiStride === 0 || i === totalSampled - 1)) {
                  thumbCtx.drawImage(video, 0, 0, thumbW, thumbH)
                  previewFrames.push({
                    timestampSec: Number(seekTime.toFixed(2)),
                    dataUrl: thumbCanvas.toDataURL('image/webp', 0.72)
                  })
                }

                if (slot === cellsPerSheet - 1 || i === totalSampled - 1) {
                  contactSheets.push(sheetCanvas.toDataURL('image/jpeg', 0.8))
                  sheetCtx.fillStyle = '#09090b'
                  sheetCtx.fillRect(0, 0, sheetCanvas.width, sheetCanvas.height)
                }

                if (onProgress && (i % 3 === 0 || i === totalSampled - 1)) {
                  onProgress(i + 1, totalSampled)
                }
              }
            }
          }

          window.clearTimeout(overallTimeout)
          finish({
            ...att,
            width,
            height,
            durationSec: duration,
            aspectRatio,
            extractFps: targetFps,
            extractedFrameCount: totalSampled,
            frames: previewFrames,
            contactSheets
          })
        } catch {
          window.clearTimeout(overallTimeout)
          finish(att)
        }
      }
    })
  } catch {
    return att
  }
}

function renderInlineMarkdown(text: string): JSX.Element[] {
  const parts: JSX.Element[] = []
  const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*)/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  let key = 0

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(<span key={key++}>{text.slice(lastIndex, match.index)}</span>)
    }
    const token = match[0]
    if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(<code key={key++}>{token.slice(1, -1)}</code>)
    } else if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(<strong key={key++}>{token.slice(2, -2)}</strong>)
    }
    lastIndex = tokenRe.lastIndex
  }
  if (lastIndex < text.length) {
    parts.push(<span key={key++}>{text.slice(lastIndex)}</span>)
  }
  return parts
}

interface ParsedDirectionCard {
  num: number
  isBrainstorm: boolean
  title: string
  body: string
}

function cleanHeadingLabel(raw: string): string {
  return raw
    .replace(/^(?:[一二三四五六七八九十]+、|\d+[.、)]\s*|[①②③④⑤]\s*)/u, '')
    .replace(/^[📌💡🎬🎭🔥✨📋📐]+\s*/u, '')
    .replace(/\*\*/g, '')
    .trim()
}

function matchDirectionHeading(rawLine: string): {
  num: number
  isBrainstorm: boolean
  title: string
} | null {
  let s = rawLine.trim()
  if (!s) return null
  s = s.replace(/^#{1,6}\s+/, '')
  if (s.startsWith('**') && s.endsWith('**') && s.length > 4) {
    s = s.slice(2, -2).trim()
  }
  const m = /^(?:(🔥|✨|💡|🎯|🎬|🚀|⚡)\s*)?方向\s*([1-9])\s*[:：\-—·.\s]+(.+)$/u.exec(s)
  if (!m) return null
  const emoji = m[1] || ''
  const num = Number(m[2])
  let rawTitle = m[3].trim()
  const isBrainstorm =
    emoji === '✨' || /AI\s*自由|自由脑洞|自由发挥|脑洞/i.test(rawTitle)
  rawTitle = rawTitle
    .replace(
      /`?\s*[\[【]\s*(?:🔥|✨|💡)?\s*(?:现有吸量卖点|AI\s*自由脑洞|AI\s*自由发挥|核心卖点|自由脑洞)[^\]】]*[\]】]\s*`?/giu,
      ''
    )
    .replace(/^[🔥✨💡🎯🎬🚀⚡]+\s*/u, '')
    .replace(/^\*\*|\*\*$/g, '')
    .trim()
  return { num, isBrainstorm, title: rawTitle || `创意方案 ${num}` }
}

interface CardDreaminaBridge {
  sessionId?: string
  sessionTitle?: string
  messageId?: string
  sessionRefs: DreaminaRefInput[]
  dreamina: DreaminaSyncSnapshot | null
  onPickMoreCharacters: () => void
}

function CopyableCodeCard({
  cardTitle,
  code,
  cardIndex = 0,
  dreaminaBridge
}: {
  cardTitle: string
  code: string
  cardIndex?: number
  dreaminaBridge?: CardDreaminaBridge
}): JSX.Element {
  const [copied, setCopied] = useState(false)
  const [shortSubMode, setShortSubMode] = useState(false)
  const [studioOpen, setStudioOpen] = useState(false)

  const trimmedCode = code.trim()
  const spokenForCount = useMemo(
    () => extractSpokenDialogueFromVoicePrompt(trimmedCode),
    [trimmedCode]
  )
  const englishWords = useMemo(
    () => (spokenForCount.match(/[A-Za-z0-9']+/g) || []).filter((w) => /[A-Za-z]/.test(w)).length,
    [spokenForCount]
  )

  const isMultiSectionCameraPrompt =
    /【画面设置】|【角色引用】|【声音要求】|明确切镜至/.test(trimmedCode)
  const isTwoPartVoicePrompt = /【声音与口播风格】/.test(trimmedCode)
  const lines = useMemo(() => (trimmedCode ? trimmedCode.split(/\r?\n/) : []), [trimmedCode])
  const isAlreadyShortSubs =
    lines.length >= 3 &&
    lines.every((l) => {
      const t = l.trim()
      if (!t) return true
      return t === t.toUpperCase() && !/[.,!?;:'"—-]/.test(t) && t.split(/\s+/).length <= 3
    })

  // Offer 1-click <=3-word ALL CAPS splitter on any English voiceover / copy card (including two-part Dreamina voice prompts)
  const canToggleShortSubs =
    !isMultiSectionCameraPrompt &&
    !isAlreadyShortSubs &&
    (englishWords >= 6 ||
      (/口播|复制稿|台词|对白|配音|即梦语音/.test(cardTitle) && englishWords >= 3))

  const dreaminaDefaultKind = useMemo(
    () => detectDreaminaCardKind(cardTitle, trimmedCode, isAlreadyShortSubs),
    [cardTitle, trimmedCode, isAlreadyShortSubs]
  )

  const taskKeyBase = `${dreaminaBridge?.sessionId || 'draft'}:${dreaminaBridge?.messageId || 'msg'}:${cardIndex}`
  const hasExistingDreaminaJob = useMemo(() => {
    const jobs = dreaminaBridge?.dreamina?.jobs
    if (!jobs) return false
    return Object.keys(jobs).some(
      (k) => k.startsWith(`${taskKeyBase}:`) && jobs[k]?.phase !== 'idle'
    )
  }, [dreaminaBridge?.dreamina?.jobs, taskKeyBase])

  const showDreaminaPanel = studioOpen || hasExistingDreaminaJob

  const shortSubText = useMemo(
    () => (canToggleShortSubs ? formatCapCutShortSubtitles(trimmedCode) : ''),
    [canToggleShortSubs, trimmedCode]
  )

  const activeText = shortSubMode && shortSubText ? shortSubText : code
  const shortSubLineCount = shortSubText ? shortSubText.split('\n').filter(Boolean).length : 0

  const metaLabel =
    shortSubMode || isAlreadyShortSubs
      ? `${(shortSubMode ? shortSubLineCount : lines.filter((l) => l.trim()).length)} 行 · ≤3词大写无标点`
      : (!isMultiSectionCameraPrompt && englishWords >= 10 && (lines.length <= 8 || isTwoPartVoicePrompt))
        ? `${englishWords} 词 · 约 ${Math.max(3, Math.round(englishWords / 2.6))}s`
        : lines.length > 1
          ? `${lines.length} 行`
          : ''

  function handleCopy(): void {
    void navigator.clipboard.writeText(activeText)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }

  const dreaminaTriggerLabel =
    dreaminaDefaultKind === 'video'
      ? '即梦拍视频'
      : dreaminaDefaultKind === 'image'
        ? '即梦生图'
        : dreaminaDefaultKind === 'tts'
          ? '即梦配音'
          : dreaminaDefaultKind === 'music'
            ? '即梦配乐'
            : ''

  return (
    <div className="ai-md-codeblock">
      <div className="ai-md-codehead">
        <div className="ai-md-codetitle">
          <FileText size={13} className="ai-md-codeicon" />
          <span>{shortSubMode ? `${cardTitle} · 短字幕版` : cardTitle}</span>
          {metaLabel && <em>{metaLabel}</em>}
        </div>
        <div className="ai-md-codeactions">
          {dreaminaDefaultKind && dreaminaBridge && (
            <button
              className={`ai-md-dreamina-btn ${showDreaminaPanel ? 'active' : ''}`}
              onClick={() => setStudioOpen((v) => !v)}
              title="直接调用本机即梦 CLI 选模型/音色、自动绑定角色图并生成"
              type="button"
            >
              <Sparkles size={11} />
              <span>{showDreaminaPanel ? '收起即梦面板' : dreaminaTriggerLabel}</span>
            </button>
          )}
          {canToggleShortSubs && (
            <button
              className={`ai-md-sub-btn ${shortSubMode ? 'active' : ''}`}
              onClick={() => setShortSubMode((v) => !v)}
              title="一键拆分为全大写、每行不超过3个单词、无标点的剪映短字幕"
              type="button"
            >
              <span>{shortSubMode ? '切回原稿' : 'AA 短字幕分行'}</span>
            </button>
          )}
          <button
            className={`ai-md-copy-btn ${copied ? 'copied' : ''}`}
            onClick={handleCopy}
            type="button"
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}
            <span>{copied ? (shortSubMode ? '已复制短字幕' : '已复制') : '复制'}</span>
          </button>
        </div>
      </div>
      <pre className={shortSubMode || isAlreadyShortSubs ? 'short-subs-mode' : ''}>{activeText}</pre>

      {dreaminaDefaultKind && dreaminaBridge && showDreaminaPanel && (
        <DreaminaCardStudio
          taskKey={taskKeyBase}
          sessionId={dreaminaBridge.sessionId}
          sessionTitle={dreaminaBridge.sessionTitle}
          cardTitle={cardTitle}
          code={trimmedCode}
          defaultKind={dreaminaDefaultKind}
          sessionRefs={dreaminaBridge.sessionRefs}
          dreamina={dreaminaBridge.dreamina}
          onPickMoreCharacters={dreaminaBridge.onPickMoreCharacters}
        />
      )}
    </div>
  )
}

function CollapsibleDrawer({
  title,
  meta,
  defaultOpen = false,
  subtle = false,
  children
}: {
  title: string
  meta?: string
  defaultOpen?: boolean
  subtle?: boolean
  children: React.ReactNode
}): JSX.Element {
  const [open, setOpen] = useState(defaultOpen)

  return (
    <div className={`ag-collapse-drawer ${open ? 'open' : ''} ${subtle ? 'subtle' : ''}`}>
      <button
        className="ag-collapse-head"
        onClick={() => setOpen((v) => !v)}
        type="button"
      >
        <div className="ag-collapse-head-left">
          <ChevronRight size={13} className="ag-collapse-chevron" />
          <span className="ag-collapse-title">{title}</span>
          {meta && <span className="ag-collapse-meta">{meta}</span>}
        </div>
        <span className="ag-collapse-hint">{open ? '收起' : '展开详情'}</span>
      </button>
      <div className="ag-collapse-grid">
        <div className="ag-collapse-inner">{children}</div>
      </div>
    </div>
  )
}

function DirectionsAccordion({
  items,
  sectionTitle,
  isDramaReply,
  isImageReply,
  onSelectDirection,
  onPickCharacterForDirection,
  onImageCopyOnlyForDirection
}: {
  items: ParsedDirectionCard[]
  sectionTitle?: string
  isDramaReply?: boolean
  isImageReply?: boolean
  onSelectDirection?: (dirNum: number, title: string, isDrama: boolean, isImage: boolean) => void
  onPickCharacterForDirection?: (dirNum: number, title: string) => void
  onImageCopyOnlyForDirection?: (dirNum: number, title: string) => void
}): JSX.Element {
  const [openMap, setOpenMap] = useState<Record<number, boolean>>({})

  const allExpanded = items.length > 0 && items.every((it) => Boolean(openMap[it.num]))

  function toggleRow(num: number): void {
    setOpenMap((prev) => ({ ...prev, [num]: !prev[num] }))
  }

  function toggleAll(): void {
    if (allExpanded) {
      setOpenMap({})
    } else {
      const next: Record<number, boolean> = {}
      for (const it of items) next[it.num] = true
      setOpenMap(next)
    }
  }

  const pickRoleFirst = Boolean(isDramaReply || isImageReply)

  return (
    <div className="ag-dir-panel">
      <div className="ag-dir-panel-head">
        <div className="ag-dir-panel-label">
          <strong>{sectionTitle || (isImageReply ? '改文案与角色替换方案' : '改编创意方案')}</strong>
          <span>点击任意方案展开细节</span>
        </div>
        <button className="ag-dir-expand-all" onClick={toggleAll} type="button">
          {allExpanded ? '全部收起' : '展开全部'}
        </button>
      </div>

      <div className="ag-dir-rows">
        {items.map((item, di) => {
          const isOpen = Boolean(openMap[item.num])
          const numStr = String(item.num).padStart(2, '0')
          return (
            <div
              className={`ag-dir-item ${isOpen ? 'open' : ''}`}
              key={`${item.num}-${di}`}
            >
              <div
                className="ag-dir-row"
                onClick={() => toggleRow(item.num)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    toggleRow(item.num)
                  }
                }}
              >
                <ChevronRight size={13} className="ag-dir-chevron" />
                <span className="ag-dir-idx">{numStr}</span>
                <span className="ag-dir-row-title">{renderInlineMarkdown(item.title)}</span>
                <span className={`ag-dir-dot-tag ${item.isBrainstorm ? 'idea' : 'core'}`}>
                  <i className={item.isBrainstorm ? 'dot-idea' : 'dot-core'} />
                  {item.isBrainstorm ? '脑洞' : '卖点'}
                </span>
                {onSelectDirection && !isOpen && (
                  <button
                    className="ag-dir-quick-btn"
                    onClick={(e) => {
                      e.stopPropagation()
                      onSelectDirection(
                        item.num,
                        item.title,
                        Boolean(isDramaReply),
                        Boolean(isImageReply)
                      )
                    }}
                    type="button"
                  >
                    <span>{pickRoleFirst ? '挑角色' : '选用'}</span>
                    <ArrowUpRight size={11} />
                  </button>
                )}
              </div>

              {item.body && (
                <div className="ag-dir-drawer-grid">
                  <div className="ag-dir-drawer-inner">
                    <div className="ag-dir-drawer-body">{renderInlineMarkdown(item.body)}</div>
                    {onSelectDirection && (
                      <div className="ag-dir-drawer-actions">
                        <button
                          className="ag-dir-primary-btn"
                          onClick={() =>
                            onSelectDirection(
                              item.num,
                              item.title,
                              Boolean(isDramaReply),
                              Boolean(isImageReply)
                            )
                          }
                          type="button"
                        >
                          {isImageReply ? (
                            <>
                              <ImagePlus size={12} />
                              <span>挑角色图集并生成改图提示词 + 文案</span>
                            </>
                          ) : isDramaReply ? (
                            <>
                              <ImagePlus size={12} />
                              <span>选角色参考图并出改编脚本</span>
                            </>
                          ) : (
                            <>
                              <span>以此方案生成改编文案</span>
                              <ArrowUpRight size={12} />
                            </>
                          )}
                        </button>
                        {isImageReply && onImageCopyOnlyForDirection ? (
                          <button
                            className="ag-dir-secondary-btn"
                            onClick={() => onImageCopyOnlyForDirection(item.num, item.title)}
                            type="button"
                          >
                            <FileText size={12} />
                            <span>仅生成改版文案与五语本地化</span>
                          </button>
                        ) : (
                          !isDramaReply &&
                          onPickCharacterForDirection && (
                            <button
                              className="ag-dir-secondary-btn"
                              onClick={() => onPickCharacterForDirection(item.num, item.title)}
                              type="button"
                            >
                              <UserRound size={12} />
                              <span>搭配真人角色图出即梦脚本</span>
                            </button>
                          )
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function MarkdownView({
  content,
  nested = false,
  isDramaReply,
  isImageReply,
  onSelectDirection,
  onPickCharacterForDirection,
  onImageCopyOnlyForDirection,
  dreaminaBridge
}: {
  content: string
  nested?: boolean
  isDramaReply?: boolean
  isImageReply?: boolean
  onSelectDirection?: (dirNum: number, title: string, isDrama: boolean, isImage: boolean) => void
  onPickCharacterForDirection?: (dirNum: number, title: string) => void
  onImageCopyOnlyForDirection?: (dirNum: number, title: string) => void
  dreaminaBridge?: CardDreaminaBridge
}): JSX.Element {
  const blocks = useMemo(() => {
    const lines = content.split(/\r?\n/)
    type BlockItem =
      | { type: 'code'; lang: string; code: string }
      | { type: 'table'; title?: string; headers: string[]; rows: string[][] }
      | { type: 'directions'; sectionTitle?: string; items: ParsedDirectionCard[] }
      | { type: 'collapse'; title: string; inner: string }
      | { type: 'heading'; level: number; text: string }
      | { type: 'list'; ordered: boolean; items: string[] }
      | { type: 'quote'; text: string }
      | { type: 'hr' }
      | { type: 'paragraph'; text: string }

    const out: BlockItem[] = []

    const absorbPrecedingHeading = (matchPattern?: RegExp): string | undefined => {
      if (nested || out.length === 0) return undefined
      const last = out[out.length - 1]
      if (last.type === 'heading' && (!matchPattern || matchPattern.test(last.text))) {
        out.pop()
        if (out.length > 0 && out[out.length - 1].type === 'hr') {
          out.pop()
        }
        return cleanHeadingLabel(last.text)
      }
      return undefined
    }

    let i = 0
    while (i < lines.length) {
      const line = lines[i]
      const trimmed = line.trim()

      // Explicit :::collapse Title ... ::: block
      if (trimmed.startsWith(':::collapse')) {
        const rawTitle = trimmed.slice(':::collapse'.length).trim()
        const innerLines: string[] = []
        i++
        while (i < lines.length && lines[i].trim() !== ':::') {
          innerLines.push(lines[i])
          i++
        }
        if (i < lines.length && lines[i].trim() === ':::') i++
        const fallbackTitle = absorbPrecedingHeading() || '查看详细拆解与说明'
        out.push({
          type: 'collapse',
          title: cleanHeadingLabel(rawTitle) || fallbackTitle,
          inner: innerLines.join('\n').trim()
        })
        continue
      }

      if (trimmed.startsWith('```')) {
        const lang = trimmed.slice(3).trim()
        const codeLines: string[] = []
        i++
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i])
          i++
        }
        i++
        // Remove redundant heading right above a titled copy card
        if (lang.includes(':')) {
          absorbPrecedingHeading(/提取|复制|提示词|纯字幕|口播稿/)
        }
        out.push({ type: 'code', lang, code: codeLines.join('\n') })
        continue
      }

      if (/^(?:---|\*\*\*|___)\s*$/.test(trimmed)) {
        out.push({ type: 'hr' })
        i++
        continue
      }

      if (
        line.includes('|') &&
        i + 1 < lines.length &&
        /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
      ) {
        const parseRow = (r: string): string[] =>
          r
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((cell) => cell.trim())
        const headers = parseRow(line)
        i += 2
        const rows: string[][] = []
        while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
          rows.push(parseRow(lines[i]))
          i++
        }
        const absorbed = absorbPrecedingHeading()
        out.push({ type: 'table', title: absorbed, headers, rows })
        continue
      }

      // Creative Directions (`#### 方向 1：...`)
      const dirHead = matchDirectionHeading(trimmed)
      if (dirHead) {
        const absorbedSection = absorbPrecedingHeading(/方向|创意|方案/)
        if (!absorbedSection && out.length > 0 && out[out.length - 1].type === 'hr') {
          out.pop()
        }
        const dirItems: ParsedDirectionCard[] = []
        let curHead: ReturnType<typeof matchDirectionHeading> = dirHead
        while (curHead) {
          i++
          const bodyLines: string[] = []
          while (i < lines.length) {
            const nextTrim = lines[i].trim()
            if (nextTrim === '') {
              i++
              let peek = i
              while (peek < lines.length && lines[peek].trim() === '') peek++
              if (peek < lines.length && matchDirectionHeading(lines[peek].trim())) {
                i = peek
                break
              }
              if (bodyLines.length > 0) break
              continue
            }
            if (
              matchDirectionHeading(nextTrim) ||
              nextTrim.startsWith('```') ||
              nextTrim.startsWith(':::') ||
              /^(?:---|\*\*\*|___)\s*$/.test(nextTrim) ||
              /^(#{1,6})\s+/.test(nextTrim)
            ) {
              break
            }
            bodyLines.push(nextTrim.replace(/^[-*]\s+/, ''))
            i++
          }
          dirItems.push({
            num: curHead.num,
            isBrainstorm: curHead.isBrainstorm,
            title: curHead.title,
            body: bodyLines.join('\n').trim()
          })
          while (i < lines.length && lines[i].trim() === '') i++
          curHead = i < lines.length ? matchDirectionHeading(lines[i].trim()) : null
        }
        out.push({
          type: 'directions',
          sectionTitle: absorbedSection
            ? absorbedSection.replace(/（.*?）|\(.*?\)/g, '').trim()
            : undefined,
          items: dirItems
        })
        continue
      }

      const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed)
      if (headingMatch) {
        out.push({ type: 'heading', level: headingMatch[1].length, text: headingMatch[2] })
        i++
        continue
      }

      if (/^\s*[-*]\s+/.test(line)) {
        const items: string[] = []
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*]\s+/, ''))
          i++
        }
        out.push({ type: 'list', ordered: false, items })
        continue
      }

      if (/^\s*\d+\.\s+/.test(line)) {
        const items: string[] = []
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+\.\s+/, ''))
          i++
        }
        out.push({ type: 'list', ordered: true, items })
        continue
      }

      if (trimmed.startsWith('>')) {
        const qLines: string[] = []
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          qLines.push(lines[i].trim().replace(/^>\s?/, ''))
          i++
        }
        out.push({ type: 'quote', text: qLines.join('\n') })
        continue
      }

      if (trimmed === '') {
        i++
        continue
      }

      const pLines: string[] = []
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !lines[i].trim().startsWith('```') &&
        !lines[i].trim().startsWith(':::collapse') &&
        lines[i].trim() !== ':::' &&
        !/^(?:---|\*\*\*|___)\s*$/.test(lines[i].trim()) &&
        !/^(#{1,6})\s+/.test(lines[i].trim()) &&
        !matchDirectionHeading(lines[i].trim()) &&
        !/^\s*[-*]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i]) &&
        !lines[i].trim().startsWith('>')
      ) {
        if (
          lines[i].includes('|') &&
          i + 1 < lines.length &&
          /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
        ) {
          break
        }
        pLines.push(lines[i])
        i++
      }
      out.push({ type: 'paragraph', text: pLines.join('\n') })
    }
    return out
  }, [content, nested])

  function renderTableNode(headers: string[], rows: string[][], key?: number): JSX.Element {
    return (
      <div className="ai-md-table-wrap" key={key}>
        <table>
          <thead>
            <tr>
              {headers.map((h, hi) => (
                <th key={hi}>{renderInlineMarkdown(h)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, ri) => (
              <tr key={ri}>
                {row.map((cell, ci) => (
                  <td key={ci}>{renderInlineMarkdown(cell)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <div className={`ai-md ${nested ? 'nested' : ''}`}>
      {blocks.map((block, idx) => {
        if (block.type === 'hr') return nested ? <hr key={idx} /> : null
        if (block.type === 'collapse') {
          if (!block.inner) return null
          return (
            <CollapsibleDrawer key={idx} title={block.title}>
              <MarkdownView content={block.inner} nested />
            </CollapsibleDrawer>
          )
        }
        if (block.type === 'directions') {
          return (
            <DirectionsAccordion
              key={idx}
              items={block.items}
              sectionTitle={block.sectionTitle}
              isDramaReply={isDramaReply}
              isImageReply={isImageReply}
              onSelectDirection={onSelectDirection}
              onPickCharacterForDirection={onPickCharacterForDirection}
              onImageCopyOnlyForDirection={onImageCopyOnlyForDirection}
            />
          )
        }
        if (block.type === 'code') {
          const colonIdx = block.lang.indexOf(':')
          const cardTitle =
            colonIdx !== -1
              ? block.lang.slice(colonIdx + 1).trim()
              : block.lang && block.lang !== 'text' && block.lang !== 'markdown'
                ? block.lang
                : '可直接复制内容'
          return (
            <CopyableCodeCard
              key={idx}
              cardTitle={cardTitle}
              code={block.code}
              cardIndex={idx}
              dreaminaBridge={nested ? undefined : dreaminaBridge}
            />
          )
        }
        if (block.type === 'table') {
          if (!nested && block.rows.length >= 2) {
            return (
              <CollapsibleDrawer
                key={idx}
                title={block.title || '查看逐镜拆解与对照详情'}
                meta={`${block.rows.length} 项`}
              >
                {renderTableNode(block.headers, block.rows)}
              </CollapsibleDrawer>
            )
          }
          return renderTableNode(block.headers, block.rows, idx)
        }
        if (block.type === 'heading') {
          const cleaned = cleanHeadingLabel(block.text) || block.text
          if (block.level === 1) return <h1 key={idx}>{renderInlineMarkdown(cleaned)}</h1>
          if (block.level === 2) return <h2 key={idx}>{renderInlineMarkdown(cleaned)}</h2>
          if (block.level === 3) return <h3 key={idx}>{renderInlineMarkdown(cleaned)}</h3>
          return <h4 key={idx}>{renderInlineMarkdown(cleaned)}</h4>
        }
        if (block.type === 'list') {
          if (!nested && block.items.length >= 4) {
            const absorbed = cleanHeadingLabel('详细要点拆解')
            return (
              <CollapsibleDrawer key={idx} title={absorbed} meta={`${block.items.length} 条`} subtle>
                {block.ordered ? (
                  <ol>
                    {block.items.map((item, ii) => (
                      <li key={ii}>{renderInlineMarkdown(item)}</li>
                    ))}
                  </ol>
                ) : (
                  <ul>
                    {block.items.map((item, ii) => (
                      <li key={ii}>{renderInlineMarkdown(item)}</li>
                    ))}
                  </ul>
                )}
              </CollapsibleDrawer>
            )
          }
          const Tag = block.ordered ? 'ol' : 'ul'
          return (
            <Tag key={idx}>
              {block.items.map((item, ii) => (
                <li key={ii}>{renderInlineMarkdown(item)}</li>
              ))}
            </Tag>
          )
        }
        if (block.type === 'quote') {
          const cleanQuote = block.text.replace(/^[💡📌✨🔥]+\s*/u, '').trim()
          if (!nested && cleanQuote.length > 65) {
            return (
              <CollapsibleDrawer key={idx} title="改编思路与校准说明" subtle>
                <div className="ai-md-subtle-note">{renderInlineMarkdown(cleanQuote)}</div>
              </CollapsibleDrawer>
            )
          }
          return (
            <blockquote key={idx} style={{ whiteSpace: 'pre-wrap' }}>
              {renderInlineMarkdown(cleanQuote)}
            </blockquote>
          )
        }
        const cleanPara = block.text.replace(/^📌\s*/u, '')
        // Hide trailing boilerplate helper paragraph like "你可以直接挑一个最对胃口的方向..." when interactive cards already exist
        if (
          !nested &&
          idx === blocks.length - 1 &&
          /挑一个.*方向|点击下方按钮|选好要替换进去的/.test(cleanPara) &&
          blocks.some((b) => b.type === 'directions')
        ) {
          return null
        }
        return (
          <p key={idx} style={{ whiteSpace: 'pre-wrap' }}>
            {renderInlineMarkdown(cleanPara)}
          </p>
        )
      })}
    </div>
  )
}

function getWeeklyResetCountdownText(): string {
  const now = new Date()
  const day = now.getDay() // 0 = Sun, 1 = Mon ... 6 = Sat
  const daysUntilMonday = day === 0 ? 1 : 8 - day
  const nextMonday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + daysUntilMonday,
    0,
    0,
    0,
    0
  )
  const diffMs = Math.max(0, nextMonday.getTime() - now.getTime())
  const totalHours = Math.floor(diffMs / (1000 * 60 * 60))
  const days = Math.floor(totalHours / 24)
  const hours = totalHours % 24
  if (days > 0) {
    return `周额度将在 ${days} 天 ${hours} 小时后重置`
  }
  const mins = Math.max(1, Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60)))
  return `周额度将在 ${hours} 小时 ${mins} 分钟后重置`
}

/** Authentic Antigravity Rail Icon: monochrome dual-arc + soft center diamond */
function AntigravityRailIcon({ size = 18 }: { size?: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      {/* Top arc (~110 deg) */}
      <path
        d="M 4.6 5.9 A 6.8 6.8 0 0 1 15.4 5.9"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      {/* Bottom U-arc (~190 deg) */}
      <path
        d="M 16.75 9.3 A 6.8 6.8 0 1 1 3.25 9.3"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      {/* Soft center diamond */}
      <rect
        x="7.65"
        y="7.65"
        width="4.7"
        height="4.7"
        rx="0.9"
        fill="currentColor"
        fillOpacity="0.26"
        transform="rotate(45 10 10)"
      />
    </svg>
  )
}

/** Crisp 20px inline ring paired beside percentage (Antigravity Quota Table style) */
function QuotaInlineRing({
  remainPct,
  size = 20
}: {
  remainPct: number
  size?: number
}): JSX.Element {
  const stroke = 2.2
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const clamped = Math.min(100, Math.max(0, remainPct))
  const offset = c - (clamped / 100) * c
  const ringColor = clamped <= 10 ? '#ef4444' : clamped <= 25 ? '#f59e0b' : '#16a34a'

  return (
    <svg
      width={size}
      height={size}
      style={{ transform: 'rotate(-90deg)', flexShrink: 0 }}
      aria-hidden="true"
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="#e5e7eb"
        strokeWidth={stroke}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={ringColor}
        strokeWidth={stroke}
        strokeDasharray={c}
        strokeDashoffset={offset}
        strokeLinecap="round"
        style={{ transition: 'stroke-dashoffset 0.45s cubic-bezier(0.22, 1, 0.36, 1)' }}
      />
    </svg>
  )
}

function AntigravityQuotaFooter({
  quota,
  weekUsedUsd,
  weeklyLimitUsd,
  weekRemainingUsd,
  compactIconOnly,
  onOpenSettings
}: {
  quota: AiChatQuotaInfo | null
  weekUsedUsd: number
  weeklyLimitUsd: number
  weekRemainingUsd: number
  compactIconOnly?: boolean
  onOpenSettings: () => void
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const anchorRef = useRef<HTMLDivElement | null>(null)
  const safeLimit = Math.max(0.01, weeklyLimitUsd || 20)
  const remainPct = Math.round(Math.min(100, Math.max(0, (weekRemainingUsd / safeLimit) * 100)))
  const resetText = getWeeklyResetCountdownText()

  useEffect(() => {
    if (!open) return
    const onDocDown = (ev: MouseEvent): void => {
      const target = ev.target as Node | null
      if (anchorRef.current && target && !anchorRef.current.contains(target)) {
        setOpen(false)
      }
    }
    const onKey = (ev: globalThis.KeyboardEvent): void => {
      if (ev.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDocDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDocDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div
      ref={anchorRef}
      className={`ag-quota-anchor ${compactIconOnly ? 'floating-rail' : 'sidebar-foot'}`}
    >
      {open && (
        <div className="ag-quota-popover">
          <div className="ag-quota-pop-header">
            <span>模型额度</span>
            <button
              className="ag-quota-pop-link"
              onClick={() => {
                setOpen(false)
                onOpenSettings()
              }}
              type="button"
            >
              <span>设置与提示词</span>
              <ChevronRight size={11} />
            </button>
          </div>

          {!quota?.hasKey ? (
            <div className="ag-quota-table">
              <div className="ag-quota-row">
                <div className="ag-quota-row-left">
                  <strong>尚未绑定 API Key</strong>
                  <span>绑定个人密钥后即可启用对话与拆片</span>
                </div>
                <button
                  className="ag-quota-bind-btn"
                  onClick={() => {
                    setOpen(false)
                    onOpenSettings()
                  }}
                  type="button"
                >
                  去绑定
                </button>
              </div>
            </div>
          ) : (
            <div className="ag-quota-table">
              <div className="ag-quota-row primary">
                <div className="ag-quota-row-left">
                  <strong>周剩余额度</strong>
                  <span>
                    {resetText} · ${weekRemainingUsd.toFixed(2)} / ${weeklyLimitUsd.toFixed(2)}
                  </span>
                </div>
                <div className="ag-quota-row-right">
                  <span className="ag-quota-pct">{remainPct}%</span>
                  <QuotaInlineRing remainPct={remainPct} size={20} />
                </div>
              </div>

              <div className="ag-quota-row">
                <div className="ag-quota-row-left">
                  <span className="ag-quota-item-name">本周已消耗</span>
                </div>
                <div className="ag-quota-row-right">
                  <span className="ag-quota-item-val">${weekUsedUsd.toFixed(2)}</span>
                </div>
              </div>

              {quota.remoteSupported && typeof quota.remainingUsd === 'number' && (
                <div className="ag-quota-row">
                  <div className="ag-quota-row-left">
                    <span className="ag-quota-item-name">账户可用总余额</span>
                  </div>
                  <div className="ag-quota-row-right">
                    <span className="ag-quota-item-val">${quota.remainingUsd.toFixed(2)}</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {compactIconOnly ? (
        <button
          className={`ag-quota-rail-btn ${open ? 'active' : ''}`}
          onClick={() => setOpen((v) => !v)}
          title={quota?.hasKey ? '查看模型额度' : '绑定 API Key'}
          type="button"
        >
          <AntigravityRailIcon size={18} />
        </button>
      ) : (
        <div className="ag-quota-foot-bar">
          <button
            className={`ag-quota-icon-btn ${open ? 'active' : ''}`}
            onClick={() => (quota?.hasKey ? setOpen((v) => !v) : onOpenSettings())}
            title={quota?.hasKey ? '查看模型额度' : '点击绑定 API Key'}
            type="button"
          >
            <AntigravityRailIcon size={18} />
            {!quota?.hasKey && <span className="ag-quota-trigger-bind">绑定 Key</span>}
          </button>

          <button
            className="ag-quota-icon-btn"
            onClick={onOpenSettings}
            title="设置与对话提示词"
            type="button"
          >
            <Settings size={15} />
          </button>
        </div>
      )}
    </div>
  )
}

function VideoPlayerAttachment({
  att,
  onOpenLightbox
}: {
  att: AiChatAttachment
  onOpenLightbox: (url: string, title: string) => void
}): JSX.Element {
  const [videoUrl, setVideoUrl] = useState<string>('')
  const [framesOpen, setFramesOpen] = useState(false)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const validFrames = useMemo(
    () => att.frames?.filter((f) => Boolean(f.dataUrl)) ?? [],
    [att.frames]
  )

  useEffect(() => {
    let cancelled = false
    if (att.path) {
      void api()
        .mediaUrlForFile(att.path)
        .then((u) => {
          if (!cancelled) setVideoUrl(u)
        })
        .catch(() => undefined)
    } else if (att.videoDataUrl) {
      setVideoUrl(att.videoDataUrl)
    }
    return () => {
      cancelled = true
    }
  }, [att.path, att.videoDataUrl])

  function seekToFrame(ts: number): void {
    const v = videoRef.current
    if (!v) return
    v.currentTime = ts
    void v.play().catch(() => undefined)
  }

  const fpsBadge = att.extractFps ? `${att.extractFps}fps` : '3fps'
  const totalCountBadge = att.extractedFrameCount
    ? `${att.extractedFrameCount}帧`
    : validFrames.length > 0
      ? `${validFrames.length}帧`
      : ''

  return (
    <div className="gpt-video-player-card">
      {videoUrl ? (
        <div className="gpt-video-stage">
          <video ref={videoRef} src={videoUrl} controls playsInline preload="metadata" />
          <button
            className="gpt-video-expand-btn"
            onClick={() => onOpenLightbox(videoUrl, att.name)}
            type="button"
          >
            <Maximize2 size={11} />
            放大
          </button>
        </div>
      ) : null}

      <div className="gpt-video-card-body">
        <div className="gpt-video-card-head">
          <span className="gpt-video-card-title" title={att.name}>
            {att.name}
          </span>
          <span className="gpt-video-card-specs">
            {[
              att.width && att.height ? `${att.width}×${att.height}` : '',
              att.durationSec ? formatDuration(att.durationSec) : '',
              totalCountBadge ? `${fpsBadge}·${totalCountBadge}` : fpsBadge
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>

        {validFrames.length > 0 && (
          <div className={`gpt-video-frames-drawer ${framesOpen ? 'open' : ''}`}>
            <button
              className="gpt-video-frames-toggle"
              onClick={() => setFramesOpen((v) => !v)}
              type="button"
            >
              <ChevronRight size={12} className="gpt-video-frames-chevron" />
              <span>关键帧跳播 ({validFrames.length})</span>
            </button>
            <div className="gpt-video-frames-grid">
              <div className="gpt-video-frames-inner">
                <div className="gpt-video-thumb-strip">
                  {validFrames.map((f, fi) => (
                    <button
                      key={fi}
                      className="gpt-video-thumb-btn"
                      onClick={() => seekToFrame(f.timestampSec)}
                      title={`点击跳转到 ${f.timestampSec.toFixed(2)}s`}
                      type="button"
                    >
                      <img src={f.dataUrl} alt={`${f.timestampSec}s`} />
                      <span className="gpt-video-thumb-ts">{f.timestampSec.toFixed(1)}s</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function ThinkingBlock({ msg, runStartedAt }: { msg: AiChatMessage; runStartedAt?: number }): JSX.Element | null {
  const isThinking = msg.status === 'thinking'
  const [expanded, setExpanded] = useState(false)
  const [liveSec, setLiveSec] = useState(0)

  useEffect(() => {
    if (!isThinking) return
    const base = runStartedAt || msg.createdAt
    const tick = (): void => setLiveSec(Math.max(0.1, (Date.now() - base) / 1000))
    tick()
    const id = window.setInterval(tick, 200)
    return () => window.clearInterval(id)
  }, [isThinking, runStartedAt, msg.createdAt])

  if (!isThinking && !msg.reasoning && !msg.thinkingMs) return null

  const secLabel = isThinking
    ? `${liveSec.toFixed(1)}s`
    : msg.thinkingMs
      ? `${(msg.thinkingMs / 1000).toFixed(1)}s`
      : ''

  return (
    <div className={`ag-think-wrap ${expanded ? 'open' : ''} ${isThinking ? 'running' : ''}`}>
      <button
        className="ag-think-trigger"
        onClick={() => {
          if (msg.reasoning) setExpanded((v) => !v)
        }}
        type="button"
      >
        {isThinking ? (
          <Loader2 size={12} className="spin" />
        ) : (
          <Sparkles size={12} className="ag-think-spark" />
        )}
        <span>{isThinking ? `深度思考中 ${secLabel}` : `已深度思考（用时 ${secLabel}）`}</span>
        {!isThinking && msg.reasoning && <ChevronRight size={12} className="ag-think-chevron" />}
      </button>
      {msg.reasoning && (
        <div className="ag-think-grid">
          <div className="ag-think-inner">
            <div className="ag-think-body">{msg.reasoning}</div>
          </div>
        </div>
      )}
    </div>
  )
}

export function AiChat({
  sidebarOpen,
  onOpenAppSettings
}: {
  sidebarOpen: boolean
  onOpenAppSettings: () => void
}): JSX.Element {
  const [settings, setSettings] = useState<AiChatSettings>(DEFAULT_AI_CHAT_SETTINGS)
  const [quota, setQuota] = useState<AiChatQuotaInfo | null>(null)
  const [sessions, setSessions] = useState<AiChatSession[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [selectedProjectId, setSelectedProjectId] = useState<string>('ro-go')
  const [modelSlot, setModelSlot] = useState<AiChatModelSlot>('neon')

  const [input, setInput] = useState('')
  const [quotedText, setQuotedText] = useState('')
  const [pendingAttachments, setPendingAttachments] = useState<AiChatAttachment[]>([])
  const [parsingFiles, setParsingFiles] = useState(false)
  const [extractProgressText, setExtractProgressText] = useState('')
  const [lightboxVideo, setLightboxVideo] = useState<{ url: string; title: string } | null>(null)
  const [draggingOver, setDraggingOver] = useState(false)
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null)

  const [projectPopOpen, setProjectPopOpen] = useState(false)
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  const [dreaminaSnap, setDreaminaSnap] = useState<DreaminaSyncSnapshot | null>(null)

  // Character Reference Library Picker state (supports multi-level nested folders + search)
  const [charModalOpen, setCharModalOpen] = useState(false)
  const [charModalHookPrompt, setCharModalHookPrompt] = useState<string>('')
  const [charAssets, setCharAssets] = useState<AiCharacterAsset[]>([])
  const [charFolders, setCharFolders] = useState<string[]>([])
  const [charLoading, setCharLoading] = useState(false)
  const [charFolderPath, setCharFolderPath] = useState<string>('__ALL__')
  const [charSearch, setCharSearch] = useState<string>('')
  const [selectedChars, setSelectedChars] = useState<
    Record<string, { asset: AiCharacterAsset; replaceTarget: string; customMode?: boolean }>
  >({})
  const [openRoleMenuPath, setOpenRoleMenuPath] = useState<string | null>(null)

  // GPT-style text selection toolbar & right-click menu
  const [selectionBar, setSelectionBar] = useState<{ x: number; y: number; text: string } | null>(null)
  const [ctxMenu, setCtxMenu] = useState<{
    x: number
    y: number
    selectedText: string
    message?: AiChatMessage
  } | null>(null)

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId]
  )

  const currentProjectId = activeSession?.projectId || selectedProjectId
  const activeProject = useMemo(
    () => BUILTIN_AI_CHAT_PROJECTS.find((p) => p.id === currentProjectId) ?? BUILTIN_AI_CHAT_PROJECTS[0],
    [currentProjectId]
  )

  const currentSlot: AiChatModelSlot = activeSession?.modelSlot ?? modelSlot
  const isCurrentSessionRunning =
    activeSession?.runState === 'thinking' || activeSession?.runState === 'streaming'

  const effectiveSystemPrompt = useMemo(
    () => assembleAgentSystemPrompt(activeProject.id, settings),
    [activeProject.id, settings]
  )

  /** Auto-detect script roles from the current conversation for 1-click matching in Character Modal */
  const detectedScriptRoles = useMemo(() => {
    if (!activeSession?.messages.length) return []
    const hasRefImageInSession = activeSession.messages.some((msg) =>
      msg.attachments?.some((a) => a.kind === 'image' && !a.characterTag)
    )
    for (let i = activeSession.messages.length - 1; i >= 0; i--) {
      const m = activeSession.messages[i]
      if (m.role !== 'assistant' || !m.content) continue
      const parsed = splitContentAndHooks(m.content)
      if (parsed.roles.length > 0) return parsed.roles
      // Smart fallback scan for existing turns before <<<ROLES>>> was introduced
      const text = parsed.cleanContent
      const fallback: string[] = []
      if (/【平面参考图|原图文案|海报版式|C位主视觉/.test(text) || hasRefImageInSession) {
        fallback.push('原图C位主视觉角色', '原图副视觉 / 看板娘')
      }
      if (/初心者|新手|弱小玩家|低战力/.test(text)) fallback.push('被欺负的新手主角')
      if (/恶霸|反派|挑衅|高战力霸凌|肝帝/.test(text)) fallback.push('挑衅推人的恶霸反派')
      if (/大佬|满级|神装|救援/.test(text)) fallback.push('路过镇场的满级大佬')
      if (/巴风特|黄金虫|天使波利|MVP|Boss|BOSS|怪物/.test(text)) fallback.push('BOSS / 怪物对手')
      if (/神宠|宠物|召唤兽/.test(text)) fallback.push('随行宠物 / 召唤物')
      if (/主持人|街头提问|采访/.test(text)) fallback.push('街头提问主持人')
      if (/插队|路人/.test(text)) fallback.push('插队/围观路人')
      if (/【口播型视频】|口播主播/.test(text) && fallback.length === 0) {
        fallback.push('出镜口播主播')
      }
      if (fallback.length > 0) return fallback
    }
    return hasRefImageInSession ? ['原图C位主视觉角色', '原图副视觉 / 看板娘'] : []
  }, [activeSession])

  /** Collect all character & poster reference images available in this session + pending tray for 1-click Dreamina binding */
  const sessionDreaminaRefs = useMemo<DreaminaRefInput[]>(() => {
    const out = new Map<string, DreaminaRefInput>()
    const collectFromList = (atts: AiChatAttachment[] | undefined): void => {
      if (!atts) return
      for (const att of atts) {
        if (att.kind !== 'image') continue
        const rawTag =
          att.characterTag?.trim() ||
          (att.name.startsWith('@')
            ? att.name.slice(1).replace(/（.*）|\(.*\)/g, '').trim()
            : '参考原图')
        const cleanTag = rawTag.replace(/^@+/, '').trim() || '参考原图'
        out.set(cleanTag, {
          tag: cleanTag,
          filePath: att.path,
          dataUrl: att.dataUrl,
          thumbUrl: att.dataUrl
        })
      }
    }
    for (const m of activeSession?.messages || []) {
      collectFromList(m.attachments)
    }
    collectFromList(pendingAttachments)
    return Array.from(out.values())
  }, [activeSession?.messages, pendingAttachments])

  useEffect(() => {
    void (async () => {
      const uploader = api()
      const [cfg, snap] = await Promise.all([
        uploader.aiChatGetSettings(),
        uploader.aiChatGetState()
      ])
      setSettings(cfg)
      setModelSlot(cfg.defaultModelSlot || 'neon')
      setSessions(snap.sessions)
      setQuota(snap.quota)
      if (typeof uploader.dreaminaGetState === 'function') {
        const dSnap = await uploader.dreaminaGetState().catch(() => null)
        if (dSnap) setDreaminaSnap(dSnap)
      }
    })()

    const unsub = api().onAiChatHarnessSync((snap) => {
      setSessions(snap.sessions)
      setQuota(snap.quota)
    })
    const unsubDreamina =
      typeof api().onDreaminaSync === 'function'
        ? api().onDreaminaSync((dSnap) => setDreaminaSnap(dSnap))
        : () => undefined

    const onSettingsUpdated = (ev: Event): void => {
      const custom = ev as CustomEvent<AiChatSettings>
      if (custom.detail) {
        setSettings(custom.detail)
      } else {
        void api().aiChatGetSettings().then(setSettings)
      }
    }
    const onSelectSession = (ev: Event): void => {
      const custom = ev as CustomEvent<string>
      if (custom.detail) setActiveSessionId(custom.detail)
    }
    window.addEventListener('poring-ai-settings-updated', onSettingsUpdated)
    window.addEventListener('poring-ai-select-session', onSelectSession)
    return () => {
      unsub()
      unsubDreamina()
      window.removeEventListener('poring-ai-settings-updated', onSettingsUpdated)
      window.removeEventListener('poring-ai-select-session', onSelectSession)
    }
  }, [])

  const lastMsgContentLen =
    activeSession?.messages[activeSession.messages.length - 1]?.content.length ?? 0
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 180
    if (nearBottom || isCurrentSessionRunning) {
      el.scrollTop = el.scrollHeight
    }
  }, [activeSession?.id, activeSession?.messages.length, lastMsgContentLen, isCurrentSessionRunning])

  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent): void => {
      const target = e.target as HTMLElement | null
      if (!target?.closest('.gpt-sel-bar')) setSelectionBar(null)
      if (!target?.closest('.gpt-ctx-menu')) setCtxMenu(null)
      if (!target?.closest('.gpt-pop-wrap')) {
        setProjectPopOpen(false)
      }
      if (!target?.closest('.gpt-char-select-wrap')) {
        setOpenRoleMenuPath(null)
      }
    }
    window.addEventListener('mousedown', onDocMouseDown)
    return () => window.removeEventListener('mousedown', onDocMouseDown)
  }, [])

  function handleStreamMouseUp(): void {
    const sel = window.getSelection()
    const text = sel?.toString().trim() || ''
    if (!text || text.length < 2) {
      setSelectionBar(null)
      return
    }
    const range = sel?.getRangeAt(0)
    if (!range) return
    const rect = range.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) return
    setSelectionBar({
      x: Math.max(80, Math.min(window.innerWidth - 80, rect.left + rect.width / 2)),
      y: Math.max(56, rect.top),
      text: text.slice(0, 1200)
    })
  }

  function handleMessageContextMenu(e: ReactMouseEvent, message?: AiChatMessage): void {
    e.preventDefault()
    e.stopPropagation()
    const selectedText = window.getSelection()?.toString().trim() || ''
    setSelectionBar(null)
    setCtxMenu({
      x: Math.min(window.innerWidth - 208, e.clientX),
      y: Math.min(window.innerHeight - 190, e.clientY),
      selectedText,
      message
    })
  }

  function quoteIntoComposer(text: string, prefillPrompt = ''): void {
    const cleaned = splitContentAndHooks(text).cleanContent
    setQuotedText(cleaned.trim().slice(0, 1500))
    if (prefillPrompt) setInput(prefillPrompt)
    setSelectionBar(null)
    setCtxMenu(null)
    window.getSelection()?.removeAllRanges()
    window.setTimeout(() => textareaRef.current?.focus(), 20)
  }

  function startNewChat(): void {
    setActiveSessionId(null)
    setQuotedText('')
    setInput('')
    window.setTimeout(() => textareaRef.current?.focus(), 20)
  }

  function switchProject(projectId: string): void {
    setSelectedProjectId(projectId)
    setProjectPopOpen(false)
    if (activeSession) {
      void api().aiChatPatchSession(activeSession.id, { projectId })
    }
  }

  function switchModel(slot: AiChatModelSlot): void {
    setModelSlot(slot)
    if (activeSession) {
      void api().aiChatPatchSession(activeSession.id, { modelSlot: slot })
    }
  }

  async function ingestAttachments(rawList: AiChatAttachment[]): Promise<AiChatAttachment[]> {
    if (!rawList.length) return []
    setParsingFiles(true)
    const fps = settings.videoExtractFps || 3
    try {
      const processed: AiChatAttachment[] = []
      for (const att of rawList) {
        if (att.kind === 'video') {
          setExtractProgressText(`按 ${fps}fps 准备抽帧…`)
          processed.push(
            await extractVideoInfoAndFrames(att, fps, undefined, (done, total) => {
              setExtractProgressText(`按 ${fps}fps 抽帧中 (${done}/${total})`)
            })
          )
        } else {
          processed.push(att)
        }
      }
      setPendingAttachments((prev) => [...prev, ...processed])
      return processed
    } finally {
      setParsingFiles(false)
      setExtractProgressText('')
    }
  }

  async function handlePickFiles(): Promise<void> {
    const picked = await api().aiChatPickFiles()
    await ingestAttachments(picked)
  }

  async function openCharacterModal(pendingHookPrompt = ''): Promise<void> {
    setCharModalHookPrompt(pendingHookPrompt)
    setSelectedChars({})
    setCharSearch('')
    setCharModalOpen(true)
    if (charAssets.length === 0 && charFolders.length === 0) {
      await reloadCharacterLibrary()
    }
  }

  async function reloadCharacterLibrary(): Promise<void> {
    setCharLoading(true)
    try {
      const uploader = api()
      if (typeof uploader.aiChatGetCharacterLibrary === 'function') {
        const lib = await uploader.aiChatGetCharacterLibrary()
        setCharFolders(lib.folders || [])
        setCharAssets(lib.assets || [])
      } else {
        const list = await uploader.aiChatListCharacters()
        setCharAssets(list)
      }
    } finally {
      setCharLoading(false)
    }
  }

  function toggleSelectChar(asset: AiCharacterAsset): void {
    setSelectedChars((prev) => {
      const next = { ...prev }
      if (next[asset.path]) {
        delete next[asset.path]
      } else {
        const usedTargets = new Set(Object.values(next).map((item) => item.replaceTarget).filter(Boolean))
        const autoSuggested = detectedScriptRoles.find((r) => !usedTargets.has(r)) || ''
        next[asset.path] = { asset, replaceTarget: autoSuggested, customMode: false }
      }
      return next
    })
  }

  async function confirmSelectedCharacters(): Promise<void> {
    const entries = Object.values(selectedChars)
    if (!entries.length) return
    setCharModalOpen(false)
    setParsingFiles(true)
    try {
      const nameCounts = new Map<string, number>()
      for (const e of entries) {
        nameCounts.set(e.asset.name, (nameCounts.get(e.asset.name) || 0) + 1)
      }
      const inspected = await api().aiChatInspectFiles(entries.map((e) => e.asset.path))
      const enriched = inspected.map((att) => {
        const match = entries.find((e) => e.asset.path === att.path)
        if (!match) return att
        const folderParts = (match.asset.folderPath || '').split('/').filter(Boolean)
        const leafFolder = folderParts[folderParts.length - 1] || ''
        const hasDuplicateName = (nameCounts.get(match.asset.name) || 0) > 1
        const uniqueTag =
          hasDuplicateName && leafFolder
            ? `${match.asset.name}_${leafFolder}`
            : match.asset.name
        const styleSuffix =
          match.asset.category && match.asset.category !== '根目录' && match.asset.category !== '默认'
            ? `（${match.asset.category}）`
            : ''
        return {
          ...att,
          name: `@${uniqueTag}${styleSuffix}`,
          characterTag: uniqueTag,
          replaceTarget: match.replaceTarget.trim() || undefined
        }
      })
      if (charModalHookPrompt) {
        const promptToRun = charModalHookPrompt
        setCharModalHookPrompt('')
        await sendTurnWithPayload(promptToRun, [...pendingAttachments, ...enriched])
      } else {
        setPendingAttachments((prev) => [...prev, ...enriched])
        textareaRef.current?.focus()
      }
    } finally {
      setParsingFiles(false)
    }
  }

  async function pickCustomLocalCharacter(): Promise<void> {
    const picked = await api().aiChatPickImages()
    if (!picked.length) return
    const enriched = picked.map((att) => {
      const cleanTag = att.name.replace(/\.(png|jpe?g|webp)$/i, '').trim()
      return { ...att, characterTag: cleanTag }
    })
    setCharModalOpen(false)
    if (charModalHookPrompt) {
      const promptToRun = charModalHookPrompt
      setCharModalHookPrompt('')
      await sendTurnWithPayload(promptToRun, [...pendingAttachments, ...enriched])
    } else {
      setPendingAttachments((prev) => [...prev, ...enriched])
      textareaRef.current?.focus()
    }
  }

  async function handleStarterClick(starter: QuickPromptStarter): Promise<void> {
    if (starter.id === 'dreamina-oral') {
      await openCharacterModal(starter.prompt)
      return
    }
    if (starter.openFilePicker === 'image') {
      const picked = await api().aiChatPickImages()
      if (picked.length > 0) await ingestAttachments(picked)
      setInput(starter.prompt)
      textareaRef.current?.focus()
      return
    }
    if (starter.openFilePicker === 'video') {
      const picked = await api().aiChatPickFiles()
      if (picked.length > 0) await ingestAttachments(picked)
      setInput(starter.prompt)
      textareaRef.current?.focus()
      return
    }
    setInput(starter.prompt)
    textareaRef.current?.focus()
  }

  async function handleHookClick(hook: ParsedHookItem): Promise<void> {
    if (isCurrentSessionRunning || parsingFiles) return
    if (hook.kind === 'pick_image') {
      await openCharacterModal(hook.prompt)
      return
    }
    await sendTurnWithPayload(hook.prompt, pendingAttachments)
  }

  async function triggerDirectionFromCard(
    dirNum: number,
    dirTitle: string,
    isDrama: boolean,
    isImage: boolean,
    turnHooks: ParsedHookItem[]
  ): Promise<void> {
    if (isCurrentSessionRunning || parsingFiles) return
    const matched = turnHooks.find(
      (hk) =>
        new RegExp(`方向\\s*${dirNum}(?!\\d)`).test(hk.label) ||
        new RegExp(`方向\\s*${dirNum}(?!\\d)`).test(hk.prompt)
    )
    if (matched) {
      await handleHookClick(matched)
      return
    }
    if (isImage) {
      await openCharacterModal(
        `我选了【方向 ${dirNum}：${dirTitle}】并选好了角色图集参考图，请按我指定的角色替换关系，输出完整的改编分层平面文案（主标题/副标题/利益点角标/CTA按钮）+ 可直接复制的即梦/AI改图生图提示词。`
      )
    } else if (isDrama) {
      await openCharacterModal(
        `我选了【方向 ${dirNum}：${dirTitle}】并附上了角色参考图，请按我指定的角色匹配关系，输出完整的改编分镜脚本（包含镜头动作、口播对白，以及可直接复制到即梦网页端的提示词）。`
      )
    } else {
      await sendTurnWithPayload(
        `按【方向 ${dirNum}：${dirTitle}】帮我写出完整的改编口播文案（含分段中英对照表与可直接复制配音块）。`,
        pendingAttachments
      )
    }
  }

  async function ingestBrowserFileObjects(files: File[]): Promise<void> {
    if (!files.length) return
    setParsingFiles(true)
    const fps = settings.videoExtractFps || 3
    try {
      const out: AiChatAttachment[] = []
      for (const f of files) {
        const lower = f.name.toLowerCase()
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
        if (/\.(mp4|mov|m4v|webm)$/i.test(lower) || f.type.startsWith('video/')) {
          const blobUrl = URL.createObjectURL(f)
          let serverTempPath: string | undefined
          try {
            const upRes = await fetch(`/api/sim/upload-temp?name=${encodeURIComponent(f.name)}`, {
              method: 'POST',
              body: f
            })
            if (upRes.ok) {
              const upJson = (await upRes.json()) as { path?: string }
              serverTempPath = upJson.path
            }
          } catch {
            // ignore outside web simulator
          }
          let videoDataUrl: string | undefined
          if (!serverTempPath && f.size <= 18 * 1024 * 1024) {
            videoDataUrl = await new Promise<string>((res) => {
              const r = new FileReader()
              r.onload = () => res(typeof r.result === 'string' ? r.result : '')
              r.readAsDataURL(f)
            })
          }
          setExtractProgressText(`按 ${fps}fps 准备抽帧…`)
          const parsed = await extractVideoInfoAndFrames(
            {
              id,
              kind: 'video',
              name: f.name,
              path: serverTempPath || `blob:${blobUrl}`,
              sizeBytes: f.size,
              videoDataUrl: videoDataUrl || undefined
            },
            fps,
            blobUrl,
            (done, total) => setExtractProgressText(`按 ${fps}fps 抽帧中 (${done}/${total})`)
          )
          if (serverTempPath) URL.revokeObjectURL(blobUrl)
          out.push(parsed)
        } else if (/\.(png|jpe?g|webp)$/i.test(lower) || f.type.startsWith('image/')) {
          const dataUrl = await new Promise<string>((res) => {
            const r = new FileReader()
            r.onload = () => res(typeof r.result === 'string' ? r.result : '')
            r.readAsDataURL(f)
          })
          if (dataUrl) out.push({ id, kind: 'image', name: f.name, sizeBytes: f.size, dataUrl })
        } else {
          const textContent = await f.text()
          out.push({ id, kind: 'text', name: f.name, sizeBytes: f.size, textContent: textContent.slice(0, 60_000) })
        }
      }
      setPendingAttachments((prev) => [...prev, ...out])
    } finally {
      setParsingFiles(false)
      setExtractProgressText('')
    }
  }

  async function handleDrop(e: DragEvent<HTMLDivElement>): Promise<void> {
    e.preventDefault()
    e.stopPropagation()
    setDraggingOver(false)
    const files = Array.from(e.dataTransfer.files)
    const paths = files.map((f) => api().getPathForFile(f)).filter(Boolean)
    if (paths.length) {
      const inspected = await api().aiChatInspectFiles(paths)
      await ingestAttachments(inspected)
    } else if (files.length) {
      await ingestBrowserFileObjects(files)
    }
  }

  function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>): void {
    const items = Array.from(e.clipboardData.items)
    const imageItem = items.find((item) => item.type.startsWith('image/'))
    if (!imageItem) return
    const file = imageItem.getAsFile()
    if (!file) return
    e.preventDefault()
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result
      if (typeof result === 'string') {
        setPendingAttachments((prev) => [
          ...prev,
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            kind: 'image',
            name: `粘贴图片-${new Date().toLocaleTimeString('zh-CN', { hour12: false }).replace(/:/g, '')}.png`,
            sizeBytes: file.size,
            dataUrl: result
          }
        ])
      }
    }
    reader.readAsDataURL(file)
  }

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(156, Math.max(42, el.scrollHeight))}px`
  }, [input])

  function getSessionTitleParts(s: AiChatSession): { dateBadge: string; topic: string } {
    const firstAssistant = s.messages.find((m) => m.role === 'assistant')?.content
    const normalized = isBoilerplateSessionTitle(s.title)
      ? deriveSmartSessionTitle({
          createdAt: s.createdAt,
          userContent: s.messages[0]?.content || '',
          attachments: s.messages[0]?.attachments,
          assistantReply: firstAssistant
        })
      : s.title
    const match = normalized.match(/^(\d{2}-\d{2})\s*[·•|-]\s*(.+)$/)
    if (match) {
      return { dateBadge: match[1], topic: match[2].trim() }
    }
    return {
      dateBadge: formatSessionDatePrefix(s.createdAt),
      topic: normalized.trim() || '新对话'
    }
  }

  function commitSessionRename(s: AiChatSession): void {
    const { dateBadge, topic } = getSessionTitleParts(s)
    const nextTopic = editingTitle.trim()
    setEditingSessionId(null)
    if (!nextTopic || nextTopic === topic) return
    void api().aiChatPatchSession(s.id, {
      title: `${dateBadge} · ${nextTopic}`,
      customTitle: true
    })
  }

  async function sendTurnWithPayload(
    rawText: string,
    attachmentsList: AiChatAttachment[]
  ): Promise<void> {
    if (isCurrentSessionRunning || parsingFiles) return
    const text = rawText.trim()
    if (!text && attachmentsList.length === 0) return

    if (quota && !quota.hasKey) {
      onOpenAppSettings()
      return
    }

    const defaultVideoPrompt =
      '请先自动判断这个视频属于「口播型」还是「剧情/AI短剧型」，提取对应的口播文案和镜头脚本，再给我 5 个改编创意方向（70% 结合我们现有吸量卖点，30% 你自由发挥）。'
    const defaultRefImagePrompt =
      '请帮我分析这张平面参考图，提取原图文案，结合当前项目卖点给出可替换的高转化文案方案，并分析画面角色适合替换成角色图集里的哪类角色。'
    const defaultCharPrompt =
      '我选好了出镜角色参考图，请结合当前项目吸量卖点，生成可直接复制到即梦网页端的脚本（含口播与动作）。'
    const hasVideo = attachmentsList.some((a) => a.kind === 'video')
    const hasRefImage = attachmentsList.some((a) => a.kind === 'image' && !a.characterTag)
    const finalContent =
      text || (hasVideo ? defaultVideoPrompt : hasRefImage ? defaultRefImagePrompt : defaultCharPrompt)

    const quoteToSend = quotedText || undefined

    setInput('')
    setQuotedText('')
    setPendingAttachments([])

    const res = await api().aiChatSendTurn({
      sessionId: activeSession?.id,
      projectId: activeProject.id,
      skillId: 'unified',
      modelSlot: currentSlot,
      systemPrompt: effectiveSystemPrompt,
      content: finalContent,
      quote: quoteToSend,
      attachments: attachmentsList
    })
    setActiveSessionId(res.sessionId)
  }

  function regenerateTurn(assistantMsgId: string): void {
    if (!activeSession || isCurrentSessionRunning) return
    void api().aiChatSendTurn({
      sessionId: activeSession.id,
      projectId: activeProject.id,
      skillId: 'unified',
      modelSlot: currentSlot,
      systemPrompt: effectiveSystemPrompt,
      content: '',
      regenerateMessageId: assistantMsgId
    })
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): void {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void sendTurnWithPayload(input, pendingAttachments)
    }
  }

  function renderComposer(): JSX.Element {
    return (
      <div className="gpt-composer">
        {quotedText && (
          <div className="gpt-quote-banner">
            <Quote size={13} style={{ flexShrink: 0, marginTop: 2, color: '#71717a' }} />
            <div className="gpt-quote-banner-text">{quotedText}</div>
            <button
              className="gpt-act-btn"
              style={{ height: 20, padding: '0 4px' }}
              onClick={() => setQuotedText('')}
              type="button"
            >
              <X size={13} />
            </button>
          </div>
        )}

        {(pendingAttachments.length > 0 || parsingFiles) && (
          <div className="gpt-pending-list">
            {pendingAttachments.map((att) => (
              <div className="gpt-pending-card" key={att.id}>
                {att.kind === 'image' && att.dataUrl ? (
                  <img src={att.dataUrl} alt={att.name} />
                ) : att.kind === 'video' ? (
                  <button
                    className="gpt-pending-icon"
                    style={{ border: 'none', cursor: 'pointer' }}
                    title="点击预览视频"
                    onClick={async () => {
                      const url = att.path ? await api().mediaUrlForFile(att.path) : att.videoDataUrl || ''
                      if (url) setLightboxVideo({ url, title: att.name })
                    }}
                    type="button"
                  >
                    <Play size={13} fill="currentColor" />
                  </button>
                ) : (
                  <span className="gpt-pending-icon">
                    <FileText size={14} />
                  </span>
                )}
                <div className="gpt-pending-info">
                  <strong title={att.name}>{att.name}</strong>
                  <span>
                    {att.kind === 'video'
                      ? att.durationSec
                        ? `${att.width}×${att.height} · ${formatDuration(att.durationSec)} · ${att.extractFps ?? 3}fps (${att.extractedFrameCount ?? att.frames?.length ?? 0}帧)`
                        : formatBytes(att.sizeBytes)
                      : formatBytes(att.sizeBytes)}
                  </span>
                </div>
                <button
                  className="gpt-act-btn"
                  style={{ height: 22, padding: '0 4px' }}
                  onClick={() =>
                    setPendingAttachments((prev) => prev.filter((item) => item.id !== att.id))
                  }
                  type="button"
                >
                  <X size={13} />
                </button>
              </div>
            ))}
            {parsingFiles && (
              <div className="gpt-pending-card">
                <span className="gpt-pending-icon">
                  <Loader2 size={14} className="spin" />
                </span>
                <div className="gpt-pending-info">
                  <strong>{extractProgressText || '正在解析视频帧…'}</strong>
                  <span>生成高清时间轴宫格与预览帧</span>
                </div>
              </div>
            )}
          </div>
        )}

        <textarea
          ref={textareaRef}
          className="gpt-textarea"
          placeholder="拖入视频提取文案与分镜，或拖入参考图分析改文案与替换角色…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          rows={1}
        />

        <div className="gpt-composer-bar">
          <div className="gpt-bar-left">
            <button
              className="gpt-pill-btn"
              onClick={() => void handlePickFiles()}
              title="上传参考视频、图片或文案文件"
              type="button"
            >
              <Paperclip size={13} />
              添加素材
            </button>

            <button
              className="gpt-pill-btn"
              onClick={() => void openCharacterModal('')}
              title="从公盘 07_角色模板 选择角色参考图（支持多风格与替换标注）"
              type="button"
            >
              <UserRound size={13} />
              选角色图
            </button>

            <div className="gpt-pop-wrap">
              <button
                className="gpt-pill-btn"
                onClick={() => setProjectPopOpen((v) => !v)}
                title="切换当前项目背景（自动带入卖点与礼包码）"
                type="button"
              >
                <span>项目：{activeProject.shortLabel}</span>
                <ChevronDown size={12} />
              </button>
              {projectPopOpen && (
                <div className="gpt-popover">
                  {BUILTIN_AI_CHAT_PROJECTS.map((proj) => (
                    <button
                      key={proj.id}
                      className={`gpt-pop-item ${proj.id === activeProject.id ? 'selected' : ''}`}
                      onClick={() => switchProject(proj.id)}
                      type="button"
                    >
                      <span>{proj.name}</span>
                      {proj.id === activeProject.id && <Check size={13} />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="gpt-bar-right">
            <div className="gpt-model-seg">
              {(['neon', 'carbon'] as const).map((slot) => (
                <button
                  key={slot}
                  className={`gpt-model-seg-btn ${currentSlot === slot ? 'active' : ''}`}
                  onClick={() => switchModel(slot)}
                  title={MODEL_SLOT_META[slot].subtitle}
                  type="button"
                >
                  {MODEL_SLOT_META[slot].name}
                </button>
              ))}
            </div>

            {isCurrentSessionRunning && activeSession ? (
              <button
                className="gpt-send-circle stop"
                onClick={() => void api().aiChatAbortSession(activeSession.id)}
                title="停止生成"
                type="button"
              >
                <Square size={11} fill="#ffffff" />
              </button>
            ) : (
              <button
                className="gpt-send-circle"
                disabled={(!input.trim() && pendingAttachments.length === 0) || parsingFiles}
                onClick={() => void sendTurnWithPayload(input, pendingAttachments)}
                title="发送 (Enter)"
                type="button"
              >
                <ArrowUp size={16} strokeWidth={2.4} />
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  const allCharFolders = useMemo(() => {
    const set = new Set<string>(charFolders)
    for (const item of charAssets) {
      const fp =
        item.folderPath ??
        (item.category === '默认' || item.category === '根目录'
          ? ''
          : item.category
              .split(' / ')
              .map((s) => s.trim())
              .filter(Boolean)
              .join('/'))
      if (!fp) continue
      const parts = fp.split('/').filter(Boolean)
      for (let i = 1; i <= parts.length; i++) {
        set.add(parts.slice(0, i).join('/'))
      }
    }
    return Array.from(set)
  }, [charFolders, charAssets])

  const folderCounts = useMemo(() => {
    const counts: Record<string, number> = { __ALL__: charAssets.length, __ROOT__: 0 }
    for (const f of allCharFolders) counts[f] = 0
    for (const item of charAssets) {
      const fp =
        item.folderPath ??
        (item.category === '默认' || item.category === '根目录'
          ? ''
          : item.category
              .split(' / ')
              .map((s) => s.trim())
              .filter(Boolean)
              .join('/'))
      if (!fp) {
        counts.__ROOT__ = (counts.__ROOT__ || 0) + 1
      } else {
        const parts = fp.split('/').filter(Boolean)
        for (let i = 1; i <= parts.length; i++) {
          const prefix = parts.slice(0, i).join('/')
          counts[prefix] = (counts[prefix] || 0) + 1
        }
      }
    }
    return counts
  }, [charAssets, allCharFolders])

  const topCharFolders = useMemo(
    () => allCharFolders.filter((f) => !f.includes('/')),
    [allCharFolders]
  )

  const activeTopFolder =
    charFolderPath === '__ALL__' || charFolderPath === '__ROOT__'
      ? charFolderPath
      : charFolderPath.split('/')[0]

  const cascadingSubRows = useMemo(() => {
    if (charFolderPath === '__ALL__' || charFolderPath === '__ROOT__') return []
    const segs = charFolderPath.split('/').filter(Boolean)
    const rows: Array<{
      parentPath: string
      parentLabel: string
      selectedPath: string
      children: Array<{ path: string; name: string }>
    }> = []
    for (let lvl = 0; lvl < segs.length; lvl++) {
      const parentPath = segs.slice(0, lvl + 1).join('/')
      const children = allCharFolders
        .filter(
          (f) =>
            f.startsWith(parentPath + '/') &&
            !f.slice(parentPath.length + 1).includes('/')
        )
        .map((f) => ({ path: f, name: f.slice(parentPath.length + 1) }))
      if (children.length > 0) {
        const selectedAtNext =
          segs.length > lvl + 1 ? segs.slice(0, lvl + 2).join('/') : parentPath
        rows.push({
          parentPath,
          parentLabel: segs[lvl],
          selectedPath: selectedAtNext,
          children
        })
      }
    }
    return rows
  }, [charFolderPath, allCharFolders])

  const filteredCharAssets = useMemo(() => {
    const kw = charSearch.trim().toLowerCase()
    return charAssets.filter((c) => {
      const fp =
        c.folderPath ??
        (c.category === '默认' || c.category === '根目录'
          ? ''
          : c.category
              .split(' / ')
              .map((s) => s.trim())
              .filter(Boolean)
              .join('/'))
      const inFolder =
        charFolderPath === '__ALL__'
          ? true
          : charFolderPath === '__ROOT__'
            ? !fp
            : fp === charFolderPath || fp.startsWith(charFolderPath + '/')
      if (!inFolder) return false
      if (!kw) return true
      return (
        c.name.toLowerCase().includes(kw) ||
        c.category.toLowerCase().includes(kw) ||
        fp.toLowerCase().includes(kw)
      )
    })
  }, [charAssets, charFolderPath, charSearch])

  const selectedCharCount = Object.keys(selectedChars).length
  const weekUsedUsd = quota?.weekUsedUsd ?? 0
  const weeklyLimitUsd = quota?.weeklyLimitUsd ?? 20
  const weekRemainingUsd = quota?.weekRemainingUsd ?? Math.max(0, weeklyLimitUsd - weekUsedUsd)
  const isEmptyView = !activeSession || activeSession.messages.length === 0

  return (
    <div
      className="gpt-root"
      onDragOver={(e) => {
        e.preventDefault()
        setDraggingOver(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDraggingOver(false)
      }}
      onDrop={(e) => void handleDrop(e)}
    >
      {draggingOver && (
        <div className="gpt-drop-mask">
          <div className="gpt-drop-card">松手添加参考视频（提取文案与分镜）、平面参考图（改文案 + 换角色）或字幕</div>
        </div>
      )}

      {/* Floating Selection Bar (GPT-style) */}
      {selectionBar && (
        <div className="gpt-sel-bar" style={{ left: selectionBar.x, top: selectionBar.y }}>
          <button
            className="gpt-sel-btn"
            onClick={() => quoteIntoComposer(selectionBar.text)}
            type="button"
          >
            <Quote size={12} />
            添加到对话
          </button>
          <button
            className="gpt-sel-btn"
            onClick={() => {
              void navigator.clipboard.writeText(selectionBar.text)
              setSelectionBar(null)
            }}
            type="button"
          >
            <Copy size={12} />
            复制
          </button>
        </div>
      )}

      {/* Right-Click Context Menu */}
      {ctxMenu && (
        <div className="gpt-ctx-menu" style={{ left: ctxMenu.x, top: ctxMenu.y }}>
          {(ctxMenu.selectedText || ctxMenu.message?.content) && (
            <button
              className="gpt-ctx-item"
              onClick={() =>
                quoteIntoComposer(ctxMenu.selectedText || ctxMenu.message?.content || '')
              }
              type="button"
            >
              <Quote size={13} />
              {ctxMenu.selectedText ? '添加选中内容到对话' : '引用此条内容到对话'}
            </button>
          )}
          {(ctxMenu.selectedText || ctxMenu.message?.content) && (
            <button
              className="gpt-ctx-item"
              onClick={() =>
                quoteIntoComposer(
                  ctxMenu.selectedText || ctxMenu.message?.content || '',
                  '请帮我把上面这段文案改写得更口语自然、更有买量冲击力：'
                )
              }
              type="button"
            >
              <WandSparkles size={13} />
              基于此段润色改写
            </button>
          )}
          {ctxMenu.selectedText && (
            <button
              className="gpt-ctx-item"
              onClick={() => {
                void navigator.clipboard.writeText(ctxMenu.selectedText)
                setCtxMenu(null)
              }}
              type="button"
            >
              <Copy size={13} />
              复制选中文字
            </button>
          )}
          {ctxMenu.message?.content && (
            <button
              className="gpt-ctx-item"
              onClick={() => {
                const clean = splitContentAndHooks(ctxMenu.message?.content || '').cleanContent
                void navigator.clipboard.writeText(clean)
                setCtxMenu(null)
              }}
              type="button"
            >
              <FileText size={13} />
              复制整篇 Markdown
            </button>
          )}
          {ctxMenu.message?.role === 'assistant' && (
            <button
              className="gpt-ctx-item"
              onClick={() => {
                const id = ctxMenu.message!.id
                setCtxMenu(null)
                regenerateTurn(id)
              }}
              type="button"
            >
              <RotateCcw size={13} />
              重新生成此回复
            </button>
          )}
        </div>
      )}

      {/* Video Fullscreen Lightbox Modal */}
      {lightboxVideo && (
        <div className="gpt-video-lightbox" onClick={() => setLightboxVideo(null)}>
          <div
            style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                color: '#f4f4f5',
                fontSize: 13
              }}
            >
              <strong>{lightboxVideo.title}</strong>
              <button
                onClick={() => setLightboxVideo(null)}
                style={{
                  border: 'none',
                  background: 'rgba(255,255,255,0.14)',
                  color: '#fff',
                  borderRadius: 999,
                  padding: '4px 12px',
                  cursor: 'pointer',
                  fontSize: 12
                }}
                type="button"
              >
                关闭预览
              </button>
            </div>
            <video src={lightboxVideo.url} controls autoPlay playsInline />
          </div>
        </div>
      )}

      {/* Character Reference Gallery Modal */}
      {charModalOpen && (
        <div className="gpt-char-mask" onClick={() => setCharModalOpen(false)}>
          <div className="gpt-char-modal" onClick={(e) => e.stopPropagation()}>
            <div className="gpt-char-head">
              <div className="gpt-char-head-left">
                <h3>选择角色 / 素材参考图</h3>
                <span className="gpt-char-head-sub">支持跨多级目录多选并绑定替换角色</span>
              </div>
              <div className="gpt-char-head-right">
                <div className="gpt-char-search">
                  <Search size={13} className="gpt-char-search-icon" />
                  <input
                    placeholder="搜索角色 / MVP / 怪物…"
                    value={charSearch}
                    onChange={(e) => setCharSearch(e.target.value)}
                  />
                  {charSearch && (
                    <button
                      className="gpt-char-search-clear"
                      onClick={() => setCharSearch('')}
                      type="button"
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>
                <button
                  className="gpt-act-btn"
                  onClick={() => setCharModalOpen(false)}
                  type="button"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="gpt-char-nav-stack">
              <div className="gpt-char-tabs">
                <div className="gpt-char-tab-list">
                  <button
                    className={`gpt-char-tab ${activeTopFolder === '__ALL__' ? 'active' : ''}`}
                    onClick={() => setCharFolderPath('__ALL__')}
                    type="button"
                  >
                    <span>全部</span>
                    <em>{folderCounts.__ALL__ ?? 0}</em>
                  </button>
                  {topCharFolders.map((topFolder) => (
                    <button
                      key={topFolder}
                      className={`gpt-char-tab ${activeTopFolder === topFolder ? 'active' : ''}`}
                      onClick={() => setCharFolderPath(topFolder)}
                      type="button"
                    >
                      <span>{topFolder}</span>
                      <em>{folderCounts[topFolder] ?? 0}</em>
                    </button>
                  ))}
                  {(folderCounts.__ROOT__ ?? 0) > 0 && (
                    <button
                      className={`gpt-char-tab ${activeTopFolder === '__ROOT__' ? 'active' : ''}`}
                      onClick={() => setCharFolderPath('__ROOT__')}
                      type="button"
                    >
                      <span>根目录</span>
                      <em>{folderCounts.__ROOT__}</em>
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  <button
                    className="gpt-pill-btn"
                    onClick={() => void reloadCharacterLibrary()}
                    title="重新扫描公盘 07_角色模板 多级目录"
                    type="button"
                  >
                    <RefreshCw size={12} className={charLoading ? 'spin' : ''} />
                    刷新
                  </button>
                  <button
                    className="gpt-pill-btn"
                    onClick={() => void pickCustomLocalCharacter()}
                    type="button"
                  >
                    <FolderOpen size={12} />
                    本机选图
                  </button>
                </div>
              </div>

              {cascadingSubRows.map((row) => (
                <div className="gpt-char-subbar" key={row.parentPath}>
                  <span className="gpt-char-sublabel">{row.parentLabel} ▸</span>
                  <div className="gpt-char-sublist">
                    <button
                      className={`gpt-char-subpill ${row.selectedPath === row.parentPath ? 'active' : ''}`}
                      onClick={() => setCharFolderPath(row.parentPath)}
                      type="button"
                    >
                      <span>全部</span>
                      <em>{folderCounts[row.parentPath] ?? 0}</em>
                    </button>
                    {row.children.map((ch) => (
                      <button
                        key={ch.path}
                        className={`gpt-char-subpill ${row.selectedPath === ch.path ? 'active' : ''}`}
                        onClick={() => setCharFolderPath(ch.path)}
                        type="button"
                      >
                        <span>{ch.name}</span>
                        <em>{folderCounts[ch.path] ?? 0}</em>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="gpt-char-grid">
              {charLoading ? (
                <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '48px 0', color: '#71717a', fontSize: 13 }}>
                  <Loader2 size={18} className="spin" style={{ display: 'inline-block', marginRight: 6, verticalAlign: -3 }} />
                  正在扫描多级角色模板库…
                </div>
              ) : filteredCharAssets.length === 0 ? (
                <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '48px 20px', color: '#71717a', fontSize: 13 }}>
                  {charSearch.trim()
                    ? `未找到匹配「${charSearch.trim()}」的角色或怪物图片。`
                    : charFolderPath !== '__ALL__' && charFolderPath !== '__ROOT__'
                      ? `「${charFolderPath.split('/').join(' / ')}」文件夹当前为空，放入参考图后点右上角「刷新」即可显示。`
                      : '当前目录暂无角色图片，可点击右上角「本机选图」或在「设置」中检查角色模板目录。'}
                </div>
              ) : (
                filteredCharAssets.map((asset) => {
                  const isSel = Boolean(selectedChars[asset.path])
                  const fp = asset.folderPath ?? ''
                  const isPixel = fp.includes('像素')
                  const parts = fp.split('/').filter(Boolean)
                  const compactBadge =
                    parts.length === 0
                      ? '根目录'
                      : charFolderPath !== '__ALL__' && parts.length > 1
                        ? parts.slice(1).join('·')
                        : parts.join('·')
                  return (
                    <div
                      key={asset.path}
                      className={`gpt-char-card ${isSel ? 'selected' : ''}`}
                      onClick={() => toggleSelectChar(asset)}
                    >
                      {isSel && (
                        <span className="gpt-char-check">
                          <Check size={12} strokeWidth={2.6} />
                        </span>
                      )}
                      <img
                        className={`gpt-char-thumb ${isPixel ? 'pixel' : ''}`}
                        src={asset.thumbDataUrl}
                        alt={asset.name}
                        loading="lazy"
                      />
                      <div className="gpt-char-meta">
                        <span className="gpt-char-name" title={asset.name}>
                          @{asset.name}
                        </span>
                        <span className="gpt-char-style" title={asset.category}>
                          {compactBadge}
                        </span>
                      </div>
                    </div>
                  )
                })
              )}
            </div>

            <div className="gpt-char-foot">
              {selectedCharCount > 0 && (
                <div className="gpt-char-map-list">
                  {Object.values(selectedChars).map(({ asset, replaceTarget, customMode }) => {
                    const presetRest = PRESET_ROLE_TARGETS.filter(
                      (item) => !detectedScriptRoles.includes(item)
                    )
                    const allKnownOptions = [...detectedScriptRoles, ...presetRest]
                    const isCustom =
                      Boolean(customMode) ||
                      (Boolean(replaceTarget) && !allKnownOptions.includes(replaceTarget))

                    return (
                      <div className="gpt-char-map-row" key={asset.path}>
                        <span className="gpt-char-map-tag">
                          @{asset.name} ({asset.category})
                          <button
                            className="gpt-char-map-remove"
                            onClick={() => toggleSelectChar(asset)}
                            title="取消选择此角色"
                            type="button"
                          >
                            <X size={11} />
                          </button>
                        </span>
                        <span className="gpt-char-map-arrow">匹配脚本角色：</span>
                        {!isCustom ? (
                          <div className="gpt-char-select-wrap">
                            <button
                              className={`gpt-char-role-btn ${replaceTarget ? 'filled' : ''}`}
                              onClick={() =>
                                setOpenRoleMenuPath((cur) =>
                                  cur === asset.path ? null : asset.path
                                )
                              }
                              type="button"
                            >
                              <span>
                                {replaceTarget ||
                                  (detectedScriptRoles.length > 0
                                    ? '请选择要替换的脚本角色…'
                                    : '不指定（由 AI 自动匹配）')}
                              </span>
                              <ChevronDown size={13} className="gpt-char-role-chevron" />
                            </button>

                            {openRoleMenuPath === asset.path && (
                              <div className="gpt-role-popover">
                                <button
                                  className={`gpt-pop-item ${!replaceTarget ? 'selected' : ''}`}
                                  onClick={() => {
                                    setSelectedChars((prev) => ({
                                      ...prev,
                                      [asset.path]: { asset, replaceTarget: '', customMode: false }
                                    }))
                                    setOpenRoleMenuPath(null)
                                  }}
                                  type="button"
                                >
                                  <span>不指定（由 AI 自动分配）</span>
                                  {!replaceTarget && <Check size={13} />}
                                </button>

                                {detectedScriptRoles.length > 0 && (
                                  <>
                                    <div className="gpt-role-pop-group">✨ 当前脚本识别角色</div>
                                    {detectedScriptRoles.map((role) => (
                                      <button
                                        key={role}
                                        className={`gpt-pop-item ${replaceTarget === role ? 'selected' : ''}`}
                                        onClick={() => {
                                          setSelectedChars((prev) => ({
                                            ...prev,
                                            [asset.path]: { asset, replaceTarget: role, customMode: false }
                                          }))
                                          setOpenRoleMenuPath(null)
                                        }}
                                        type="button"
                                      >
                                        <span>{role}</span>
                                        {replaceTarget === role && <Check size={13} />}
                                      </button>
                                    ))}
                                  </>
                                )}

                                <div className="gpt-role-pop-group">常用角色定位</div>
                                {presetRest.map((role) => (
                                  <button
                                    key={role}
                                    className={`gpt-pop-item ${replaceTarget === role ? 'selected' : ''}`}
                                    onClick={() => {
                                      setSelectedChars((prev) => ({
                                        ...prev,
                                        [asset.path]: { asset, replaceTarget: role, customMode: false }
                                      }))
                                      setOpenRoleMenuPath(null)
                                    }}
                                    type="button"
                                  >
                                    <span>{role}</span>
                                    {replaceTarget === role && <Check size={13} />}
                                  </button>
                                ))}

                                <div className="ag-plugin-sep" />
                                <button
                                  className="gpt-pop-item"
                                  onClick={() => {
                                    setSelectedChars((prev) => ({
                                      ...prev,
                                      [asset.path]: { asset, replaceTarget: '', customMode: true }
                                    }))
                                    setOpenRoleMenuPath(null)
                                  }}
                                  type="button"
                                >
                                  <span style={{ color: '#2563eb', fontWeight: 500 }}>
                                    ✏️ 手动输入其他角色…
                                  </span>
                                </button>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="gpt-char-custom-wrap">
                            <input
                              className="gpt-char-map-input"
                              autoFocus
                              placeholder="输入要替换的角色（例如：插队路人 / 反派跟班）"
                              value={replaceTarget}
                              onChange={(e) =>
                                setSelectedChars((prev) => ({
                                  ...prev,
                                  [asset.path]: {
                                    asset,
                                    replaceTarget: e.target.value,
                                    customMode: true
                                  }
                                }))
                              }
                            />
                            <button
                              className="gpt-char-back-select"
                              onClick={() =>
                                setSelectedChars((prev) => ({
                                  ...prev,
                                  [asset.path]: { asset, replaceTarget: '', customMode: false }
                                }))
                              }
                              type="button"
                            >
                              列表选
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}

              <div className="gpt-char-actions">
                <span style={{ fontSize: 12, color: '#71717a' }}>
                  {selectedCharCount > 0
                    ? `已选 ${selectedCharCount} 个角色模板`
                    : '点击上方卡片选择 1 个或多个出镜角色'}
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    className="gpt-pill-btn"
                    onClick={() => setCharModalOpen(false)}
                    type="button"
                  >
                    取消
                  </button>
                  <button
                    className="gpt-pill-btn"
                    style={{
                      background: selectedCharCount > 0 ? '#18181b' : '#e4e4e7',
                      color: selectedCharCount > 0 ? '#ffffff' : '#a1a1aa',
                      borderColor: 'transparent',
                      padding: '0 16px'
                    }}
                    disabled={selectedCharCount === 0}
                    onClick={() => void confirmSelectedCharacters()}
                    type="button"
                  >
                    {charModalHookPrompt
                      ? /改图|海报|平面/.test(charModalHookPrompt)
                        ? '确认角色并生成改图方案'
                        : '确认角色并生成即梦脚本'
                      : `添加所选角色 (${selectedCharCount})`}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Left Sidebar */}
      <aside className={`gpt-sidebar ${sidebarOpen ? '' : 'collapsed'}`}>
        <div className="gpt-sidebar-top">
          <button className="gpt-new-chat-btn" onClick={startNewChat} type="button">
            <MessageSquarePlus size={15} />
            新对话
          </button>
        </div>

        <div className="gpt-session-list">
          {sessions.length === 0 ? (
            <div className="gpt-session-empty">暂无对话记录</div>
          ) : (
            <>
              <div className="gpt-session-label">对话列表</div>
              {sessions.map((s) => {
                const running = s.runState === 'thinking' || s.runState === 'streaming'
                const { dateBadge, topic } = getSessionTitleParts(s)
                const isEditing = editingSessionId === s.id
                return (
                  <div
                    key={s.id}
                    className={`gpt-session-item ${s.id === activeSessionId ? 'active' : ''}`}
                    onClick={() => setActiveSessionId(s.id)}
                    onDoubleClick={(e) => {
                      e.stopPropagation()
                      setEditingSessionId(s.id)
                      setEditingTitle(topic)
                    }}
                    title={`${dateBadge} · ${topic}（双击可重命名）`}
                  >
                    <span className="gpt-session-date">{dateBadge}</span>
                    {isEditing ? (
                      <input
                        className="gpt-session-rename-input"
                        autoFocus
                        value={editingTitle}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onBlur={() => commitSessionRename(s)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            commitSessionRename(s)
                          } else if (e.key === 'Escape') {
                            setEditingSessionId(null)
                          }
                        }}
                      />
                    ) : (
                      <span className="gpt-session-title">{topic}</span>
                    )}
                    {running ? (
                      <span className="gpt-session-running">
                        <Loader2 size={11} className="spin" />
                        {s.runState === 'thinking' ? '思考中' : '生成中'}
                      </span>
                    ) : (
                      !isEditing && (
                        <button
                          className="gpt-session-del"
                          onClick={(e) => {
                            e.stopPropagation()
                            if (activeSessionId === s.id) setActiveSessionId(null)
                            void api().aiChatDeleteSession(s.id)
                          }}
                          title="删除"
                          type="button"
                        >
                          <Trash2 size={13} />
                        </button>
                      )
                    )}
                  </div>
                )
              })}
            </>
          )}
        </div>

        <AntigravityQuotaFooter
          quota={quota}
          weekUsedUsd={weekUsedUsd}
          weeklyLimitUsd={weeklyLimitUsd}
          weekRemainingUsd={weekRemainingUsd}
          onOpenSettings={onOpenAppSettings}
        />
      </aside>

      {/* Main Canvas */}
      <section className="gpt-main">
        {!sidebarOpen && (
          <AntigravityQuotaFooter
            quota={quota}
            weekUsedUsd={weekUsedUsd}
            weeklyLimitUsd={weeklyLimitUsd}
            weekRemainingUsd={weekRemainingUsd}
            compactIconOnly
            onOpenSettings={onOpenAppSettings}
          />
        )}
        {isEmptyView ? (
          <div className="gpt-hero-center">
            <h1 className="gpt-hero-title">有什么可以帮你？</h1>

            <div className="gpt-hero-composer-wrap">{renderComposer()}</div>

            <div className="gpt-skill-pills">
              {QUICK_STARTER_PROMPTS.map((st) => (
                <button
                  key={st.id}
                  className="gpt-skill-pill"
                  onClick={() => void handleStarterClick(st)}
                  type="button"
                >
                  <StarterIcon kind={st.icon} />
                  {st.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            <div className="gpt-scroll" ref={scrollRef} onMouseUp={handleStreamMouseUp}>
              <div className="gpt-stream">
                {activeSession.messages.map((msg, msgIdx) => {
                  const isLastMessage = msgIdx === activeSession.messages.length - 1

                  if (msg.role === 'user') {
                    return (
                      <div
                        className="gpt-turn user"
                        key={msg.id}
                        onContextMenu={(e) => handleMessageContextMenu(e, msg)}
                      >
                        {msg.quote && <div className="gpt-turn-quote">“{msg.quote}”</div>}
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="gpt-turn-atts">
                            {msg.attachments.map((att) => {
                              if (att.kind === 'image' && att.dataUrl) {
                                return (
                                  <img
                                    key={att.id}
                                    className="gpt-att-img"
                                    src={att.dataUrl}
                                    alt={att.name}
                                  />
                                )
                              }
                              if (att.kind === 'video') {
                                return (
                                  <VideoPlayerAttachment
                                    key={att.id}
                                    att={att}
                                    onOpenLightbox={(url, title) => setLightboxVideo({ url, title })}
                                  />
                                )
                              }
                              return (
                                <div className="gpt-att-file" key={att.id}>
                                  <FileText size={13} />
                                  <span>{att.name}</span>
                                </div>
                              )
                            })}
                          </div>
                        )}
                        <div className="gpt-user-bubble">{msg.content}</div>
                      </div>
                    )
                  }

                  const msgRunning = msg.status === 'thinking' || msg.status === 'streaming'
                  const { cleanContent, hooks } = splitContentAndHooks(msg.content)
                  const isImageReply =
                    !/【口播型|【剧情/.test(cleanContent) &&
                    (/【平面参考图|原图文案|改图提示词|角色替换建议|海报版式/.test(cleanContent) ||
                      hooks.some(
                        (h) =>
                          h.kind === 'pick_image' &&
                          /角色.*(?:图|海报|平面|重绘|改图)|挑角色替换画面/.test(h.label + h.prompt)
                      ))
                  const isDramaReply =
                    !isImageReply &&
                    (hooks.some((h) => h.kind === 'pick_image' && /方向\s*\d/.test(h.label)) ||
                      (!/【口播型/.test(cleanContent) && /【剧情/.test(cleanContent)))
                  const hasDirectionCards =
                    /(?:^|\n)\s*(?:#{1,6}\s+|\*\*)?(?:🔥|✨|💡|🎯|🎬|🚀|⚡)?\s*方向\s*[1-9]\s*[:：\-—·.\s]+/u.test(
                      cleanContent
                    )
                  const visibleHooks = hasDirectionCards
                    ? hooks.filter((hk) => !/方向\s*[1-9]/.test(hk.label))
                    : hooks

                  return (
                    <div
                      className="gpt-turn assistant"
                      key={msg.id}
                      onContextMenu={(e) => handleMessageContextMenu(e, msg)}
                    >
                      <div className="gpt-assistant-header">
                        <span className="gpt-model-badge">{msg.model || 'Neon'}</span>
                        {msg.elapsedMs && !msgRunning ? (
                          <span>· {(msg.elapsedMs / 1000).toFixed(1)}s</span>
                        ) : null}
                      </div>

                      <ThinkingBlock msg={msg} runStartedAt={activeSession.runStartedAt} />

                      <div className="gpt-assistant-body">
                        {msg.error ? (
                          <div className="gpt-error-box">
                            <span>{msg.error}</span>
                            <button
                              className="gpt-text-link"
                              onClick={() => regenerateTurn(msg.id)}
                              type="button"
                            >
                              重试
                            </button>
                          </div>
                        ) : cleanContent ? (
                          <MarkdownView
                            content={cleanContent}
                            isDramaReply={isDramaReply}
                            isImageReply={isImageReply}
                            onSelectDirection={
                              !msgRunning
                                ? (dirNum, title, drama, imgMode) =>
                                    void triggerDirectionFromCard(
                                      dirNum,
                                      title,
                                      drama,
                                      imgMode,
                                      hooks
                                    )
                                : undefined
                            }
                            onPickCharacterForDirection={
                              !msgRunning
                                ? (dirNum, title) =>
                                    void openCharacterModal(
                                      `我选了【方向 ${dirNum}：${title}】并附上了角色参考图，请结合该角色输出可直接复制到即梦网页端的提示词与口播脚本。`
                                    )
                                : undefined
                            }
                            onImageCopyOnlyForDirection={
                              !msgRunning
                                ? (dirNum, title) =>
                                    void sendTurnWithPayload(
                                      `按【方向 ${dirNum}：${title}】帮我输出完整的改编分层平面文案（主标题/副标题/利益点角标/CTA按钮）及 EN/TH/ID/MS/ZH-TW 五语本地化对照表。`,
                                      pendingAttachments
                                    )
                                : undefined
                            }
                            dreaminaBridge={{
                              sessionId: activeSession.id,
                              sessionTitle: getSessionTitleParts(activeSession).topic,
                              messageId: msg.id,
                              sessionRefs: sessionDreaminaRefs,
                              dreamina: dreaminaSnap,
                              onPickMoreCharacters: () => void openCharacterModal('')
                            }}
                          />
                        ) : null}
                      </div>

                      {/* Action Toolbar */}
                      {!msgRunning && (cleanContent || msg.error) && (
                        <div className="gpt-turn-actions">
                          {cleanContent && (
                            <>
                              <button
                                className="gpt-act-btn"
                                onClick={() => {
                                  void navigator.clipboard.writeText(cleanContent)
                                  setCopiedMsgId(msg.id)
                                  window.setTimeout(
                                    () => setCopiedMsgId((cur) => (cur === msg.id ? null : cur)),
                                    1500
                                  )
                                }}
                                type="button"
                              >
                                {copiedMsgId === msg.id ? <Check size={13} /> : <Copy size={13} />}
                                {copiedMsgId === msg.id ? '已复制 Markdown' : '复制 Markdown'}
                              </button>
                              <button
                                className="gpt-act-btn"
                                onClick={() => quoteIntoComposer(cleanContent)}
                                type="button"
                              >
                                <Quote size={13} />
                                引用追问
                              </button>
                            </>
                          )}
                          <button
                            className="gpt-act-btn"
                            onClick={() => regenerateTurn(msg.id)}
                            type="button"
                          >
                            <RotateCcw size={13} />
                            重新生成
                          </button>
                        </div>
                      )}

                      {/* Interactive Next-Step Hooks (rendered on the latest completed assistant turn) */}
                      {!msgRunning && isLastMessage && visibleHooks.length > 0 && (
                        <div className="gpt-hooks-wrap">
                          <div className="gpt-hooks-list">
                            {visibleHooks.map((hk, hi) => (
                              <button
                                key={hi}
                                className={`gpt-hook-btn ${hk.kind === 'pick_image' ? 'pick-img' : ''}`}
                                onClick={() => void handleHookClick(hk)}
                                type="button"
                              >
                                {hk.kind === 'pick_image' ? (
                                  <ImagePlus size={13} />
                                ) : (
                                  <ArrowUpRight size={13} />
                                )}
                                <span>{hk.label}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="gpt-dock-bottom">
              <div className="gpt-dock-inner">{renderComposer()}</div>
            </div>
          </>
        )}
      </section>
    </div>
  )
}
