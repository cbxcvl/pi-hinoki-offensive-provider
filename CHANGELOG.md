# Changelog

## 0.1.0

- Publishable package: gallery manifest (`pi-package` keyword, `pi.extensions`, `pi.image`), MIT
  license, CI workflow, and a deterministic preview image generator.
- `Release` workflow: a `v*` tag publishes to npm with provenance when `NPM_TOKEN` is configured.

- Register the `hinoki` provider on `https://inference.hinoki.security/v1` over
  `openai-completions`.
- `/login` API-key flow with catalog validation, plus `HINOKI_API_KEY` support.
- Live catalog discovery from `GET /v1/models`, including context window and per-million-token
  pricing; offline baseline for the first run.
- `/hinoki-usage` (credits, request and token quotas) and `/hinoki-refresh`.
- Tests for catalog mapping, pricing, key hygiene, usage parsing, and HTTP failure paths.
- Optional live integration test (`npm run test:live`) with free, completion, and full-agent tiers.
- Oh My Pi support: the extension detects the host contract and falls back to legacy provider
  registration with a load-time catalog read, plus `/login` support through the legacy OAuth hook.
- Host compatibility test (`npm run test:hosts`) that runs the real `pi` and `omp` binaries against
  a local mock endpoint.
