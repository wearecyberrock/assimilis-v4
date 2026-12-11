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
