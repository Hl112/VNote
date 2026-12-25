import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { app } from 'electron';
import { LLAMA_SERVER_ALIAS, LLAMA_SERVER_PORT } from '../../shared/localModels';
import type { LocalQwenRuntime, LocalRuntime } from '../../shared/types';
import {
  DEFAULT_ENGINE_PORT,
  ENGINE_PORT_SCAN,
  engineHealthOk,
  engineHttpBase,
  findEnginePort
} from './engineProtocol';
import { readManifest, runtimeEntry, windowsEnginePaths, wslEnginePaths } from './state';

/**
 * Builds the bash -lc command used to start the WSL sidecar. Paths under `~` must become
 * `$HOME/...` because bash never expands a tilde inside double quotes.
 */
export function buildWslEngineCommand(port: number, qwenRuntime: LocalQwenRuntime, speakerModel?: string): string {
  const p = wslEnginePaths();
  const engineSrc = wslHomePath(p.engineSrc);
  const hfHome = wslHomePath(p.hfHome);
  const venv = wslHomePath(p.venv);
  const python = wslHomePath(p.python);
  const speaker = speakerModel ? wslHomePath(speakerModel) : '';
  const cudaLibs =
    `CUDA_LIBS="$(ls -d "${venv}"/lib/python*/site-packages/nvidia/*/lib 2>/dev/null | tr '\\n' ':')"`;
  return (
    `cd "${engineSrc}" && ${cudaLibs} && LD_LIBRARY_PATH="$CUDA_LIBS\${LD_LIBRARY_PATH:-}" ` +
    `HF_HOME="${hfHome}" VNOTE_QWEN_BACKEND="${qwenRuntime === 'vllm' ? 'vllm' : 'transformers'}" ` +
    `PYTHONUNBUFFERED=1 PYTHONUTF8=1 PYTHONIOENCODING=utf-8 PYTHONPATH="${engineSrc}" "${python}" -m vnote_local.server --host 0.0.0.0 --port ${port} --models-dir "${hfHome}"` +
    (speaker ? ` --speaker-model "${speaker}"` : '')
  );
}

export class LocalEngineError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = 'LocalEngineError';
    this.code = code;
  }
}

const SAFE_DISTRO = /^[A-Za-z0-9._-]+$/;

interface ManagedProcess {
  child: ChildProcess;
  runtime: 'windows' | 'wsl';
  distro?: string;
  kind: 'engine' | 'llama';
  port?: number;
  output: string;
}

/** Generic "any 2xx" probe used for llama-server (whose /health payload is not ours). */
async function httpOk(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1200) });
    return res.ok;
  } catch {
    return false;
  }
}

async function waitHealth(
  url: string,
  timeoutMs: number,
  getEnded: () => string | null,
  validate: (url: string) => Promise<boolean> = httpOk
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await validate(url)) return;
    const ended = getEnded();
    if (ended !== null) {
      throw new LocalEngineError(`Tiến trình local dừng trước khi sẵn sàng.${ended ? `\n${ended}` : ''}`, 'local_process_exited');
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new LocalEngineError('Hết thời gian chờ engine local khởi động. Kiểm tra log trong Cài đặt hoặc chạy thủ công theo Hướng dẫn.', 'local_timeout');
}

function bundledEngineSourceDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'local-engine') : join(app.getAppPath(), 'local-engine');
}

function winPathToWsl(winPath: string): string {
  const normalized = winPath.replace(/\\/g, '/');
  const match = /^([A-Za-z]):\/(.*)$/.exec(normalized);
  return match ? `/mnt/${match[1].toLowerCase()}/${match[2]}` : normalized;
}

/**
 * Bash does not expand `~` inside double quotes (e.g. cd "~/..."), so convert the `~/...`
 * paths returned by wslEnginePaths() into `$HOME/...` expressions for shell commands.
 */
function wslHomePath(path: string): string {
  return path.startsWith('~/') ? `$HOME/${path.slice(2)}` : path;
}

function shQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * Refreshes the installed engine source from the app bundle so Python-side fixes
 * (language lock, UTF-8 stdio, protocol tweaks) apply to existing installations after an app update.
 */
function syncEngineSource(runtime: 'windows' | 'wsl', distro: string): void {
  const src = bundledEngineSourceDir();
  if (!existsSync(join(src, 'vnote_local'))) return;
  if (runtime === 'windows') {
    const dest = windowsEnginePaths().engineSrc;
    if (resolve(src) === resolve(dest)) return;
    try {
      mkdirSync(dest, { recursive: true });
      cpSync(join(src, 'vnote_local'), join(dest, 'vnote_local'), {
        recursive: true,
        force: true,
        filter: (path) => !path.includes('__pycache__') && !path.endsWith('.pyc')
      });
      const pyproject = join(src, 'pyproject.toml');
      if (existsSync(pyproject)) cpSync(pyproject, join(dest, 'pyproject.toml'), { force: true });
    } catch {
      // Best-effort: the existing engine-src still works even if the refresh fails.
    }
    return;
  }
  if (!SAFE_DISTRO.test(distro)) return;
  try {
    const wslSrc = winPathToWsl(src);
    const cmd =
      `mkdir -p "$HOME/.local/share/vnote/local-engine/engine-src" && ` +
      `cp -R ${shQuote(`${wslSrc}/.`)} "$HOME/.local/share/vnote/local-engine/engine-src/"`;
    spawnSync('wsl.exe', ['-d', distro, '--', 'bash', '-lc', cmd], { timeout: 15000, windowsHide: true });
  } catch {
    // ignore
  }
}

