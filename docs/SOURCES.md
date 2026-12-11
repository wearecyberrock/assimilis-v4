# Where things came from

Donor: `wearecyberrock/Elevedenbot@assimilis-3` (commit `ceefc82e`), read-only. Ideas and wire formats were taken on purpose;
no donor file is copied wholesale.

| V4 file | Derived from |
|---|---|
| `core/brain_pool/adapters/oauth_codex.py` | Codex client id/token URL from donor `server/api/oauth.py`; Responses request shape from pinned Hermes `agent/transports/codex.py`, `agent/codex_headers.py` |
| `core/brain_pool/adapters/oauth_claude.py` | Hermes `agent/anthropic_credentials.py` (client id, token URLs) and `agent/anthropic_adapter.py` (OAuth betas) |
| `core/brain_pool/adapters/oauth_antigravity.py` | donor `server/api/antigravity_stream.py` (agy flags, stream-json events) |
| `core/brain_pool/pool.py` strategies | donor `server/api/oauth_pool.py` (`round_robin`, `least_used`, `fill_first`, account-qualified refs) |

Hermes is pinned as a submodule at `vendor/hermes-agent` (upstream `NousResearch/hermes-agent`).

## Core particle engine (copied verbatim, 2026-12-11)

| V4 file | Copied from (Elevedenbot `assimilis-3` @ ceefc82e) | Change |
|---|---|---|
| `ui/core/assimilis-holo-engine.js` | `server/static/assimilis-holo-engine.js` | none (byte-identical) |
| `ui/core/assimilis-holo-webgl.js` | `server/static/assimilis-holo-webgl.js` | none (byte-identical) |

The Core's 1,200-particle swarm comes from this engine; without it `assimilis-core.js` draws only the rings.

## CLI workers (adapted, 2026-12-11)

| V4 file | Copied from (Elevedenbot `assimilis-3` @ ceefc82e) | Change |
|---|---|---|
| `core/workers/base.py` | `server/api/cli_engines.py` (`find_bin`), `server/api/cli_installer.py` (sign-in checks), `server/api/agent_runtimes.py` (`_run_cli`, `AgentUnavailable`, `USAGE_LIMIT_RE`) | one killable `Proc` per run, so a job's Stop/budget ends the CLI |
| `core/workers/claude_code.py` | `agent_runtimes.run_claude_code` | hub/vault MCP replaced by an optional `mcp_servers` argument |
| `core/workers/codex.py` | `agent_runtimes.run_codex`, `local_model` | pooled-OAuth fallback dropped (the job falls back to Hermes on the Brain Pool) |
| `core/workers/antigravity.py` | `agent_runtimes.run_antigravity` | tool steps go to the job's run tree and loop guard |

## PC Hands (adapted, 2026-12-11)

| V4 file | Copied from (Elevedenbot `assimilis-3` @ ceefc82e) | Change |
|---|---|---|
| `core/hands/cdp.py` | `scripts/assimilis_pc.py`: `find_browser`, `_CDPWebSocket` (verbatim, renamed `CDPWebSocket`), `_cdp_get_json`, `_close_browser`, `ensure_browser`, `_eval_js`, `_wait_ready` | profile in `data/pc/`, headless by default, upgrades headless to visible when requested |
| `core/hands/win_launch.py` | `scripts/assimilis_pc.py`: `_EXPLORER_LAUNCH_PS`, `_win32_explorer_launch`, `_spawn_detached_browser` | out-of-process `explorer.exe` COM (`IShellWindows` -> `IShellDispatch2.ShellExecute`) + `CREATE_BREAKAWAY_FROM_JOB \| CREATE_NEW_PROCESS_GROUP` fallback so visible Chrome survives CLI worker Job Object teardown |
| `core/hands/browser.py` | link extraction from `_extract_links` | new: one locked session, fractional clicks for the canvas card, `text` for cheap agent reading |

## HES and the Assimilis Link (adapted, 2026-12-11)

| V4 file | Copied from (Elevedenbot `assimilis-3` @ ceefc82e) | Change |
|---|---|---|
| `core/hes/devices.py` | `organelle/hes/store.py` `pair_device`, `authenticate_device_token`, `revoke_device` | JSON store instead of SQLite; every device has an `owner` |
| `server/routers/hes.py` | `server/api/assimilis_link.py` (paths, pairing code, lend policy, error wording, 4-turn limit) | turns run on the Brain Pool router as the device owner (not a Hermes turn): cheaper, and private accounts stay private |

## Voice (adapted, 2026-12-11)

| V4 file | Copied from (Elevedenbot `assimilis-3` @ ceefc82e) | Change |
|---|---|---|
| `ui/core/assimilis-jarvis.js` | `server/static/assimilis-jarvis.js` | none (byte-identical): the speech engine, sentence streaming, personas |
| `ui/core/core-voice.js` | `server/static/assimilis-notes.js`: `justTalkState`, `toggleHandsFreeLoop`, `justTalkWaitAndRearm`, `startWebSpeechCapture`, `jarvisVoiceCfg`, the Core's Voice / Persona / Just Talk / Loop pills | one small module; speaks while the answer streams; server speech (faster-whisper) as the fallback recogniser |
| `core/voice/tts.py` | `server/api/world_voice.py` (personas, Fish voice ids, `fish_key`, `fish_speak` and its model chain, `eleven_speak`), `routes.py` `_world_voice_speak` (Edge) | disk cache (a phrase said twice is synthesised once); Edge runs with a hard time limit through the HTTPS proxy |
| `core/voice/stt.py` | `server/api/transcribe.py` | optional faster-whisper (`./start.sh --voice`) |
| `server/routers/voice.py` | the `/api/world/voice`, `/api/tts` and `/api/transcribe` handlers | the same request and response fields, so the copied engine works unchanged |

Speech out tries Fish Audio when its key is set (`POST /api/voice/keys`, saved 0600 under `data/voice/`), then the free Edge voices, then the browser's own voice. Loop is the natural back-and-forth: after each answer has been spoken the mic opens again; speaking over Assimilis stops it.

## Roamies Floating Desktop Sidekick (imported, 2026-12-11)

| V4 file | Source | Change |
|---|---|---|
| `ui/companion/roamies/*.js`, `LICENSE`, `THIRD_PARTY_NOTICES.md` | `wearecyberrock/Roamies` (`showcase/roamies/`, GNU AGPL v3 license kept alongside) | verbatim import of the full Roamies browser runtime |
| `ui/companion/fonts/*` | `wearecyberrock/Roamies` (`showcase/onboarding/fonts/`) | Martian Mono and Doto fonts + OFL licenses |
| `ui/companion/companion.html` | adapted from `Elevedenbot@assimilis-3` `server/static/companion.html` + `Roamies` `desktop.html` | `?float=1` compact Always-on-Top mode, live mouse-follow drive, glowing ink draw layer, shared Assimilis Voice (`roamie` persona), shared Vault memory, SSE `/api/companion/events` |
| `scripts/launch_companion.ps1`, `Assimilis Companion.vbs` | `Elevedenbot@assimilis-3` | updated health check to V4 `/health` and launcher to `start.ps1` |
| `core/companion.py`, `server/routers/companion.py`, `roles/companion/` | new for V4 | first-class `companion` role sharing Vault memory, Brain Pool, Voice, MCP delegation (`companion_delegate`, `companion_act`, `companion_float`), and OpenAI-compatible Companion Door (`/api/companion/v1/*`) |

