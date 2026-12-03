export const variantSizes = {
  F: { label: '方形 1:1', width: 1024, height: 1024 },
  H: { label: '横向 1.91:1', width: 1344, height: 704 },
  P: { label: '竖向 4:5', width: 896, height: 1120 },
  S: { label: '竖向 9:16', width: 756, height: 1344 }
} as const

export const variantLanguages = {
  EN: '英语', ZH: '简体中文', TH: '泰语', KR: '韩语',
  ID: '印尼语', PT: '巴西葡萄牙语', MY: '马来语'
} as const

export type VariantSize = keyof typeof variantSizes
export type VariantLanguage = keyof typeof variantLanguages
export type VariantTarget = { size: VariantSize; language: VariantLanguage | '' }
export type VariantSource = {
  path: string
  name: string
  fromUpload?: boolean
  size?: VariantSize
  language?: string
}

export type VariantPreview = { id: string; dataUrl: string; width: number; height: number }

export const variantNameFields = ['编号', '语言', '尺寸', '日期', '形式', '方向', '设计师', '创意']

export function parseVariantName(name: string): { parts: string[]; language: string; size: VariantSize } | undefined {
  const parts = name.replace(/\.(?:png|jpe?g|webp)$/i, '').split('-').map((part) => part.trim())
  if (parts.length !== 8 || parts.some((part) => !part || /[<>:"/\\|?*\x00-\x1f]/.test(part))) return
  const language = parts[1].toUpperCase()
  const size = parts[2].toUpperCase() as VariantSize
  if (!/^[A-Z]{2,8}$/.test(language) || !Object.hasOwn(variantSizes, size)) return
  if (!/^(?:\d{6}|\d{8})$/.test(parts[3])) return
  parts[1] = language
  parts[2] = size
  return { parts, language, size }
}

export function suggestVariantName(source: VariantSource, target: VariantTarget): string {
  const parsed = parseVariantName(source.name)
  const parts = parsed?.parts ?? ['', source.language || '', '', '', '', '', '', '']
  parts[1] = target.language || parts[1]
  parts[2] = target.size
  return parts.join('-')
}