function appendOutput(proc: ManagedProcess, chunk: Buffer): void {
  proc.output = (proc.output + chunk.toString('utf8')).slice(-2500);
}

export class LocalProcessManager {
  private processes = new Map<string, ManagedProcess>();
  private lastOutput = new Map<string, string>();
  private enginePort: number | null = null;
  private enginePending: Promise<number> | null = null;

  /** Port the managed engine is running on (may differ from 8765 when another app occupies it). */
  getEnginePort(): number | null {
    return this.enginePort;
  }

  private attach(key: string, proc: ManagedProcess): void {
    this.processes.set(key, proc);
    const clear = () => {
      const current = this.processes.get(key);
      if (current === proc) {
        this.processes.delete(key);
        if (proc.kind === 'engine' && this.enginePort === proc.port) this.enginePort = null;
      }
    };
    proc.child.on('exit', clear);
    proc.child.on('error', clear);
    proc.child.stdout?.on('data', (d: Buffer) => appendOutput(proc, d));
    proc.child.stderr?.on('data', (d: Buffer) => appendOutput(proc, d));
  }

  private endedOutput(key: string): string | null {
    const current = this.processes.get(key);
    if (current) return null; // still tracked → running
    return this.lastOutput.get(key) ?? '';
  }

  private track(key: string, proc: ManagedProcess): void {
    this.attach(key, proc);
    proc.child.on('exit', () => {
      this.lastOutput.set(key, proc.output.trim());
    });
  }

  /**
   * Ensures a reachable VNote local ASR engine exists and returns its port.
   * Reuses an already-running VNote engine; skips ports held by other applications (e.g. a
   * foreign service on 8765 whose /health also returns 200) and picks the next free port.
   */
  async ensureEngine(runtime: LocalRuntime, distro: string, qwenRuntime: LocalQwenRuntime): Promise<number> {
    if (runtime === 'external') return DEFAULT_ENGINE_PORT;
    // Both channels may try to reconnect at once after an engine crash: share one start attempt.
    if (this.enginePending) return this.enginePending;
    const pending: Promise<number> = this.startOrReuseEngine(runtime, distro, qwenRuntime).finally(() => {
      if (this.enginePending === pending) this.enginePending = null;
    });
    this.enginePending = pending;
    return pending;
  }

  private async startOrReuseEngine(runtime: LocalRuntime, distro: string, qwenRuntime: LocalQwenRuntime): Promise<number> {
    if (runtime === 'external') return DEFAULT_ENGINE_PORT;
    const key = 'engine';
    const existing = this.processes.get(key);
    if (existing && existing.child.exitCode === null) {
      const port = existing.port ?? DEFAULT_ENGINE_PORT;
      await waitHealth(
        `${engineHttpBase(port)}/health`,
        30000,
        () => (this.processes.get(key) ? null : existing.output || ''),
        (url) => engineHealthOk(port)
      );
      this.enginePort = port;
      return port;
    }

    const choice = await findEnginePort(DEFAULT_ENGINE_PORT, ENGINE_PORT_SCAN);
    if (!choice) {
      throw new LocalEngineError(
        `Không tìm được cổng trống cho engine local trong dải ${DEFAULT_ENGINE_PORT}–${DEFAULT_ENGINE_PORT + ENGINE_PORT_SCAN} (các cổng đang bị ứng dụng khác chiếm). Hãy đóng bớt ứng dụng đang dùng cổng, hoặc chọn nền tảng "Engine có sẵn" và nhập URL engine khác.`,
        'local_no_port'
      );
    }
    if (choice.reuse) {
      // A VNote local engine is already listening (e.g. started manually or by another VNote window).
      this.enginePort = choice.port;
      return choice.port;
    }
    const port = choice.port;

    const manifest = readManifest();
    if (!runtimeEntry(manifest, runtime, distro).asr) {
      throw new LocalEngineError(
        runtime === 'wsl'
          ? `Engine local (ASR) chưa được cài trong WSL distro “${distro}”. Mở Cài đặt → Phiên dịch realtime → Local để cài.`
          : 'Engine local (ASR) chưa được cài trên Windows. Mở Cài đặt → Phiên dịch realtime → Local để cài.',
        'local_not_installed'
      );
    }

    this.lastOutput.delete(key);
    // Apply Python-side updates from the current app build to an existing installation before launching.
    syncEngineSource(runtime, distro);
    let child: ChildProcess;
    if (runtime === 'windows') {
      const paths = windowsEnginePaths();
      if (!existsSync(paths.python)) {
        throw new LocalEngineError('Không tìm thấy Python của engine local. Hãy cài lại engine trong Cài đặt.', 'local_not_installed');
      }
      const serverArgs = ['-m', 'vnote_local.server', '--host', '127.0.0.1', '--port', String(port), '--models-dir', paths.hfHome];
      if (existsSync(paths.speakerModel)) serverArgs.push('--speaker-model', paths.speakerModel);
      child = spawn(
        paths.python,
        serverArgs,
        {
          cwd: existsSync(paths.engineSrc) ? paths.engineSrc : paths.root,
          windowsHide: true,
          env: {
            ...process.env,
            PYTHONUNBUFFERED: '1',
            PYTHONUTF8: '1',
            PYTHONIOENCODING: 'utf-8',
            PYTHONPATH: [paths.engineSrc, process.env.PYTHONPATH ?? ''].filter(Boolean).join(';'),
            HF_HOME: paths.hfHome,
            VNOTE_QWEN_BACKEND: qwenRuntime === 'vllm' ? 'vllm' : 'transformers'
          }
        }
      );
    } else {
      if (!SAFE_DISTRO.test(distro)) throw new LocalEngineError('Tên WSL distro không hợp lệ.');
      const cmd = buildWslEngineCommand(port, qwenRuntime, wslEnginePaths().speakerModel);
      child = spawn('wsl.exe', ['-d', distro, '--', 'bash', '-lc', cmd], { windowsHide: true });
    }
    const proc: ManagedProcess = { child, runtime, distro, kind: 'engine', port, output: '' };
    this.track(key, proc);
    await waitHealth(`${engineHttpBase(port)}/health`, 45000, () => this.endedOutput(key), (url) => engineHealthOk(port));
    this.enginePort = port;
    return port;
  }

