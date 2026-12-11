# Assimilis V4

The owner's **own main agent**. A clean rebuild that keeps only the proven parts of Assimilis V3
(`wearecyberrock/Elevedenbot@assimilis-3`, read-only donor).

* **Hermes** (`vendor/hermes-agent`, a pinned git submodule, never edited) is the engine. Assimilis talks to it only
  through `core/agent.py`, using Hermes's own hooks: its `custom` model provider, system prompt, toolsets and callbacks.
* **Assimilis owns**: identity (`roles/`), memory (`data/vault`), the **Brain Pool** (every model account behind one
  router), the **World canvas** and Core, Roamies, and the HES phone bridge.
* **Model-agnostic.** OAuth subscriptions (Claude, Codex, Antigravity), API keys through one OpenAI-compatible adapter,
  and local models (Ollama, LM Studio, vLLM, llama.cpp). A team can plug several people's accounts into one Assimilis.

## Run

```bash
./start.sh            # Windows: start.bat or .\start.ps1     ->  http://127.0.0.1:8780/
./start.sh --mcp      # stdio MCP server for Antigravity / Claude Code / Codex / Hermes
./start.sh --sync-only
```

First run creates `.venv` (via `uv`, Python 3.14 as Hermes requires), installs Hermes from its own lockfile, and creates the
gitignored `./data/` folder. Copy the folder to move Assimilis to another machine.

## How a model call flows

```
Hermes AIAgent --(provider "custom", OpenAI wire)--> Brain Pool gateway (/brain/v1)
   -> router: tier (local|cheap|frontier) + policy (local_only, prefer_owner, max_cost)
   -> account: same-provider accounts first, then next provider, then a local model
   -> adapter (own module, own feature flag): oauth_codex | oauth_claude | oauth_antigravity | openai_compat
```

A 429 or quota error cools the account down and the router moves on; the chain is in `data/brain_pool.yaml`.

## Layout

```
core/agent.py           the only seam to Hermes
core/brain_pool/        pool, router, gateway, adapters/ (one provider per file)
core/memory/            vault (MEMORY.md, OPINION.md, rules.jsonl, IMPROVEMENTS.md)
roles/<role>/           ROLE.md OPINION.md RULES.md tools.json
server/routers/         small routers, every file < 400 lines
tests/                  pytest; provider stand-in servers speak the real wire formats
```

## Tests

```bash
.venv/bin/python -m pytest
```

Real OAuth accounts are not available in CI, so the OAuth adapters are tested against stand-in servers that speak the
Codex Responses API, the Anthropic Messages API and the `agy` stream-json protocol. They have **not** been run against
the live services; see `docs/SOURCES.md` for what each adapter was derived from.

## MCP Server & CLI

Assimilis exposes its World canvas, Hermes engine, Brain Pool, memory vault, jobs, and PC Hands over both:
- **stdio MCP** (`./start.sh --mcp` / `start.bat --mcp` / `python cli.py --mcp` / `python mcp/server.py`)
- **HTTP JSON-RPC MCP** (`POST http://127.0.0.1:8780/mcp`)
- **CLI** (`./start.sh --cli tools`, `./start.sh --cli memory-recall --query "..."`)

Set `ASSIMILIS_URL=http://127.0.0.1:8780` on the stdio server if you want it to proxy calls to an already-running Assimilis server (otherwise it reads and writes `./data` directly).

### Antigravity (`~/.gemini/antigravity/mcp_config.json`)

```json
{
  "mcpServers": {
    "assimilis": {
      "command": "/path/to/assimilis-v4/.venv/bin/python",
      "args": ["/path/to/assimilis-v4/mcp/server.py"],
      "env": {
        "ASSIMILIS_URL": "http://127.0.0.1:8780"
      }
    }
  }
}
```

### Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.assimilis]
command = "/path/to/assimilis-v4/.venv/bin/python"
args = ["/path/to/assimilis-v4/mcp/server.py"]

[mcp_servers.assimilis.env]
ASSIMILIS_URL = "http://127.0.0.1:8780"
```

### Claude Code (CLI or `.mcp.json`)

```bash
# stdio transport
claude mcp add assimilis -- /path/to/assimilis-v4/.venv/bin/python /path/to/assimilis-v4/mcp/server.py

# or HTTP JSON-RPC transport (while Assimilis server is running)
claude mcp add --transport http assimilis http://127.0.0.1:8780/mcp
```

```json
{
  "mcpServers": {
    "assimilis": {
      "command": "/path/to/assimilis-v4/.venv/bin/python",
      "args": ["/path/to/assimilis-v4/mcp/server.py"]
    }
  }
}
```

