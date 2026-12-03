import { useEffect, useRef, useState } from 'react'
import { ChevronDown, FolderOpen, ImagePlus, Images, Loader2, Maximize2, RotateCcw, Save, WandSparkles, X } from 'lucide-react'
import {
  parseVariantName, suggestVariantName, variantLanguages, variantNameFields, variantSizes,
  type VariantLanguage, type VariantPreview, type VariantSize, type VariantSource, type VariantTarget
} from '../../shared/aiVariants'
import './aiVariants.css'

type Job = {
  id: string
  source: VariantSource
  target: VariantTarget
  name: string
  previews: VariantPreview[]
  selected?: string
  saved?: string
  busy?: boolean
  error?: string
}

const api = (): Window['assetUploader'] => window.assetUploader
const errorMessage = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error))
    .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '')

export function useAiVariants() {
  const [sources, setSources] = useState<VariantSource[]>([])
  const [jobs, setJobs] = useState<Job[]>([])
  const [running, setRunning] = useState(false)
  const runLock = useRef(false)

  function addSources(additions: VariantSource[]): void {
    setSources((current) => {
      const combined = new Map(current.map((source) => [source.path, source]))
      for (const source of additions) combined.set(source.path, source)
      return [...combined.values()]
    })
  }

  function addPaths(paths: string[]): void {
    addSources(paths.filter((path) => /\.(png|jpe?g|webp)$/i.test(path)).map((path) => {
      const name = path.split(/[\\/]/).pop() || '成品'
      return { path, name, ...parseVariantName(name) }
    }))
  }

  function removeSource(path: string): void {
    if (runLock.current) return
    const ids = jobs.filter((job) => job.source.path === path).flatMap((job) => job.previews.map((item) => item.id))
    void api().discardAiVariants(ids)
    setJobs((current) => current.filter((job) => job.source.path !== path))
    setSources((current) => current.filter((source) => source.path !== path))
  }

  function updateJob(id: string, patch: Partial<Job>): void {
    setJobs((current) => current.map((job) => job.id === id ? { ...job, ...patch } : job))
  }

  function editNameField(sourceJob: Job, index: number, value: string): void {
    const part = value.replace(/-/g, '')
    setJobs((current) => current.map((entry) => {
      if (entry.source.path !== sourceJob.source.path || (index === 1 && entry.target.language)) return entry
      const parts = entry.name.split('-')
      if (parts[index] === part) return entry
      parts[index] = part
      return { ...entry, name: parts.join('-'), error: undefined, saved: undefined }
    }))
  }

  async function run(batch: Job[]): Promise<void> {
    if (runLock.current || !batch.length) return
    runLock.current = true
    setRunning(true)
    setJobs((current) => [...current, ...batch.filter((job) => !current.some((entry) => entry.id === job.id))])
    try {
      for (const job of batch) {
        updateJob(job.id, { busy: true, error: undefined })
        try {
          const preview = await api().generateAiVariant(job.source.path, job.target)
          setJobs((current) => current.map((entry) => entry.id === job.id ? {
            ...entry, previews: [...entry.previews, preview], selected: preview.id, saved: undefined, busy: false
          } : entry))
        } catch (error) {
          updateJob(job.id, { busy: false, error: errorMessage(error) })
        }
      }
    } finally {
      runLock.current = false
      setRunning(false)
    }
  }

  return { sources, jobs, running, addSources, addPaths, removeSource, updateJob, editNameField, run }
}

