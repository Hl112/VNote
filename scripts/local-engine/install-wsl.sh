#!/usr/bin/env bash
# VNote local engine installer for WSL (Ubuntu/Debian based). ASCII-only for portability.
set -euo pipefail

COMPONENT=""
SOURCE_DIR=""
BACKEND="faster-whisper"
MODEL=""
DOWNLOAD_MODEL=0
GGUF_SOURCE="preset"
GGUF_REPO=""
GGUF_FILE=""
GGUF_URL=""
GGUF_PATH=""
DRY_RUN=0
ROOT="$HOME/.local/share/vnote/local-engine"
LLAMA_VARIANT=""

usage() {
  echo "Usage: install-wsl.sh --component asr|translator|speakers --source-dir DIR [options]"
  echo "  ASR: --backend faster-whisper|qwen3-asr --model MODEL [--download-model]"
  echo "  Speakers: install sherpa-onnx + speaker diarization model (requires the ASR engine venv)"
  echo "  Translator: --gguf-source preset|hf|url|file [--gguf-repo R --gguf-file F | --gguf-url U | --gguf-path P]"
  echo "  Common: --dry-run"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --component) COMPONENT="${2:-}"; shift 2 ;;
    --source-dir) SOURCE_DIR="${2:-}"; shift 2 ;;
    --backend) BACKEND="${2:-}"; shift 2 ;;
    --model) MODEL="${2:-}"; shift 2 ;;
    --download-model) DOWNLOAD_MODEL=1; shift ;;
    --gguf-source) GGUF_SOURCE="${2:-}"; shift 2 ;;
    --gguf-repo) GGUF_REPO="${2:-}"; shift 2 ;;
    --gguf-file) GGUF_FILE="${2:-}"; shift 2 ;;
    --gguf-url) GGUF_URL="${2:-}"; shift 2 ;;
    --gguf-path) GGUF_PATH="${2:-}"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "[vnote-install] Unknown argument: $1" >&2; usage; exit 2 ;;
  esac
done

log() { echo "[vnote-install] $*"; }
run() {
  if [[ "$DRY_RUN" == "1" ]]; then
    echo "[dry-run] $*"
  else
    log "RUN: $*"
    "$@"
  fi
}

[[ -n "$COMPONENT" ]] || { echo "[vnote-install] --component is required" >&2; exit 2; }
if [[ -z "$SOURCE_DIR" ]]; then
  SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../local-engine" && pwd)"
fi

# --- uv bootstrap (user-level, no sudo) ---
UV_BIN="$HOME/.local/bin/uv"
if command -v uv >/dev/null 2>&1; then
  UV_BIN="$(command -v uv)"
elif [[ -x "$UV_BIN" ]]; then
  :
else
  if [[ "$DRY_RUN" == "1" ]]; then
    echo "[dry-run] curl -LsSf https://astral.sh/uv/install.sh | sh  # install uv to ~/.local/bin"
  else
    log "Installing uv (user-level)..."
    curl -LsSf https://astral.sh/uv/install.sh | sh
  fi
fi

ensure_vllm_build_tools() {
  local missing=""
  command -v gcc >/dev/null 2>&1 || command -v cc >/dev/null 2>&1 || command -v clang >/dev/null 2>&1 || missing="gcc"
  local has_python_h=0
  for d in /usr/include/python3.12 /usr/include/python3.11 /usr/include/python3.10 /usr/include; do
    if [[ -f "$d/Python.h" ]]; then has_python_h=1; break; fi
  done
  if [[ "$has_python_h" == "0" ]]; then missing="${missing:+$missing }python3-dev"; fi
  if [[ -z "$missing" ]]; then return 0; fi
  log "vLLM/Triton needs build tools in WSL: $missing"
  if [[ "$DRY_RUN" == "1" ]]; then
    echo "[dry-run] ensure build tools ($missing) via: sudo apt-get update && sudo apt-get install -y $missing"
    return 0
  fi
  if command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
    log "Installing build tools with sudo (passwordless)..."
    sudo -n apt-get update -qq || true
    sudo -n env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq $missing || log "WARN: could not install build tools automatically."
  else
    log "WARN: Missing build tools ($missing) and sudo requires a password."
    log "WARN: Run this once in WSL Ubuntu: sudo apt-get update && sudo apt-get install -y gcc python3-dev"
    log "WARN: Then click 'Cai qua WSL' again or just press Start; the engine is otherwise installed."
  fi
}

