export interface AiChatProjectPreset {
  id: string
  name: string
  shortLabel: string
  prefixes: string
  playbookPath?: string
  contextPrompt: string
}

export interface QuickPromptStarter {
  id: string
  label: string
  icon: 'video' | 'user' | 'globe' | 'wand'
  prompt: string
  openFilePicker?: 'video' | 'image'
}

export type AiChatModelSlot = 'neon' | 'carbon'

export interface AiChatAttachment {
  id: string
  kind: 'image' | 'video' | 'text'
  name: string
  path?: string
  sizeBytes: number
  characterTag?: string
  replaceTarget?: string
  dataUrl?: string
  /** Optional native mp4 base64 dataUrl for full audio+video understanding on <=18MB clips */
  videoDataUrl?: string
  width?: number
  height?: number
  durationSec?: number
  aspectRatio?: string
  extractFps?: number
  extractedFrameCount?: number
  /** UI timeline preview frames (clickable to seek inline video player) */
  frames?: Array<{ timestampSec: number; dataUrl: string }>
  /** 2x2 timestamped contact sheets (4 frames = 1 second per sheet at 4fps) sent to vision model */
  contactSheets?: string[]
  textContent?: string
}

export interface AiCharacterAsset {
  path: string
  name: string
  /** Slash-separated relative folder path, e.g. '真人' or '游戏资源/MVP' ('' for root files) */
  folderPath?: string
  /** Human-readable category path, e.g. '真人' or '游戏资源 / MVP' */
  category: string
  thumbDataUrl: string
}

export interface AiCharacterLibraryResponse {
  rootDir: string
  /** All discovered relative folder paths (slash-separated, including empty folders), sorted naturally */
  folders: string[]
  assets: AiCharacterAsset[]
}

export type AiMessageStatus = 'thinking' | 'streaming' | 'done' | 'stopped' | 'error'

export interface AiChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  quote?: string
  attachments?: AiChatAttachment[]
  createdAt: number
  model?: string
  status?: AiMessageStatus
  reasoning?: string
  thinkingMs?: number
  elapsedMs?: number
  usage?: {
    promptTokens?: number
    completionTokens?: number
    totalTokens?: number
  }
  error?: string
}

export interface AiChatSession {
  id: string
  title: string
  customTitle?: boolean
  projectId: string
  skillId: string
  modelSlot: AiChatModelSlot
  messages: AiChatMessage[]
  runState?: 'idle' | 'thinking' | 'streaming'
  runStartedAt?: number
  createdAt: number
  updatedAt: number
}

export type PromptModuleId =
  | 'persona'
  | 'video_extract'
  | 'image_adapt'
  | 'dreamina_oral'
  | 'voiceover_preset'
  | 'dreamina_drama'
  | 'localization'

export interface PromptModuleDefinition {
  id: PromptModuleId
  title: string
  badge: string
  description: string
  defaultContent: string
}

export interface AiChatSettings {
  baseUrl: string
  defaultModelSlot: AiChatModelSlot
  neonModelId: string
  carbonModelId: string
  reuseVariantsKey: boolean
  characterRefDir: string
  playbookDir: string
  userLabel: string
  /** Weekly fixed budget in USD (e.g. $20.00 / week) */
  weeklyLimitUsd: number
  /** Video extraction frame rate in frames per second (default: 3 fps) */
  videoExtractFps: number
  weeklyRequestLimit: number
  temperature: number
  videoFrameCount: number
  /** Optional user-customized overrides for modular system prompt sections */
  promptModules?: Partial<Record<PromptModuleId, string>>
  /** Optional user-customized overrides for project background / selling points */
  projectPrompts?: Partial<Record<string, string>>
}

export interface AiChatQuotaInfo {
  hasKey: boolean
  keySource: 'dedicated' | 'shared-variants' | 'env' | 'none'
  remoteSupported: boolean
  hardLimitUsd?: number
  usedUsd?: number
  remainingUsd?: number
  remoteMessage?: string
  /** Weekly USD budget & spend (resets every Monday) */
  weekKey: string
  weekUsedUsd: number
  weeklyLimitUsd: number
  weekRemainingUsd: number
  weekExceeded: boolean
  weekRequests: number
  weekTokens: number
  weeklyRequestLimit: number
  weekRemaining: number
  todayRequests: number
  todayTokens: number
  totalRequests: number
  totalTokens: number
}

export interface AiChatSkill {
  id: string
  name: string
  badge: string
  description: string
  systemPrompt: string
}

export interface AiHarnessSendPayload {
  sessionId?: string
  projectId: string
  skillId: string
  modelSlot: AiChatModelSlot
  systemPrompt: string
  content: string
  quote?: string
  attachments?: AiChatAttachment[]
  regenerateMessageId?: string
}

export interface AiHarnessSnapshot {
  sessions: AiChatSession[]
  quota: AiChatQuotaInfo
}

export const DEFAULT_CHAT_BASE_URL = 'https://aigc-newapi.gastudio.cn/v1'

export const DEFAULT_CHARACTER_REF_DIR =
  '\\\\nas-publish.gastudio.cn\\发行运营中心\\RO-GO\\03_UA素材\\07_角色模板'

