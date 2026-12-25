import { app, BrowserWindow, clipboard, desktopCapturer, ipcMain, screen, session, shell } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type {
  AnalyzeRequest,
  ConnectionTestRequest,
  ConnectionTestResult,
  CopilotStatusRequest,
  IpcResult,
  LocalInstallRequest,
  LocalProgressEvent,
  LocalTaskStart,
  LocalUninstallRequest,
  MeetingSnapshot,
  ModelListRequest,
  RealtimeTestRequest,
  SelectionAssistRequest,
  SettingsPatch,
  SttStartRequest,
  TranslatorModelsRequest
} from '../shared/types';
import { analyzeMeeting, assistSelection, getCopilotStatusFromPrefs, listAiModels, mapAiError, testAiConnection } from './ai';
import { stopCopilot } from './ai/copilot';
import { InstallerError, LocalTaskManager } from './localEngine/installer';
import { collectLocalEnvironment } from './localEngine/status';
import { exportMeetingMarkdown, listMeetings, loadMeeting, removeMeeting, saveMeeting } from './meetings';
import { RealtimeFacade, testRealtime } from './realtime/facade';
import { listSystemAudioApps } from './systemAudio';
import { listTranslatorModels } from './realtime/translatorClient';
import {
  applySettingsPatch,
  getPublicSettings,
  loadPrefs
} from './settings';

if (process.env.VNOTE_USER_DATA) {
  app.setPath('userData', process.env.VNOTE_USER_DATA);
}

let mainWindow: BrowserWindow | null = null;
let facade: RealtimeFacade | null = null;
let installer: LocalTaskManager | null = null;

function ok<T>(data: T): IpcResult<T> {
  return { ok: true, data };
}