SPEAKER_MODEL_URL="https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx"
install_speaker_support() {
  local venv="$ROOT/venv"
  local py="$venv/bin/python"
  if [[ ! -x "$py" ]]; then
    log "WARN: ASR engine (venv) is not installed yet at $venv; install ASR first."
    return 1
  fi
  run "$UV_BIN" pip install --python "$py" "sherpa-onnx>=1.10"
  local dir="$ROOT/models/speaker"
  local dest="$dir/speaker.onnx"
  if [[ -f "$dest" ]]; then
    log "Speaker diarization model already present: $dest"
    return 0
  fi
  if [[ "$DRY_RUN" == "1" ]]; then
    echo "[dry-run] mkdir -p $dir"
    echo "[dry-run] download $SPEAKER_MODEL_URL -> $dest"
    return 0
  fi
  mkdir -p "$dir"
  log "Downloading speaker diarization model (~28 MB)..."
  curl -fL --retry 3 --silent --show-error -o "$dest.part" "$SPEAKER_MODEL_URL"
  mv "$dest.part" "$dest"
  log "Speaker diarization model installed: $dest"
}

if [[ "$COMPONENT" == "speakers" ]]; then
  log "Installing speaker diarization support into $ROOT"
  if [[ ! -x "$ROOT/venv/bin/python" ]]; then
    echo "[vnote-install] ASR engine (venv) is not installed yet. Install ASR first." >&2
    exit 2
  fi
  install_speaker_support
  exit 0
fi

if [[ "$COMPONENT" == "asr" ]]; then
  [[ -n "$MODEL" ]] || { echo "[vnote-install] --model is required for asr" >&2; exit 2; }
  VENV="$ROOT/venv"
  PY="$VENV/bin/python"
  log "Installing ASR engine ($BACKEND, model $MODEL) into $ROOT"
  run mkdir -p "$ROOT"
  if [[ "$DRY_RUN" == "0" && "$SOURCE_DIR" != "$ROOT/engine-src" ]]; then
    rm -rf "$ROOT/engine-src"
    mkdir -p "$ROOT/engine-src"
    cp -r "$SOURCE_DIR"/. "$ROOT/engine-src"/
  elif [[ "$DRY_RUN" == "1" ]]; then
    echo "[dry-run] copy $SOURCE_DIR -> $ROOT/engine-src"
  fi
  if [[ ! -x "$PY" ]]; then
    run "$UV_BIN" venv --python 3.12 "$VENV"
  fi
  run "$UV_BIN" pip install --python "$PY" "aiohttp>=3.10" "numpy>=1.26" "onnxruntime>=1.18" "huggingface_hub>=0.25"
  if [[ "$BACKEND" == "faster-whisper" ]]; then
    run "$UV_BIN" pip install --python "$PY" "faster-whisper>=1.1.0"
    if [[ "$DRY_RUN" == "1" ]]; then
      echo "[dry-run] $UV_BIN pip install --python $PY nvidia-cublas-cu12 nvidia-cudnn-cu12"
    else
      "$UV_BIN" pip install --python "$PY" nvidia-cublas-cu12 nvidia-cudnn-cu12 || log "WARN: could not install nvidia CUDA pip libs (CPU fallback may be used)"
    fi
  elif [[ "$BACKEND" == "qwen3-asr" ]]; then
    ensure_vllm_build_tools
    run "$UV_BIN" pip install --python "$PY" "qwen-asr[vllm]>=0.0.6"
  else
    echo "[vnote-install] Unsupported backend: $BACKEND" >&2; exit 2
  fi
  if [[ "$DOWNLOAD_MODEL" == "1" ]]; then
    if [[ "$DRY_RUN" == "1" ]]; then
      echo "[dry-run] HF_HOME=$ROOT/models/huggingface PYTHONPATH=$ROOT/engine-src $PY -m vnote_local.models --backend $BACKEND --model \"$MODEL\""
    else
      log "Downloading ASR model $MODEL (first time may take a while)..."
      PYTHONUTF8=1 PYTHONIOENCODING=utf-8 HF_HOME="$ROOT/models/huggingface" PYTHONPATH="$ROOT/engine-src" "$PY" -m vnote_local.models --backend "$BACKEND" --model "$MODEL"
    fi
  fi
  if [[ "$DRY_RUN" == "0" ]]; then
    PYTHONUTF8=1 PYTHONIOENCODING=utf-8 HF_HOME="$ROOT/models/huggingface" PYTHONPATH="$ROOT/engine-src" "$PY" -c "import aiohttp, numpy; print('[vnote-install] deps ok')"
  fi
  # Speaker diarization is optional: a failed download must not fail the ASR install.
  install_speaker_support || log "WARN: speaker diarization support was not installed; ASR still works without it."
  log "ASR engine installed. Start with: $PY -m vnote_local.server --host 0.0.0.0 --port 8765"
  exit 0
fi