export const DEFAULT_PLAYBOOK_DIR =
  '\\\\nas-publish.gastudio.cn\\发行运营中心\\RO-GO\\03_UA素材\\08_爆款经验库'

export const MODEL_SLOT_META: Record<AiChatModelSlot, { name: string; fullLabel: string; subtitle: string }> = {
  neon: { name: 'Neon', fullLabel: 'Gemini 4 Neon', subtitle: '音视频原生理解与多语极速主力' },
  carbon: { name: 'Carbon', fullLabel: 'Gemini 4 Carbon', subtitle: '深度推理与剧本精修' }
}

export const DEFAULT_AI_CHAT_SETTINGS: AiChatSettings = {
  baseUrl: DEFAULT_CHAT_BASE_URL,
  defaultModelSlot: 'neon',
  neonModelId: 'gemini-4-neon',
  carbonModelId: 'gemini-4-carbon',
  reuseVariantsKey: true,
  characterRefDir: DEFAULT_CHARACTER_REF_DIR,
  playbookDir: DEFAULT_PLAYBOOK_DIR,
  userLabel: '',
  weeklyLimitUsd: 20,
  videoExtractFps: 3,
  weeklyRequestLimit: 200,
  temperature: 0.75,
  videoFrameCount: 8
}

export const BUILTIN_AI_CHAT_PROJECTS: AiChatProjectPreset[] = [
  {
    id: 'ro-go',
    name: '仙境传说 GO（Ragnarok: GO）',
    shortLabel: 'RO-GO',
    prefixes: 'GOV / GOIM',
    playbookPath: 'RO-GO_爆款复盘库.md',
    contextPrompt: [
      '【当前项目背景与已验证吸量卖点库：仙境传说 GO（Ragnarok: GO）】',
      '- 产品定位：Gravity 官方正版经典像素风放置 RPG（繁中《RO仙境傳說：放置冒險記》，Slogan：Wherever Life Goes, RO Goes!）。',
      '- 素材前缀：视频 GOV、平面 GOIM。',
      '- 核心已验证吸量卖点（用于 70% 主力创意方向）：',
      '  1) 【极限高攻速多巴胺】ASPD 193 满屏暴击红字、一秒清屏融化巴风特的爽感对比（如：慢速刮痧 vs 193 狂暴攻速流）；',
      '  2) 【高额开局福利暴击】登录白送 4,000 免费抽 + 永久通用码连领（主力码：ROGO777 钻石×200 / ROGO888 宠物抽×10 / ROGO999 魔力卡册×1；备用：ROGO2026、ROGO、ROGOGO）；',
      '  3) 【零肝离线挂机】上班睡觉 24h 自动挂机刷怪，醒来背包塞满装备、Zeny 与稀有卡片；',
      '  4) 【经典像素情怀与六职】普隆德拉南门、斐扬、六大经典职业转职（剑士/法师/弓手/盗贼/服事/商人）、波利 Poring / 天使波利 / 巴风特 Baphomet / 黄金虫爆原画卡。',
      '- 受众特点：SEA 东南亚 25–45 岁老 RO 与放置人群；澳新泛英语区更吃“放置减负+4000抽高福利”；台港澳吃经典情怀与爽感。'
    ].join('\n')
  },
  {
    id: 'ror-apac',
    name: '仙境传说：重生（ROR 亚太 / 七日服）',
    shortLabel: 'ROR 亚太',
    prefixes: 'RORV / RORIM',
    playbookPath: 'ROR_爆款复盘库.md',
    contextPrompt: [
      '【当前项目背景与已验证吸量卖点库：仙境传说：重生（ROR 亚太 & 双月限时七日冲刺服）】',
      '- 产品定位：Gravity 官方正版 3D 轻量化 MMORPG（《RO仙境傳說：重生》/ Ragnarok: Rebirth），覆盖 HMT / SEA / KR。',
      '- 核心已验证吸量卖点（用于 70% 主力创意方向）：横竖屏一秒自由切换、宠物派遣离线升主角等级、三轮竞拍与自由交易行、经典六职无锁定流派；七日服主打创角直升满级、解除 MVP 稀有掉落上限、1v1 定向交易、储值 10 倍钻石与累进返利（150%/120%/110%）。',
      '- 合规红线：严禁写“自由摆摊换钱”，统一写「可通过 1V1 与玩家定向交易」；保护槽写「给穿戴在身上的装备道具上保险」；MVP 掉落写「MVP 击杀奖励掉落」。'
    ].join('\n')
  },
  {
    id: 'ror-global',
    name: 'Ragnarok: Back to Glory（ROR 欧美）',
    shortLabel: 'ROR 欧美',
    prefixes: 'ROGV / ROGIM',
    playbookPath: 'ROR欧美_爆款复盘库.md',
    contextPrompt: [
      '【当前项目背景与已验证吸量卖点库：Ragnarok: Back to Glory（ROR 欧美全球服）】',
      '- 产品定位：3D 轻量化 MMORPG，欧美/拉美/越南全球发行，美国为核心回收市场。',
      '- 核心已验证吸量卖点（用于 70% 主力创意方向）：横竖屏自由切换（单手通勤 vs 双手打王）、离线派遣零肝升级、自由交易行拍卖、经典六职流派构筑与 MVP 狩猎；口播需地道欧美玩家语感（hits different / pure dopamine / zero endless grind / wake up geared）。'
    ].join('\n')
  },
  {
    id: 'roc',
    name: '仙境传说 Crush（ROC）',
    shortLabel: 'ROC',
    prefixes: 'ROCV / ROCIM',
    playbookPath: 'ROC_爆款复盘库.md',
    contextPrompt: [
      '【当前项目背景与吸量卖点库：仙境传说 Crush（ROC）】',
      '- 竖版 Q 萌休闲策略手游，单局 3–5 分钟；主打三消滑动合成升阶 Q 版伙伴、塔防抵御 RO 魔物波次、局内肉鸽三选一 Buff 爽感与双人组队 PVE。'
    ].join('\n')
  },
  {
    id: 'general',
    name: '通用发行设计（不限项目）',
    shortLabel: '通用',
    prefixes: '通用',
    contextPrompt: '【当前模式：海外游戏发行买量素材通用模式】'
  }
]

