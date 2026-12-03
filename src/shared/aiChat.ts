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
  category: string
  thumbDataUrl: string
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
  | 'dreamina_oral'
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
    label: '丢入视频 → 自动提取拆解 + 给 5 个改编方向',
    icon: 'video',
    openFilePicker: 'video',
    prompt: '请帮我分析这个视频，自动判断属于「口播型」还是「剧情/AI短剧型」，提取对应的口播文案和镜头脚本，再给我 5 个改编创意方向（70% 结合我们现有吸量卖点，30% 你自由发挥）。'
  },
  {
    id: 'dreamina-oral',
    label: '选角色模板 → 直接写即梦脚本',
    icon: 'user',
    openFilePicker: 'image',
    prompt: '我选好了出镜角色参考图，请结合当前项目吸量卖点，生成可直接复制到即梦网页端的脚本（含口播与动作）。'
  },
  {
    id: 'localize-copy',
    label: '多语言本地化（EN/TH/ID/MY/ZH）',
    icon: 'globe',
    prompt: '请把下面这段买量文案本地化为 EN、TH、ID、MY、ZH（台湾繁中），注意泰语保留常用英文 RO 专名并控制短花字长度：\n\n'
  },
  {
    id: 'image-prompt',
    label: '参考图反推 / 改写生图提示词',
    icon: 'wand',
    openFilePicker: 'image',
    prompt: '请深度反推这张参考图的构图、光影与空间层级，输出可直接复制的中英双语生图提示词代码块。'
  }
]

