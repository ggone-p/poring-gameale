import { useEffect, useState } from 'react'
import {
  Check,
  FileCode2,
  Film,
  Globe,
  PanelLeft,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Sparkles,
  X
} from 'lucide-react'
import { AiChat } from './AiChat'
import {
  BUILTIN_AI_CHAT_PROJECTS,
  BUILTIN_PROMPT_MODULES,
  DEFAULT_AI_CHAT_SETTINGS,
  assembleAgentSystemPrompt,
  type AiCharacterAsset,
  type AiCharacterLibraryResponse,
  type AiChatAttachment,
  type AiChatQuotaInfo,
  type AiChatSession,
  type AiChatSettings,
  type AiHarnessSendPayload,
  type AiHarnessSnapshot,
  type PromptModuleId
} from '../../shared/aiChat'

function pickFilesViaDom(accept: string): Promise<AiChatAttachment[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.accept = accept
    input.onchange = async () => {
      const files = Array.from(input.files || [])
      const out: AiChatAttachment[] = []
      for (const f of files) {
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
        if (/\.(mp4|mov|m4v|webm)$/i.test(f.name) || f.type.startsWith('video/')) {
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
            // ignore
          }
          let videoDataUrl: string | undefined
          if (!serverTempPath && f.size <= 18 * 1024 * 1024) {
            videoDataUrl = await new Promise<string>((res) => {
              const r = new FileReader()
              r.onload = () => res(typeof r.result === 'string' ? r.result : '')
              r.readAsDataURL(f)
            })
          }
          out.push({
            id,
            kind: 'video',
            name: f.name,
            path: serverTempPath || `blob:${blobUrl}`,
            sizeBytes: f.size,
            videoDataUrl: videoDataUrl || undefined
          })
        } else if (/\.(png|jpe?g|webp)$/i.test(f.name) || f.type.startsWith('image/')) {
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
      resolve(out)
    }
    input.oncancel = () => resolve([])
    input.click()
  })
}

export function installWebSimulatorBridge(): void {
  if (window.assetUploader) return

  const listeners = new Set<(snap: AiHarnessSnapshot) => void>()
  const es = new EventSource('/api/sim/events')
  es.onmessage = (ev) => {
    try {
      const snap = JSON.parse(ev.data) as AiHarnessSnapshot
      for (const cb of listeners) cb(snap)
    } catch {
      // ignore
    }
  }

  const postJson = async <T,>(url: string, body?: unknown): Promise<T> => {
    const res = await fetch(url, {
      method: body !== undefined ? 'POST' : 'GET',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined
    })
    return (await res.json()) as T
  }

  const shim = {
    aiChatGetSettings: () => postJson<AiChatSettings>('/api/sim/settings'),
    aiChatSaveSettings: (patch: Partial<AiChatSettings>) => postJson<AiChatSettings>('/api/sim/settings', patch),
    aiChatSetKey: async (key: string) => {
      await postJson('/api/sim/key', { key })
    },
    aiChatQuota: () => postJson<AiChatQuotaInfo>('/api/sim/quota'),
    aiChatGetState: () => postJson<AiHarnessSnapshot>('/api/sim/state'),
    aiChatSendTurn: (payload: AiHarnessSendPayload) =>
      postJson<{ sessionId: string }>('/api/sim/send-turn', payload),
    aiChatAbortSession: async (sessionId: string) => {
      await postJson('/api/sim/abort', { sessionId })
    },
    aiChatDeleteSession: async (sessionId: string) => {
      await postJson('/api/sim/delete', { sessionId })
    },
    aiChatPatchSession: async (sessionId: string, patch: Partial<AiChatSession>) => {
      await postJson('/api/sim/patch', { sessionId, patch })
    },
    aiChatLoadCustomSkills: async () => [],
    aiChatSaveCustomSkills: async () => undefined,
    aiChatListCharacters: () => postJson<AiCharacterAsset[]>('/api/sim/characters'),
    aiChatGetCharacterLibrary: () =>
      postJson<AiCharacterLibraryResponse>('/api/sim/character-library'),
    aiChatPickImages: () => pickFilesViaDom('image/png,image/jpeg,image/webp'),
    aiChatPickFiles: () => pickFilesViaDom('image/*,video/*,.txt,.md,.srt,.csv,.json'),
    aiChatInspectFiles: (paths: string[]) => postJson<AiChatAttachment[]>('/api/sim/inspect', { paths }),
    mediaUrlForFile: async (path: string) => {
      if (path.startsWith('blob:')) return path.slice(5)
      return `/api/sim/media?path=${encodeURIComponent(path)}`
    },
    getPathForFile: () => '',
    onAiChatHarnessSync: (cb: (snap: AiHarnessSnapshot) => void) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    }
  }

  ;(window as unknown as { assetUploader: unknown }).assetUploader = shim
}

