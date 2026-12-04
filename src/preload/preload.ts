import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { VariantPreview, VariantTarget } from '../shared/aiVariants'
import type {
  AiCharacterAsset,
  AiCharacterLibraryResponse,
  AiChatAttachment,
  AiChatQuotaInfo,
  AiChatSession,
  AiChatSettings,
  AiChatSkill,
  AiHarnessSendPayload,
  AiHarnessSnapshot
} from '../shared/aiChat'
import type {
  DreaminaAuthStatus,
  DreaminaCatalog,
  DreaminaConfirmRunRequest,
  DreaminaJobState,
  DreaminaPrepareRequest,
  DreaminaSyncSnapshot
} from '../shared/dreamina'
import type {
  AppConfig,
  AssetLibrary,
  BackgroundRemovalInstallRequest,
  BackgroundRemovalProgress,
  BackgroundRemovalResult,
  BackgroundRemovalRuntimeStatus,
  BrowserImportDelivery,
  CompressionInspectResult,
  CompressionPreviewRequest,
  CompressionPreviewResult,
  CompressionRunRequest,
  CompressionRunResult,
  ImageItem,
  OverlayState,
  SchemaSnapshot,
  UploadRequest,
  UploadResult
} from '../shared/types'

const api = {
  getConfig: (): Promise<AppConfig> => ipcRenderer.invoke('config:get'),
  saveConfig: (patch: Partial<AppConfig>): Promise<AppConfig> => ipcRenderer.invoke('config:save', patch),
  pickImages: (): Promise<ImageItem[]> => ipcRenderer.invoke('files:pick-images'),
  importDroppedFiles: (paths: string[]): Promise<ImageItem[]> => ipcRenderer.invoke('files:import-dropped', paths),
  importRemoteImages: (urls: string[]): Promise<ImageItem[]> => ipcRenderer.invoke('files:import-remote-images', urls),
  saveVideoFrame: (dataUrl: string, fileName: string): Promise<ImageItem> =>
    ipcRenderer.invoke('files:save-video-frame', dataUrl, fileName),
  mediaUrlForFile: (path: string): Promise<string> => ipcRenderer.invoke('files:media-url', path),
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),
  pickDirectory: (): Promise<string> => ipcRenderer.invoke('files:pick-directory'),
  listAssets: (dir: string): Promise<Array<{ path: string; name: string }>> => ipcRenderer.invoke('files:list-assets', dir),
  syncSchema: (tableId?: string): Promise<SchemaSnapshot> => ipcRenderer.invoke('feishu:sync-schema', tableId),
  uploadOne: (request: UploadRequest): Promise<UploadResult> => ipcRenderer.invoke('upload:one', request),
  aiVariantKeyStatus: (): Promise<boolean> => ipcRenderer.invoke('variants:key-status'),
  setAiVariantKey: (key: string): Promise<void> => ipcRenderer.invoke('variants:set-key', key),
  pickAiVariantSources: (): Promise<string[]> => ipcRenderer.invoke('variants:pick'),
  generateAiVariant: (path: string, target: VariantTarget): Promise<VariantPreview> =>
    ipcRenderer.invoke('variants:generate', path, target),
  discardAiVariants: (ids: string[]): Promise<void> => ipcRenderer.invoke('variants:discard', ids),
  saveAiVariant: (id: string, name: string, outputRoot: string, fromUpload: boolean): Promise<string> =>
    ipcRenderer.invoke('variants:save', id, name, outputRoot, fromUpload),
  aiChatGetSettings: (): Promise<AiChatSettings> => ipcRenderer.invoke('ai-chat:get-settings'),
  aiChatSaveSettings: (patch: Partial<AiChatSettings>): Promise<AiChatSettings> =>
    ipcRenderer.invoke('ai-chat:save-settings', patch),
  aiChatSetKey: (key: string): Promise<void> => ipcRenderer.invoke('ai-chat:set-key', key),
  aiChatQuota: (): Promise<AiChatQuotaInfo> => ipcRenderer.invoke('ai-chat:quota'),
  aiChatGetState: (): Promise<AiHarnessSnapshot> => ipcRenderer.invoke('ai-chat:get-state'),
  aiChatSendTurn: (payload: AiHarnessSendPayload): Promise<{ sessionId: string }> =>
    ipcRenderer.invoke('ai-chat:send-turn', payload),
  aiChatAbortSession: (sessionId: string): Promise<void> => ipcRenderer.invoke('ai-chat:abort-session', sessionId),
  aiChatDeleteSession: (sessionId: string): Promise<void> => ipcRenderer.invoke('ai-chat:delete-session', sessionId),
  aiChatPatchSession: (sessionId: string, patch: Partial<AiChatSession>): Promise<void> =>
    ipcRenderer.invoke('ai-chat:patch-session', sessionId, patch),
  aiChatLoadCustomSkills: (): Promise<AiChatSkill[]> => ipcRenderer.invoke('ai-chat:load-custom-skills'),
  aiChatSaveCustomSkills: (skills: AiChatSkill[]): Promise<void> =>
    ipcRenderer.invoke('ai-chat:save-custom-skills', skills),
  aiChatListCharacters: (dir?: string): Promise<AiCharacterAsset[]> =>
    ipcRenderer.invoke('ai-chat:list-characters', dir),
  aiChatGetCharacterLibrary: (dir?: string): Promise<AiCharacterLibraryResponse> =>
    ipcRenderer.invoke('ai-chat:get-character-library', dir),
  aiChatPickImages: (): Promise<AiChatAttachment[]> => ipcRenderer.invoke('ai-chat:pick-images'),
  aiChatPickFiles: (): Promise<AiChatAttachment[]> => ipcRenderer.invoke('ai-chat:pick-files'),
  aiChatInspectFiles: (paths: string[]): Promise<AiChatAttachment[]> =>
    ipcRenderer.invoke('ai-chat:inspect-files', paths),
  onAiChatHarnessSync: (callback: (snapshot: AiHarnessSnapshot) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, snapshot: AiHarnessSnapshot): void => callback(snapshot)
    ipcRenderer.on('ai-chat:harness-sync', listener)
    return () => ipcRenderer.removeListener('ai-chat:harness-sync', listener)
  },
  dreaminaGetState: (): Promise<DreaminaSyncSnapshot> => ipcRenderer.invoke('dreamina:get-state'),
  dreaminaLogin: (): Promise<DreaminaAuthStatus> => ipcRenderer.invoke('dreamina:login'),
  dreaminaRefreshCatalog: (): Promise<DreaminaCatalog | null> =>
    ipcRenderer.invoke('dreamina:refresh-catalog'),
  dreaminaPrepareJob: (req: DreaminaPrepareRequest): Promise<DreaminaJobState> =>
    ipcRenderer.invoke('dreamina:prepare-job', req),
  dreaminaConfirmRun: (req: DreaminaConfirmRunRequest): Promise<DreaminaJobState> =>
    ipcRenderer.invoke('dreamina:confirm-run', req),
  dreaminaResumeWait: (taskKey: string): Promise<DreaminaJobState> =>
    ipcRenderer.invoke('dreamina:resume-wait', taskKey),
  dreaminaOpenCanvas: (url: string): Promise<void> =>
    ipcRenderer.invoke('dreamina:open-canvas', url),
  onDreaminaSync: (callback: (snapshot: DreaminaSyncSnapshot) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, snapshot: DreaminaSyncSnapshot): void =>
      callback(snapshot)
    ipcRenderer.on('dreamina:sync', listener)
    return () => ipcRenderer.removeListener('dreamina:sync', listener)
  },
  inspectCompressionImage: (path: string): Promise<CompressionInspectResult> =>
    ipcRenderer.invoke('compression:inspect', path),
  previewCompression: (request: CompressionPreviewRequest): Promise<CompressionPreviewResult> =>
    ipcRenderer.invoke('compression:preview', request),
  runCompression: (request: CompressionRunRequest): Promise<CompressionRunResult[]> =>
    ipcRenderer.invoke('compression:run', request),
  getBackgroundRemovalStatus: (): Promise<BackgroundRemovalRuntimeStatus> =>
    ipcRenderer.invoke('background-removal:status'),
  pickBackgroundRemovalInstallDirectory: (): Promise<string> =>
    ipcRenderer.invoke('background-removal:pick-install-directory'),
  installBackgroundRemovalRuntime: (request: BackgroundRemovalInstallRequest): Promise<BackgroundRemovalRuntimeStatus> =>
    ipcRenderer.invoke('background-removal:install-runtime', request),
  cancelBackgroundRemovalInstallation: (): Promise<boolean> =>
    ipcRenderer.invoke('background-removal:cancel-installation'),
  exportBackgroundRemovalDiagnostics: (): Promise<string> =>
    ipcRenderer.invoke('background-removal:export-diagnostics'),
  runBackgroundRemoval: (path: string): Promise<BackgroundRemovalResult> =>
    ipcRenderer.invoke('background-removal:run', path),
  copyBackgroundRemovalResult: (path: string, dataUrl?: string): Promise<void> =>
    ipcRenderer.invoke('background-removal:copy-result', path, dataUrl),
  saveBackgroundRemovalEdit: (path: string, dataUrl: string): Promise<void> =>
    ipcRenderer.invoke('background-removal:save-edit', path, dataUrl),
  onBackgroundRemovalStatus: (callback: (progress: BackgroundRemovalProgress) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, progress: BackgroundRemovalProgress): void => callback(progress)
    ipcRenderer.on('background-removal:progress', listener)
    return () => ipcRenderer.removeListener('background-removal:progress', listener)
  },
  showItemInFolder: (path: string): Promise<void> => ipcRenderer.invoke('shell:show-item-in-folder', path),
  getUpdateState: (): Promise<{ phase: string; status: string; percent: number }> => ipcRenderer.invoke('updates:state'),
  checkForUpdates: (): Promise<string> => ipcRenderer.invoke('updates:check'),
  installUpdate: (): Promise<void> => ipcRenderer.invoke('updates:install'),
  onUpdateStatus: (callback: (state: { phase: string; status: string; percent: number }) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, state: { phase: string; status: string; percent: number }): void =>
      callback(state)
    ipcRenderer.on('updates:status', listener)
    return () => ipcRenderer.removeListener('updates:status', listener)
  },
  onBrowserImport: (callback: (delivery: BrowserImportDelivery) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, delivery: BrowserImportDelivery): void => callback(delivery)
    ipcRenderer.on('files:browser-imported', listener)
    return () => ipcRenderer.removeListener('files:browser-imported', listener)
  },
  onWindowState: (callback: (state: 'collapsed' | 'expanded') => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, state: 'collapsed' | 'expanded'): void => callback(state)
    ipcRenderer.on('window:state', listener)
    return () => ipcRenderer.removeListener('window:state', listener)
  },
  prepareCollapse: (): Promise<{ deltaX: number; deltaY: number }> => ipcRenderer.invoke('window:prepare-collapse'),
  collapse: (options?: { deferReveal?: boolean }): Promise<void> => ipcRenderer.invoke('window:collapse', options),
  revealCollapsed: (): Promise<void> => ipcRenderer.invoke('window:reveal-collapsed'),
  expand: (): Promise<void> => ipcRenderer.invoke('window:expand'),
  setWindowMode: (mode: 'upload' | 'toolbox' | 'compression' | 'background-removal' | 'ai-chat'): Promise<void> =>
    ipcRenderer.invoke('window:set-mode', mode),
  getWindowPosition: (): Promise<{ x: number; y: number }> => ipcRenderer.invoke('window:get-position'),
  setWindowPosition: (x: number, y: number): Promise<void> => ipcRenderer.invoke('window:set-position', x, y),
  setAlwaysOnTop: (value: boolean): Promise<void> => ipcRenderer.invoke('window:always-on-top', value),
  previewComposite: (
    imagePath: string,
    overlays: OverlayState,
    width: number,
    height: number
  ): Promise<string> => ipcRenderer.invoke('image:preview-composite', imagePath, overlays, width, height)
}

contextBridge.exposeInMainWorld('assetUploader', api)

declare global {
  interface Window {
    assetUploader: typeof api
  }
}