function fail(error: string, code?: string): { ok: false; error: string; code?: string } {
  return { ok: false, error, code };
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

function errorCode(err: unknown): string | undefined {
  const code = (err as { code?: unknown } | null)?.code;
  return code === undefined || code === null ? undefined : String(code);
}

function registerIpc(): void {
  facade = new RealtimeFacade((event) => broadcast('stt:event', event));
  installer = new LocalTaskManager((event: LocalProgressEvent) => broadcast('local:install-progress', event));

  ipcMain.handle('settings:get', async () => ok(getPublicSettings()));

  ipcMain.handle('settings:save', async (_event, patch: SettingsPatch) => {
    try {
      return ok(applySettingsPatch(patch ?? {}));
    } catch (err) {
      return fail(err instanceof Error ? err.message : 'Không lưu được cài đặt.');
    }
  });

  // Tests the AI notes provider only (realtime providers have their own endpoint below).
  ipcMain.handle('settings:test', async (_event, req: ConnectionTestRequest) => {
    try {
      const ai = req?.aiProvider ? await testAiConnection(req) : null;
      const result: ConnectionTestResult = { ai };
      return ok(result);
    } catch (err) {
      return fail(err instanceof Error ? err.message : 'Không kiểm tra được kết nối.');
    }
  });

  ipcMain.handle('realtime:test', async (_event, req: RealtimeTestRequest) => {
    try {
      return ok(await testRealtime(req));
    } catch (err) {
      return fail(err instanceof Error ? err.message : 'Không kiểm tra được kết nối realtime.');
    }
  });

  ipcMain.handle('system:listAudioApps', async () => {
    try {
      return ok(listSystemAudioApps());
    } catch (err) {
      return fail(err instanceof Error ? err.message : 'Không lấy được danh sách ứng dụng đang mở.');
    }
  });

  ipcMain.handle('translator:listModels', async (_event, req: TranslatorModelsRequest) => {
    try {
      if (!req || (req.source !== 'local' && req.source !== 'cloud')) return fail('Cấu hình bộ dịch không hợp lệ.');
      return ok(await listTranslatorModels(req));
    } catch (err) {
      return fail(mapAiError(err));
    }
  });

  ipcMain.handle('local:check', async () => {
    try {
      return ok(await collectLocalEnvironment());
    } catch (err) {
      return fail(err instanceof Error ? err.message : 'Không kiểm tra được môi trường local.');
    }
  });

  ipcMain.handle('local:install', async (_event, req: LocalInstallRequest): Promise<IpcResult<LocalTaskStart>> => {
    try {
      return ok(installer!.startInstall(req));
    } catch (err) {
      if (err instanceof InstallerError) return fail(err.message);
      return fail(err instanceof Error ? err.message : 'Không bắt đầu được cài đặt.');
    }
  });

  ipcMain.handle('local:uninstall', async (_event, req: LocalUninstallRequest): Promise<IpcResult<LocalTaskStart>> => {
    try {
      return ok(installer!.startUninstall(req));
    } catch (err) {
      if (err instanceof InstallerError) return fail(err.message);
      return fail(err instanceof Error ? err.message : 'Không bắt đầu được gỡ cài đặt.');
    }
  });

  ipcMain.handle('local:install-cancel', async (_event, taskId: string) => {
    return ok(installer!.cancel(String(taskId ?? '')));
  });

  ipcMain.handle('local:ollamaPull', async (_event, model: string): Promise<IpcResult<LocalTaskStart>> => {
    try {
      return ok(installer!.startOllamaPull(String(model ?? '')));
    } catch (err) {
      if (err instanceof InstallerError) return fail(err.message);
      return fail(err instanceof Error ? err.message : 'Không bắt đầu được tải model Ollama.');
    }
  });

  ipcMain.handle('stt:start', async (_event, req: SttStartRequest) => {
    try {
      await facade!.start(req);
      return ok(null);
    } catch (err) {
      return fail(err instanceof Error ? err.message : 'Không bắt đầu được phiên dịch.', errorCode(err));
    }
  });

  ipcMain.on('stt:audio', (_event, channelId: string, chunk: Uint8Array) => {
    if (typeof channelId !== 'string' || !chunk) return;
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    facade?.sendAudio(channelId, buf);
  });

  ipcMain.handle('stt:flush', async () => {
    try {
      facade?.flush();
      return ok(null);
    } catch (err) {
      return fail(err instanceof Error ? err.message : 'Không chốt được câu hiện tại.');
    }
  });

  ipcMain.handle('stt:channel', async (_event, channelId: string, enabled: boolean) => {
    try {
      facade?.setChannelEnabled(String(channelId ?? ''), Boolean(enabled));
      return ok(null);
    } catch (err) {
      return fail(err instanceof Error ? err.message : 'Không đổi được trạng thái nguồn âm thanh.');
    }
  });

  ipcMain.handle('stt:stop', async () => {
    try {
      await facade!.stop();
      return ok(null);
    } catch (err) {
      return fail(err instanceof Error ? err.message : 'Không dừng được phiên dịch.');
    }
  });

  ipcMain.handle('ai:analyze', async (_event, req: AnalyzeRequest) => {
    try {
      if (!req || !Array.isArray(req.newTurns) || !Array.isArray(req.recentTurns) || !req.brief) {
        return fail('Dữ liệu phân tích không hợp lệ.');
      }
      const data = await analyzeMeeting(req);
      return ok(data);
    } catch (err) {
      return fail(mapAiError(err));
    }
  });

  ipcMain.handle('ai:assist', async (_event, req: SelectionAssistRequest) => {
    try {
      return ok(await assistSelection(req));
    } catch (err) {
      return fail(mapAiError(err));
    }
  });

  ipcMain.handle('ai:listModels', async (_event, req: ModelListRequest) => {
    try {
      if (!req || (req.provider !== 'openai' && req.provider !== 'anthropic' && req.provider !== 'copilot')) {
        return fail('Nhà cung cấp AI không hợp lệ.');
      }
      return ok(await listAiModels(req));
    } catch (err) {
      return fail(mapAiError(err));
    }
  });

  ipcMain.handle('ai:copilotStatus', async (_event, req?: CopilotStatusRequest) => {
    try {
      const token = typeof req?.token === 'string' && req.token.trim() ? req.token.trim() : undefined;
      return ok(await getCopilotStatusFromPrefs(token));
    } catch (err) {
      return fail(mapAiError(err));
    }
  });

  ipcMain.handle('meetings:list', async () => {
    try {
      return ok(listMeetings());
    } catch (err) {
      return fail(err instanceof Error ? err.message : 'Không đọc được danh sách cuộc họp.');
    }
  });

  ipcMain.handle('meetings:save', async (_event, snapshot: MeetingSnapshot) => {
    try {
      if (!snapshot) return fail('Dữ liệu cuộc họp không hợp lệ.');
      return ok(saveMeeting(snapshot));
    } catch (err) {
      return fail(err instanceof Error ? err.message : 'Không lưu được cuộc họp.');
    }
  });

  ipcMain.handle('meetings:load', async (_event, id: string) => {
    const snapshot = loadMeeting(id);
    return snapshot ? ok(snapshot) : fail('Không tìm thấy cuộc họp.');
  });

  ipcMain.handle('meetings:remove', async (_event, id: string) => {
    return removeMeeting(id) ? ok(null) : fail('Không xóa được cuộc họp.');
  });

  ipcMain.handle('meetings:export', async (_event, snapshot: MeetingSnapshot) => {
    try {
      if (!snapshot) return { ok: false, error: 'Dữ liệu cuộc họp không hợp lệ.' };
      return await exportMeetingMarkdown(snapshot);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Không xuất được biên bản.' };
    }
  });

  ipcMain.handle('app:copyText', async (_event, text: string) => {
    try {
      if (typeof text === 'string' && text.length > 0 && text.length < 20000) {
        clipboard.writeText(text);
        return ok(null);
      }
      return fail('Nội dung không hợp lệ.');
    } catch (err) {
      return fail(err instanceof Error ? err.message : 'Không sao chép được.');
    }
  });

  ipcMain.handle('app:info', async () => {
    const rawSpeed = Number(process.env.VNOTE_DEMO_SPEED);
    const demoSpeed = Number.isFinite(rawSpeed) && rawSpeed > 0 ? Math.min(5, Math.max(0.02, rawSpeed)) : null;
    return ok({
      version: app.getVersion(),
      platform: process.platform,
      demoFast: process.env.VNOTE_DEMO_FAST === '1',
      demoSpeed
    });
  });

  ipcMain.handle('app:openExternal', async (_event, url: string) => {
    try {
      const parsed = new URL(url);
      const allowedHosts = [
        'console.soniox.com',
        'soniox.com',
        'docs.soniox.com',
        'platform.claude.com',
        'huggingface.co',
        'ollama.com',
        'github.com',
        'lmstudio.ai',
        'ai.google.dev',
        'developers.openai.com',
        'platform.openai.com',
        'speaches.ai',
        'www.nvidia.com'
      ];
      if (parsed.protocol !== 'https:' || !allowedHosts.includes(parsed.hostname)) {
        return fail('Đường dẫn không được phép mở.');
      }
      await shell.openExternal(parsed.toString());
      return ok(null);
    } catch {
      return fail('Đường dẫn không hợp lệ.');
    }
  });
}

function setupMediaCapture(): void {
  const ses = session.defaultSession;
  const allowed = new Set(['media', 'display-capture', 'clipboard-read', 'clipboard-sanitized-write', 'speaker-selection']);

  ses.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(allowed.has(permission));
  });
  ses.setPermissionCheckHandler((_webContents, permission) => allowed.has(permission));

  // System-audio capture on Windows: pick the primary screen and request WASAPI loopback audio.
  ses.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
        const primaryId = String(screen.getPrimaryDisplay().id);
        const primary = sources.find((s) => s.display_id === primaryId) ?? sources[0];
        if (!primary) {
          callback({});
          return;
        }
        callback({ video: primary, audio: 'loopback' });
      } catch {
        callback({});
      }
    },
    { useSystemPicker: false }
  );
}

