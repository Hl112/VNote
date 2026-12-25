import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';
import type { SystemAudioApp } from '../shared/types';

/**
 * Per-application system audio capture on Windows (WASAPI process loopback).
 * A small native helper (resources/win-audio/vnote-app-audio.exe) captures the audio rendered by
 * one process tree and streams raw 16 kHz mono PCM16 to stdout; the main process forwards it as
 * `stt:event` audio chunks to the renderer.
 */

export class SystemAudioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SystemAudioError';
  }
}

function helperPath(): string {
  const candidates = app.isPackaged
    ? [join(process.resourcesPath, 'win-audio', 'vnote-app-audio.exe')]
    : [
        join(app.getAppPath(), 'resources', 'win-audio', 'vnote-app-audio.exe'),
        join(__dirname, '../../resources', 'win-audio', 'vnote-app-audio.exe'),
        join(process.cwd(), 'resources', 'win-audio', 'vnote-app-audio.exe')
      ];
  return candidates.find((candidate) => existsSync(candidate)) ?? '';
}

const LIST_SCRIPT =
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; " +
  "$items = Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle.Trim().Length -gt 0 } " +
  "| Sort-Object ProcessName | Select-Object -First 40 Id, ProcessName, MainWindowTitle; " +
  "if ($null -eq $items) { '[]' } else { ConvertTo-Json -InputObject @($items) -Compress }";

/** Lists windowed applications that are currently running (for the system-audio app picker). */
export function listSystemAudioApps(): SystemAudioApp[] {
  if (process.platform !== 'win32') return [];
  try {
    const result = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', LIST_SCRIPT],
      { timeout: 6000, windowsHide: true, encoding: 'utf8' }
    );
    if (result.error || result.status !== 0 || !result.stdout) return [];
    const text = String(result.stdout).replace(/^\uFEFF/, '').trim();
    const parsed = JSON.parse(text) as unknown;
    const rows = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
    const seen = new Set<string>();
    const apps: SystemAudioApp[] = [];
    for (const row of rows) {
      const r = row as { Id?: unknown; ProcessName?: unknown; MainWindowTitle?: unknown };
      const pid = Number(r.Id);
      const processName = String(r.ProcessName ?? '').trim();
      const title = String(r.MainWindowTitle ?? '').trim();
      if (!processName || !Number.isFinite(pid) || pid <= 0) continue;
      // One entry per executable name (the capture helper targets the process tree).
      if (seen.has(processName.toLowerCase())) continue;
      seen.add(processName.toLowerCase());
      apps.push({ pid, processName, title: title.slice(0, 120) });
    }
    return apps;
  } catch {
    return [];
  }
}

const RESOLVE_SCRIPT =
  "$n = $env:VNOTE_AUDIO_APP_NAME; " +
  "$p = Get-Process -Name $n -ErrorAction SilentlyContinue | " +
  "Sort-Object @{ Expression = { if ($_.MainWindowTitle) { 0 } else { 1 } } } | Select-Object -First 1; " +
  "if ($p) { [Console]::Out.Write([string]$p.Id) }";

/** Resolves the PID of a running application by executable name (prefers the windowed instance). */
export function resolveSystemAudioAppPid(processName: string): number | null {
  if (process.platform !== 'win32') return null;
  const name = processName.trim().replace(/\.exe$/i, '');
  if (!name || !/^[A-Za-z0-9._ -]+$/.test(name)) return null;
  try {
    const result = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', RESOLVE_SCRIPT],
      { timeout: 6000, windowsHide: true, encoding: 'utf8', env: { ...process.env, VNOTE_AUDIO_APP_NAME: name } }
    );
    if (result.error || result.status !== 0) return null;
    const pid = Number(String(result.stdout ?? '').trim());
    return Number.isFinite(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

export class AppAudioCapture {
  private child: ChildProcess | null = null;
  private pending: Buffer = Buffer.alloc(0);

  get running(): boolean {
    return Boolean(this.child);
  }

  /**
   * Starts capturing the audio of `processName`'s process tree. Throws a friendly
   * SystemAudioError when the helper, the application or the endpoint is unavailable.
   */
  start(processName: string, onChunk: (pcm: Uint8Array) => void, onError: (message: string) => void): void {
    this.stop();
    if (process.platform !== 'win32') {
      throw new SystemAudioError('Thu âm thanh theo ứng dụng chỉ hỗ trợ trên Windows. Hãy chọn "Toàn bộ hệ thống".');
    }
    const helper = helperPath();
    if (!helper) {
      throw new SystemAudioError('Không tìm thấy tiến trình thu âm thanh ứng dụng của VNote. Hãy cài lại VNote hoặc chọn "Toàn bộ hệ thống".');
    }
    const name = processName.trim();
    if (!name) throw new SystemAudioError('Chưa chọn ứng dụng cần thu âm thanh. Mở Cài đặt → Cuộc họp & âm thanh.');
    const pid = resolveSystemAudioAppPid(name);
    if (!pid) {
      throw new SystemAudioError(
        `Không tìm thấy ứng dụng “${name}” đang mở. Hãy mở ứng dụng đó trước khi bắt đầu, hoặc chọn "Toàn bộ hệ thống" trong Cài đặt.`
      );
    }

    const child = spawn(helper, ['--pid', String(pid)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;
    this.pending = Buffer.alloc(0);
    let stderr = '';
    child.stderr?.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString('utf8')).slice(-600);
    });
    child.stdout?.on('data', (data: Buffer) => {
      if (this.child !== child) return;
      const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
      // PCM16 = 2 bytes/sample: keep a possible odd trailing byte for the next packet.
      this.pending = this.pending.length > 0 ? Buffer.concat([this.pending, chunk]) : chunk;
      const usable = this.pending.length - (this.pending.length % 2);
      if (usable <= 0) return;
      const pcm = new Uint8Array(this.pending.subarray(0, usable));
      this.pending = Buffer.from(this.pending.subarray(usable));
      onChunk(pcm);
    });
    child.on('error', (err) => {
      if (this.child === child) this.child = null;
      onError(`Không thu được âm thanh ứng dụng “${name}”: ${err.message}`);
    });
    child.on('exit', (code) => {
      if (this.child !== child) return;
      this.child = null;
      if (code !== 0) {
        const detail = stderr.trim().split(/\r?\n/).pop() || `mã ${code}`;
        onError(
          `Thu âm thanh ứng dụng “${name}” đã dừng (${detail}). Nếu ứng dụng vừa đóng, hãy bắt đầu lại; hoặc chọn "Toàn bộ hệ thống" trong Cài đặt.`
        );
      }
    });
  }

  stop(): void {
    const child = this.child;
    this.child = null;
    this.pending = Buffer.alloc(0);
    if (!child) return;
    try {
      if (process.platform === 'win32' && child.pid) {
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { timeout: 2000, windowsHide: true });
      } else {
        child.kill();
      }
    } catch {
      // ignore
    }
  }
}
