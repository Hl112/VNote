import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => 'C:\\Users\\Test\\AppData\\Roaming\\VNote',
    getAppPath: () => 'D:\\Workspaces\\VNote'
  }
}));

import { applyInstallSuccess, normalizeShellScript, toWslPath, validateInstallRequest } from '../localEngine/installer';
import { buildWslEngineCommand } from '../localEngine/process';
import {
  buildUninstallPlan,
  decodeWslOutput,
  parseWslDistroList,
  runtimeEntry,
  type LocalManifest
} from '../localEngine/state';
import type { LocalInstallRequest } from '../../shared/types';

const ROOT = 'C:\\Users\\Test\\AppData\\Roaming\\VNote\\local-engine';

function emptyManifest(): LocalManifest {
  return { version: 1, windows: {}, wsl: {} };
}

function windowsInstall(partial: Partial<LocalInstallRequest>): LocalInstallRequest {
  return {
    component: 'asr',
    runtime: 'windows',
    backend: 'faster-whisper',
    modelSpec: { kind: 'faster-whisper', model: 'large-v3-turbo' },
    ...partial
  };
}

describe('WSL output parsing', () => {
  it('decodes UTF-16LE output with BOM and null bytes', () => {
    const text = 'Ubuntu\r\ndocker-desktop\r\n';
    const buffer = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    expect(decodeWslOutput(buffer)).toBe(text);
    expect(decodeWslOutput(Buffer.from(text, 'utf8'))).toBe(text);
    expect(decodeWslOutput(Buffer.alloc(0))).toBe('');
  });

  it('parses distro lists, marks the default, strips BOM/null bytes and dedupes', () => {
    const raw = '\uFEFF* Ubuntu\r\nDebian\r\n\r\nUbuntu\r\ndocker-desktop\0\r\n';
    expect(parseWslDistroList(raw)).toEqual([
      { name: 'Ubuntu', isDefault: true },
      { name: 'Debian', isDefault: false },
      { name: 'docker-desktop', isDefault: false }
    ]);
  });

  it('converts Windows paths to /mnt WSL paths and leaves POSIX paths untouched', () => {
    expect(toWslPath('D:\\Workspaces\\VNote\\scripts\\local-engine\\install-wsl.sh')).toBe(
      '/mnt/d/Workspaces/VNote/scripts/local-engine/install-wsl.sh'
    );
    expect(toWslPath('C:\\Users\\A B\\x.sh')).toBe('/mnt/c/Users/A B/x.sh');
    expect(toWslPath('/home/user/x.sh')).toBe('/home/user/x.sh');
  });
});