if [[ "$COMPONENT" == "translator" ]]; then
  log "Installing llama.cpp + GGUF translator into $ROOT"
  run mkdir -p "$ROOT/llama" "$ROOT/translator"
  # Pick the newest llama.cpp release that actually ships binaries.
  if [[ -z "$LLAMA_VARIANT" ]]; then
    if command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi >/dev/null 2>&1; then
      LLAMA_VARIANT="ubuntu-cuda-12.8-x64"
    else
      LLAMA_VARIANT="ubuntu-x64"
    fi
  fi

  resolve_llama_urls() {
    python3 - "$LLAMA_VARIANT" <<'PY'
import json, sys, urllib.request
variant = sys.argv[1]
req = urllib.request.Request("https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=10", headers={"User-Agent": "vnote-local-installer"})
releases = json.load(urllib.request.urlopen(req, timeout=30))
import re
want = re.compile(r"^llama-(b\d+)-bin-" + re.escape(variant) + r"\.(zip|tar\.gz)$")
for rel in releases:
    assets = {a["name"]: a["browser_download_url"] for a in rel.get("assets", [])}
    for name, url in assets.items():
        m = want.match(name)
        if not m:
            continue
        build = m.group(1)
        cudart_name = f"cudart-llama-{build}-bin-{variant}.{'zip' if name.endswith('.zip') else 'tar.gz'}"
        print(url)
        print(assets.get(cudart_name, ""))
        print(build)
        sys.exit(0)
print("NOT_FOUND", file=sys.stderr)
sys.exit(3)
PY
  }
  if [[ "$DRY_RUN" == "1" ]]; then
    echo "[dry-run] resolve llama.cpp release assets for variant $LLAMA_VARIANT from GitHub API"
    LLAMA_URL="https://github.com/ggml-org/llama.cpp/releases/download/<build>/llama-<build>-bin-${LLAMA_VARIANT}.tar.gz"
    CUDART_URL="https://github.com/ggml-org/llama.cpp/releases/download/<build>/cudart-llama-<build>-bin-${LLAMA_VARIANT}.tar.gz"
  else
    MAP_OUT="$(resolve_llama_urls)"
    LLAMA_URL="$(echo "$MAP_OUT" | sed -n '1p')"
    CUDART_URL="$(echo "$MAP_OUT" | sed -n '2p')"
    BUILD="$(echo "$MAP_OUT" | sed -n '3p')"
    log "Downloading llama.cpp $BUILD ($LLAMA_VARIANT)..."
    TMPD="$(mktemp -d)"
    curl -fL --retry 3 -o "$TMPD/llama.tar.gz" "$LLAMA_URL"
    tar -xzf "$TMPD/llama.tar.gz" -C "$ROOT/llama"
    if [[ -n "$CUDART_URL" ]]; then
      curl -fL --retry 3 -o "$TMPD/cudart.tar.gz" "$CUDART_URL"
      tar -xzf "$TMPD/cudart.tar.gz" -C "$ROOT/llama"
    fi
    rm -rf "$TMPD"
    BINPATH="$(find "$ROOT/llama" -maxdepth 3 -type f -name llama-server | head -n 1 || true)"
    if [[ -n "$BINPATH" && "$BINPATH" != "$ROOT/llama/llama-server" ]]; then
      cp "$BINPATH" "$ROOT/llama/llama-server"
    fi
    chmod +x "$ROOT/llama/llama-server" || true
  fi

  DEST="$ROOT/translator/model.gguf"
  case "$GGUF_SOURCE" in
    preset|hf)
      [[ -n "$GGUF_REPO" && -n "$GGUF_FILE" ]] || { echo "[vnote-install] --gguf-repo and --gguf-file are required" >&2; exit 2; }
      GGUF_URL="https://huggingface.co/${GGUF_REPO}/resolve/main/${GGUF_FILE}?download=true"
      run curl -fL --retry 3 --silent --show-error -o "$DEST" "$GGUF_URL"
      ;;
    url)
      [[ -n "$GGUF_URL" ]] || { echo "[vnote-install] --gguf-url is required" >&2; exit 2; }
      run curl -fL --retry 3 --silent --show-error -o "$DEST" "$GGUF_URL"
      ;;
    file)
      [[ -n "$GGUF_PATH" ]] || { echo "[vnote-install] --gguf-path is required" >&2; exit 2; }
      if [[ "$DRY_RUN" == "1" ]]; then echo "[dry-run] cp \"$GGUF_PATH\" $DEST"; else cp "$GGUF_PATH" "$DEST"; fi
      ;;
    *) echo "[vnote-install] Unsupported gguf source: $GGUF_SOURCE" >&2; exit 2 ;;
  esac
  log "Translator installed. Run: $ROOT/llama/llama-server -m $DEST --alias translategemma --host 0.0.0.0 --port 8081 -ngl 99 -c 8192"
  exit 0
fi

echo "[vnote-install] Unknown component: $COMPONENT" >&2
exit 2