type PromptNavKey = `mod:${PromptModuleId}` | `proj:${string}`

export function SimulatorApp(): JSX.Element {
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<'general' | 'prompts'>('general')
  const [activePromptKey, setActivePromptKey] = useState<PromptNavKey>('mod:video_extract')
  const [keyInput, setKeyInput] = useState('')
  const [saveToast, setSaveToast] = useState('')
  const [simBusy, setSimBusy] = useState(false)
  const [settings, setSettings] = useState<AiChatSettings>(DEFAULT_AI_CHAT_SETTINGS)

  useEffect(() => {
    void window.assetUploader.aiChatGetSettings().then(setSettings)
  }, [])

  function openSettingsModal(defaultTab: 'general' | 'prompts' = 'general'): void {
    void window.assetUploader.aiChatGetSettings().then(setSettings)
    setSettingsTab(defaultTab)
    setSaveToast('')
    setSettingsOpen(true)
  }

  async function saveAllSettings(): Promise<void> {
    if (keyInput.trim()) {
      await window.assetUploader.aiChatSetKey(keyInput.trim())
      setKeyInput('')
    }
    const next = await window.assetUploader.aiChatSaveSettings({
      baseUrl: settings.baseUrl,
      weeklyLimitUsd: settings.weeklyLimitUsd,
      videoExtractFps: settings.videoExtractFps || 3,
      characterRefDir: settings.characterRefDir,
      playbookDir: settings.playbookDir,
      neonModelId: settings.neonModelId,
      carbonModelId: settings.carbonModelId,
      promptModules: settings.promptModules ?? {},
      projectPrompts: settings.projectPrompts ?? {}
    })
    setSettings(next)
    window.dispatchEvent(new CustomEvent('poring-ai-settings-updated', { detail: next }))
    setSaveToast('已保存并实时生效')
    window.setTimeout(() => setSaveToast(''), 2000)
  }

  async function runSampleVideoTest(): Promise<void> {
    if (simBusy) return
    setSimBusy(true)
    try {
      const res = await fetch('/api/sim/sample-video')
      const data = (await res.json()) as { attachment?: AiChatAttachment }
      if (!data.attachment?.path) return
      const videoUrl = `/api/sim/media?path=${encodeURIComponent(data.attachment.path)}`
      const frames: Array<{ timestampSec: number; dataUrl: string }> = []
      const contactSheets: string[] = []
      let width = 0
      let height = 0
      let duration = 0
      let sampledCount = 0
      const targetFps = settings.videoExtractFps || 3

      await new Promise<void>((resolve) => {
        const v = document.createElement('video')
        v.crossOrigin = 'anonymous'
        v.muted = true
        v.preload = 'auto'
        v.src = videoUrl
        v.onerror = () => resolve()
        v.onloadeddata = async () => {
          duration = Number.isFinite(v.duration) ? v.duration : 0
          width = v.videoWidth || 0
          height = v.videoHeight || 0
          if (duration > 0 && width > 0 && height > 0) {
            const idealTotal = Math.max(1, Math.ceil(duration * targetFps))
            sampledCount = Math.min(180, idealTotal)
            const stepSec = idealTotal <= 180 ? 1 / targetFps : duration / sampledCount
            const cols = targetFps === 3 ? 3 : 2
            const rows = 2
            const cells = cols * rows
            const scale = Math.min(1, 320 / Math.max(width, height))
            const cw = Math.max(2, Math.round(width * scale))
            const ch = Math.max(2, Math.round(height * scale))
            const sheet = document.createElement('canvas')
            sheet.width = cw * cols
            sheet.height = ch * rows
            const sctx = sheet.getContext('2d')
            const thumb = document.createElement('canvas')
            thumb.width = cw
            thumb.height = ch
            const tctx = thumb.getContext('2d')
            const uiStride = Math.max(1, Math.floor(sampledCount / 24))

            if (sctx) {
              sctx.fillStyle = '#09090b'
              sctx.fillRect(0, 0, sheet.width, sheet.height)
              for (let i = 0; i < sampledCount; i++) {
                const ts = Math.min(Math.max(0.08, duration - 0.05), i * stepSec + 0.08)
                await Promise.race([
                  new Promise<void>((r) => {
                    const h = (): void => {
                      v.removeEventListener('seeked', h)
                      r()
                    }
                    v.addEventListener('seeked', h)
                    v.currentTime = ts
                  }),
                  new Promise<void>((r) => setTimeout(r, 1200))
                ])
                const slot = i % cells
                const ox = (slot % cols) * cw
                const oy = Math.floor(slot / cols) * ch
                sctx.drawImage(v, ox, oy, cw, ch)
                sctx.fillStyle = 'rgba(0,0,0,0.72)'
                sctx.fillRect(ox + 4, oy + 4, 52, 17)
                sctx.fillStyle = '#facc15'
                sctx.font = 'bold 11px ui-monospace, monospace'
                sctx.fillText(`${ts.toFixed(2)}s`, ox + 8, oy + 16)

                if (tctx && (i % uiStride === 0 || i === sampledCount - 1)) {
                  tctx.drawImage(v, 0, 0, cw, ch)
                  frames.push({ timestampSec: Number(ts.toFixed(2)), dataUrl: thumb.toDataURL('image/webp', 0.72) })
                }
                if (slot === cells - 1 || i === sampledCount - 1) {
                  contactSheets.push(sheet.toDataURL('image/jpeg', 0.8))
                  sctx.fillStyle = '#09090b'
                  sctx.fillRect(0, 0, sheet.width, sheet.height)
                }
              }
            }
          }
          resolve()
        }
      })

      const enriched: AiChatAttachment = {
        ...data.attachment,
        width,
        height,
        durationSec: duration,
        extractFps: targetFps,
        extractedFrameCount: sampledCount,
        frames,
        contactSheets
      }
      const turnRes = await window.assetUploader.aiChatSendTurn({
        projectId: 'ro-go',
        skillId: 'unified',
        modelSlot: settings.defaultModelSlot || 'neon',
        systemPrompt: assembleAgentSystemPrompt('ro-go', settings),
        content: '请帮我分析这个视频，自动判断属于「口播型」还是「剧情/AI短剧型」，提取对应的口播文案和镜头脚本，再给我 5 个改编创意方向（70% 结合我们现有吸量卖点，30% 你自由发挥）。',
        attachments: [enriched]
      })
      window.dispatchEvent(new CustomEvent('poring-ai-select-session', { detail: turnRes.sessionId }))
    } finally {
      setSimBusy(false)
    }
  }

  async function runSampleLocalizationTest(): Promise<void> {
    if (simBusy) return
    setSimBusy(true)
    try {
      const turnRes = await window.assetUploader.aiChatSendTurn({
        projectId: 'ro-go',
        skillId: 'unified',
        modelSlot: settings.defaultModelSlot || 'neon',
        systemPrompt: assembleAgentSystemPrompt('ro-go', settings),
        content:
          '请把这组花字按原序号本地化为 EN、TH、ID、MY、ZH（台湾繁中），注意泰语保留常用英文 RO 专名：\n【01】开局白送 4000 抽！\n【02】193 满攻速，刀刀暴击秒巴风特！\n【03】输入礼包码 ROGO777 领钻石！\n【04】睡觉挂机也能狂掉 MVP 卡！'
      })
      window.dispatchEvent(new CustomEvent('poring-ai-select-session', { detail: turnRes.sessionId }))
    } finally {
      setSimBusy(false)
    }
  }

  async function clearAllSimSessions(): Promise<void> {
    await fetch('/api/sim/reset', { method: 'POST' })
  }

  // Resolve active module or project inside Prompt Studio
  const isModSelected = activePromptKey.startsWith('mod:')
  const selectedMod = isModSelected
    ? BUILTIN_PROMPT_MODULES.find((m) => `mod:${m.id}` === activePromptKey) ?? BUILTIN_PROMPT_MODULES[0]
    : null
  const selectedProj = !isModSelected
    ? BUILTIN_AI_CHAT_PROJECTS.find((p) => `proj:${p.id}` === activePromptKey) ?? BUILTIN_AI_CHAT_PROJECTS[0]
    : null

  const currentPromptValue = selectedMod
    ? settings.promptModules?.[selectedMod.id] ?? selectedMod.defaultContent
    : selectedProj
      ? settings.projectPrompts?.[selectedProj.id] ?? selectedProj.contextPrompt
      : ''

  const isCurrentPromptModified = selectedMod
    ? Boolean(
        settings.promptModules?.[selectedMod.id] &&
          settings.promptModules[selectedMod.id]!.trim() !== selectedMod.defaultContent.trim()
      )
    : selectedProj
      ? Boolean(
          settings.projectPrompts?.[selectedProj.id] &&
            settings.projectPrompts[selectedProj.id]!.trim() !== selectedProj.contextPrompt.trim()
        )
      : false

  function updateCurrentPromptText(val: string): void {
    if (selectedMod) {
      setSettings((prev) => ({
        ...prev,
        promptModules: { ...(prev.promptModules ?? {}), [selectedMod.id]: val }
      }))
    } else if (selectedProj) {
      setSettings((prev) => ({
        ...prev,
        projectPrompts: { ...(prev.projectPrompts ?? {}), [selectedProj.id]: val }
      }))
    }
  }

  function resetCurrentPromptToDefault(): void {
    if (selectedMod) {
      setSettings((prev) => {
        const nextMods = { ...(prev.promptModules ?? {}) }
        delete nextMods[selectedMod.id]
        return { ...prev, promptModules: nextMods }
      })
    } else if (selectedProj) {
      setSettings((prev) => {
        const nextProjs = { ...(prev.projectPrompts ?? {}) }
        delete nextProjs[selectedProj.id]
        return { ...prev, projectPrompts: nextProjs }
      })
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: '100vw', height: '100vh', overflow: 'hidden', background: '#fff' }}>
      {/* Simulator Top Studio Bar */}
      <header
        style={{
          height: 44,
          padding: '0 14px',
          background: '#141416',
          color: '#f4f4f5',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: 12.5,
          flexShrink: 0
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, whiteSpace: 'nowrap', overflow: 'hidden' }}>
          <button
            onClick={() => setSidebarOpen((v) => !v)}
            style={{ background: 'rgba(255,255,255,0.1)', border: 'none', color: '#fff', borderRadius: 6, width: 28, height: 28, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
            title="展开/收起侧栏"
            type="button"
          >
            <PanelLeft size={15} />
          </button>
          <Sparkles size={14} style={{ color: '#60a5fa', flexShrink: 0 }} />
          <strong style={{ fontWeight: 600 }}>波利 Agent 实时演练窗</strong>
          <span style={{ color: '#a1a1aa', fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis' }}>（0.1s 热更新，跑顺后再打 exe）</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, whiteSpace: 'nowrap' }}>
          <button
            onClick={() => void runSampleVideoTest()}
            disabled={simBusy}
            style={{ height: 28, padding: '0 10px', borderRadius: 999, border: '1px solid rgba(96,165,250,0.4)', background: 'rgba(37,99,235,0.22)', color: '#bfdbfe', fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }}
            type="button"
          >
            <Film size={13} />
            {simBusy ? '加载中…' : '一键测视频提取 (GOV135_V01)'}
          </button>
          <button
            onClick={() => void runSampleLocalizationTest()}
            disabled={simBusy}
            style={{ height: 28, padding: '0 10px', borderRadius: 999, border: '1px solid rgba(52,211,153,0.35)', background: 'rgba(5,150,105,0.2)', color: '#a7f3d0', fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }}
            type="button"
          >
            <Globe size={13} />
            一键测五语本地化
          </button>
          <button
            onClick={() => void clearAllSimSessions()}
            style={{ height: 28, padding: '0 10px', borderRadius: 999, border: '1px solid rgba(255,255,255,0.14)', background: 'transparent', color: '#d4d4d8', fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}
            type="button"
          >
            <RotateCcw size={12} />
            重置会话
          </button>
          <button
            onClick={() => openSettingsModal('prompts')}
            style={{ height: 28, padding: '0 11px', borderRadius: 999, border: '1px solid rgba(255,255,255,0.18)', background: 'rgba(255,255,255,0.08)', color: '#f4f4f5', fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }}
            type="button"
          >
            <Settings size={12} />
            设置与提示词
          </button>
        </div>
      </header>

      <AiChat sidebarOpen={sidebarOpen} onOpenAppSettings={() => openSettingsModal('general')} />

      {settingsOpen && (
        <div className="ag-settings-mask" onClick={() => setSettingsOpen(false)}>
          <div className="ag-settings-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ag-settings-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <strong style={{ fontSize: 15, color: '#141416' }}>波利 Agent 设置中心</strong>
                <div className="ag-settings-tabs">
                  <button
                    className={`ag-settings-tab ${settingsTab === 'general' ? 'active' : ''}`}
                    onClick={() => setSettingsTab('general')}
                    type="button"
                  >
                    <SlidersHorizontal size={13} />
                    基础与抽帧设置
                  </button>
                  <button
                    className={`ag-settings-tab ${settingsTab === 'prompts' ? 'active' : ''}`}
                    onClick={() => setSettingsTab('prompts')}
                    type="button"
                  >
                    <FileCode2 size={13} />
                    对话提示词模块
                  </button>
                </div>
              </div>
              <button
                className="gpt-act-btn"
                onClick={() => setSettingsOpen(false)}
                type="button"
              >
                <X size={16} />
              </button>
            </div>

            <div className="ag-settings-body">
              {settingsTab === 'general' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                    <label style={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, fontWeight: 600, color: '#27272a' }}>
                      API Key 或网关连接串
                      <input
                        type="password"
                        placeholder='已加载密钥，粘贴新 sk-... 或 {"_type":"newapi_channel_conn",...} 可覆盖'
                        value={keyInput}
                        onChange={(e) => setKeyInput(e.target.value)}
                        style={{ height: 36, padding: '0 12px', borderRadius: 9, border: '1px solid #e4e4e7', fontSize: 13, outline: 'none' }}
                      />
                    </label>

                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, fontWeight: 600, color: '#27272a' }}>
                      视频默认抽帧率（每秒帧数）
                      <select
                        value={settings.videoExtractFps || 3}
                        onChange={(e) =>
                          setSettings((prev) => ({
                            ...prev,
                            videoExtractFps: Math.max(1, Number(e.target.value) || 3)
                          }))
                        }
                        style={{ height: 36, padding: '0 10px', borderRadius: 9, border: '1px solid #e4e4e7', fontSize: 13, background: '#fff', outline: 'none' }}
                      >
                        <option value={1}>1s / 1 帧 (1 fps · 省流)</option>
                        <option value={2}>1s / 2 帧 (2 fps)</option>
                        <option value={3}>1s / 3 帧 (3 fps · 默认推荐)</option>
                        <option value={4}>1s / 4 帧 (4 fps · 高密卡点)</option>
                        <option value={6}>1s / 6 帧 (6 fps · 逐帧极细)</option>
                      </select>
                    </label>

                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, fontWeight: 600, color: '#27272a' }}>
                      每周金额额度上限（$ / 周，周一零点重置）
                      <input
                        type="number"
                        min={0.5}
                        step={0.5}
                        value={settings.weeklyLimitUsd}
                        onChange={(e) =>
                          setSettings((prev) => ({
                            ...prev,
                            weeklyLimitUsd: Math.max(0.5, Number(e.target.value) || 20)
                          }))
                        }
                        style={{ height: 36, padding: '0 12px', borderRadius: 9, border: '1px solid #e4e4e7', fontSize: 13, outline: 'none' }}
                      />
                    </label>

                    <label style={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, fontWeight: 600, color: '#27272a' }}>
                      角色参考图公盘目录（支持多风格子文件夹自动分类）
                      <input
                        value={settings.characterRefDir}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, characterRefDir: e.target.value }))
                        }
                        style={{ height: 36, padding: '0 12px', borderRadius: 9, border: '1px solid #e4e4e7', fontSize: 12.5, outline: 'none' }}
                      />
                    </label>

                    <label style={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, fontWeight: 600, color: '#27272a' }}>
                      每周高消耗爆款复盘库目录（自动挂载 &lt;项目&gt;_爆款复盘库.md）
                      <input
                        value={settings.playbookDir}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, playbookDir: e.target.value }))
                        }
                        style={{ height: 36, padding: '0 12px', borderRadius: 9, border: '1px solid #e4e4e7', fontSize: 12.5, outline: 'none' }}
                      />
                    </label>

                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, fontWeight: 600, color: '#27272a' }}>
                      Neon 主力模型 ID
                      <input
                        value={settings.neonModelId}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, neonModelId: e.target.value }))
                        }
                        style={{ height: 36, padding: '0 12px', borderRadius: 9, border: '1px solid #e4e4e7', fontSize: 12.5, outline: 'none' }}
                      />
                    </label>

                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, fontWeight: 600, color: '#27272a' }}>
                      Carbon 精修模型 ID
                      <input
                        value={settings.carbonModelId}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, carbonModelId: e.target.value }))
                        }
                        style={{ height: 36, padding: '0 12px', borderRadius: 9, border: '1px solid #e4e4e7', fontSize: 12.5, outline: 'none' }}
                      />
                    </label>
                  </div>
                </div>
              ) : (
                <div className="ag-prompt-studio">
                  <div className="ag-prompt-nav">
                    <div className="ag-prompt-nav-group">工作流规则模块 (5)</div>
                    {BUILTIN_PROMPT_MODULES.map((mod) => {
                      const key: PromptNavKey = `mod:${mod.id}`
                      const modified = Boolean(
                        settings.promptModules?.[mod.id] &&
                          settings.promptModules[mod.id]!.trim() !== mod.defaultContent.trim()
                      )
                      return (
                        <button
                          key={key}
                          className={`ag-prompt-nav-item ${activePromptKey === key ? 'active' : ''}`}
                          onClick={() => setActivePromptKey(key)}
                          type="button"
                        >
                          <div className="ag-prompt-nav-top">
                            <span className="ag-prompt-nav-title">{mod.title}</span>
                            <span className={`ag-prompt-nav-badge ${modified ? 'modified' : ''}`}>
                              {modified ? '已改' : mod.badge}
                            </span>
                          </div>
                        </button>
                      )
                    })}

                    <div className="ag-prompt-nav-group" style={{ marginTop: 8 }}>
                      项目卖点与背景模块 ({BUILTIN_AI_CHAT_PROJECTS.length})
                    </div>
                    {BUILTIN_AI_CHAT_PROJECTS.map((proj) => {
                      const key: PromptNavKey = `proj:${proj.id}`
                      const modified = Boolean(
                        settings.projectPrompts?.[proj.id] &&
                          settings.projectPrompts[proj.id]!.trim() !== proj.contextPrompt.trim()
                      )
                      return (
                        <button
                          key={key}
                          className={`ag-prompt-nav-item ${activePromptKey === key ? 'active' : ''}`}
                          onClick={() => setActivePromptKey(key)}
                          type="button"
                        >
                          <div className="ag-prompt-nav-top">
                            <span className="ag-prompt-nav-title">{proj.shortLabel} 卖点库</span>
                            <span className={`ag-prompt-nav-badge ${modified ? 'modified' : ''}`}>
                              {modified ? '已改' : proj.prefixes.split('/')[0].trim()}
                            </span>
                          </div>
                        </button>
                      )
                    })}
                  </div>

                  <div className="ag-prompt-editor-pane">
                    <div className="ag-prompt-editor-head">
                      <div>
                        <strong style={{ fontSize: 13.5, color: '#141416' }}>
                          {selectedMod ? selectedMod.title : `${selectedProj?.name} 卖点背景`}
                        </strong>
                        <div style={{ fontSize: 12, color: '#71717a', marginTop: 2 }}>
                          {selectedMod
                            ? selectedMod.description
                            : `前缀 ${selectedProj?.prefixes} · 切换至此项目时自动拼入对话底座`}
                        </div>
                      </div>
                      {isCurrentPromptModified && (
                        <button
                          className="gpt-pill-btn"
                          onClick={resetCurrentPromptToDefault}
                          type="button"
                        >
                          <RotateCcw size={12} />
                          恢复此模块默认
                        </button>
                      )}
                    </div>

                    <textarea
                      className="ag-prompt-textarea"
                      value={currentPromptValue}
                      onChange={(e) => updateCurrentPromptText(e.target.value)}
                      spellCheck={false}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="ag-settings-foot">
              <span style={{ fontSize: 12, color: saveToast ? '#059669' : '#71717a', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                {saveToast ? (
                  <>
                    <Check size={13} />
                    {saveToast}
                  </>
                ) : (
                  '提示词模块与抽帧参数支持热修改，保存后下一句对话立即生效。'
                )}
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  className="gpt-pill-btn"
                  onClick={() => setSettingsOpen(false)}
                  type="button"
                >
                  关闭
                </button>
                <button
                  className="gpt-pill-btn"
                  style={{ background: '#18181b', color: '#ffffff', borderColor: '#18181b', padding: '0 16px' }}
                  onClick={() => void saveAllSettings()}
                  type="button"
                >
                  保存并应用
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
