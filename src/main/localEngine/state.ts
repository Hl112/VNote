import { app } from 'electron';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { isExternalLocalUrl } from '../../shared/realtimeConfig';
import type { LocalRuntime, WslDistroInfo } from '../../shared/types';

export interface AsrManifestEntry {
  backends: string[];
  models: string[];
  installedAt: number;
}

export interface TranslatorManifestEntry {
  modelLabel: string;
  installedAt: number;
}

export interface SpeakerManifestEntry {
  model: string;
  installedAt: number;
}

export interface RuntimeManifestEntry {
  asr?: AsrManifestEntry;
  translator?: TranslatorManifestEntry;
  speakers?: SpeakerManifestEntry;
}

export interface LocalManifest {
  version: 1;
  windows: RuntimeManifestEntry;
  wsl: Record<string, RuntimeManifestEntry>;
}

export function managedRoot(): string {
  return join(app.getPath('userData'), 'local-engine');
}

function manifestPath(): string {
  return join(managedRoot(), 'manifest.json');
}

function emptyManifest(): LocalManifest {
  return { version: 1, windows: {}, wsl: {} };
}

export function readManifest(): LocalManifest {
  try {
    if (!existsSync(manifestPath())) return emptyManifest();
    const raw = JSON.parse(readFileSync(manifestPath(), 'utf8')) as Partial<LocalManifest>;
    return {
      version: 1,
      windows: raw?.windows && typeof raw.windows === 'object' ? raw.windows : {},
      wsl: raw?.wsl && typeof raw.wsl === 'object' ? raw.wsl : {}
    };
  } catch {
    return emptyManifest();
  }
}

export function writeManifest(manifest: LocalManifest): void {
  const file = manifestPath();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(manifest, null, 2), 'utf8');
}

export function runtimeEntry(manifest: LocalManifest, runtime: 'windows' | 'wsl', distro?: string): RuntimeManifestEntry {
  if (runtime === 'windows') return manifest.windows;
  if (!distro) return {};
  return manifest.wsl[distro] ?? {};
}

export function isLocalEngineReady(runtime: LocalRuntime, distro: string, externalUrl: string, manifest = readManifest()): boolean {
  if (runtime === 'external') return isExternalLocalUrl(externalUrl);
  return Boolean(runtimeEntry(manifest, runtime, distro).asr);
}

// ---------- Windows managed paths ----------

export function windowsEnginePaths(root = managedRoot()) {
  return {
    root,
    venv: join(root, 'venv'),
    engineSrc: join(root, 'engine-src'),
    models: join(root, 'models'),
    hfHome: join(root, 'models', 'huggingface'),
    speakerDir: join(root, 'models', 'speaker'),
    speakerModel: join(root, 'models', 'speaker', 'speaker.onnx'),
    llama: join(root, 'llama', 'win'),
    translatorDir: join(root, 'translator'),
    gguf: join(root, 'translator', 'model.gguf'),
    python: join(root, 'venv', 'Scripts', 'python.exe'),
    llamaServer: join(root, 'llama', 'win', 'llama-server.exe')
  };
}

export function wslEnginePaths() {
  const root = '~/.local/share/vnote/local-engine';
  return {
    root,
    venv: `${root}/venv`,
    engineSrc: `${root}/engine-src`,
    models: `${root}/models`,
    hfHome: `${root}/models/huggingface`,
    speakerDir: `${root}/models/speaker`,
    speakerModel: `${root}/models/speaker/speaker.onnx`,
    llama: `${root}/llama`,
    translatorDir: `${root}/translator`,
    gguf: `${root}/translator/model.gguf`,
    python: `${root}/venv/bin/python`,
    llamaServer: `${root}/llama/llama-server`
  };
}

// ---------- WSL distro parsing ----------

export function decodeWslOutput(buffer: Buffer): string {
  if (!buffer || buffer.length === 0) return '';
  const hasUtf16Bom = buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe;
  const looksUtf16 = buffer.length >= 4 && (buffer[1] === 0 || buffer[3] === 0);
  const text = hasUtf16Bom || looksUtf16 ? buffer.toString('utf16le') : buffer.toString('utf8');
  return text.replace(/^\uFEFF/, '');
}