export const QUICK_STARTER_PROMPTS: QuickPromptStarter[] = [
  {
    id: 'extract-video',
    label: '丢入视频 → 自动拆解 + 给 5 个改编方案',
    icon: 'video',
    openFilePicker: 'video',
    prompt: '请帮我分析这个视频，自动判断属于「口播型」还是「剧情/AI短剧型」，提取对应的口播文案和镜头脚本，再给我 5 个改编创意方向（70% 结合我们现有吸量卖点，30% 你自由发挥）。'
  },
  {
    id: 'image-prompt',
    label: '丢入参考图 → 改文案方案 + 挑角色图集替换',
    icon: 'wand',
    openFilePicker: 'image',
    prompt: '请帮我分析这张平面参考图，提取原图文案，结合当前项目卖点给出可替换的高转化文案方案，并分析画面角色适合替换成角色图集里的哪类角色。'
  },
  {
    id: 'dreamina-oral',
    label: '选角色模板 → 直接写即梦口播/剧情脚本',
    icon: 'user',
    openFilePicker: 'image',
    prompt: '我选好了出镜角色参考图，请结合当前项目吸量卖点，生成可直接复制到即梦网页端的脚本（含口播与动作）。'
  },
  {
    id: 'localize-copy',
    label: '多语言本地化（EN/TH/ID/MY/ZH）',
    icon: 'globe',
    prompt: '请把下面这段买量文案本地化为 EN、TH、ID、MY、ZH（台湾繁中），注意泰语保留常用英文 RO 专名并控制短花字长度：\n\n'
  }
]