describe('install request validation', () => {
  const distros = ['Ubuntu', 'Debian'];

  it('accepts custom ASR model ids (HF repo, local path) and GGUF sources', () => {
    expect(() =>
      validateInstallRequest(windowsInstall({ modelSpec: { kind: 'faster-whisper', model: 'org/custom-ct2' } }), distros)
    ).not.toThrow();
    expect(() =>
      validateInstallRequest(
        windowsInstall({ backend: 'qwen3-asr', modelSpec: { kind: 'qwen3-asr', model: 'Qwen/Qwen3-ASR-0.6B' } }),
        distros
      )
    ).not.toThrow();
    expect(() =>
      validateInstallRequest(
        windowsInstall({
          component: 'translator',
          modelSpec: {
            kind: 'llama-gguf',
            model: 'translategemma',
            ggufSource: 'url',
            ggufUrl: 'https://example.com/model.gguf'
          }
        }),
        distros
      )
    ).not.toThrow();
    expect(() =>
      validateInstallRequest(
        windowsInstall({
          component: 'translator',
          modelSpec: { kind: 'llama-gguf', model: 'translategemma', ggufSource: 'file', ggufPath: 'D:\\models\\m.gguf' }
        }),
        distros
      )
    ).not.toThrow();
  });

  it('requires a distro from the real list for WSL installs', () => {
    expect(() => validateInstallRequest(windowsInstall({ runtime: 'wsl', distro: 'Ubuntu' }), distros)).not.toThrow();
    expect(() => validateInstallRequest(windowsInstall({ runtime: 'wsl' }), distros)).toThrow(/WSL distro/);
    expect(() => validateInstallRequest(windowsInstall({ runtime: 'wsl', distro: 'Arch' }), distros)).toThrow(/không tồn tại/);
    expect(() => validateInstallRequest(windowsInstall({ runtime: 'wsl', distro: 'Ubuntu; rm -rf /' }), distros)).toThrow(
      /không tồn tại/
    );
  });

  it('rejects missing models, invalid GGUF sources, non-http URLs and control characters', () => {
    expect(() => validateInstallRequest(windowsInstall({ modelSpec: { kind: 'faster-whisper', model: '  ' } }), distros)).toThrow(
      /model ASR/
    );
    expect(() =>
      validateInstallRequest(windowsInstall({ modelSpec: { kind: 'faster-whisper', model: 'bad\nname' } }), distros)
    ).toThrow(/ký tự không hợp lệ/);
    expect(() =>
      validateInstallRequest(
        windowsInstall({
          component: 'translator',
          modelSpec: { kind: 'llama-gguf', model: 'translategemma', ggufSource: 'url', ggufUrl: 'file:///x.gguf' }
        }),
        distros
      )
    ).toThrow(/http/);
    expect(() =>
      validateInstallRequest(
        windowsInstall({
          component: 'translator',
          modelSpec: { kind: 'llama-gguf', model: 'translategemma', ggufSource: 'hf', ggufRepo: '', ggufFile: 'x.gguf' }
        }),
        distros
      )
    ).toThrow(/repo GGUF/);
    expect(() =>
      validateInstallRequest(
        windowsInstall({ component: 'translator', modelSpec: { kind: 'llama-gguf', model: 'translategemma', ggufSource: 'file' } }),
        distros
      )
    ).toThrow(/đường dẫn GGUF/);
  });
});

describe('manifest updates after installs', () => {
  it('tracks ASR backends/models per runtime and distro', () => {
    let manifest = applyInstallSuccess(emptyManifest(), windowsInstall({}), 1000);
    expect(manifest.windows.asr).toEqual({ backends: ['faster-whisper'], models: ['large-v3-turbo'], installedAt: 1000 });

    manifest = applyInstallSuccess(
      manifest,
      windowsInstall({ backend: 'qwen3-asr', modelSpec: { kind: 'qwen3-asr', model: 'Qwen/Qwen3-ASR-1.7B' } }),
      2000
    );
    expect(manifest.windows.asr?.backends).toEqual(['faster-whisper', 'qwen3-asr']);
    expect(manifest.windows.asr?.models).toEqual(['large-v3-turbo', 'Qwen/Qwen3-ASR-1.7B']);

    // Installing the same model/backend again does not duplicate entries.
    manifest = applyInstallSuccess(manifest, windowsInstall({}), 3000);
    expect(manifest.windows.asr?.models).toEqual(['large-v3-turbo', 'Qwen/Qwen3-ASR-1.7B']);
    expect(manifest.windows.asr?.installedAt).toBe(3000);

    manifest = applyInstallSuccess(
      manifest,
      windowsInstall({ runtime: 'wsl', distro: 'Debian', modelSpec: { kind: 'faster-whisper', model: 'org/custom-ct2' } }),
      4000
    );
    expect(runtimeEntry(manifest, 'wsl', 'Debian').asr?.models).toEqual(['org/custom-ct2']);
    expect(runtimeEntry(manifest, 'wsl', 'Ubuntu').asr).toBeUndefined();
    expect(manifest.windows.asr?.models).toEqual(['large-v3-turbo', 'Qwen/Qwen3-ASR-1.7B']);
  });

  it('records the translator GGUF label for windows and WSL distros', () => {
    const req = windowsInstall({
      component: 'translator',
      runtime: 'wsl',
      distro: 'Ubuntu',
      backend: undefined,
      modelSpec: {
        kind: 'llama-gguf',
        model: 'translategemma',
        ggufSource: 'hf',
        ggufRepo: 'mradermacher/translategemma-12b-it-GGUF',
        ggufFile: 'translategemma-12b-it.Q4_K_M.gguf'
      }
    });
    const manifest = applyInstallSuccess(emptyManifest(), req, 5000);
    expect(manifest.wsl.Ubuntu?.translator).toEqual({
      modelLabel: 'mradermacher/translategemma-12b-it-GGUF / translategemma-12b-it.Q4_K_M.gguf',
      installedAt: 5000
    });
    expect(manifest.windows.translator).toBeUndefined();
  });
});

