import { LLAMA_SERVER_ALIAS, LLAMA_SERVER_PORT } from './localModels';
import type { TranslatorGgufSource } from './types';

export type GuideEngine = 'faster-whisper' | 'qwen3-asr' | 'llama-cpp' | 'ollama' | 'lm-studio' | 'vllm' | 'openai-compatible';

export interface GuideRequest {
  engine: GuideEngine;
  model?: string;
  component?: 'asr' | 'translator';
  distro?: string;
  ggufSource?: TranslatorGgufSource;
  ggufRepo?: string;
  ggufFile?: string;
  ggufUrl?: string;
  ggufPath?: string;
  enginePort?: number;
  translatorPort?: number;
}

export interface GuideBlock {
  title: string;
  shell: 'powershell' | 'bash' | 'text';
  code: string;
}

export interface LocalGuide {
  title: string;
  note: string;
  windows: GuideBlock[];
  wsl: GuideBlock[];
  connect: { label: string; value: string }[];
  uninstall: { windows: string; wsl: string };
}

function clean(value: string | undefined): string {
  return String(value ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/"/g, '\\"')
    .trim();
}

const ASR_PORT = 8765;
const VLLM_PORT = 8000;

function asrCommands(engine: 'faster-whisper' | 'qwen3-asr', model: string): { windows: GuideBlock[]; wsl: GuideBlock[]; winRun: string; wslRun: string } {
  const m = clean(model || (engine === 'faster-whisper' ? 'large-v3-turbo' : 'Qwen/Qwen3-ASR-1.7B'));
  const backend = engine;
  return {
    windows: [
      {
        title: 'Cài engine ASR trên Windows (PowerShell, không cần admin)',
        shell: 'powershell',
        code: `& "<VNote>\\scripts\\local-engine\\install-windows.ps1" -Component asr -Backend ${backend} -Model "${m}"`
      },
      {
        title: 'Chạy engine thủ công trên Windows',
        shell: 'powershell',
        code: `& "$env:APPDATA\\VNote\\local-engine\\venv\\Scripts\\Activate.ps1"\npython -m vnote_local.server --host 127.0.0.1 --port ${ASR_PORT}`
      }
    ],
    wsl: [
      {
        title: 'Cài engine ASR trong WSL (Ubuntu)',
        shell: 'bash',
        code: `bash scripts/local-engine/install-wsl.sh --component asr --backend ${backend} --model "${m}"`
      },
      {
        title: 'Chạy engine thủ công trong WSL',
        shell: 'bash',
        code: `~/.local/share/vnote/local-engine/venv/bin/python -m vnote_local.server --host 0.0.0.0 --port ${ASR_PORT}`
      }
    ],
    winRun: `python -m vnote_local.server --host 127.0.0.1 --port ${ASR_PORT}`,
    wslRun: `~/.local/share/vnote/local-engine/venv/bin/python -m vnote_local.server --host 0.0.0.0 --port ${ASR_PORT}`
  };
}

function ggufInstallArgs(req: GuideRequest): { win: string; wsl: string; modelLabel: string } {
  const source = req.ggufSource || 'preset';
  if (source === 'url') {
    const url = clean(req.ggufUrl);
    return {
      win: `-Component translator -GgufSource url -GgufUrl "${url}"`,
      wsl: `--component translator --gguf-source url --gguf-url "${url}"`,
      modelLabel: url || '(URL GGUF)'
    };
  }
  if (source === 'file') {
    const path = clean(req.ggufPath);
    return {
      win: `-Component translator -GgufSource file -GgufPath "${path}"`,
      wsl: `--component translator --gguf-source file --gguf-path "${path}"`,
      modelLabel: path || '(file GGUF)'
    };
  }
  const repo = clean(req.ggufRepo || 'mradermacher/translategemma-12b-it-GGUF');
  const file = clean(req.ggufFile || 'translategemma-12b-it.Q4_K_M.gguf');
  return {
    win: `-Component translator -GgufSource hf -GgufRepo "${repo}" -GgufFile "${file}"`,
    wsl: `--component translator --gguf-source hf --gguf-repo "${repo}" --gguf-file "${file}"`,
    modelLabel: `${repo} / ${file}`
  };
}

export function buildLocalGuide(req: GuideRequest): LocalGuide {
  const model = clean(req.model);
  const translatorPort = req.translatorPort ?? LLAMA_SERVER_PORT;

  if (req.engine === 'faster-whisper' || req.engine === 'qwen3-asr') {
    const asr = asrCommands(req.engine, req.model || '');
    const isQwen = req.engine === 'qwen3-asr';
    return {
      title: isQwen ? 'Hướng dẫn Qwen3-ASR (local)' : 'Hướng dẫn faster-whisper (local)',
      note: isQwen
        ? 'Qwen3-ASR streaming thật dùng vLLM trong WSL (cần gcc + python3-dev trong distro; script cài sẽ nhắc nếu thiếu). Trên Windows engine chạy transformers theo chunk + VAD (độ trễ cao hơn một chút). Model có thể là repo Hugging Face hoặc đường dẫn local.'
        : 'faster-whisper chạy native Windows + CUDA hoặc trong WSL. Model phải ở định dạng CTranslate2 (repo HF hoặc thư mục local); model tùy chỉnh có thể không tương thích.',
      windows: asr.windows,
      wsl: asr.wsl,
      connect: [
        { label: 'Nguồn engine trong VNote', value: req.engine === 'qwen3-asr' ? 'WSL (khuyến nghị) hoặc Windows' : 'Windows hoặc WSL' },
        { label: 'Engine URL', value: `ws://127.0.0.1:${ASR_PORT}/ws/transcribe` },
        { label: 'Backend', value: req.engine },
        { label: 'Model', value: req.model || (isQwen ? 'Qwen/Qwen3-ASR-1.7B' : 'large-v3-turbo') }
      ],
      uninstall: {
        windows: `& "<VNote>\\scripts\\local-engine\\uninstall-windows.ps1" -Component asr -Backend ${req.engine} -PurgeModels`,
        wsl: `bash scripts/local-engine/uninstall-wsl.sh --component asr --backend ${req.engine} --purge-models`
      }
    };
  }

  if (req.engine === 'llama-cpp') {
    const args = ggufInstallArgs(req);
    return {
      title: 'Hướng dẫn llama.cpp + GGUF (không cần Ollama)',
      note: 'VNote tải sẵn llama.cpp (CUDA) và file GGUF vào thư mục quản lý, tự chạy llama-server khi bắt đầu phiên. Có thể dùng bất kỳ GGUF nào (preset, HF repo+file, URL hoặc file local đã tải).',
      windows: [
        {
          title: 'Cài llama.cpp + GGUF trên Windows',
          shell: 'powershell',
          code: `& "<VNote>\\scripts\\local-engine\\install-windows.ps1" ${args.win}`
        },
        {
          title: 'Chạy llama-server thủ công trên Windows',
          shell: 'powershell',
          code: `& "$env:APPDATA\\VNote\\local-engine\\llama\\win\\llama-server.exe" -m "$env:APPDATA\\VNote\\local-engine\\translator\\model.gguf" --alias ${LLAMA_SERVER_ALIAS} --host 127.0.0.1 --port ${translatorPort} -ngl 99 -c 8192`
        }
      ],
      wsl: [
        {
          title: 'Cài llama.cpp + GGUF trong WSL',
          shell: 'bash',
          code: `bash scripts/local-engine/install-wsl.sh ${args.wsl}`
        },
        {
          title: 'Chạy llama-server thủ công trong WSL',
          shell: 'bash',
          code: `~/.local/share/vnote/local-engine/llama/llama-server -m ~/.local/share/vnote/local-engine/translator/model.gguf --alias ${LLAMA_SERVER_ALIAS} --host 0.0.0.0 --port ${translatorPort} -ngl 99 -c 8192`
        }
      ],
      connect: [
        { label: 'Engine dịch', value: 'llama.cpp (VNote quản lý)' },
        { label: 'Base URL', value: `http://127.0.0.1:${translatorPort}/v1` },
        { label: 'Model', value: LLAMA_SERVER_ALIAS },
        { label: 'GGUF', value: args.modelLabel }
      ],
      uninstall: {
        windows: `& "<VNote>\\scripts\\local-engine\\uninstall-windows.ps1" -Component translator -PurgeModels`,
        wsl: `bash scripts/local-engine/uninstall-wsl.sh --component translator --purge-models`
      }
    };
  }

  if (req.engine === 'ollama') {
    const tag = model || 'translategemma:12b';
    return {
      title: `Hướng dẫn Ollama (${tag})`,
      note: 'Ollama là lựa chọn tiện nếu đã cài sẵn; VNote không cài hộ. Nếu chưa có Ollama, có thể dùng llama.cpp của VNote hoặc LM Studio thay thế.',
      windows: [
        { title: 'Cài Ollama trên Windows (nếu chưa có)', shell: 'powershell', code: 'winget install --id Ollama.Ollama -e' },
        { title: 'Tải model và kiểm tra', shell: 'powershell', code: `ollama pull "${tag}"\nollama list\nInvoke-RestMethod http://localhost:11434/v1/models` }
      ],
      wsl: [
        { title: 'Cài Ollama trong WSL (Ubuntu)', shell: 'bash', code: 'curl -fsSL https://ollama.com/install.sh | sh' },
        { title: 'Tải model và chạy server', shell: 'bash', code: `ollama pull "${tag}"\nollama serve` }
      ],
      connect: [
        { label: 'Engine dịch', value: 'Ollama (server có sẵn)' },
        { label: 'Base URL', value: 'http://localhost:11434/v1' },
        { label: 'Model', value: tag },
        { label: 'API key', value: 'Để trống' }
      ],
      uninstall: {
        windows: `ollama rm "${tag}"`,
        wsl: `ollama rm "${tag}"`
      }
    };
  }

  if (req.engine === 'lm-studio') {
    const name = model || 'tên-model-trong-LM-Studio';
    return {
      title: 'Hướng dẫn LM Studio',
      note: 'LM Studio là ứng dụng desktop (Windows/macOS). Tải model trong tab Developer/Search, bật Local Server (OpenAI-compatible) rồi kết nối từ VNote. Không cần cài gì trong WSL.',
      windows: [
        {
          title: 'Các bước trong LM Studio',
          shell: 'text',
          code: '1. Tải LM Studio tại https://lmstudio.ai\n2. Tải model bạn muốn (ví dụ TranslateGemma / Qwen3 / Gemma 3)\n3. Mở tab Developer → Start Server (mặc định cổng 1234)\n4. Kiểm tra: Invoke-RestMethod http://localhost:1234/v1/models'
        }
      ],
      wsl: [
        {
          title: 'Kiểm tra kết nối tới LM Studio đang chạy trên Windows',
          shell: 'bash',
          code: 'curl -s http://localhost:1234/v1/models'
        }
      ],
      connect: [
        { label: 'Engine dịch', value: 'LM Studio (server có sẵn)' },
        { label: 'Base URL', value: 'http://localhost:1234/v1' },
        { label: 'Model', value: name },
        { label: 'API key', value: 'Để trống' }
      ],
      uninstall: {
        windows: 'Xóa model trong LM Studio (My Models → Delete). VNote không quản lý thư mục LM Studio.',
        wsl: 'Không áp dụng.'
      }
    };
  }

  if (req.engine === 'vllm') {
    const name = model || 'Qwen/Qwen3-8B';
    return {
      title: `Hướng dẫn vLLM (${name})`,
      note: 'vLLM chạy tốt nhất trong WSL2/Linux. Có thể dùng bất kỳ model Hugging Face nào tương thích vLLM và phù hợp VRAM.',
      windows: [
        {
          title: 'Khuyến nghị dùng WSL2',
          shell: 'text',
          code: 'vLLM không hỗ trợ chính thức native Windows.\nHãy cài Ubuntu trong WSL2 rồi làm theo cột WSL, sau đó kết nối VNote tới http://localhost:8000/v1.'
        }
      ],
      wsl: [
        {
          title: 'Cài vLLM trong WSL (Ubuntu)',
          shell: 'bash',
          code: 'curl -LsSf https://astral.sh/uv/install.sh | sh\n~/.local/bin/uv venv --python 3.12 ~/.local/share/vnote/vllm-venv\n~/.local/share/vnote/vllm-venv/bin/uv pip install vllm'
        },
        {
          title: 'Chạy vLLM server',
          shell: 'bash',
          code: `~/.local/share/vnote/vllm-venv/bin/vllm serve "${name}" --host 0.0.0.0 --port ${VLLM_PORT} --gpu-memory-utilization 0.7`
        }
      ],
      connect: [
        { label: 'Engine dịch', value: 'vLLM (server có sẵn)' },
        { label: 'Base URL', value: `http://localhost:${VLLM_PORT}/v1` },
        { label: 'Model', value: name },
        { label: 'API key', value: 'Để trống' }
      ],
      uninstall: {
        windows: 'Không áp dụng.',
        wsl: 'rm -rf ~/.local/share/vnote/vllm-venv  # chỉ xóa venv VNote tạo; model trong cache HF tự quản lý'
      }
    };
  }

  return {
    title: 'Kết nối server OpenAI-compatible có sẵn',
    note: 'Nhập Base URL (thường kết thúc bằng /v1), model và API key (nếu có) của server local hoặc cloud. Bấm "Kiểm tra kết nối dịch" để xác nhận.',
    windows: [
      {
        title: 'Kiểm tra server từ Windows',
        shell: 'powershell',
        code: `Invoke-RestMethod "${clean(model) || 'http://localhost:8000/v1'}"`
      }
    ],
    wsl: [{ title: 'Kiểm tra server từ WSL', shell: 'bash', code: 'curl -s http://localhost:8000/v1/models' }],
    connect: [
      { label: 'Base URL', value: 'http://localhost:8000/v1' },
      { label: 'Model', value: model || 'tên-model' }
    ],
    uninstall: {
      windows: 'VNote không quản lý server bên ngoài.',
      wsl: 'VNote không quản lý server bên ngoài.'
    }
  };
}
