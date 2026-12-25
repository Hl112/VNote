import { app } from 'electron';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describeGgufSpec } from '../../shared/localModels';
import type {
  LocalInstallRequest,
  LocalModelSpec,
  LocalProgressEvent,
  LocalTaskStart,
  LocalUninstallRequest
} from '../../shared/types';
import { localProcessManager } from './process';
import { buildUninstallPlan, listWslDistros, managedRoot, readManifest, runtimeEntry, writeManifest, type LocalManifest } from './state';

export class InstallerError extends Error {}

function scriptsDir(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'scripts', 'local-engine')
    : join(app.getAppPath(), 'scripts', 'local-engine');
}

export function engineSourceDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'local-engine') : join(app.getAppPath(), 'local-engine');
}

export function toWslPath(winPath: string): string {
  const normalized = winPath.replace(/\\/g, '/');
  const match = /^([A-Za-z]):\/(.*)$/.exec(normalized);
  if (!match) return normalized;
  return `/mnt/${match[1].toLowerCase()}/${match[2]}`;
}

/**
 * Windows checkouts/edits can give .sh files CRLF (or a BOM); WSL bash then fails at
 * `set -euo pipefail` with "invalid option name". Write an LF-normalized copy for WSL.
 */
export function normalizeShellScript(text: string): string {
  return String(text ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n');
}

function prepareWslScript(fileName: string): string {
  const source = join(scriptsDir(), fileName);
  try {
    const normalized = normalizeShellScript(readFileSync(source, 'utf8'));
    const dir = join(managedRoot(), 'scripts');
    mkdirSync(dir, { recursive: true });
    const target = join(dir, fileName);
    writeFileSync(target, normalized, 'utf8');
    return toWslPath(target);
  } catch {
    return toWslPath(source);
  }
}

function badArg(value: string): boolean {
  return /[\0\r\n]/.test(value);
}

function cleanArg(value: string | undefined, label: string, required = false): string {
  const v = String(value ?? '').trim();
  if (badArg(v)) throw new InstallerError(`${label} chứa ký tự không hợp lệ.`);
  if (required && !v) throw new InstallerError(`Chưa nhập ${label}.`);
  return v;
}

export function validateInstallRequest(req: LocalInstallRequest, distros?: string[]): void {
  if (req.component !== 'asr' && req.component !== 'translator' && req.component !== 'speakers') {
    throw new InstallerError('Thành phần cài đặt không hợp lệ.');
  }
  if (req.runtime !== 'windows' && req.runtime !== 'wsl') throw new InstallerError('Nền tảng cài đặt không hợp lệ.');
  if (req.runtime === 'wsl') {
    const name = cleanArg(req.distro, 'WSL distro', true);
    const available = distros ?? listWslDistros().distros.map((d) => d.name);
    if (!available.includes(name)) {
      throw new InstallerError(`WSL distro “${name}” không tồn tại. Hãy chọn distro trong danh sách hoặc cài Ubuntu bằng "wsl --install -d Ubuntu".`);
    }
  }
  if (req.component === 'speakers') {
    // Speaker-diarization model: no backend/model fields needed; the script uses the ASR venv.
  } else if (req.component === 'asr') {
    if (req.backend !== 'faster-whisper' && req.backend !== 'qwen3-asr') throw new InstallerError('Backend ASR không hợp lệ.');
    cleanArg(req.modelSpec?.model, 'model ASR', true);
  } else {
    const spec = req.modelSpec;
    if (!spec || spec.kind !== 'llama-gguf') throw new InstallerError('Model dịch không hợp lệ.');
    const source = spec.ggufSource ?? 'preset';
    if (source === 'hf' || source === 'preset') {
      cleanArg(spec.ggufRepo, 'repo GGUF', true);
      cleanArg(spec.ggufFile, 'file GGUF', true);
    } else if (source === 'url') {
      const url = cleanArg(spec.ggufUrl, 'URL GGUF', true);
      if (!/^https?:\/\//i.test(url)) throw new InstallerError('URL GGUF phải bắt đầu bằng http:// hoặc https://.');
    } else if (source === 'file') {
      cleanArg(spec.ggufPath, 'đường dẫn GGUF', true);
    }
  }
}

/** Pure helper: updates the Windows-side manifest after a successful install. */
export function applyInstallSuccess(manifest: LocalManifest, req: LocalInstallRequest, now = Date.now()): LocalManifest {
  const next: LocalManifest = {
    version: 1,
    windows: {
      ...manifest.windows,
      ...(manifest.windows.asr ? { asr: { ...manifest.windows.asr } } : {}),
      ...(manifest.windows.translator ? { translator: { ...manifest.windows.translator } } : {}),
      ...(manifest.windows.speakers ? { speakers: { ...manifest.windows.speakers } } : {})
    },
    wsl: Object.fromEntries(
      Object.entries(manifest.wsl).map(([k, v]) => [
        k,
        {
          ...v,
          ...(v.asr ? { asr: { ...v.asr, backends: [...v.asr.backends], models: [...v.asr.models] } } : {}),
          ...(v.speakers ? { speakers: { ...v.speakers } } : {})
        }
      ])
    )
  };
  if (req.runtime === 'wsl') {
    const distro = req.distro ?? '';
    next.wsl[distro] = next.wsl[distro] ?? {};
  }
  const entry = runtimeEntry(next, req.runtime, req.distro);
  if (req.component === 'asr') {
    const backend = req.backend ?? 'faster-whisper';
    const model = req.modelSpec?.model ?? '';
    const prev = entry.asr;
    entry.asr = {
      backends: Array.from(new Set([...(prev?.backends ?? []), backend])),
      models: Array.from(new Set([...(prev?.models ?? []), model])),
      installedAt: now
    };
  } else if (req.component === 'speakers') {
    entry.speakers = { model: 'speaker.onnx', installedAt: now };
  } else {
    entry.translator = {
      modelLabel: describeGgufSpec({
        ggufSource: req.modelSpec?.ggufSource ?? 'preset',
        ggufRepo: req.modelSpec?.ggufRepo ?? '',
        ggufFile: req.modelSpec?.ggufFile ?? '',
        ggufUrl: req.modelSpec?.ggufUrl ?? '',
        ggufPath: req.modelSpec?.ggufPath ?? ''
      }),
      installedAt: now
    };
  }
  return next;
}

interface RunningTask {
  child: ChildProcess;
  taskId: string;
  done: boolean;
  stdoutTail: string;
  stderrTail: string;
  emit: (ev: LocalProgressEvent) => void;
}

export class LocalTaskManager {
  private tasks = new Map<string, RunningTask>();
  private seq = 0;

  constructor(private readonly emitProgress: (ev: LocalProgressEvent) => void) {}

  private nextTaskId(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${Date.now().toString(36)}-${this.seq}`;
  }

  private wireProcess(taskId: string, child: ChildProcess, onSuccess: () => void, onCancel?: () => void): void {
    const task: RunningTask = { child, taskId, done: false, stdoutTail: '', stderrTail: '', emit: this.emitProgress };
    this.tasks.set(taskId, task);
    const buffers: Record<'stdout' | 'stderr', string> = { stdout: '', stderr: '' };
    const flushLines = (stream: 'stdout' | 'stderr', chunk: Buffer) => {
      const text = buffers[stream] + chunk.toString('utf8');
      const lines = text.split(/\r?\n/);
      buffers[stream] = lines.pop() ?? '';
      for (const raw of lines) {
        const line = raw.trimEnd();
        if (!line.trim()) continue;
        if (stream === 'stderr') task.stderrTail = (task.stderrTail + line + '\n').slice(-1200);
        else task.stdoutTail = (task.stdoutTail + line + '\n').slice(-1200);
        this.emitProgress({ taskId, line, done: false });
      }
    };
    child.stdout?.on('data', (c: Buffer) => flushLines('stdout', c));
    child.stderr?.on('data', (c: Buffer) => flushLines('stderr', c));
    const finish = (code: number | null, signal: NodeJS.Signals | null, spawnError?: Error) => {
      if (task.done) return;
      task.done = true;
      this.tasks.delete(taskId);
      for (const stream of ['stdout', 'stderr'] as const) {
        const rest = buffers[stream].trim();
        if (rest) this.emitProgress({ taskId, line: rest, done: false });
      }
      const ok = !spawnError && code === 0;
      if (ok) {
        try {
          onSuccess();
        } catch (err) {
          this.emitProgress({
            taskId,
            line: err instanceof Error ? err.message : 'Không cập nhật được manifest.',
            done: true,
            ok: false,
            error: err instanceof Error ? err.message : 'Không cập nhật được manifest.'
          });
          return;
        }
        this.emitProgress({ taskId, line: 'Hoàn tất.', stage: 'done', done: true, ok: true });
      } else {
        const detail = spawnError?.message || (signal ? `Tiến trình bị dừng (${signal}).` : `Mã thoát ${code}.`) + (task.stderrTail ? ` ${task.stderrTail.trim().split('\n').slice(-3).join(' ')}` : '');
        if (signal && onCancel) onCancel();
        this.emitProgress({ taskId, line: detail, stage: 'done', done: true, ok: false, error: detail });
      }
    };
    child.on('error', (err) => finish(null, null, err));
    child.on('close', (code, signal) => finish(code, signal));
  }

  startInstall(req: LocalInstallRequest): LocalTaskStart {
    validateInstallRequest(req);
    const taskId = this.nextTaskId('install');
    const spec: LocalModelSpec = req.modelSpec ?? { kind: 'faster-whisper', model: '' };

    if (req.runtime === 'windows') {
      const script = join(scriptsDir(), 'install-windows.ps1');
      if (!existsSync(script)) throw new InstallerError('Không tìm thấy script cài đặt local-engine.');
      const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Component', req.component, '-RuntimeDir', managedRoot(), '-SourceDir', engineSourceDir()];
      if (req.component === 'asr') {
        args.push('-Backend', req.backend ?? 'faster-whisper', '-Model', spec.model);
        if (req.downloadModel) args.push('-DownloadModel');
      } else if (req.component === 'translator') {
        const source = spec.ggufSource ?? 'preset';
        args.push('-GgufSource', source);
        if (source === 'preset' || source === 'hf') args.push('-GgufRepo', spec.ggufRepo ?? '', '-GgufFile', spec.ggufFile ?? '');
        else if (source === 'url') args.push('-GgufUrl', spec.ggufUrl ?? '');
        else args.push('-GgufPath', spec.ggufPath ?? '');
      }
      const child = spawn('powershell.exe', args, {
        windowsHide: true,
        env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }
      });
      this.wireProcess(taskId, child, () => {
        writeManifest(applyInstallSuccess(readManifest(), req));
      });
      return { taskId };
    }

    // WSL
    const distro = req.distro ?? '';
    const script = prepareWslScript('install-wsl.sh');
    const args = ['-d', distro, '--', 'bash', script, '--component', req.component, '--source-dir', toWslPath(engineSourceDir())];
    if (req.component === 'asr') {
      args.push('--backend', req.backend ?? 'faster-whisper', '--model', spec.model);
      if (req.downloadModel) args.push('--download-model');
    } else if (req.component === 'translator') {
      const source = spec.ggufSource ?? 'preset';
      args.push('--gguf-source', source);
      if (source === 'preset' || source === 'hf') args.push('--gguf-repo', spec.ggufRepo ?? '', '--gguf-file', spec.ggufFile ?? '');
      else if (source === 'url') args.push('--gguf-url', spec.ggufUrl ?? '');
      else args.push('--gguf-path', spec.ggufPath ?? '');
    }
    const child = spawn('wsl.exe', args, {
      windowsHide: true,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }
    });
    this.wireProcess(taskId, child, () => {
      writeManifest(applyInstallSuccess(readManifest(), req));
    });
    return { taskId };
  }

  startUninstall(req: LocalUninstallRequest): LocalTaskStart {
    if (req.component !== 'asr' && req.component !== 'translator' && req.component !== 'all') {
      throw new InstallerError('Thành phần gỡ cài đặt không hợp lệ.');
    }
    if (req.runtime !== 'windows' && req.runtime !== 'wsl') throw new InstallerError('Nền tảng gỡ cài đặt không hợp lệ.');
    if (req.runtime === 'wsl') {
      const distro = cleanArg(req.distro, 'WSL distro', true);
      const available = listWslDistros().distros.map((d) => d.name);
      if (!available.includes(distro)) throw new InstallerError(`WSL distro “${distro}” không tồn tại.`);
    }
    const taskId = this.nextTaskId('uninstall');
    const emit = this.emitProgress;
    const manifestBefore = readManifest();

    if (req.runtime === 'windows') {
      localProcessManager.stopAll();
      const plan = buildUninstallPlan(manifestBefore, managedRoot(), req);
      // Give the renderer a moment to subscribe to progress events before the (fast) local delete emits them.
      setTimeout(() => {
        try {
          emit({ taskId, line: `Sẽ gỡ: ${req.component} (${req.runtime})${req.purgeModels ? ' + model đã tải' : ''}`, done: false });
          const removed: string[] = [];
          for (const target of plan.paths) {
            emit({ taskId, line: `Đang xóa: ${target}`, done: false });
            if (existsSync(target)) rmSync(target, { recursive: true, force: true });
            removed.push(target);
          }
          writeManifest(plan.updated);
          emit({ taskId, line: `Đã gỡ xong (${removed.length} thư mục).`, stage: 'done', done: true, ok: true });
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Không gỡ được cài đặt.';
          emit({ taskId, line: msg, stage: 'done', done: true, ok: false, error: msg });
        }
      }, 90);
      return { taskId };
    }

    // WSL uninstall: run inside the selected distro, then update the Windows-side manifest.
    const distro = req.distro as string;
    localProcessManager.stopAll();
    const plan = buildUninstallPlan(manifestBefore, managedRoot(), req);
    const script = prepareWslScript('uninstall-wsl.sh');
    const args = ['-d', distro, '--', 'bash', script, '--component', req.component];
    if (req.component === 'asr' && req.backend) args.push('--backend', req.backend);
    if (req.purgeModels) args.push('--purge-models');
    emit({ taskId, line: `Sẽ chạy uninstall-wsl.sh trong distro ${distro}…`, done: false });
    const child = spawn('wsl.exe', args, { windowsHide: true });
    this.wireProcess(taskId, child, () => {
      writeManifest(plan.updated);
    });
    return { taskId };
  }

  startOllamaPull(model: string): LocalTaskStart {
    const name = cleanArg(model, 'tên model Ollama', true);
    const taskId = this.nextTaskId('ollama');
    const emit = this.emitProgress;
    void (async () => {
      try {
        emit({ taskId, line: `Đang tải model "${name}" qua Ollama…`, done: false });
        const res = await fetch('http://127.0.0.1:11434/api/pull', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name, stream: true })
        });
        if (!res.ok || !res.body) {
          const msg = res.status === 404 ? `Model "${name}" không tồn tại trên Ollama.` : `Ollama trả về HTTP ${res.status}.`;
          emit({ taskId, line: msg, stage: 'done', done: true, ok: false, error: msg });
          return;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let idx: number;
          while ((idx = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, idx).trim();
            buffer = buffer.slice(idx + 1);
            if (!line) continue;
            try {
              const j = JSON.parse(line) as { status?: string; completed?: number; total?: number; error?: string };
              if (j.error) throw new Error(j.error);
              const pct = j.total ? ` (${Math.round(((j.completed ?? 0) / j.total) * 100)}%)` : '';
              emit({ taskId, line: `${j.status ?? 'pulling'}${pct}`, done: false });
            } catch (err) {
              if (err instanceof SyntaxError) emit({ taskId, line, done: false });
              else throw err;
            }
          }
        }
        emit({ taskId, line: `Đã tải model "${name}" vào Ollama.`, stage: 'done', done: true, ok: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Không tải được model qua Ollama.';
        emit({ taskId, line: msg, stage: 'done', done: true, ok: false, error: msg });
      }
    })();
    return { taskId };
  }

  cancel(taskId: string): boolean {
    const task = this.tasks.get(taskId);
    if (!task) return false;
    try {
      if (process.platform === 'win32' && task.child.pid) {
        spawnSync('taskkill', ['/pid', String(task.child.pid), '/T', '/F'], { timeout: 3000, windowsHide: true });
      } else {
        task.child.kill();
      }
      return true;
    } catch {
      return false;
    }
  }
}