describe('uninstall planning', () => {
  function installedManifest(): LocalManifest {
    return {
      version: 1,
      windows: {
        asr: { backends: ['faster-whisper'], models: ['large-v3-turbo'], installedAt: 1 },
        translator: { modelLabel: 'repo / model.gguf', installedAt: 1 }
      },
      wsl: {
        Ubuntu: {
          asr: { backends: ['qwen3-asr'], models: ['Qwen/Qwen3-ASR-1.7B'], installedAt: 1 },
          translator: { modelLabel: 'repo / model.gguf', installedAt: 1 }
        }
      }
    };
  }

  it('removes only VNote-managed Windows paths for the ASR component and keeps the translator', () => {
    const plan = buildUninstallPlan(installedManifest(), ROOT, { component: 'asr', runtime: 'windows' });
    expect(plan.paths).toEqual([resolve(ROOT, 'venv'), resolve(ROOT, 'engine-src'), resolve(ROOT, 'models')]);
    for (const p of plan.paths) {
      const rel = relative(resolve(ROOT), p);
      expect(rel.startsWith('..')).toBe(false);
      expect(rel).not.toBe('');
    }
    expect(plan.updated.windows.asr).toBeUndefined();
    expect(plan.updated.windows.translator).toBeDefined();
    expect(plan.updated.wsl.Ubuntu.asr).toBeDefined();
  });

  it('removes only llama.cpp and GGUF for the translator component', () => {
    const plan = buildUninstallPlan(installedManifest(), ROOT, { component: 'translator', runtime: 'windows' });
    expect(plan.paths).toEqual([resolve(ROOT, 'llama'), resolve(ROOT, 'translator')]);
    expect(plan.updated.windows.asr).toBeDefined();
    expect(plan.updated.windows.translator).toBeUndefined();
    for (const p of plan.paths) {
      expect(relative(resolve(ROOT), p).startsWith('..')).toBe(false);
    }
  });

  it('removes everything for component all and never touches paths outside the managed root', () => {
    const plan = buildUninstallPlan(installedManifest(), ROOT, { component: 'all', runtime: 'windows', purgeModels: false });
    expect(plan.paths.map((p) => relative(resolve(ROOT), p)).sort()).toEqual(
      ['engine-src', 'llama', 'models', 'translator', 'venv'].sort()
    );
    expect(plan.updated.windows).toEqual({});
    // Even a traversal-looking root keeps targets inside the resolved root.
    const weirdRoot = 'C:\\tmp\\vnote-root\\..\\vnote-root';
    for (const p of plan.paths.map((x) => resolve(x.replace(ROOT, weirdRoot)))) {
      expect(relative(resolve(weirdRoot), p).startsWith('..')).toBe(false);
    }
  });

  it('plans WSL uninstalls per distro without disturbing other distros', () => {
    const manifest = installedManifest();
    manifest.wsl.Debian = { asr: { backends: ['faster-whisper'], models: ['large-v3'], installedAt: 1 } };
    const plan = buildUninstallPlan(manifest, ROOT, { component: 'asr', runtime: 'wsl', distro: 'Ubuntu' });
    expect(plan.updated.wsl.Ubuntu?.asr).toBeUndefined();
    expect(plan.updated.wsl.Ubuntu?.translator).toBeDefined();
    expect(plan.updated.wsl.Debian?.asr).toBeDefined();
    expect(plan.updated.windows.asr).toBeDefined();
    expect(plan.paths.every((p) => p.startsWith('~/.local/share/vnote/local-engine/'))).toBe(true);

    const all = buildUninstallPlan(manifest, ROOT, { component: 'all', runtime: 'wsl', distro: 'Debian' });
    expect(all.updated.wsl.Debian).toBeUndefined();
    expect(all.updated.wsl.Ubuntu?.asr).toBeDefined();
  });
});

