# Vendored web fonts

Self-hosted so the interface renders the same everywhere. The workspace is
owner-only and must not call out to a third-party font CDN, and this host's
fontconfig resolved `sans-serif` to a monospace face, which made every
server-rendered screenshot misrepresent the real UI.

Declared via `@font-face` in `../assimilis-chappa.css`.

| File | Family | Upstream | Licence |
| --- | --- | --- | --- |
| `inter-latin-wght-normal.woff2` | Inter (variable, 100–900) | `@fontsource-variable/inter@5.2.6` | SIL Open Font License 1.1 |
| `inter-latin-ext-wght-normal.woff2` | Inter (variable, 100–900) | `@fontsource-variable/inter@5.2.6` | SIL Open Font License 1.1 |
| `jetbrains-mono-latin-wght-normal.woff2` | JetBrains Mono (variable, 100–800) | `@fontsource-variable/jetbrains-mono@5.2.5` | SIL Open Font License 1.1 |

Inter © The Inter Project Authors. JetBrains Mono © The JetBrains Mono Project
Authors. The OFL permits redistribution and web embedding; neither family is
renamed here, so the reserved-name clause is not engaged.
