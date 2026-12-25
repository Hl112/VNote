import type {
  AnalyzeRequest,
  AnalyzeResponse,
  AppInfo,
  ConnectionTestRequest,
  CopilotStatus,
  CopilotStatusRequest,
  ConnectionTestResult,
  ExportResult,
  IpcResult,
  LocalEnvironmentStatus,
  LocalInstallRequest,
  LocalProgressEvent,
  LocalTaskStart,
  LocalUninstallRequest,
  MeetingSnapshot,
  MeetingSummary,
  ModelListRequest,
  RealtimeTestRequest,
  RealtimeTestResult,
  SelectionAssistRequest,
  SelectionAssistResult,
  SettingsPatch,
  SettingsPublic,
  SttEvent,
  SttStartRequest,
  SystemAudioApp,
  TranslatorModelsRequest
} from './types';

export interface VNoteApi {
  settings: {
    get(): Promise<IpcResult<SettingsPublic>>;
    save(patch: SettingsPatch): Promise<IpcResult<SettingsPublic>>;
    test(req: ConnectionTestRequest): Promise<IpcResult<ConnectionTestResult>>;
  };
  stt: {
    start(req: SttStartRequest): Promise<IpcResult<null>>;
    audio(channelId: string, chunk: Uint8Array): void;
    /** Finishes the current utterance on providers that support it (used when pausing). */
    flush(): Promise<IpcResult<null>>;
    /** Enables/disables one live channel (mic/system) without ending the session; disabling flushes it. */
    channel(channelId: string, enabled: boolean): Promise<IpcResult<null>>;
    stop(): Promise<IpcResult<null>>;
    onEvent(callback: (event: SttEvent) => void): () => void;
  };
  ai: {
    analyze(req: AnalyzeRequest): Promise<IpcResult<AnalyzeResponse>>;
    /** Translates or answers a question about text selected in the notes/suggestions panels. */
    assist(req: SelectionAssistRequest): Promise<IpcResult<SelectionAssistResult>>;
    listModels(req: ModelListRequest): Promise<IpcResult<string[]>>;
    copilotStatus(req?: CopilotStatusRequest): Promise<IpcResult<CopilotStatus>>;
    translatorModels(req: TranslatorModelsRequest): Promise<IpcResult<string[]>>;
  };
  realtime: {
    test(req: RealtimeTestRequest): Promise<IpcResult<RealtimeTestResult>>;
  };
  system: {
    /** Running windowed applications for the per-app system audio picker. */
    listAudioApps(): Promise<IpcResult<SystemAudioApp[]>>;
  };
  local: {
    check(): Promise<IpcResult<LocalEnvironmentStatus>>;
    install(req: LocalInstallRequest): Promise<IpcResult<LocalTaskStart>>;
    uninstall(req: LocalUninstallRequest): Promise<IpcResult<LocalTaskStart>>;
    cancel(taskId: string): Promise<IpcResult<boolean>>;
    ollamaPull(model: string): Promise<IpcResult<LocalTaskStart>>;
    onProgress(callback: (event: LocalProgressEvent) => void): () => void;
  };
  meetings: {
    list(): Promise<IpcResult<MeetingSummary[]>>;
    save(snapshot: MeetingSnapshot): Promise<IpcResult<MeetingSnapshot>>;
    load(id: string): Promise<IpcResult<MeetingSnapshot>>;
    remove(id: string): Promise<IpcResult<null>>;
    exportMarkdown(snapshot: MeetingSnapshot): Promise<ExportResult>;
  };
  app: {
    info(): Promise<IpcResult<AppInfo>>;
    openExternal(url: string): Promise<IpcResult<null>>;
    copyText(text: string): Promise<void>;
  };
}
