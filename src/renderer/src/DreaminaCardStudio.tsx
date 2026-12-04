import { useEffect, useMemo, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  ExternalLink,
  Film,
  FolderOpen,
  ImagePlus,
  Loader2,
  Mic,
  Music,
  RefreshCw,
  Sparkles,
  Volume2,
  WandSparkles
} from 'lucide-react'
import { extractSpokenDialogueFromVoicePrompt } from '../../shared/aiChat'
import type {
  DreaminaJobState,
  DreaminaModelItem,
  DreaminaRefInput,
  DreaminaSyncSnapshot,
  DreaminaTaskKind
} from '../../shared/dreamina'

const api = (): Window['assetUploader'] => window.assetUploader

export function detectDreaminaCardKind(
  cardTitle: string,
  code: string,
  isAlreadyShortSubs: boolean
): DreaminaTaskKind | null {
  if (isAlreadyShortSubs) return null
  if (/原片口播|原图文案|原图现有文案|分层文案|直接贴入PS|短字幕/i.test(cardTitle)) {
    return null
  }
  if (/配乐|BGM|音乐.*提示词/i.test(cardTitle)) {
    return 'music'
  }
  if (/改图|生图|重绘|海报.*提示词|平面.*提示词/i.test(cardTitle)) {
    return 'image'
  }
  if (
    /即梦.*提示词|视频提示词|直播前贴|分镜提示词|Part\s*\d/i.test(cardTitle) ||
    /【画面设置】|【角色引用】|【声音要求】|明确切镜至/.test(code)
  ) {
    return 'video'
  }
  if (
    /即梦语音|语音配音|配音|口播|复制稿|台词|旁白|TTS/i.test(cardTitle) ||
    /【声音与口播风格】/.test(code)
  ) {
    if (code.trim().length >= 8) return 'tts'
  }
  return null
}

const MODE_LABELS: Record<string, string> = {
  m2v: '多模态参考角色 (m2v)',
  first_last_frame: '首尾帧生视频',
  t2v: '纯文生视频 (t2v)',
  i2i: '参考图改版 (i2i)',
  t2i: '文生图 (t2i)',
  tts: '智能配音 (TTS)',
  music: 'AI 配乐生成'
}

function inferRatioFromPrompt(code: string): string | undefined {
  const m = /\b(9:16|16:9|1:1|4:3|3:4|21:9)\b/.exec(code)
  return m?.[1]
}

function inferDurationFromPrompt(code: string): number | undefined {
  const m = /(?:约\s*)?(\d{1,2})\s*(?:秒|s\b)/i.exec(code)
  if (!m) return undefined
  const n = Number(m[1])
  return Number.isFinite(n) && n >= 2 && n <= 30 ? n : undefined
}

function buildDurationOptions(
  values?: string[],
  min?: number,
  max?: number,
  step?: number
): number[] {
  if (values && values.length > 0) {
    const nums = values.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0)
    if (nums.length > 0) return nums
  }
  if (typeof min === 'number' && typeof max === 'number' && max >= min) {
    const st = step && step > 0 ? step : 1
    const out: number[] = []
    for (let d = min; d <= max && out.length < 20; d += st) {
      out.push(Number(d.toFixed(1)))
    }
    return out
  }
  return []
}

