import { app, dialog, ipcMain, safeStorage } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import sharp from 'sharp'
import { parseVariantName, variantLanguages, variantSizes, type VariantPreview, type VariantTarget } from '../shared/aiVariants'

const endpoint = 'https://aigc-newapi.gastudio.cn/v1/images/generations'
const model = 'doubao-seedream-5-5-261028'
const maxImageBytes = 30 * 1024 * 1024
const candidates = new Map<string, { buffer: Buffer; sourcePath: string; target: VariantTarget }>()
let active = false

function keyPath(): string {
  return join(app.getPath('userData'), 'ai-variants-key.bin')
}

async function loadKey(): Promise<string> {
  if (process.env.PORING_IMAGE_API_KEY?.trim()) return process.env.PORING_IMAGE_API_KEY.trim()
  if (!safeStorage.isEncryptionAvailable()) return ''
  try {
    return safeStorage.decryptString(await readFile(keyPath()))
  } catch {
    return ''
  }
}

function buildPrompt(target: VariantTarget): string {
  const locale = target.language ? variantLanguages[target.language] : ''
  const copy = locale
    ? `只本地化原图中实际出现且可读的广告文案。按${locale}受众的用语习惯调整措辞和断行，每段文案与原图逐项一一对应，各出现一次。保留品牌名、专名、金额、数字、优惠力度、活动条件以及原图文案的语义。原图没有的行动文案、条款和卖点一律省略。`
    : '逐字保留原图中的文字、数字、价格、语言及标点。Logo 的图形及内部文字保持原样。'
  return [
    `以参考图为素材依据，重新排版为${variantSizes[target.size].label}广告。`,
    '先识别参考图现有的主体、文案块、图标和标志。只移动或调整这些元素的大小、位置与留白，保持元素数量、层级、角色身份、商品及品牌标志。延展背景时只延续原有颜色和纹理。避免遮挡、重要内容裁切或拉伸。',
    copy,
    '严禁新增或复制任何原图没有的内容：包括 CTA 按钮、宣传语、卖点清单、角标、标签、免责声明、细则、小字、装饰图标和 Logo。模糊文字不要推测或补写；普通标题不能改成新按钮。不要改动画面里的原 Logo。交付 1 张铺满目标画布的成品，无边框、样机、拼版、尺寸标注和新增水印。'
  ].join('\n')
}

async function generate(sourcePath: string, target: VariantTarget): Promise<VariantPreview> {
  if (active) throw new Error('当前已有图片正在生成，请稍后再试。')
  if (!target || !Object.hasOwn(variantSizes, target.size) ||
      (target.language !== '' && !Object.hasOwn(variantLanguages, target.language))) {
    throw new Error('请选择有效的尺寸和语言。')
  }
  active = true
  try {
    const key = await loadKey()
    if (!key) throw new Error('请先在 AI 改版中配置生图 API Key。')
    const source = await sharp(sourcePath).rotate().resize({
      width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true
    }).png().toBuffer()
    const { width, height } = variantSizes[target.size]
    const response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(150_000),
      body: JSON.stringify({
        model, size: `${width}x${height}`, image: `data:image/png;base64,${source.toString('base64')}`,
        prompt: buildPrompt(target), response_format: 'url', watermark: false
      })
    })
    if (!response.ok) {
      const result = await response.json().catch(() => ({})) as { error?: { code?: unknown } }
      const code = typeof result.error?.code === 'string' && /^[a-z0-9_]{1,64}$/i.test(result.error.code)
        ? ` / ${result.error.code}` : ''
      throw new Error(`生图网关返回 HTTP ${response.status}${code}`)
    }
    const payload = await response.json() as { data?: Array<{ url?: string }> }
    const url = payload.data?.[0]?.url
    if (!url || new URL(url).protocol !== 'https:') throw new Error('接口未返回可下载的 HTTPS 图片。')
    const download = await fetch(url, { signal: AbortSignal.timeout(35_000) })
    if (!download.ok || !download.body) throw new Error(`下载成图失败（HTTP ${download.status}）。`)
    const reader = download.body.getReader()
    const chunks: Buffer[] = []
    let bytes = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxImageBytes) {
        await reader.cancel()
        throw new Error('生成图片超过 30 MB。')
      }
      chunks.push(Buffer.from(value))
    }
    const buffer = Buffer.concat(chunks)
    const image = sharp(buffer)
    const info = await image.metadata()
    if (!info.width || !info.height || Math.abs((info.width / info.height) / (width / height) - 1) > 0.01) {
      throw new Error(`成图比例不符（${info.width ?? '?'}×${info.height ?? '?'}），可重新生成该项。`)
    }
    const preview = await image.clone().resize({
      width: 960, height: 960, fit: 'inside', withoutEnlargement: true
    }).webp({ quality: 86 }).toBuffer()
    const id = randomUUID()
    candidates.set(id, { buffer: await image.flatten({ background: '#ffffff' }).jpeg({ quality: 94, chromaSubsampling: '4:4:4' }).toBuffer(), sourcePath, target })
    return { id, width: info.width, height: info.height, dataUrl: `data:image/webp;base64,${preview.toString('base64')}` }
  } finally {
    active = false
  }
}

export function registerAiVariantHandlers(): void {
  ipcMain.handle('variants:key-status', async () => Boolean(await loadKey()))
  ipcMain.handle('variants:set-key', async (_, key: string) => {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('系统加密不可用，无法保存 API Key。')
    if (!key.trim() || /[\s\r\n]/.test(key.trim())) throw new Error('请输入有效的 API Key。')
    await writeFile(keyPath(), safeStorage.encryptString(key.trim()), { mode: 0o600 })
  })
  ipcMain.handle('variants:pick', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
    })
    return result.canceled ? [] : result.filePaths
  })
  ipcMain.handle('variants:generate', (_, sourcePath: string, target: VariantTarget) => generate(sourcePath, target))
  ipcMain.handle('variants:discard', (_, ids: string[]) => {
    for (const id of ids) candidates.delete(id)
  })
  ipcMain.handle('variants:save', async (_, id: string, name: string, outputRoot: string, fromUpload: boolean) => {
    const result = candidates.get(id)
    if (!result) throw new Error('预览已失效，请重新生成。')
    const parsed = parseVariantName(name)
    if (!parsed) throw new Error('请按规范补齐八段命名，日期填写 YYMMDD 或 YYYYMMDD。')
    if (parsed.size !== result.target.size || (result.target.language && parsed.language !== result.target.language)) {
      throw new Error('文件名的语言或尺寸与生成目标不一致。')
    }
    const stem = parsed.parts.join('-')
    if (stem.length > 180) throw new Error('文件名过长，请缩短后再保存。')
    const parent = dirname(result.sourcePath)
    const dir = join(fromUpload ? parent : outputRoot || join(parent, '多尺寸'), result.target.size)
    await mkdir(dir, { recursive: true })
    const file = join(dir, `${stem}.jpg`)
    try {
      await writeFile(file, result.buffer, { flag: 'wx' })
      return file
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('目标目录已有同名 JPG，请先处理已有文件或另选保存位置。')
      throw error
    }
  })
}