  async ensureLlamaServer(runtime: 'windows' | 'wsl', distro: string): Promise<void> {
    const healthUrl = `http://127.0.0.1:${LLAMA_SERVER_PORT}/health`;
    if (await httpOk(healthUrl)) return;
    const key = 'llama';
    const existing = this.processes.get(key);
    if (existing && existing.child.exitCode === null) {
      await waitHealth(healthUrl, 90000, () => (this.processes.get(key) ? null : existing.output || ''));
      return;
    }
    const manifest = readManifest();
    if (!runtimeEntry(manifest, runtime, runtime === 'wsl' ? distro : undefined).translator) {
      throw new LocalEngineError('Bộ dịch llama.cpp của VNote chưa được cài. Mở Cài đặt → Bộ dịch → Local để cài hoặc chọn engine khác.', 'local_not_installed');
    }
    this.lastOutput.delete(key);
    let child: ChildProcess;
    if (runtime === 'windows') {
      const paths = windowsEnginePaths();
      if (!existsSync(paths.llamaServer) || !existsSync(paths.gguf)) {
        throw new LocalEngineError('Không tìm thấy llama-server hoặc file GGUF. Hãy cài lại bộ dịch trong Cài đặt.', 'local_not_installed');
      }
      child = spawn(
        paths.llamaServer,
        ['-m', paths.gguf, '--alias', LLAMA_SERVER_ALIAS, '--host', '127.0.0.1', '--port', String(LLAMA_SERVER_PORT), '-ngl', '99', '-c', '8192'],
        { cwd: paths.llama, windowsHide: true }
      );
    } else {
      if (!SAFE_DISTRO.test(distro)) throw new LocalEngineError('Tên WSL distro không hợp lệ.');
      const p = wslEnginePaths();
      const cmd =
        `cd "${wslHomePath(p.llama)}" && ./llama-server -m "${wslHomePath(p.gguf)}" --alias ${LLAMA_SERVER_ALIAS} --host 0.0.0.0 --port ${LLAMA_SERVER_PORT} -ngl 99 -c 8192`;
      child = spawn('wsl.exe', ['-d', distro, '--', 'bash', '-lc', cmd], { windowsHide: true });
    }
    const proc: ManagedProcess = { child, runtime, distro, kind: 'llama', output: '' };
    this.track(key, proc);
    await waitHealth(healthUrl, 120000, () => this.endedOutput(key));
  }

  stopAll(): void {
    const entries = [...this.processes.entries()];
    this.processes.clear();
    this.enginePort = null;
    for (const [, proc] of entries) {
      try {
        if (process.platform === 'win32' && proc.child.pid) {
          spawnSync('taskkill', ['/pid', String(proc.child.pid), '/T', '/F'], { timeout: 3000, windowsHide: true });
        } else {
          proc.child.kill();
        }
      } catch {
        // ignore
      }
      if (proc.runtime === 'wsl' && proc.distro && SAFE_DISTRO.test(proc.distro)) {
        try {
          const pattern = proc.kind === 'engine' ? 'vnote_local.server' : 'local-engine/translator/model.gguf';
          spawnSync('wsl.exe', ['-d', proc.distro, '--', 'bash', '-lc', `pkill -f "${pattern}" || true`], { timeout: 2500, windowsHide: true });
        } catch {
          // ignore
        }
      }
    }
  }
}

export const localProcessManager = new LocalProcessManager();
