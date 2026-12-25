#!/usr/bin/env bash
# Removes only VNote-managed directories inside ~/.local/share/vnote/local-engine. ASCII-only.
set -euo pipefail

COMPONENT=""
PURGE_MODELS=0
DRY_RUN=0
BACKEND=""
ROOT="$HOME/.local/share/vnote/local-engine"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --component) COMPONENT="${2:-}"; shift 2 ;;
    --backend) BACKEND="${2:-}"; shift 2 ;;
    --purge-models) PURGE_MODELS=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) echo "Usage: uninstall-wsl.sh --component asr|translator|all [--purge-models] [--dry-run]"; exit 0 ;;
    *) echo "[vnote-uninstall] Unknown argument: $1" >&2; exit 2 ;;
  esac
done

log() { echo "[vnote-uninstall] $*"; }
case "$COMPONENT" in
  asr|translator|all) ;;
  *) echo "[vnote-uninstall] --component asr|translator|all is required" >&2; exit 2 ;;
esac

SUBDIRS=()
if [[ "$COMPONENT" == "asr" || "$COMPONENT" == "all" ]]; then
  SUBDIRS+=("venv" "engine-src" "models")
fi
if [[ "$COMPONENT" == "translator" || "$COMPONENT" == "all" ]]; then
  SUBDIRS+=("llama" "translator")
fi

log "VNote local engine root: $ROOT"
for d in "${SUBDIRS[@]}"; do
  TARGET="$ROOT/$d"
  # Safety: never delete outside the managed root.
  case "$TARGET" in
    "$ROOT"/*) ;;
    *) echo "[vnote-uninstall] Refusing unsafe path: $TARGET" >&2; exit 3 ;;
  esac
  if [[ "$DRY_RUN" == "1" ]]; then
    echo "[dry-run] rm -rf \"$TARGET\""
  else
    if [[ -e "$TARGET" ]]; then
      log "Removing $TARGET"
      rm -rf -- "$TARGET"
    else
      log "Already absent: $TARGET"
    fi
  fi
done
log "Done. (Ollama/LM Studio and system uv/Python were not touched.)"