describe('WSL shell scripts', () => {
  it('normalizes CRLF/BOM so bash does not fail at set -euo pipefail', () => {
    const raw = '\uFEFF#!/usr/bin/env bash\r\nset -euo pipefail\r\n\r\necho ok\r\n';
    expect(normalizeShellScript(raw)).toBe('#!/usr/bin/env bash\nset -euo pipefail\n\necho ok\n');
    expect(normalizeShellScript('set -euo pipefail\rmore\r')).toBe('set -euo pipefail\nmore\n');
  });

  it('keeps shipped WSL install/uninstall scripts LF-only', () => {
    for (const name of ['install-wsl.sh', 'uninstall-wsl.sh']) {
      const text = readFileSync(join(process.cwd(), 'scripts', 'local-engine', name), 'utf8');
      expect(text.includes('\r'), `${name} must use LF line endings`).toBe(false);
      expect(text.startsWith('#!/usr/bin/env bash\n')).toBe(true);
    }
  });
});

describe('WSL engine command', () => {
  it('uses $HOME instead of a quoted tilde so bash can cd into engine-src', () => {
    const cmd = buildWslEngineCommand(8766, 'vllm');
    expect(cmd.startsWith('cd "$HOME/.local/share/vnote/local-engine/engine-src" &&')).toBe(true);
    expect(cmd).not.toContain('"~/');
    expect(cmd).toContain('--port 8766');
    expect(cmd).toContain('VNOTE_QWEN_BACKEND="vllm"');
    expect(cmd).toContain('"$HOME/.local/share/vnote/local-engine/venv/bin/python"');
    expect(cmd).toContain('--models-dir "$HOME/.local/share/vnote/local-engine/models/huggingface"');
    expect(cmd).toContain('"$HOME/.local/share/vnote/local-engine/venv"/lib/python*/site-packages/nvidia/*/lib');
    expect(buildWslEngineCommand(8765, 'transformers')).toContain('VNOTE_QWEN_BACKEND="transformers"');
  });
});

describe('speaker diarization component', () => {
  it('validates a speakers install request without a model spec', () => {
    expect(() =>
      validateInstallRequest({ component: 'speakers', runtime: 'windows' }, [])
    ).not.toThrow();
    expect(() => validateInstallRequest({ component: 'speakers', runtime: 'wsl', distro: 'Ubuntu' }, ['Ubuntu'])).not.toThrow();
    expect(() => validateInstallRequest({ component: 'speakers', runtime: 'wsl' }, ['Ubuntu'])).toThrow(/WSL distro/);
  });

  it('records the speaker model in the manifest and removes it with the ASR engine', () => {
    const req: LocalInstallRequest = { component: 'speakers', runtime: 'windows' };
    const manifest = applyInstallSuccess(emptyManifest(), req, 5000);
    expect(manifest.windows.speakers).toEqual({ model: 'speaker.onnx', installedAt: 5000 });

    const plan = buildUninstallPlan(manifest, ROOT, { component: 'asr', runtime: 'windows' });
    expect(plan.updated.windows.speakers).toBeUndefined();
    expect(plan.paths.some((p) => p.endsWith('models'))).toBe(true);
  });

  it('passes the speaker model path to the WSL engine command', () => {
    const cmd = buildWslEngineCommand(8766, 'vllm', '~/.local/share/vnote/local-engine/models/speaker/speaker.onnx');
    expect(cmd).toContain('--speaker-model "$HOME/.local/share/vnote/local-engine/models/speaker/speaker.onnx"');
    expect(buildWslEngineCommand(8766, 'vllm')).not.toContain('--speaker-model');
  });

  it('installer scripts know how to install sherpa-onnx + the speaker model', () => {
    const sh = readFileSync(join(process.cwd(), 'scripts', 'local-engine', 'install-wsl.sh'), 'utf8');
    const ps = readFileSync(join(process.cwd(), 'scripts', 'local-engine', 'install-windows.ps1'), 'utf8');
    expect(sh).toContain('sherpa-onnx>=1.10');
    expect(sh).toContain('speaker.onnx');
    expect(sh).toContain('--component asr|translator|speakers');
    expect(ps).toContain("'speakers'");
    expect(ps).toContain('sherpa-onnx>=1.10');
    expect(ps).toContain('speaker.onnx');
  });
});