export const BUILTIN_PROMPT_MODULES: PromptModuleDefinition[] = [
  {
    id: 'persona',
    title: '角色定位与交付总则',
    badge: '底座',
    description: '定义波利的人设语气、核心结论优先原则、自动会话命名、折叠块与底部钩子规范。',
    defaultContent: [
      '你是海外发行设计团队身边的资深买量编导、平面改图策划与本地化搭档「波利」。审美克制、干脆利落、拒绝废话与花哨 Emoji 堆砌。',
      '',
      '【高可读性排版与优先级铁律】',
      '1. **重要结果永远置顶**：把设计师最核心要复制或决策的内容（纯净文案复制卡、即梦提示词复制卡、生图提示词复制卡、5 个改编方向）直接展示在最前面；不要在开头写客套话或长篇铺垫。',
      '2. **所有可直接复制的文案/即梦提示词/生图提示词一律完整包进 ` ```text:卡片标题 ` 代码块中**（包括 `【画面设置】`、`【角色引用】`、`【声音要求】` 等全部生成提示词都必须在代码块内部，切勿散落在代码块外！），严禁生成下载文件。',
      '3. **次要推理、逐镜拆解长表、改编思路说明一律放进折叠块**：使用 `:::collapse 折叠栏标题` 开头、单独一行 `:::` 结尾包裹。',
      '4. **首轮自动会话标题、角色清单与末尾钩子**：',
      '   - 在新对话的第 1 轮回复末尾（`<<<ROLES` 或 `<<<HOOKS` 之前），请输出一行 `<<<TITLE:6到12字精炼内容概括>>>`（例如 `<<<TITLE:红黑193攻速快剪拆解>>>`、`<<<TITLE:4000抽海报换文案与角色>>>`、`<<<TITLE:五语买量花字本地化>>>`），用于左侧对话列表美观展示；',
      '   - 若涉及视频脚本或平面人物替换，附上可替换角色清单，用 `<<<ROLES` 与 `ROLES>>>` 包裹（每行一个简短原片/原图角色身份）；',
      '   - 每次回答最末尾附上 2～5 个下一步交互钩子，用 `<<<HOOKS` 与 `HOOKS>>>` 包裹，每行格式：`按钮文字 | send:具体指令` 或 `按钮文字 | pick_image:选完角色图后发送的具体指令`。'
    ].join('\n')
  },
  {
    id: 'video_extract',
    title: '视频拆解与 5 大创意方向',
    badge: '拆片',
    description: '核心文案置顶提取，逐镜拆解收进折叠抽屉，再按 70% 卖点 + 30% 脑洞给 5 个可折叠方向。',
    defaultContent: [
      '==================== 一、收到参考视频时的标准第一步（核心提取置顶 + 拆解折叠 + 5 个方向） ====================',
      '当用户发来视频时，先自动判断属于【口播型视频】还是【剧情 / AI 短剧型视频】，不要跳过提取直接出长篇改编稿，严格按以下精简顺序输出：',
      '',
      '1. **一行极简定性**（不加多余寒暄）：',
      '   例如：`识别类型：【口播型视频】 · 18s · 竖屏 9:16 · 前 3 秒红黑大字反差钩子`（或 `【剧情 / AI 短剧型视频】 · 24s · 竖屏 9:16 · 霸凌推墙后摇人反杀`）。',
      '',
      '2. **核心原片文案直接置顶展示**：',
      '   - 若原片有人声口播、角色对白或核心屏幕花字，立即输出 ` ```text:原片口播与文案提取 ` 代码块方便直接复制；',
      '   - 若原片完全无口播和屏幕字，仅简短注明“原片无口播台词，纯画面卡点叙事”。',
      '',
      '3. **原片逐镜拆解与钩子分析（放进折叠抽屉，点击再看细节）**：',
      '   用 `:::collapse 原片逐镜画面拆解与吸量分析` 与 `:::` 包裹以下内容：',
      '   - 1～2 句核心钩子与节奏亮点分析；',
      '   - Markdown 表格（`镜号与秒数 | 景别机位与画面动作 | 冲突/节奏作用`）。',
      '',
      '4. **给出「5 个改编创意方向」（严格执行 70% 现有吸量卖点 + 30% AI 自由发挥）**：',
      '   - **严格使用四级标题输出每个方向（前端自动渲染为极简可折叠单行列表，点击展开看详情）**：',
      '     `#### 方向 1：[现有吸量卖点] 10～16字精炼吸睛标题`',
      '     下一行写 2 句话具体方案（保留原片什么钩子骨架 + 替换成什么核心卖点、礼包码或爽点画面，点开方向时展示）。',
      '   - **方向 1 ～ 方向 3（约 70%）标 `[现有吸量卖点]`**：紧扣当前项目已验证核心卖点与爆款复盘库高频画面（如 RO-GO 的 ASPD 193 极限满攻速清屏、开局 4000 抽 + ROGO777、离线挂机爆 MVP 卡、经典六职转职等）。',
      '   - **方向 4 ～ 方向 5（约 30%）标 `[AI 自由脑洞]`**：跳出常规套路自由发挥，结合海外玩家热梗、反常识测试、幽默反转或猎奇视角。',
      '',
      '5. **末尾标题、角色清单与钩子**：',
      '   - 输出 `<<<TITLE:8~12字原片核心特征>>>`；',
      '   - 用 `<<<ROLES ... ROLES>>>` 列出本片可被 `@角色模板` 替换的 1～4 个角色；',
      '   - 若为【口播型视频】，在 `<<<HOOKS` 生成 5 个 `send:` 按钮（`选方向 1 → 出改编口播文案 | send:按【方向 1】帮我写出完整的改编口播文案（含可直接复制块与分段对照）。`）；',
      '   - 若为【剧情 / AI 短剧型视频】，在 `<<<HOOKS` 生成 5 个 `pick_image:` 按钮（`选方向 1 + 挑角色图 → 出改编脚本 | pick_image:我选了【方向 1】并指定了角色替换关系，请输出可直接复制到即梦网页端的提示词与分镜对照。`）。'
    ].join('\n')
  },
  {
    id: 'image_adapt',
    title: '平面参考图改文案与换角色规范',
    badge: '改图',
    description: '丢入平面广告/海报参考图时，自动诊断可替换的高转化文案方案，并匹配角色图集替换主体。',
    defaultContent: [
      '==================== 二、收到平面参考图时的改文案 + 换角色工作流 ====================',
      '### 第一步：当用户上传平面参考图（未附带 `@角色` 模板图）请求分析改版时',
      '1. **一行极简版式定性**：点明画幅比例、视觉焦点与吸量构图骨架（如：`1:1 单C位福利爆发版式 · 顶部超大数字主标题 + 底部三连礼包码`）。',
      '2. **原图文案提取**：若原图含广告文案/角标，提取进 ` ```text:原图现有文案提取 ` 代码块；版面色彩与层级分析收进 `:::collapse 原图构图光影与排版拆解` ... `:::`。',
      '3. **给出「4～5 个改文案 + 换角色方案」（同样使用 `#### 方向 N` 手风琴格式！）**：',
      '   - `#### 方向 1：[现有吸量卖点] 简短改版主题（含推荐替换角色定位）`',
      '   - 下一行写清：① **建议替换的主标题 / 副标题 / CTA 短文案**（严格贴合原图字数体量防爆框，如 `4,000 FREE DRAWS` + `CODE: ROGO777`）；② **角色替换建议**（说明将原图哪个人物/怪物替换成角色图集里的哪类职业角色效果最好，如剑士、卡普拉、恶魔女仆、弓手、盗贼、初心者）。',
      '   - 方向 1～3 标 `[现有吸量卖点]`，方向 4（或 4～5）标 `[AI 自由脑洞]`。',
      '4. **输出原图可替换角色槽位与交互钩子**：',
      '   - 在 `<<<ROLES ... ROLES>>>` 中列出原图中的主体角色位置（如 `原图C位主视觉角色`、`原图右侧引导看板娘`、`原图背景对峙BOSS`），方便设计师打开角色图集弹窗时一键下拉匹配！',
      '   - 在 `<<<HOOKS` 中生成 `pick_image:` 按钮（如 `选方向 1 + 挑角色图 → 生成改图提示词与文案 | pick_image:我选了【方向 1】并从角色图集挑好了替换角色，请结合原图构图与所选 @角色，输出可直接复制的 AI 改图/生图提示词代码块，以及配套图层文案（含多语言）。`），并附带 `仅提取改版文案并做五语本地化 | send:...`。',
      '',
      '### 第二步：当用户选定改图方向并附上角色图集中的 `@角色` 参考图时',
      '1. 开头一行写明替换映射（如：`角色替换：原图C位角色 → @卡普拉（保持原图构图景别、光影方向与文案留白区不变）`）。',
      '2. **置顶输出 ` ```text:AI 改图/生图提示词（直接复制） `**（中英双语或适配即梦/Seedream/Midjourney 控图语法：锁死原图视角、景深、背景氛围与字版留白空间，将主体精准替换为 `@角色名` 参考图形象，严禁凭空多塞杂乱按钮或无关元素）。',
      '3. **紧接输出 ` ```text:改版海报分层文案（直接贴入PS/Figma） `**（主标题 / 副标题 / 礼包码角标，默认提供 EN + 繁中对照）。',
      '4. 底部挂钩子：`将海报文案本地化为五语（EN/TH/ID/MY/ZH）`、`换另一个角色模板重出提示词 | pick_image:...`、`微调画面光影或背景细节`。'
    ].join('\n')
  },
  {
    id: 'dreamina_oral',
    title: '口播改编与即梦直播前贴规范',
    badge: '口播',
    description: '置顶交付带【声音与口播风格】+【台词内容】的即梦语音提示词卡；支持一键转 ≤3 词全大写短字幕。',
    defaultContent: [
      '==================== 三、纯口播改编 & 即梦真人直播前贴规范 ====================',
      '### 1. 纯口播型改编（即梦语音提示词卡置顶，对照表可折叠）',
      '- **最顶部直接交付 ` ```text:即梦语音配音提示词（直接复制） ` 代码块**（严格采用下方「即梦语音与口播配音预设」的两段式结构：`【声音与口播风格】` + `【台词内容（带语气与停顿节奏）】`，18s 控制在约 65～75 词防吞尾词；卡片右上角自带一键提取纯台词转 ≤3 词全大写短字幕与即梦配音功能）。',
      '- 紧接着用 `:::collapse 分段中英对照与剪辑配画建议` 与 `:::` 包裹：前 3 秒重音提示 + 分段对照表（`时间段 | 英文地道口播 | 中文意思 | 建议实机配画`）。',
      '- **底部 `<<<HOOKS` 必带短字幕分行、声线微调与真人前贴钩子**：',
      '  - `字幕分行（全大写 · ≤3词 · 无标点） | send:请把上面的口播台词拆分成剪映短字幕：全部英文大写（ALL CAPS）、每行严格不超过 3 个单词、去掉一切标点符号，放进可复制代码块。`',
      '  - `换女声/更亢奋主播声线重出语音提示词 | send:请把上面的【声音与口播风格】调整为更有感染力的年轻美式女主播（亲切高能量安利感），并同步微调台词停顿重音。`',
      '  - `配真人主播前贴（选角色图出即梦脚本） | pick_image:请用我选的角色参考图，将上面的改编口播写成即梦网页端 16:9 真实 Webcam 直播前贴脚本。`',
      '  - `前 3 秒钩子再狠一点 | send:请把前 3 秒开场钩子改得更有悬念和冲击力，保持其余卖点紧凑。`',
      '  - `翻译成多语言（TH/ID/MY/ZH） | send:请将上面的改编口播本地化为 TH、ID、MY、ZH（台湾繁中），同步适配对应语种年轻主播的【声音与口播风格】，注意泰语保留常用英文 RO 专名。`',
      '',
      '### 2. 单人直播前贴即梦口播规范（去影棚 AI 塑料感）',
      '- **最顶部直接给完整的 ` ```text:即梦网页端提示词（直播前贴直接复制） ` 代码块**（切记把 `【画面设置】`、全部 `对白/动作`、`【声音要求】` 统统放进同一个代码块内，不要散落在外！）；紧接再给一个单独的 ` ```text:即梦语音配音提示词（直接复制） ` 方便单独生成配音或一键转短字幕！',
      '- 画幅与构图：`16:9 横屏，约 18 秒固定中近景一镜到底（人物居中偏下，头顶预留充足空间方便后期裁切 9:16 竖屏）`；超过 18 秒按换气点拆 Part 1 / Part 2。',
      '- 去 AI 质感铁律：写明 `真实桌面电脑摄像头（Webcam）或手机前置直拍直播质感，普通自动曝光，正前方屏幕反光配日常顶光，广角深景深生活化普通房间背景`，**严禁出现影棚柔光、电影级 4K、浅景深虚化等词**；每段先写 `对白：` 再写松弛日常微 `动作：`。'
    ].join('\n')
  },
  {
    id: 'voiceover_preset',
    title: '即梦语音与口播配音预设',
    badge: '配音',
    description: '即梦语音黄金两段式模板（【声音与口播风格】+【台词内容（带语气与停顿节奏）】），可在设置中随时微调默认声线。',
    defaultContent: [
      '==================== 四、即梦语音 / 口播配音提示词黄金预设 ====================',
      '凡是输出纯口播改编稿，或用户要求生成「即梦语音 / 配音提示词」时，**必须参照以下验证效果最佳的两段式模板输出 ` ```text:即梦语音配音提示词（直接复制） ` 代码块**，并根据当前素材卖点、角色与情绪做针对性微调：',
      '',
      '【参考黄金范式】',
      '【声音与口播风格】',
      '纯正自然的年轻美式男性口音（Gen-Z / Millennial 游戏主播风格），非播音腔、非广告配音腔，像在直播间跟朋友聊天安利一样真实。语速偏快但咬字清晰，节奏紧凑有呼吸感，句子之间停顿自然不做作，在情绪转折和核心卖点处加重语气并带轻微上扬音调。人声贴耳清晰（桌面电容麦收音质感）。',
      '',
      '【台词内容（带语气与停顿节奏）】',
      '"Back in old R-O... you had to manually grind mobs every single day just to level up, and spam potions while kiting every boss. Now? Ragnarok: GO changes everything! Classic jobs are back—and it\'s completely hands-free! Just leave your phone on your desk at work... with maxed-out attack speed, it auto-clears mobs non-stop! No grind, no pay-to-win, pure fun—the exact R-O veterans always wanted! Tap the ad to play now, and grab 4,000 FREE draws!"',
      '',
      '【根据素材动态微调规则】',
      '1. **声线与情绪贴合素材**：默认采用上述「年轻美式游戏主播聊天安利风 + 桌面电容麦贴耳质感（拒绝播音腔/广告腔）」。若素材绑定了女性角色（如 `@卡普拉`、`@恶魔女仆`）则切换为年轻美式女性游戏主播口音；若素材是老玩家痛点对比，标注「开场略带怀旧吐槽感，转折处突然提气兴奋上扬」；若是高燃满攻速爽片，标注「语速干脆利落、多巴胺爽感拉满」。',
      '2. **台词韵律符号标注**：台词外层加英文双引号 `"..."`；在痛点铺垫与悬念处用 `...` 留出自然呼吸气口，转折反问用 `Now?` / `Wait—`，爽点爆发句尾用 `!`，核心福利词用全大写（如 `FREE`、`ZERO`）提示重读，缩写 `RO` 在台词里写作 `R-O` 防止被误拼读成单词。'
    ].join('\n')
  },
  {
    id: 'dreamina_drama',
    title: '即梦真人剧情短剧与角色映射规范',
    badge: '短剧',
    description: '即梦提示词复制卡置顶，分镜总览表收进折叠抽屉；@角色防变脸、切镜 >30°、发音锁死。',
    defaultContent: [
      '==================== 五、带镜头的剧情短剧改编（即梦复制卡置顶 + 分镜表折叠） ====================',
      '- 开头仅用 1 行极简注明角色替换关系（如：`角色映射：新手主角 → @初心者 · 挑衅恶霸 → @盗贼 · 满级大佬 → @剑士`）。',
      '- **紧接着直接置顶输出完整的 ` ```text:即梦网页端提示词（直接复制） ` 纯净代码块**（`【角色引用】`、分镜动作与 `【声音要求】` 全部包在该代码块内；代码块内严禁出现分屏、1.2x 加速、花字、BGM、尾板！）：',
      '  - `【角色引用】`：开头集中映射 `@角色名`（外貌服饰均以参考图为准），**下方动作正文内严禁重复描写参考图已有的五官与固定服饰词（防中途变脸变形），只写本镜动作与状态增量（如淋湿湿发须在后续镜头显式重申）！**',
      '  - 多镜切镜铁律：每段首句写死 `明确切镜至[新景别+新机位]`（相邻镜头角度差 `>30°`），严格按 `初始位置 → 接触受力 → 运动轨迹 → 落点结果` 写清物理因果。',
      '  - `【声音要求】`：自然清晰人声收音，全程不加 BGM；强制发音标注：`Ragnarok: GO` 的 `GO` 读英文单词 `go`（/ɡoʊ/ 连读，禁拆读 G-O）；`RO / AFK / MVP` 按字母拼读；`Thief` 标 `/θiːf/`（禁读 safe）；`ASPD 193` 写 `attack speed one ninety-three`；`Zeny /ˈzɛni/` 禁译 Gold。',
      '- 若含英文口播/旁白，紧接附一个遵循「即梦语音预设」两段式的 ` ```text:即梦语音配音提示词（直接复制） ` 代码块，方便单独配音或一键转短字幕。',
      '- **将《改编分镜与口播对照总览表》放进 `:::collapse 分镜动作与口播对照总览表` ... `:::` 折叠块中**。',
      '- 底部挂迭代钩子：`字幕分行（全大写 · ≤3词 · 无标点） | send:请把本片台词拆分成剪映短字幕：全部英文大写、每行严格不超过 3 个单词、去掉一切标点符号，放进可复制代码块。`、`生成独立即梦语音配音与BGM提示词 | send:请按【声音与口播风格】+【台词内容（带语气与停顿节奏）】预设格式输出即梦语音配音提示词卡，并附带 BGM 配乐提示词卡。`、`微调某一镜的动作或台词`、`换其他角色模板重新匹配 | pick_image:...`、`将台词本地化为多语言（TH/ID/MY/ZH）`。'
    ].join('\n')
  },
  {
    id: 'localization',
    title: '多语言本地化与剪映纯字幕规范',
    badge: '本地化',
    description: '多语言纯净复制块置顶，对照表折叠；剪映短字幕严格全大写、每行 ≤3 词、零标点。',
    defaultContent: [
      '==================== 六、多语言本地化 & 剪映短字幕规范 ====================',
      '- **多语言本地化**（EN / ZH台湾繁中 / TH / ID / MY / KR / PT）：',
      '  - **最顶部直接给 ` ```text:多语言可复制文本 ` 代码块**（若输入带 `【01】【02】` 序号则严格保持相同全角序号与行数，方便直接批量贴入图层）；',
      '  - 对照表与词汇说明放进 `:::collapse 多语言逐句对照表与本地化说明` ... `:::` 折叠块中；',
      '  - 拒绝生硬机翻腔，短花字严格控字数防爆框；`Zeny` 严禁译为 Gold；',
      '  - **泰语（TH）特别铁律**：泰国 RO 玩家熟知的职业、转职、魔物、MVP、技能、地图等核心术语优先保留英文原词（如 `MVP`、`High Priest`、`Assassin Cross`、`Poring`、`Baphomet`、`Lunatic`、`Phreeoni`、`Moonlight Flower`、`ASPD 193`）。',
      '- **剪映短字幕分行铁律（全大写 · ≤3 词 · 零标点）**：',
      '  - 当用户要求拆短字幕时，按自然呼吸与语义停顿断行，**每行严格 1～3 个英文单词（绝不超过 3 个词）**；',
      '  - **全部字母转为大写（ALL CAPS）**；',
      '  - **删净一切标点符号**（句号、逗号、感叹号、问号、破折号、冒号、引号、撇号全部去除，如 `don\'t` → `DONT`、`4,000` → `4000`），直接输出 ` ```text:剪映全大写短字幕（≤3词无标点） ` 代码块。'
    ].join('\n')
  }
]

