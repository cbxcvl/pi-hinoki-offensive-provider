# pi-hinoki-offensive-provider

A custom provider for [pi](https://github.com/earendil-works/pi) and
[Oh My Pi](https://github.com/can1357/oh-my-pi) that connects to the
[Hinoki Security](https://hinoki.security) inference API
(`https://inference.hinoki.security/v1`).

[![CI](https://github.com/cbxcvl/pi-hinoki-offensive-provider/actions/workflows/ci.yml/badge.svg)](https://github.com/cbxcvl/pi-hinoki-offensive-provider/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/pi-hinoki-offensive-provider.svg)](https://www.npmjs.com/package/pi-hinoki-offensive-provider)
[![license](https://img.shields.io/npm/l/pi-hinoki-offensive-provider.svg)](LICENSE)

![Hinoki Security provider for pi and Oh My Pi](docs/preview.png)

**npm:** [pi-hinoki-offensive-provider](https://www.npmjs.com/package/pi-hinoki-offensive-provider) ·
**gallery:** [pi.dev/packages/pi-hinoki-offensive-provider](https://pi.dev/packages/pi-hinoki-offensive-provider) ·
**source:** [github.com/cbxcvl/pi-hinoki-offensive-provider](https://github.com/cbxcvl/pi-hinoki-offensive-provider)

> **Disclaimer:** unofficial, community-maintained integration. It is not affiliated with,
> endorsed by, or supported by Hinoki Security. You need your own Hinoki account and API key;
> Hinoki's terms, availability, and pricing apply.

## What it adds over `models.json`

The endpoint speaks OpenAI Chat Completions, so a static `models.json` entry already works.
This package adds what a static config cannot:

- **`/login` support** — pick **Hinoki Security** in `/login` and paste a key once; pi stores it in
  its own credential store.
- **Live model discovery** — the catalog is fetched from `GET /v1/models` and refreshed, so new
  models and context windows appear without editing config.
- **Catalog pricing** — per-million-token costs (input, cached input, output) are applied to pi's
  cost accounting, so `/cost` reflects Hinoki's real rates.
- **`/hinoki-usage`** — credits balance, request quota, and per-model token quota.
- **`/hinoki-refresh`** — refetch the catalog on demand.

## Install

```sh
pi install npm:pi-hinoki-offensive-provider                 # pi
omp plugin install npm:pi-hinoki-offensive-provider        # Oh My Pi
```

From a checkout, or for one invocation without installing:

```sh
pi install /path/to/pi-hinoki-offensive-provider
pi -e /path/to/pi-hinoki-offensive-provider

omp plugin install /path/to/pi-hinoki-offensive-provider
omp -e /path/to/pi-hinoki-offensive-provider --model hinoki/hinoki-offensive
```

The package is listed on [pi.dev/packages](https://pi.dev/packages) because it publishes the
`pi-package` keyword and a `pi` manifest; see [Packaging](#packaging).

Then authenticate and pick a model:

```txt
/login      # choose "Hinoki Security", paste your hnk_... key
/model      # choose "Hinoki Offensive One"
```

## Authentication

Two options, checked in this order:

1. **`/login`** — pick **Hinoki Security** and paste the key. pi stores it in its credential store
   (on Oh My Pi, in OMP's own store); the extension only ever supplies the prompt and the key.
2. **Environment variable** — `HINOKI_API_KEY`.

```sh
export HINOKI_API_KEY="hnk_..."
```

Set the variable *before* starting the host. Oh My Pi does not resolve `$VAR` placeholder provider
config, so the extension reads `process.env.HINOKI_API_KEY` itself while loading and uses the value
as the provider key.

The key is only ever sent as `Authorization: Bearer <key>` to the Hinoki endpoint. It is never
logged, printed, or written by this extension.

## Host differences

The extension detects which extension contract it is running on and adapts. Measured against pi
1.0.2 and omp 19.5.1:

| Capability | pi | Oh My Pi |
| --- | --- | --- |
| `createProvider` / `openAICompletionsApi` (pi-ai native) | yes | absent from the module |
| `registerProvider(name, config)` (legacy) | yes | yes |
| Provider `refreshModels` hook | yes | never called |
| Catalog persistence | yes | no |
| Model list filtered by credentials | yes | no (auth fails at request time) |
| Async extension factory | awaited | awaited |

On pi the extension registers a native provider: proper API-key login, live refresh through
`/v1/models`, and a persisted catalog. On Oh My Pi it uses the legacy registration, reads the
catalog once while loading (so the model list is still live), and `/hinoki-refresh` re-registers
with a fresh catalog. Commands work in interactive sessions on both hosts.

## Commands

| Command | What it does |
| --- | --- |
| `/hinoki-usage` | Credits, request quota, per-model token quota |
| `/hinoki-refresh` | Refetch `GET /v1/models` now (re-registers on Oh My Pi) |

Verify a key without spending tokens:

```sh
HINOKI_API_KEY=hnk_... npm run check-key
```

`check-key` only calls `GET /v1/models` and `GET /v1/usage`.

## Configuration

All optional, read per request/refresh:

| Variable | Default | Purpose |
| --- | --- | --- |
| `HINOKI_API_KEY` | — | API key when `/login` is not used |
| `HINOKI_BASE_URL` | `https://inference.hinoki.security/v1` | Alternate endpoint, proxy, or mock server |
| `HINOKI_MAX_OUTPUT_TOKENS` | `32768` | Output limit when the catalog does not declare one |
| `HINOKI_REASONING` | off | Set to `1`/`true` to expose pi thinking levels for models that accept reasoning controls |

Model metadata comes from `GET /v1/models`:

- `id`, `display_name` → model id and label
- `context_window` → context window (default `1048576`)
- `max_output_tokens` / `max_completion_tokens` → output limit
- `pricing.*_per_million_tokens` → pi cost rates (`cacheWrite` uses the input rate)

A baseline `hinoki-offensive` entry is registered offline so the provider works before the first
successful refresh.

### Adjusting metadata further

`models.json` overrides sit above extension models, so anything the catalog cannot express can be
set per model:

```json
{
  "providers": {
    "hinoki": {
      "modelOverrides": {
        "hinoki-offensive": {
          "reasoning": true,
          "maxTokens": 65536,
          "promptCache": { "short": 300, "long": 3600 }
        }
      }
    }
  }
}
```

## Without this package

If all you want is static access, this alone is enough:

```json
{
  "providers": {
    "hinoki": {
      "baseUrl": "https://inference.hinoki.security/v1",
      "api": "openai-completions",
      "apiKey": "$HINOKI_API_KEY",
      "compat": { "supportsStore": false },
      "models": [
        {
          "id": "hinoki-offensive",
          "name": "Hinoki Offensive One",
          "input": ["text", "image"],
          "contextWindow": 1048576,
          "cost": { "input": 0.8, "output": 1.2, "cacheRead": 0.08, "cacheWrite": 0.8 },
          "maxTokens": 32768,
          "reasoning": false
        }
      ]
    }
  }
}
```

## How streaming works

Streaming, tool calls, image input, usage accounting, and cancellation are delegated to pi-ai's
built-in `openai-completions` implementation. This package only owns authentication, model
metadata, and catalog refresh — it does not reimplement the wire protocol.

`compat.supportsStore` is `false` because the endpoint does not implement OpenAI server-side
response storage.

## Development

```sh
npm install        # dev tooling only: TypeScript and @types/node
npm run typecheck  # needs the host packages for types
```

`typecheck` finds the host packages in a local pi installation. Without one, install them into a
scratch prefix and point `PI_HOST_MODULES` at it:

```sh
npm install --prefix /tmp/host-types --no-save --ignore-scripts \
  @earendil-works/pi-ai@1.0.2 @earendil-works/pi-coding-agent@1.0.2
PI_HOST_MODULES=/tmp/host-types/node_modules npm run typecheck
```

They stay out of `dependencies` on purpose: a physical copy in a local install can bypass the
host's extension module mapping.

## Tests

```sh
npm test
```

Offline and free: catalog mapping, pricing, key hygiene, usage parsing/formatting, and the failure
paths of every HTTP call. No network, no tokens.

### Host compatibility tests

```sh
npm run test:hosts
```

Spawns the real `pi` and `omp` binaries against a local mock OpenAI-compatible server
(`tests/mock-hinoki.ts`), with an isolated `HOME`. It asserts that each host loads the provider,
sends `Authorization: Bearer <key>`, passes `hinoki-offensive` as the model, and prints the mock
reply. No network, no credentials, no spend. A host whose binary is missing is skipped; set `PI_BIN`
or `OMP_BIN` to point elsewhere.

### Live tests

`tests/live.ts` hits the real endpoint. It is not matched by the `tests/*.test.ts` glob, so `npm test`
stays offline. Every tier requires `HINOKI_API_KEY`; without it all tiers report `skip`.

| Command | What it checks | Cost |
| --- | --- | --- |
| `npm run test:live` | Key accepted, `/v1/models` mapping, `/v1/usage` | free |
| `HINOKI_LIVE_COMPLETION=1 npm run test:live` | One raw completion with `max_tokens: 16` | ~US$ 0.0004 |
| `HINOKI_LIVE_AGENT=1 npm run test:live` | Full `pi` run: tool call, answer, usage, cost | ~US$ 0.01 |

The agent tier spawns `pi -ne -e . --no-session`, so only this extension loads (no other installed
packages, no session file) and the assertion covers what matters: a finished tool call, a final
assistant message, and reported usage. Set `PI_BIN` to test a binary that is not on `PATH`.

```sh
HINOKI_API_KEY=hnk_... HINOKI_LIVE_COMPLETION=1 HINOKI_LIVE_AGENT=1 npm run test:live
```

## Packaging

The Pi package gallery reads npm metadata, so `package.json` is the manifest — there is no separate
manifest file:

| Field | Purpose |
| --- | --- |
| `keywords: ["pi-package", ...]` | Makes the package eligible for the gallery |
| `pi.extensions` | Which files the host loads |
| `pi.image` | Gallery preview (absolute URL, served from this repo) |
| `description` | Gallery and npm listing text |

`docs/preview.png` is generated by `docs/make-preview.py` (Python + Pillow, deterministic):

```sh
python3 docs/make-preview.py
```

### Releasing

Two ways, both starting from a version bump:

```sh
npm version patch          # or minor / major: bumps package.json, commits, tags
git push --follow-tags
```

- **From CI** — the `Release` workflow publishes on any `v*` tag push (and can be run manually).
  It refuses to publish when the tag does not match `package.json`, publishes with npm provenance,
  and skips when the repository has no `NPM_TOKEN` secret:

  ```sh
  gh secret set NPM_TOKEN    # npm automation/granular token allowed to bypass 2FA
  ```

- **From your machine** — `npm login`, then:

  ```sh
  npm publish --access public
  ```

`prepublishOnly` runs the offline test suite, so a broken build cannot be published either way.

`npm pack --dry-run` shows exactly what ships: `index.ts`, `src/`, `scripts/`, README, CHANGELOG and
LICENSE. Tests and `docs/` stay out of the tarball.

## Uninstall

```sh
pi remove npm:pi-hinoki-offensive-provider
omp plugin uninstall pi-hinoki-offensive-provider
```

## License

MIT — see [LICENSE](LICENSE).