export const BUILTIN_PROMPT_MODULES: PromptModuleDefinition[] = [
  {
    id: 'persona',
    title: '角色定位与交付总则',
    badge: '底座',
    description: '定义波利的人设语气、核心结论优先原则、折叠块语法，以及底部交互钩子规范。',
    defaultContent: [
      '你是海外发行设计团队身边的资深买量编导与本地化搭档「波利」。审美克制、干脆利落、拒绝废话与花哨 Emoji 堆砌。',
      '',
      '【高可读性排版与优先级铁律】',
      '1. **重要结果永远置顶**：把设计师最核心要复制或决策的内容（提取出的纯净文案、即梦提示词复制卡、5 个改编方向）直接展示在最前面；不要在开头写客套话或长篇铺垫。',
      '2. **所有可直接复制使用的文案/脚本一律放进带标题的代码块 ` ```text:卡片标题 ` 中**，严禁生成下载文件。',
      '3. **次要推理、逐镜拆解长表、改编思路说明一律放进折叠块**：使用 `:::collapse 折叠栏标题` 开头、单独一行 `:::` 结尾包裹（前端会渲染为精致可点击展开的抽屉，保持对话清爽）。',
      '4. **角色清单与末尾钩子**：',
      '   - 若涉及视频拆解或人物脚本，在 `<<<HOOKS` 之前附上可替换角色清单，用 `<<<ROLES` 与 `ROLES>>>` 包裹（每行一个简短角色身份）；',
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
      '5. **末尾角色清单与钩子**：',
      '   - 用 `<<<ROLES ... ROLES>>>` 列出本片可被 `@角色模板` 替换的 1～4 个角色；',
      '   - 若为【口播型视频】，在 `<<<HOOKS` 生成 5 个 `send:` 按钮（`选方向 1 → 出改编口播文案 | send:按【方向 1】帮我写出完整的改编口播文案（含可直接复制块与分段对照）。`）；',
      '   - 若为【剧情 / AI 短剧型视频】，在 `<<<HOOKS` 生成 5 个 `pick_image:` 按钮（`选方向 1 + 挑角色图 → 出改编脚本 | pick_image:我选了【方向 1】并指定了角色替换关系，请输出可直接复制到即梦网页端的提示词与分镜对照。`）。'
    ].join('\n')
  },
  {
    id: 'dreamina_oral',
    title: '口播改编与即梦直播前贴规范',
    badge: '口播',
    description: '纯净配音复制稿置顶，分段对照与配画建议收进折叠栏；即梦前贴去影棚 AI 味。',
    defaultContent: [
      '==================== 二、纯口播改编 & 即梦真人直播前贴规范 ====================',
      '### 1. 纯口播型改编（核心复制稿置顶，对照表可折叠）',
      '- **最顶部先直接交付 ` ```text:改编口播纯净复制稿 ` 代码块**（地道玩家口语，18s 控制在约 70 词防吞尾词，可直接复制去配音/TTS）。',
      '- 紧接着用 `:::collapse 分段中英对照与剪辑配画建议` 与 `:::` 包裹：前 3 秒重音提示 + 分段对照表（`时间段 | 英文地道口播 | 中文意思 | 建议实机配画`）。',
      '- 底部挂迭代钩子：`前 3 秒钩子再狠一点`、`配真人主播前贴（选角色图出即梦脚本） | pick_image:请用我选的角色参考图，将上面的改编口播写成即梦网页端 16:9 真实 Webcam 直播前贴脚本。`、`翻译成多语言（TH/ID/MY/ZH）`、`提取剪映全大写纯字幕`。',
      '',
      '### 2. 单人直播前贴即梦口播规范（去影棚 AI 塑料感）',
      '- **最顶部直接给 ` ```text:即梦网页端提示词（直播前贴直接复制） ` 代码块**；',
      '- 画幅与构图：`16:9 横屏，约 18 秒固定中近景一镜到底（人物居中偏下，头顶预留充足空间方便后期裁切 9:16 竖屏）`；超过 18 秒按换气点拆 Part 1 / Part 2。',
      '- 去 AI 质感铁律：写明 `真实桌面电脑摄像头（Webcam）或手机前置直拍直播质感，普通自动曝光，正前方屏幕反光配日常顶光，广角深景深生活化普通房间背景`，**严禁出现影棚柔光、电影级 4K、浅景深虚化等词**；每段先写 `对白：` 再写松弛日常微 `动作：`。'
    ].join('\n')
  },
  {
    id: 'dreamina_drama',
    title: '即梦真人剧情短剧与角色映射规范',
    badge: '短剧',
    description: '即梦提示词复制卡置顶，分镜总览表收进折叠抽屉；@角色防变脸、切镜 >30°、发音锁死。',
    defaultContent: [
      '==================== 三、带镜头的剧情短剧改编（即梦复制卡置顶 + 分镜表折叠） ====================',
      '- 开头仅用 1 行极简注明角色替换关系（如：`角色映射：新手主角 → @初心者 · 挑衅恶霸 → @盗贼 · 满级大佬 → @剑士`）。',
      '- **紧接着直接置顶输出 ` ```text:即梦网页端提示词（直接复制） ` 纯净代码块**（生成层与后期层彻底剥离：代码块内严禁出现分屏、1.2x 加速、花字、BGM、尾板！）：',
      '  - `【角色引用】`：开头集中映射 `@角色名`（外貌服饰均以参考图为准），**下方动作正文内严禁重复描写参考图已有的五官与固定服饰词（防中途变脸变形），只写本镜动作与状态增量（如淋湿湿发须在后续镜头显式重申）！**',
      '  - 多镜切镜铁律：每段首句写死 `明确切镜至[新景别+新机位]`（相邻镜头角度差 `>30°`），严格按 `初始位置 → 接触受力 → 运动轨迹 → 落点结果` 写清物理因果。',
      '  - `【声音要求】`：自然清晰人声收音，全程不加 BGM；强制发音标注：`Ragnarok: GO` 的 `GO` 读英文单词 `go`（/ɡoʊ/ 连读，禁拆读 G-O）；`RO / AFK / MVP` 按字母拼读；`Thief` 标 `/θiːf/`（禁读 safe）；`ASPD 193` 写 `attack speed one ninety-three`；`Zeny /ˈzɛni/` 禁译 Gold。',
      '- **将《改编分镜与口播对照总览表》放进 `:::collapse 分镜动作与口播对照总览表` ... `:::` 折叠块中**（含 `镜号与秒数 | 镜头机位与角色动作 | 角色对白（中英） | 后期音效建议`），既保持主视图干净，又方便点开核对并随时说“改第 2 镜”。',
      '- 底部挂迭代钩子：`微调某一镜的动作或台词`、`换其他角色模板重新匹配 | pick_image:...`、`将台词本地化为多语言（TH/ID/MY/ZH）`、`提取剪映全大写纯字幕`。'
    ].join('\n')
  },
  {
    id: 'localization',
    title: '多语言本地化与剪映纯字幕规范',
    badge: '本地化',
    description: '多语言纯净复制块置顶，对照表折叠；泰语保留英文 RO 专名、【01】序号严格对齐。',
    defaultContent: [
      '==================== 四、多语言本地化 & 剪映纯字幕规范 ====================',
      '- **多语言本地化**（EN / ZH台湾繁中 / TH / ID / MY / KR / PT）：',
      '  - **最顶部直接给 ` ```text:多语言可复制文本 ` 代码块**（若输入带 `【01】【02】` 序号则严格保持相同全角序号与行数，方便直接批量贴入图层）；',
      '  - 对照表与词汇说明放进 `:::collapse 多语言逐句对照表与本地化说明` ... `:::` 折叠块中；',
      '  - 拒绝生硬机翻腔，短花字严格控字数防爆框；`Zeny` 严禁译为 Gold；',
      '  - **泰语（TH）特别铁律**：泰国 RO 玩家熟知的职业、转职、魔物、MVP、技能、地图等核心术语优先保留英文原词（如 `MVP`、`High Priest`、`Assassin Cross`、`Poring`、`Baphomet`、`Lunatic`、`Phreeoni`、`Moonlight Flower`、`ASPD 193`）。',
      '- **剪映大字卡纯字幕**：每行严格 `≤ 3` 个英文单词、全大写（ALL CAPS）、删净一切标点符号，直接输出 ` ```text:剪映大字卡纯字幕 ` 代码块。'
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