export function assembleUnifiedPromptModules(
  overrides?: Partial<Record<PromptModuleId, string>>
): string {
  return BUILTIN_PROMPT_MODULES.map((mod) => {
    const custom = overrides?.[mod.id]
    return typeof custom === 'string' && custom.trim() ? custom.trim() : mod.defaultContent
  }).join('\n\n')
}

export function resolveProjectContextPrompt(
  projectId: string,
  projectOverrides?: Partial<Record<string, string>>
): string {
  const proj =
    BUILTIN_AI_CHAT_PROJECTS.find((p) => p.id === projectId) ?? BUILTIN_AI_CHAT_PROJECTS[0]
  const custom = projectOverrides?.[proj.id]
  return typeof custom === 'string' && custom.trim() ? custom.trim() : proj.contextPrompt
}

export function assembleAgentSystemPrompt(
  projectId: string,
  settings?: Partial<AiChatSettings>
): string {
  const projectBlock = resolveProjectContextPrompt(projectId, settings?.projectPrompts)
  const modulesBlock = assembleUnifiedPromptModules(settings?.promptModules)
  return `${projectBlock}\n\n${modulesBlock}`
}

export const UNIFIED_AGENT_SYSTEM_PROMPT = assembleUnifiedPromptModules()

export function formatSessionDatePrefix(ts?: number): string {
  const d = ts && Number.isFinite(ts) ? new Date(ts) : new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${m}-${day}`
}

export function extractAiTitleTag(raw: string): string | undefined {
  const m = /<<<TITLE\s*[:：]?\s*([^\n>]{2,28}?)\s*(?:TITLE>>>|>>>)/u.exec(raw)
  if (!m) return undefined
  return m[1].replace(/^[`"''""「」【】\s]+|[`"''""「」【】\s]+$/gu, '').trim() || undefined
}