export function DreaminaCardStudio({
  taskKey,
  sessionId,
  sessionTitle,
  cardTitle,
  code,
  defaultKind,
  sessionRefs,
  dreamina,
  onPickMoreCharacters
}: {
  taskKey: string
  sessionId?: string
  sessionTitle?: string
  cardTitle: string
  code: string
  defaultKind: DreaminaTaskKind
  sessionRefs: DreaminaRefInput[]
  dreamina: DreaminaSyncSnapshot | null
  onPickMoreCharacters?: () => void
}): JSX.Element {
  const [kind, setKind] = useState<DreaminaTaskKind>(defaultKind)
  const [selectedModel, setSelectedModel] = useState<string>('')
  const [selectedMode, setSelectedMode] = useState<string>('')
  const [selectedRatio, setSelectedRatio] = useState<string>('')
  const [selectedResolution, setSelectedResolution] = useState<string>('')
  const [selectedDuration, setSelectedDuration] = useState<number>(0)
  const [selectedVoice, setSelectedVoice] = useState<string>('')
  const [voiceFilter, setVoiceFilter] = useState<string>('')
  const [disabledRefTags, setDisabledRefTags] = useState<Record<string, boolean>>({})
  const [busyLocal, setBusyLocal] = useState(false)
  const [localErr, setLocalErr] = useState<string>('')
  const [previewMediaUrl, setPreviewMediaUrl] = useState<string>('')

  const fullTaskKey = `${taskKey}:${kind}`
  const job: DreaminaJobState | undefined = dreamina?.jobs?.[fullTaskKey]
  const auth = dreamina?.auth
  const catalog = dreamina?.catalog

  // Extract @Role mentions in this card's prompt
  const promptRoleMentions = useMemo(() => {
    const found = new Set<string>()
    const re = /@([A-Za-z0-9_\u4e00-\u9fa5]+)/g
    let m: RegExpExecArray | null
    while ((m = re.exec(code)) !== null) {
      found.add(m[1])
    }
    return Array.from(found)
  }, [code])

  // Candidate reference images from the current conversation
  const candidateRefs = useMemo(() => {
    if (kind !== 'video' && kind !== 'image') return []
    const byTag = new Map<string, DreaminaRefInput>()
    for (const r of sessionRefs) {
      byTag.set(r.tag, r)
    }
    // Sort refs explicitly mentioned via @Tag in this prompt to the front
    return Array.from(byTag.values()).sort((a, b) => {
      const aMentioned = promptRoleMentions.includes(a.tag) ? 0 : 1
      const bMentioned = promptRoleMentions.includes(b.tag) ? 0 : 1
      return aMentioned - bMentioned
    })
  }, [kind, sessionRefs, promptRoleMentions])

  // By default: enable mentioned @Role refs (or all character/poster refs for image mode)
  const activeRefs = useMemo(() => {
    return candidateRefs.filter((r) => {
      if (r.tag in disabledRefTags) return !disabledRefTags[r.tag]
      if (kind === 'image') return true
      if (promptRoleMentions.length > 0) return promptRoleMentions.includes(r.tag)
      return r.tag !== '参考原图'
    })
  }, [candidateRefs, disabledRefTags, kind, promptRoleMentions])

  const missingMentionedTags = useMemo(
    () => promptRoleMentions.filter((t) => !candidateRefs.some((r) => r.tag === t)),
    [promptRoleMentions, candidateRefs]
  )

  const modelList: DreaminaModelItem[] = useMemo(() => {
    if (!catalog) return []
    if (kind === 'video') return catalog.videoModels
    if (kind === 'image') return catalog.imageModels
    if (kind === 'music') {
      return catalog.audioModels.filter((m) => m.modes.some((md) => md.name === 'music'))
    }
    return []
  }, [catalog, kind])

  // Auto-select best matching model when catalog loads or kind changes
  useEffect(() => {
    if (!modelList.length) {
      setSelectedModel('')
      return
    }
    if (selectedModel && modelList.some((m) => m.model === selectedModel)) return
    if (kind === 'video' && activeRefs.length > 0) {
      const m2vCapable = modelList.find((m) => m.modes.some((md) => md.name === 'm2v'))
      if (m2vCapable) {
        setSelectedModel(m2vCapable.model)
        return
      }
    }
    if (kind === 'image' && activeRefs.length > 0) {
      const i2iCapable = modelList.find((m) => m.modes.some((md) => md.name === 'i2i'))
      if (i2iCapable) {
        setSelectedModel(i2iCapable.model)
        return
      }
    }
    setSelectedModel(modelList[0].model)
  }, [modelList, kind, activeRefs.length, selectedModel])

  const currentModelObj = useMemo(
    () => modelList.find((m) => m.model === selectedModel) || modelList[0],
    [modelList, selectedModel]
  )

  const availableModes = useMemo(() => {
    if (kind === 'tts') return [{ name: 'tts', flags: [] }]
    if (kind === 'music') {
      return (currentModelObj?.modes || []).filter((m) => m.name === 'music')
    }
    const rawModes = currentModelObj?.modes || []
    if (activeRefs.length === 0) {
      const noRef = rawModes.filter((m) => m.name === 't2v' || m.name === 't2i')
      return noRef.length ? noRef : rawModes
    }
    const withRef = rawModes.filter((m) => m.name !== 't2v' && m.name !== 't2i')
    return withRef.length ? withRef : rawModes
  }, [kind, currentModelObj, activeRefs.length])

  useEffect(() => {
    if (!availableModes.length) {
      setSelectedMode('')
      return
    }
    if (selectedMode && availableModes.some((m) => m.name === selectedMode)) return
    if (kind === 'video' && activeRefs.length > 0) {
      const m2v = availableModes.find((m) => m.name === 'm2v')
      if (m2v) {
        setSelectedMode('m2v')
        return
      }
    }
    if (kind === 'image' && activeRefs.length > 0) {
      const i2i = availableModes.find((m) => m.name === 'i2i')
      if (i2i) {
        setSelectedMode('i2i')
        return
      }
    }
    setSelectedMode(availableModes[0].name)
  }, [availableModes, kind, activeRefs.length, selectedMode])

  const currentModeObj = useMemo(
    () => availableModes.find((m) => m.name === selectedMode) || availableModes[0],
    [availableModes, selectedMode]
  )

  const ratioOptions = useMemo(() => {
    const f = currentModeObj?.flags.find((fl) => fl.flag === 'ratio')
    return f?.values || []
  }, [currentModeObj])

  const resolutionOptions = useMemo(() => {
    const f = currentModeObj?.flags.find((fl) => fl.flag === 'resolution')
    return f?.values || []
  }, [currentModeObj])

  const durationOptions = useMemo(() => {
    const f = currentModeObj?.flags.find((fl) => fl.flag === 'duration')
    if (!f) return []
    return buildDurationOptions(f.values, f.min, f.max, f.step)
  }, [currentModeObj])

  useEffect(() => {
    if (!ratioOptions.length) {
      setSelectedRatio('')
      return
    }
    if (selectedRatio && ratioOptions.includes(selectedRatio)) return
    const hinted = inferRatioFromPrompt(code)
    if (hinted && ratioOptions.includes(hinted)) {
      setSelectedRatio(hinted)
    } else if (ratioOptions.includes('9:16') && kind === 'video') {
      setSelectedRatio('9:16')
    } else {
      setSelectedRatio(ratioOptions[0])
    }
  }, [ratioOptions, code, kind, selectedRatio])

  useEffect(() => {
    if (!resolutionOptions.length) {
      setSelectedResolution('')
      return
    }
    if (selectedResolution && resolutionOptions.includes(selectedResolution)) return
    const pref = resolutionOptions.find((r) => /720|1080|2k|1k/i.test(r)) || resolutionOptions[0]
    setSelectedResolution(pref)
  }, [resolutionOptions, selectedResolution])

  useEffect(() => {
    if (!durationOptions.length) {
      setSelectedDuration(0)
      return
    }
    if (selectedDuration && durationOptions.includes(selectedDuration)) return
    const hinted = inferDurationFromPrompt(code)
    if (hinted) {
      // Pick closest allowed duration
      let best = durationOptions[0]
      for (const d of durationOptions) {
        if (Math.abs(d - hinted) < Math.abs(best - hinted)) best = d
      }
      setSelectedDuration(best)
    } else {
      setSelectedDuration(durationOptions[durationOptions.length - 1] || durationOptions[0])
    }
  }, [durationOptions, code, selectedDuration])

  const filteredVoices = useMemo(() => {
    const all = catalog?.voices || []
    const kw = voiceFilter.trim().toLowerCase()
    if (!kw) return all
    return all.filter(
      (v) =>
        v.voiceName.toLowerCase().includes(kw) ||
        (v.group || '').toLowerCase().includes(kw)
    )
  }, [catalog?.voices, voiceFilter])

  useEffect(() => {
    if (kind !== 'tts') return
    if (!filteredVoices.length) return
    if (selectedVoice && filteredVoices.some((v) => v.voiceName === selectedVoice)) return
    setSelectedVoice(filteredVoices[0].voiceName)
  }, [kind, filteredVoices, selectedVoice])

  // Load local preview URL when output file is ready
  useEffect(() => {
    let cancelled = false
    if (job?.localFilePath) {
      void api()
        .mediaUrlForFile(job.localFilePath)
        .then((u) => {
          if (!cancelled) setPreviewMediaUrl(u)
        })
        .catch(() => undefined)
    } else {
      setPreviewMediaUrl('')
    }
    return () => {
      cancelled = true
    }
  }, [job?.localFilePath])

  async function handleLogin(): Promise<void> {
    if (typeof api().dreaminaLogin !== 'function') return
    setBusyLocal(true)
    setLocalErr('')
    try {
      await api().dreaminaLogin()
    } catch (e) {
      setLocalErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyLocal(false)
    }
  }

  async function handleRefreshCatalog(): Promise<void> {
    if (typeof api().dreaminaRefreshCatalog !== 'function') return
    setBusyLocal(true)
    setLocalErr('')
    try {
      await api().dreaminaRefreshCatalog()
    } catch (e) {
      setLocalErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyLocal(false)
    }
  }

  async function handlePrepareAndQuote(): Promise<void> {
    if (typeof api().dreaminaPrepareJob !== 'function') return
    setBusyLocal(true)
    setLocalErr('')
    try {
      const effectivePrompt =
        kind === 'tts' ? extractSpokenDialogueFromVoicePrompt(code) : code
      await api().dreaminaPrepareJob({
        taskKey: fullTaskKey,
        sessionId,
        sessionTitle,
        kind,
        title: `${cardTitle}`,
        prompt: effectivePrompt,
        model: kind === 'tts' ? undefined : currentModelObj?.model || undefined,
        mode: currentModeObj?.name || undefined,
        ratio: selectedRatio || undefined,
        resolution: selectedResolution || undefined,
        duration: selectedDuration > 0 ? selectedDuration : undefined,
        voiceName: kind === 'tts' ? selectedVoice : undefined,
        refs: kind === 'video' || kind === 'image' ? activeRefs : undefined,
        openCanvasInBrowser: true
      })
    } catch (e) {
      setLocalErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyLocal(false)
    }
  }

  async function handleConfirmRun(): Promise<void> {
    if (typeof api().dreaminaConfirmRun !== 'function') return
    setBusyLocal(true)
    setLocalErr('')
    try {
      await api().dreaminaConfirmRun({
        taskKey: fullTaskKey,
        approvedCeiling: job?.quotedCredits ?? 0
      })
    } catch (e) {
      setLocalErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyLocal(false)
    }
  }

  async function handleResumeWait(): Promise<void> {
    if (typeof api().dreaminaResumeWait !== 'function') return
    setBusyLocal(true)
    try {
      await api().dreaminaResumeWait(fullTaskKey)
    } finally {
      setBusyLocal(false)
    }
  }

  const isPreparing = busyLocal || job?.phase === 'preparing'
  const isRunning = job?.phase === 'running'

  if (!auth?.installed) {
    return (
      <div className="dm-studio-panel">
        <div className="dm-auth-row">
          <span className="dm-auth-hint">未在当前环境检测到 dreamina-canvas CLI（桌面端自动连接）。</span>
        </div>
      </div>
    )
  }

  if (!auth.loggedIn) {
    return (
      <div className="dm-studio-panel">
        <div className="dm-auth-row">
          <div className="dm-auth-left">
            <span className="dm-dot offline" />
            <span>
              {auth.pendingAuthUrl
                ? '已在浏览器打开即梦授权页，点击网页确认后自动就绪'
                : '连接你的即梦账号后，可直接选模型、绑角色并一键出片'}
            </span>
          </div>
          <div className="dm-auth-actions">
            {auth.pendingAuthUrl && (
              <button
                className="dm-ghost-btn"
                onClick={() => void api().dreaminaOpenCanvas(auth.pendingAuthUrl!)}
                type="button"
              >
                <ExternalLink size={11} />
                重开授权页
              </button>
            )}
            <button
              className="dm-ghost-btn"
              onClick={() => void handleRefreshCatalog()}
              disabled={busyLocal}
              type="button"
            >
              <RefreshCw size={11} className={busyLocal ? 'spin' : ''} />
              刷新状态
            </button>
            <button
              className="dm-primary-btn"
              onClick={() => void handleLogin()}
              disabled={busyLocal}
              type="button"
            >
              <Sparkles size={12} />
              登录即梦
            </button>
          </div>
        </div>
        {(localErr || auth.error) && <div className="dm-err-bar">{localErr || auth.error}</div>}
      </div>
    )
  }

  return (
    <div className="dm-studio-panel">
      {/* Top Mode Switcher + Canvas Quick Link */}
      <div className="dm-top-bar">
        <div className="dm-kind-tabs">
          <button
            className={`dm-kind-tab ${kind === 'video' ? 'active' : ''}`}
            onClick={() => setKind('video')}
            type="button"
          >
            <Film size={11} />
            拍视频
          </button>
          <button
            className={`dm-kind-tab ${kind === 'image' ? 'active' : ''}`}
            onClick={() => setKind('image')}
            type="button"
          >
            <WandSparkles size={11} />
            生图/改图
          </button>
          <button
            className={`dm-kind-tab ${kind === 'tts' ? 'active' : ''}`}
            onClick={() => setKind('tts')}
            type="button"
          >
            <Mic size={11} />
            配音(TTS)
          </button>
          <button
            className={`dm-kind-tab ${kind === 'music' ? 'active' : ''}`}
            onClick={() => setKind('music')}
            type="button"
          >
            <Music size={11} />
            配乐
          </button>
        </div>

        <div className="dm-top-right">
          {job?.canvasUrl && (
            <button
              className="dm-ghost-btn"
              onClick={() => void api().dreaminaOpenCanvas(job.canvasUrl!)}
              title="在浏览器打开当前会话关联的即梦在线画布"
              type="button"
            >
              <ExternalLink size={11} />
              打开即梦画布
            </button>
          )}
          <button
            className="dm-icon-btn"
            onClick={() => void handleRefreshCatalog()}
            title="刷新即梦可用模型与音色目录"
            type="button"
          >
            <RefreshCw size={11} className={busyLocal ? 'spin' : ''} />
          </button>
        </div>
      </div>

      {/* Parameter Controls */}
      <div className="dm-controls-grid">
        {kind === 'tts' ? (
          <>
            <label className="dm-field wide">
              <span>筛选音色</span>
              <input
                className="dm-input"
                placeholder="输入关键词筛选（如 女声 / 解说 / 少年…）"
                value={voiceFilter}
                onChange={(e) => setVoiceFilter(e.target.value)}
              />
            </label>
            <label className="dm-field wide">
              <span>配音音色 ({filteredVoices.length})</span>
              <select
                className="dm-select"
                value={selectedVoice}
                onChange={(e) => setSelectedVoice(e.target.value)}
              >
                {filteredVoices.length === 0 ? (
                  <option value="">正在加载音色库或无匹配音色…</option>
                ) : (
                  filteredVoices.map((v) => (
                    <option key={v.voiceName} value={v.voiceName}>
                      {v.voiceName}
                    </option>
                  ))
                )}
              </select>
            </label>
          </>
        ) : (
          <>
            <label className="dm-field wide">
              <span>{kind === 'video' ? '视频模型' : kind === 'image' ? '生图模型' : '配乐模型'}</span>
              <select
                className="dm-select"
                value={currentModelObj?.model || ''}
                onChange={(e) => setSelectedModel(e.target.value)}
              >
                {modelList.length === 0 ? (
                  <option value="">点右侧刷新读取模型列表…</option>
                ) : (
                  modelList.map((m) => (
                    <option key={m.model} value={m.model}>
                      {m.displayName}
                    </option>
                  ))
                )}
              </select>
            </label>

            {availableModes.length > 1 && (
              <label className="dm-field">
                <span>生成模式</span>
                <select
                  className="dm-select"
                  value={currentModeObj?.name || ''}
                  onChange={(e) => setSelectedMode(e.target.value)}
                >
                  {availableModes.map((md) => (
                    <option key={md.name} value={md.name}>
                      {MODE_LABELS[md.name] || md.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {ratioOptions.length > 0 && currentModeObj?.name !== 'first_last_frame' && (
              <label className="dm-field">
                <span>画幅比例</span>
                <select
                  className="dm-select"
                  value={selectedRatio}
                  onChange={(e) => setSelectedRatio(e.target.value)}
                >
                  {ratioOptions.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {resolutionOptions.length > 0 && (
              <label className="dm-field">
                <span>清晰度</span>
                <select
                  className="dm-select"
                  value={selectedResolution}
                  onChange={(e) => setSelectedResolution(e.target.value)}
                >
                  {resolutionOptions.map((res) => (
                    <option key={res} value={res}>
                      {res}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {durationOptions.length > 0 && (
              <label className="dm-field">
                <span>时长</span>
                <select
                  className="dm-select"
                  value={selectedDuration || ''}
                  onChange={(e) => setSelectedDuration(Number(e.target.value))}
                >
                  {durationOptions.map((d) => (
                    <option key={d} value={d}>
                      {d}s
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}
      </div>

      {/* Bound @Character & Reference Image Strip */}
      {(kind === 'video' || kind === 'image') && (
        <div className="dm-refs-row">
          <span className="dm-refs-label">引用素材：</span>
          <div className="dm-refs-chips">
            {candidateRefs.map((ref) => {
              const enabled = activeRefs.some((a) => a.tag === ref.tag)
              return (
                <button
                  key={ref.tag}
                  className={`dm-ref-chip ${enabled ? 'enabled' : ''}`}
                  onClick={() =>
                    setDisabledRefTags((prev) => ({
                      ...prev,
                      [ref.tag]: enabled
                    }))
                  }
                  title={enabled ? '已启用上传并绑定到即梦节点（点击可取消绑定）' : '点击启用绑定此参考图'}
                  type="button"
                >
                  {ref.thumbUrl && <img src={ref.thumbUrl} alt={ref.tag} />}
                  <span>@{ref.tag}</span>
                  {enabled && <Check size={10} strokeWidth={2.8} />}
                </button>
              )
            })}

            {onPickMoreCharacters && (
              <button
                className="dm-ref-add-btn"
                onClick={onPickMoreCharacters}
                type="button"
              >
                <ImagePlus size={11} />
                挑角色图
              </button>
            )}
          </div>
          {missingMentionedTags.length > 0 && (
            <span className="dm-refs-warn">
              尚未附上 {missingMentionedTags.map((t) => `@${t}`).join('、')} 参考图，可点「挑角色图」补齐
            </span>
          )}
        </div>
      )}

      {/* Error Display */}
      {(localErr || job?.error) && <div className="dm-err-bar">{localErr || job?.error}</div>}

      {/* Inline Media Result Preview */}
      {job?.phase === 'succeeded' && previewMediaUrl && (
        <div className="dm-result-box">
          {job.kind === 'video' ? (
            <video src={previewMediaUrl} controls playsInline className="dm-result-video" />
          ) : job.kind === 'image' ? (
            <img src={previewMediaUrl} alt={job.title} className="dm-result-image" />
          ) : (
            <div className="dm-result-audio-wrap">
              <Volume2 size={15} className="dm-audio-icon" />
              <audio src={previewMediaUrl} controls className="dm-result-audio" />
            </div>
          )}

          <div className="dm-result-actions">
            {job.localFilePath && typeof api().showItemInFolder === 'function' && (
              <button
                className="dm-ghost-btn"
                onClick={() => void api().showItemInFolder(job.localFilePath!)}
                type="button"
              >
                <FolderOpen size={11} />
                定位本地文件
              </button>
            )}
            {job.canvasUrl && (
              <button
                className="dm-ghost-btn"
                onClick={() => void api().dreaminaOpenCanvas(job.canvasUrl!)}
                type="button"
              >
                <ExternalLink size={11} />
                在即梦画布查看/续作
              </button>
            )}
          </div>
        </div>
      )}

      {/* Bottom Action & Credit Confirmation Bar */}
      <div className="dm-foot-bar">
        <div className="dm-status-text">
          {isPreparing ? (
            <>
              <Loader2 size={12} className="spin" />
              <span>{job?.statusText || '正在同步画布并计算积分…'}</span>
            </>
          ) : isRunning ? (
            <>
              <Loader2 size={12} className="spin" />
              <span>{job?.statusText || '即梦云端正在生成…'}</span>
            </>
          ) : job?.phase === 'quoted' ? (
            <span className="dm-quote-badge">
              预计最多消耗 <strong>{job.quotedCredits ?? 0}</strong> 积分
            </span>
          ) : job?.phase === 'succeeded' ? (
            <span className="dm-done-badge">✓ 已出片并下载回本地</span>
          ) : (
            <span className="dm-idle-note">先保存节点算积分，确认后再扣分运行</span>
          )}
        </div>

        <div className="dm-foot-btns">
          {isRunning && job?.submitId && (
            <button
              className="dm-ghost-btn"
              onClick={() => void handleResumeWait()}
              disabled={busyLocal}
              type="button"
            >
              <RefreshCw size={11} />
              同步进度
            </button>
          )}

          {job?.phase === 'quoted' ? (
            <>
              <button
                className="dm-ghost-btn"
                onClick={() => void handlePrepareAndQuote()}
                disabled={isPreparing}
                type="button"
              >
                重算积分
              </button>
              <button
                className="dm-primary-btn confirm"
                onClick={() => void handleConfirmRun()}
                disabled={isPreparing}
                type="button"
              >
                <span>确认消耗并开始生成</span>
                <ArrowUpRight size={12} />
              </button>
            </>
          ) : !isRunning ? (
            <button
              className="dm-primary-btn"
              onClick={() => void handlePrepareAndQuote()}
              disabled={isPreparing || (kind === 'tts' && !selectedVoice) || (kind !== 'tts' && !currentModelObj)}
              type="button"
            >
              <Sparkles size={12} />
              <span>{job?.phase === 'succeeded' ? '改参数再跑一版（先算积分）' : '准备画布并预估积分'}</span>
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