function createWindow(): void {
  const iconPath = app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(__dirname, '../../resources/icon.png');
  // E2E runs never show the window, so automated tests do not cover the screen or steal focus.
  const hiddenForTests = process.env.VNOTE_E2E_HIDDEN === '1';
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    skipTaskbar: hiddenForTests,
    focusable: !hiddenForTests,
    backgroundColor: '#0a0f16',
    title: 'VNote',
    icon: existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  mainWindow.on('ready-to-show', () => {
    const win = mainWindow;
    if (!win) return;
    if (!hiddenForTests) {
      win.show();
      return;
    }
    // Keep the window fully functional (timers, requestAnimationFrame, paints, screenshots) for
    // automated tests while making it invisible, click-through and unable to steal focus.
    try {
      win.setOpacity(0);
      win.setIgnoreMouseEvents(true);
      win.setFocusable(false);
      win.setSkipTaskbar(true);
    } catch {
      // best-effort: the hidden-window mode must never break the app
    }
    win.showInactive();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  mainWindow.webContents.on('will-navigate', (event, url) => {
    try {
      const sameOrigin = devUrl ? new URL(url).origin === new URL(devUrl).origin : url.startsWith('file://');
      if (!sameOrigin) event.preventDefault();
    } catch {
      event.preventDefault();
    }
  });

  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

app.whenReady().then(() => {
  loadPrefs();
  registerIpc();
  setupMediaCapture();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

let quitCleanupStarted = false;
app.on('before-quit', (event) => {
  facade?.stopNow();
  if (quitCleanupStarted) return;
  quitCleanupStarted = true;
  // Give the Copilot runtime a brief chance to shut down cleanly before the app exits.
  event.preventDefault();
  const finish = () => {
    try {
      app.quit();
    } catch {
      // ignore
    }
  };
  void Promise.race([
    stopCopilot(),
    new Promise<void>((resolve) => setTimeout(resolve, 2000))
  ]).finally(finish);
});

app.on('window-all-closed', () => {
  facade?.stopNow();
  if (process.platform !== 'darwin') app.quit();
});
