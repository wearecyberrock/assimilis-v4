#!/usr/bin/env bash
# Assimilis V4 launcher. Usage: ./start.sh [--mcp] [--sync-only] [--cli ...] [--voice]
# --voice also installs server speech recognition (faster-whisper) for browsers without their own.
set -euo pipefail
cd "$(dirname "$0")"
PY=.venv/bin/python
STAMP=".venv/.assimilis-stamp"
EXTRAS="--extra edge-tts"
ARGS=()
for a in "$@"; do
  if [ "$a" = "--voice" ]; then
    EXTRAS="$EXTRAS --extra voice"
  else
    ARGS+=("$a")
  fi
done
set -- "${ARGS[@]}"
want="$(git -C vendor/hermes-agent rev-parse HEAD 2>/dev/null || echo none)-$(cat pyproject.toml | cksum | cut -d' ' -f1)-$EXTRAS"

sync_env() {
  command -v uv >/dev/null || { echo "uv is required: https://docs.astral.sh/uv/" >&2; exit 1; }
  if [ ! -f vendor/hermes-agent/pyproject.toml ]; then
    if [ -d .git ]; then
      git submodule update --init --depth 1 vendor/hermes-agent
    else
      git clone --depth 1 https://github.com/NousResearch/hermes-agent.git vendor/hermes-agent
    fi
  fi
  [ -x "$PY" ] || uv venv .venv --python 3.14 >&2
  # Hermes pins its own dependencies; its lockfile is the source of truth for the engine's environment.
  # edge-tts (free voices) is one of Hermes's own extras, so the voice comes from the same lockfile.
  UV_PROJECT_ENVIRONMENT="$PWD/.venv" uv sync --frozen --no-dev $EXTRAS --project vendor/hermes-agent >&2
  uv pip install --python "$PY" -q starlette uvicorn httpx pyyaml pytest pytest-asyncio >&2
  echo "$want" > "$STAMP"
}

[ "$(cat "$STAMP" 2>/dev/null || true)" = "$want" ] || sync_env
mkdir -p data
case "${1:-}" in
  --sync-only) echo "environment ready" ;;
  --mcp) shift; exec "$PY" mcp/server.py "$@" ;;
  --cli) shift; exec "$PY" cli.py "$@" ;;
  *) echo "Assimilis: http://127.0.0.1:${ASSIMILIS_PORT:-8780}/"; exec "$PY" -m server.app "$@" ;;
esac