export function AiVariants({ state }: { state: ReturnType<typeof useAiVariants> }): JSX.Element {
  const [sizes, setSizes] = useState<VariantSize[]>(['H'])
  const [languages, setLanguages] = useState<Array<VariantLanguage | ''>>([''])
  const [outputDir, setOutputDir] = useState('')
  const [key, setKey] = useState('')
  const [configured, setConfigured] = useState(false)
  const [editingKey, setEditingKey] = useState(false)
  const [settingsError, setSettingsError] = useState('')
  const [saving, setSaving] = useState('')
  const [larger, setLarger] = useState<VariantPreview>()
  const [activeId, setActiveId] = useState('')
  const blocked = state.running || Boolean(saving)
  const job = state.jobs.find((entry) => entry.id === activeId) || state.jobs[0]
  const selected = job?.previews.find((preview) => preview.id === job.selected)
  const nameParts = job?.name.split('-') || []
  const knownName = Boolean(job && parseVariantName(job.source.name))

  useEffect(() => {
    void api().aiVariantKeyStatus().then(setConfigured).catch((error) => setSettingsError(errorMessage(error)))
  }, [])

  const plan = state.sources.flatMap((source) => {
    const targetLanguages = new Set(languages.map((language) => language === source.language?.toUpperCase() ? '' : language))
    const existing = state.jobs.find((entry) => entry.source.path === source.path)
    const sourceFields = existing?.name.split('-')
    return sizes.flatMap((size) => [...targetLanguages].flatMap((language) => {
      if (size === (source.size || 'F') && !language) return []
      const target = { size, language }
      const id = JSON.stringify([source.path, size, language])
      if (state.jobs.some((job) => job.id === id)) return []
      const parts = suggestVariantName(source, target).split('-')
      if (sourceFields) {
        for (const index of [0, 3, 4, 5, 6, 7]) parts[index] = sourceFields[index]
      }
      return [{ id, source, target, name: parts.join('-'), previews: [] }]
    }))
  })

  function toggleSize(size: VariantSize): void {
    setSizes((current) => current.includes(size) ? current.filter((entry) => entry !== size) : [...current, size])
  }

  function toggleLanguage(language: VariantLanguage | ''): void {
    setLanguages((current) => current.includes(language)
      ? current.filter((entry) => entry !== language)
      : [...current, language])
  }

  async function saveKey(): Promise<void> {
    try {
      await api().setAiVariantKey(key)
      setConfigured(true)
      setKey('')
      setEditingKey(false)
      setSettingsError('')
    } catch (error) {
      setSettingsError(errorMessage(error))
    }
  }

  async function save(job: Job): Promise<void> {
    if (!job.selected || blocked) return
    setSaving(job.id)
    state.updateJob(job.id, { error: undefined })
    try {
      const file = await api().saveAiVariant(job.selected, job.name, outputDir, Boolean(job.source.fromUpload))
      state.updateJob(job.id, { saved: file })
    } catch (error) {
      state.updateJob(job.id, { error: errorMessage(error) })
    } finally {
      setSaving('')
    }
  }

  return (
    <main className="ai-variants">
      <aside className="variants-settings">
        <div className="variants-controls">
        <section>
          <div className="variants-row"><strong>参考图{state.sources.length ? ` · ${state.sources.length}` : ''}</strong>
            <button type="button" className="secondary-btn" disabled={blocked} onClick={() =>
              void api().pickAiVariantSources().then(state.addPaths).catch((error) => setSettingsError(errorMessage(error)))}>
              <ImagePlus size={15} /> 添加图片
            </button>
          </div>
          {!state.sources.length && <p className="variants-drop-hint">拖入方图，或点击添加图片</p>}
          <div className="variants-sources">
            {state.sources.map((source) => <div className="variants-row" key={source.path}>
              <span title={source.path}>{source.name}</span>
              <button type="button" className="icon-btn" title="移除图片及本次预览" disabled={blocked}
                onClick={() => state.removeSource(source.path)}><X size={14} /></button>
            </div>)}
          </div>
        </section>
        <section>
          <strong>目标尺寸</strong>
          <div className="variants-options">
            {(Object.keys(variantSizes) as VariantSize[]).map((size) => <label key={size}>
              <input type="checkbox" checked={sizes.includes(size)} disabled={blocked} onChange={() => toggleSize(size)} />
              {size} · {variantSizes[size].label}
            </label>)}
          </div>
        </section>
        <section>
          <strong>目标语言</strong>
          <div className="variants-options">
            <label><input type="checkbox" checked={languages.includes('')} disabled={blocked}
              onChange={() => toggleLanguage('')} /> 原文</label>
            {(Object.keys(variantLanguages) as VariantLanguage[]).map((language) => <label key={language}>
              <input type="checkbox" checked={languages.includes(language)} disabled={blocked}
                onChange={() => toggleLanguage(language)} /> {language} · {variantLanguages[language]}
            </label>)}
          </div>
          <p>只做方图本地化时，选 F 和目标语言。</p>
        </section>
        <details className="variants-more" open={configured ? undefined : true}>
          <summary>保存位置与 API <ChevronDown size={14} /></summary>
          <div className="variants-row"><span title={outputDir}>{outputDir || '源图旁的「多尺寸」目录'}</span>
            <button className="icon-btn" type="button" title="选择独立出图目录" onClick={() =>
              void api().pickDirectory().then((dir) => { if (dir) setOutputDir(dir) }).catch((error) => setSettingsError(errorMessage(error)))}><FolderOpen size={16} /></button>
          </div>
          <p>上传成品跟随项目目录，按尺寸分文件夹。</p>
          <div className="variants-row"><span>{configured ? 'Seedream 5.5 · 已配置' : '请输入公司生图 API Key'}</span>
            {configured && <button type="button" className="secondary-btn" disabled={blocked}
              onClick={() => setEditingKey(!editingKey)}>更换 Key</button>}
          </div>
          {(!configured || editingKey) && <div className="variants-row">
            <input type="password" autoComplete="off" aria-label="生图 API Key" value={key}
              onChange={(event) => setKey(event.target.value)} placeholder="API Key" />
            <button type="button" className="secondary-btn" disabled={!key.trim() || blocked}
              onClick={() => void saveKey()}>保存 Key</button>
          </div>}
        </details>
        {settingsError && <p role="alert" className="variants-error">{settingsError}</p>}
        </div>
        <div className="variants-generate">
        <button className="primary-btn" type="button" disabled={!configured || blocked || !plan.length}
          onClick={() => { setActiveId(plan[0].id); void state.run(plan) }}>
          {state.running ? <Loader2 size={16} className="spin" /> : <WandSparkles size={16} />}
          {state.running ? '正在生成' : plan.length ? `生成 ${plan.length} 张` : '生成改版'}
        </button>
        </div>
      </aside>
      <div className="variants-results">
        <header className="variants-result-header variants-row">
          <div><strong>{job ? `${job.target.size} · ${job.target.language || '原文'}` : '预览'}</strong>
            {job && <small title={job.source.path}>{job.source.name}</small>}</div>
          {selected && <span>{selected.width} × {selected.height} · JPG</span>}
        </header>
        <div className="variants-stage">
          {selected ? <button type="button" className="variants-preview" title="放大预览" onClick={() => setLarger(selected)}>
            <img src={selected.dataUrl} alt="改版预览" /><Maximize2 size={16} />
          </button> : <div className="variants-empty">
            {job?.busy ? <Loader2 className="spin" size={30} /> : <Images size={30} />}
            <strong>{job?.busy ? '正在生成' : job?.error ? '生成失败' : job ? '等待生成' : '还没有改版结果'}</strong>
            {!job && <span>添加参考图，选择尺寸和语言后生成。</span>}
          </div>}
        </div>
        {state.jobs.length > 0 && <nav className="variants-tray" aria-label="生成结果">
          {state.jobs.map((entry) => {
            const preview = entry.previews.find((item) => item.id === entry.selected)
            return <button key={entry.id} type="button" className="variants-tile" aria-pressed={entry.id === job?.id}
              title={entry.source.name} onClick={() => setActiveId(entry.id)}>
              <span>{preview ? <img src={preview.dataUrl} alt="" /> : entry.busy ? <Loader2 className="spin" size={16} /> : <Images size={16} />}</span>
              <small>{entry.target.size} · {entry.target.language || '原文'}{entry.saved ? ' ✓' : ''}{entry.error && !preview ? ' !' : ''}</small>
            </button>
          })}
        </nav>}
        {job && <footer className="variants-result-footer">
            {job.previews.length > 1 && <div className="variants-history">
              {job.previews.map((preview, index) => <button key={preview.id} type="button"
                className="secondary-btn" aria-pressed={preview.id === job.selected}
                onClick={() => { if (preview.id !== job.selected) state.updateJob(job.id, { selected: preview.id, saved: undefined }) }}>版本 {index + 1}</button>)}
            </div>}
            {selected && parseVariantName(job.name) && <div className="variants-file-ready" title={job.name + '.jpg'}>{job.name}.jpg</div>}
            {selected && !knownName && <details key={job.id} className="variants-naming" open>
              <summary>成品命名 <ChevronDown size={14} /></summary>
              <div className="variants-name-fields">
                {variantNameFields.map((field, index) => <label key={field}>
                  {field}
                  <input value={nameParts[index] || ''} placeholder={index === 3 ? 'YYMMDD' : field}
                    disabled={blocked || index === 2 || (index === 1 && Boolean(job.target.language))}
                    onChange={(event) => state.editNameField(job, index, event.target.value)} />
                </label>)}
              </div>
            </details>}
            {job.error && <small className="variants-error" role="alert">{job.error}</small>}
            {job.saved && <button className="secondary-btn" type="button" title={job.saved}
              onClick={() => void api().showItemInFolder(job.saved!)}>已保存 · 打开文件夹</button>}
            <div className="variants-save-actions">
              <button className="secondary-btn" type="button" disabled={!configured || blocked}
                onClick={() => void state.run([job])}><RotateCcw size={14} />重新生成</button>
              <button className="primary-btn" type="button" disabled={!selected || blocked || !parseVariantName(job.name) || Boolean(job.saved)}
                onClick={() => void save(job)}><Save size={14} />{saving === job.id ? '保存中' : '保存 JPG'}</button>
            </div>
        </footer>}
      </div>
      {larger && <div className="variants-lightbox" role="dialog" aria-modal="true" aria-label="成图预览"
        onClick={() => setLarger(undefined)} onKeyDown={(event) => { if (event.key === 'Escape') setLarger(undefined) }}>
        <button className="icon-btn" autoFocus type="button" aria-label="关闭预览"><X size={20} /></button>
        <img src={larger.dataUrl} alt="成图预览" />
      </div>}
    </main>
  )
}
