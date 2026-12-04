export type DreaminaTaskKind = 'video' | 'image' | 'tts' | 'music'

export interface DreaminaAuthStatus {
  installed: boolean
  binPath: string
  version?: string
  loggedIn: boolean
  expiresAt?: string
  pendingAuthUrl?: string
  error?: string
}

export interface DreaminaModeFlagSpec {
  flag: string
  required: boolean
  values?: string[]
  min?: number
  max?: number
  step?: number
}

export interface DreaminaModelModeSpec {
  name: string
  flags: DreaminaModeFlagSpec[]
  minRefs?: number
  maxRefs?: number
  vipRequired?: boolean
}

export interface DreaminaModelItem {
  type: 'image' | 'video' | 'audio'
  /** Canonical model ID accepted by --model */
  model: string
  /** Friendly label for UI dropdown */
  displayName: string
  aliases: string[]
  modes: DreaminaModelModeSpec[]
}

export interface DreaminaVoiceItem {
  voiceName: string
  group?: string
}

export interface DreaminaCatalog {
  videoModels: DreaminaModelItem[]
  imageModels: DreaminaModelItem[]
  audioModels: DreaminaModelItem[]
  voices: DreaminaVoiceItem[]
  fetchedAt: number
}

export interface DreaminaRefInput {
  /** Role / asset tag without @, e.g. '卡普拉' or '巴风特' */
  tag: string
  filePath?: string
  dataUrl?: string
  thumbUrl?: string
}

export interface DreaminaPrepareRequest {
  taskKey: string
  sessionId?: string
  sessionTitle?: string
  kind: DreaminaTaskKind
  title: string
  prompt: string
  model?: string
  mode?: string
  ratio?: string
  resolution?: string
  duration?: number
  voiceName?: string
  refs?: DreaminaRefInput[]
  openCanvasInBrowser?: boolean
}

export interface DreaminaConfirmRunRequest {
  taskKey: string
  approvedCeiling: number
}

export interface DreaminaJobState {
  taskKey: string
  sessionId?: string
  kind: DreaminaTaskKind
  title: string
  phase: 'idle' | 'preparing' | 'quoted' | 'running' | 'succeeded' | 'failed'
  statusText: string
  projectId?: string
  canvasUrl?: string
  nodeId?: string
  submitId?: string
  quotedCredits?: number
  confirmationRequired?: boolean
  resourceId?: string
  localFilePath?: string
  error?: string
  updatedAt: number
}

export interface DreaminaSyncSnapshot {
  auth: DreaminaAuthStatus
  catalog: DreaminaCatalog | null
  jobs: Record<string, DreaminaJobState>
}