export function parseWslDistroList(raw: string): WslDistroInfo[] {
  const seen = new Set<string>();
  const out: WslDistroInfo[] = [];
  for (const rawLine of raw.replace(/\0/g, '').split(/\r?\n/)) {
    let line = rawLine.replace(/^\uFEFF/, '').trim();
    if (!line) continue;
    let isDefault = false;
    if (line.startsWith('*')) {
      isDefault = true;
      line = line.slice(1).trim();
    }
    if (!line || seen.has(line)) continue;
    seen.add(line);
    out.push({ name: line, isDefault });
  }
  return out;
}

export function listWslDistros(): { available: boolean; distros: WslDistroInfo[] } {
  try {
    const result = spawnSync('wsl.exe', ['-l', '-q'], { timeout: 6000, windowsHide: true });
    if (result.error || result.status !== 0 || !result.stdout) {
      return { available: false, distros: [] };
    }
    const distros = parseWslDistroList(decodeWslOutput(result.stdout as Buffer));
    return { available: distros.length > 0, distros };
  } catch {
    return { available: false, distros: [] };
  }
}

// ---------- Uninstall planning (pure, path-safe) ----------

export interface UninstallPlan {
  paths: string[];
  updated: LocalManifest;
  notes: string[];
}

function safeChild(root: string, ...parts: string[]): string | null {
  const rootResolved = resolve(root);
  const target = resolve(root, ...parts);
  const rel = relative(rootResolved, target);
  if (!rel || rel.startsWith('..') || rel.includes(`..${sep}`) || resolve(rel) === rel) return null;
  return target;
}

/**
 * Computes which Windows-managed paths to remove and the updated manifest.
 * Only paths strictly inside `root` are ever returned.
 */
export function buildUninstallPlan(
  manifest: LocalManifest,
  root: string,
  req: { component: 'asr' | 'translator' | 'all'; runtime: 'windows' | 'wsl'; distro?: string; purgeModels?: boolean }
): UninstallPlan {
  const paths: string[] = [];
  const notes: string[] = [];
  const next: LocalManifest = {
    version: 1,
    windows: { ...manifest.windows },
    wsl: Object.fromEntries(Object.entries(manifest.wsl).map(([k, v]) => [k, { ...v }]))
  };

  if (req.runtime === 'wsl') {
    // WSL removal is executed inside the distro by uninstall-wsl.sh; here we only compute relative paths/notes.
    const distro = req.distro ?? '';
    const entry = next.wsl[distro] ?? {};
    const rels = req.component === 'asr' ? ['venv', 'engine-src', 'models'] : req.component === 'translator' ? ['llama', 'translator'] : ['venv', 'engine-src', 'llama', 'translator', 'models'];
    for (const rel of rels) {
      if (rels.length > 0) paths.push(`~/.local/share/vnote/local-engine/${rel}`);
    }
    if (req.component === 'asr' || req.component === 'all') {
      delete entry.asr;
      delete entry.speakers;
    }
    if (req.component === 'translator' || req.component === 'all') delete entry.translator;
    if (distro) {
      if (entry.asr || entry.translator || entry.speakers) next.wsl[distro] = entry;
      else delete next.wsl[distro];
    }
    notes.push(`Sẽ chạy uninstall-wsl.sh trong distro ${distro || '(chưa chọn)'}`);
    return { paths, updated: next, notes };
  }

  const entry = next.windows;
  const add = (...parts: string[]) => {
    const full = safeChild(root, ...parts);
    if (full) paths.push(full);
  };

  if (req.component === 'asr' || req.component === 'all') {
    add('venv');
    add('engine-src');
    delete entry.asr;
    delete entry.speakers;
  }
  if (req.component === 'translator' || req.component === 'all') {
    add('llama');
    add('translator');
    delete entry.translator;
  }
  if (req.purgeModels || req.component === 'asr' || req.component === 'all') {
    // HF models live only under VNote's managed root, so they are safe to remove with the ASR engine.
    add('models');
  }
  return { paths, updated: next, notes };
}
