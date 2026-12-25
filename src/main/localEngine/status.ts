import { spawnSync } from 'node:child_process';
import type { LocalComponentState, LocalEnvironmentStatus } from '../../shared/types';
import { DEFAULT_ENGINE_PORT, engineHealthOkAt, engineHttpBase, engineWsUrl } from './engineProtocol';
import { localProcessManager } from './process';
import { listWslDistros, managedRoot, readManifest, runtimeEntry, type RuntimeManifestEntry } from './state';
import { loadPrefs } from '../settings';

function readGpu(): { name: string; vramMb: number } | null {
  try {
    const res = spawnSync('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], {
      encoding: 'utf8',
      timeout: 4000,
      windowsHide: true
    });
    if (res.status !== 0 || !res.stdout) return null;
    const line = res.stdout.split(/\r?\n/).find((l) => l.trim());
    if (!line) return null;
    const [name, mem] = line.split(',').map((s) => s.trim());
    const vramMb = Number(mem);
    if (!name || !Number.isFinite(vramMb)) return null;
    return { name, vramMb };
  } catch {
    return null;
  }
}

function uvAvailable(): boolean {
  try {
    const res = spawnSync('uv', ['--version'], { timeout: 4000, windowsHide: true });
    return res.status === 0;
  } catch {
    return false;
  }
}

async function probeOk(url: string, timeoutMs = 900): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok;
  } catch {
    return false;
  }
}

async function probeOllama(): Promise<{ reachable: boolean; models: string[] }> {
  try {
    const res = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(900) });
    if (!res.ok) return { reachable: false, models: [] };
    const json = (await res.json()) as { models?: Array<{ name?: string }> };
    return {
      reachable: true,
      models: (json.models ?? []).map((m) => String(m.name ?? '')).filter(Boolean)
    };
  } catch {
    return { reachable: false, models: [] };
  }
}

function httpBaseFromWs(wsUrl: string): string | null {
  try {
    const u = new URL(wsUrl);
    if (u.protocol === 'ws:') u.protocol = 'http:';
    else if (u.protocol === 'wss:') u.protocol = 'https:';
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

function toAsrState(entry: RuntimeManifestEntry | undefined): LocalComponentState {
  if (!entry?.asr) return { installed: false };
  return {
    installed: true,
    backends: entry.asr.backends,
    model: entry.asr.models.join(', '),
    installedAt: entry.asr.installedAt
  };
}

function toSpeakersState(entry: RuntimeManifestEntry | undefined): LocalComponentState {
  if (!entry?.speakers) return { installed: false };
  return {
    installed: true,
    model: entry.speakers.model,
    installedAt: entry.speakers.installedAt
  };
}

function toTranslatorState(entry: RuntimeManifestEntry | undefined): LocalComponentState {
  if (!entry?.translator) return { installed: false };
  return {
    installed: true,
    translatorModel: entry.translator.modelLabel,
    installedAt: entry.translator.installedAt
  };
}

export async function collectLocalEnvironment(): Promise<LocalEnvironmentStatus> {
  const prefs = loadPrefs();
  const manifest = readManifest();
  const wsl = listWslDistros();
  const distroNames = Array.from(new Set([...wsl.distros.map((d) => d.name), ...Object.keys(manifest.wsl)]));

  const wslStatus: LocalEnvironmentStatus['wsl'] = {};
  for (const distro of distroNames) {
    const entry = manifest.wsl[distro];
    wslStatus[distro] = {
      asr: toAsrState(entry),
      translator: toTranslatorState(entry),
      speakers: toSpeakersState(entry)
    };
  }

  const managedPort = localProcessManager.getEnginePort() ?? DEFAULT_ENGINE_PORT;
  const engineHttp: string | null =
    prefs.localRuntime === 'external' ? httpBaseFromWs(prefs.localEngineUrl) : engineHttpBase(managedPort);
  const engineUrl = prefs.localRuntime === 'external' ? prefs.localEngineUrl : engineWsUrl(managedPort);

  const [engineRunning, translatorRunning, ollama] = await Promise.all([
    // Validate the health payload so another app's /health on the same port is not mistaken for ours.
    engineHttp ? engineHealthOkAt(engineHttp, 900) : Promise.resolve(false),
    probeOk('http://127.0.0.1:8081/health'),
    probeOllama()
  ]);

  return {
    gpu: readGpu(),
    uvAvailable: uvAvailable(),
    wslAvailable: wsl.available,
    wslDistros: wsl.distros,
    windows: {
      asr: toAsrState(runtimeEntry(manifest, 'windows')),
      translator: toTranslatorState(runtimeEntry(manifest, 'windows')),
      speakers: toSpeakersState(runtimeEntry(manifest, 'windows'))
    },
    wsl: wslStatus,
    engine: {
      running: engineRunning,
      url: engineUrl
    },
    translatorService: { running: translatorRunning, url: 'http://127.0.0.1:8081/v1' },
    ollama,
    managedEngineDir: managedRoot()
  };
}
