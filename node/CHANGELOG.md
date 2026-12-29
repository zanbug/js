# Changelog — @zanbug/node

## 2.0.2 — 2026-12-29

- Security: auto-update accepts only a plain `X.Y.Z` version and validates every package-manager argument before spawning (no shell injection on Windows).

## 2.0.0 — 2026-10-07

- `2.0.0` — paket `@zanbug/*` adına keçdi; env `ZANBUG_*`; köhnə env adları fallback kimi oxunur (Node), `window.Zanbug`, `X-Zanbug-Key`, `npx zanbug`, standalone `zanbug.global.js`.
