# Windows Local Bring-Up & Integration Report (2026-12-11)

Summary of the live Windows 11 clean replacement of Assimilis V1–V3 (`Elevedenbot`) with **Assimilis V4**, **Assimilis Design**, and **Carmic V3 (`carmic-v2`, `feat/agentsar-reel-pack`)**.

## Verified Live Stack

- **Assimilis V4:** `http://127.0.0.1:8780` — Python `3.14.10` `.venv` via `uv 0.13.14`, pinned `vendor/hermes-agent` (`aef710f8`), all 13 routers active (`brain`, `memory`, `world`, `delegation`, `jobs`, `workers`, `voice`, `team`, `forge`, `hes`, `pc`, `mcp`, `companion`).
- **Brain Pool:**
  - `oauth_antigravity` (`agy` CLI `v1.5.29`) registered and verified live via `POST /api/brain/complete` (`@antigravity:auto` -> `HTTP 200`).
  - `oauth_codex` restored from local backup for Hermes tool-calling turns.
- **Bi-Directional MCP:**
  - Antigravity configured to spawn `.venv\Scripts\python.exe mcp\server.py` with `ASSIMILIS_URL=http://127.0.0.1:8780`.
  - `POST /mcp` (`tools/list`) verified returning **81 tools**: 24 built-in Assimilis V4 tools + **49** hot-mounted `carmic_v2_*` (Carmic V3) tools + **8** hot-mounted `assimilis_design_*` tools.
- **World Canvas:** `GET /api/world/canvas` verified with both `harness-carmic-v2` (labeled **Carmic V3**, `http://127.0.0.1:4310`) and `harness-assimilis-design` (`http://127.0.0.1:4180`).
- **Desktop Launchers:** `Assimilis V4.lnk` (`start.bat`), `Assimilis Companion.lnk` (`Assimilis Companion.vbs`), and `Carmic V3.lnk` (`Start Carmic V2.bat`).

## Fixes Landed From Bring-Up

1. **`cli.py` `--url` flag collision:** Top-level `--url` / `--token` now bind to `dest="_server_url"` / `dest="_server_token"` so subcommands carrying their own `--url` argument (such as `forge-register-harness --url http://127.0.0.1:4310`) no longer overwrite the Assimilis server target URL.
2. **`core/forge.py` default Carmic URL:** Updated `DEFAULT_HARNESS_SLOTS["carmic-v2"]["url"]` from `http://127.0.0.1:4173` to `http://127.0.0.1:4310` to match Carmic V3 Studio's default port.