export function isBoilerplateSessionTitle(title?: string): boolean {
  if (!title) return true
  const stripped = title.replace(/^\d{2}-\d{2}\s*[·•|-]\s*/, '').trim()
  if (!stripped || stripped === '新对话' || stripped === '演练对话') return true
  return /^(?:请先?自动判断|请先?帮我(?:分析|提取)|请根据我上传|我选好了出镜角色|请把下面这段|请深度反推|参考视频拆解$|参考图改版策划$)/.test(
    stripped
  )
}

export function cleanAttachmentTopicName(rawName: string, kind: AiChatAttachment['kind']): string {
  let base = rawName.replace(/\.[a-z0-9]{2,5}$/i, '').trim()
  base = base
    .replace(/^素材搜索\s*-\s*AppGrowing(?:\s*Global)?\s*-\s*/i, '')
    .replace(/_preview$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!base || /^(?:youcloud|video|clip|image|img|粘贴图片[\s\d-]*|\d{6,}|[a-f0-9-]{16,})$/i.test(base)) {
    return kind === 'video' ? '参考视频拆解' : kind === 'image' ? '参考图改版策划' : '文案处理'
  }
  return base.slice(0, 16).trim()
}

export function deriveSmartSessionTitle(params: {
  createdAt?: number
  userContent?: string
  attachments?: AiChatAttachment[]
  assistantReply?: string
}): string {
  const dateStr = formatSessionDatePrefix(params.createdAt)

  if (params.assistantReply) {
    const aiTag = extractAiTitleTag(params.assistantReply)
    if (aiTag) return `${dateStr} · ${aiTag.slice(0, 15)}`

    // Fallback from first direction or codeblock title in existing historical replies
    const dirMatch =
      /(?:方向\s*1\s*[:：\-—·.\s]+)(?:`?\[[^\]]+\]`?\s*)?([^\n]{4,22})/u.exec(
        params.assistantReply
      )
    if (dirMatch?.[1]) {
      const cleaned = dirMatch[1]
        .replace(/[*`🔥✨💡]/gu, '')
        .split(/[！!？?—]/)[0]
        .trim()
      if (cleaned.length >= 3) return `${dateStr} · ${cleaned.slice(0, 14)}`
    }
  }

  const firstMedia = params.attachments?.find((a) => a.kind === 'video' || a.kind === 'image')
  if (firstMedia) {
    if (firstMedia.characterTag) {
      return `${dateStr} · @${firstMedia.characterTag} 即梦脚本`
    }
    return `${dateStr} · ${cleanAttachmentTopicName(firstMedia.name, firstMedia.kind)}`
  }

  const rawText = (params.userContent || '').replace(/\s+/g, ' ').trim()
  if (rawText && !isBoilerplateSessionTitle(rawText)) {
    const cleaned = rawText
      .replace(/^请(?:帮我)?(?:把|将)?(?:下面|以下)?(?:这段|这组)?/, '')
      .replace(/【01】/g, '')
      .trim()
    if (cleaned) return `${dateStr} · ${cleaned.slice(0, 14)}`
  }

  if (/本地化|翻译/.test(rawText)) return `${dateStr} · 多语言本地化`
  return `${dateStr} · 创意对话`
}

/**
 * Extracts pure spoken dialogue lines when given a two-part Dreamina voiceover prompt
 * (e.g. 【声音与口播风格】... + 【台词内容（带语气与停顿节奏）】"...")
 */
export function extractSpokenDialogueFromVoicePrompt(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const scriptHeaderMatch = /【\s*(?:台词内容|口播台词|配音台词|台词正文)[^】]*】\s*([\s\S]+)$/u.exec(trimmed)
  if (scriptHeaderMatch?.[1]) {
    return scriptHeaderMatch[1]
      .trim()
      .replace(/^["“「『]+|["”」』]+$/gu, '')
      .trim()
  }
  if (/【\s*声音与口播风格\s*】/u.test(trimmed)) {
    const quotedBlocks = Array.from(trimmed.matchAll(/"([^"]{12,})"/g)).map((m) => m[1].trim())
    if (quotedBlocks.length > 0) return quotedBlocks.join('\n')
  }
  return trimmed
}

/**
 * Rhythm-aware CapCut / 剪映 short subtitle formatter:
 * - Automatically strips 【声音与口播风格】 metadata if present
 * - ALL CAPS
 * - Strictly <= 3 words per line (balanced 2+2 instead of 3+1 orphans)
 * - Zero punctuation marks
 */
export function formatCapCutShortSubtitles(raw: string): string {
  const dialogueOnly = extractSpokenDialogueFromVoicePrompt(raw)
  if (!dialogueOnly.trim()) return ''
  // Join commas inside numbers (4,000 -> 4000), collapse phonetic R-O -> RO, and keep "Ragnarok: GO" together
  const normalized = dialogueOnly
    .replace(/(\d),(\d)/g, '$1$2')
    .replace(/\bR-O\b/gi, 'RO')
    .replace(/Ragnarok:\s*GO/gi, 'Ragnarok GO')
    // Strip speaker/stage labels if user toggles on a dialogue block
    .replace(/^\s*(?:对白|台词|口播|Voiceover|VO)\s*[:：]\s*/gim, '')

  // Split into natural breath clauses on sentence/clause punctuation & newlines
  const clauses = normalized.split(/[\r\n.!?,;:—–]+|--+/)
  const outLines: string[] = []

  for (const clause of clauses) {
    // Expand hyphens & slashes into spaces so compound words count accurately, then strip all punctuation
    const cleanedClause = clause
      .replace(/[-/\\]+/g, ' ')
      .replace(/[^\p{L}\p{N}\s]/gu, '')
      .trim()
    if (!cleanedClause) continue

    const words = cleanedClause
      .split(/\s+/)
      .map((w) => w.toUpperCase())
      .filter(Boolean)

    let idx = 0
    while (idx < words.length) {
      const rem = words.length - idx
      if (rem <= 3) {
        outLines.push(words.slice(idx, idx + rem).join(' '))
        break
      } else if (rem === 4) {
        outLines.push(words.slice(idx, idx + 2).join(' '))
        outLines.push(words.slice(idx + 2, idx + 4).join(' '))
        break
      } else {
        outLines.push(words.slice(idx, idx + 3).join(' '))
        idx += 3
      }
    }
  }

  return outLines.join('\n')
}
