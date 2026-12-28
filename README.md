# omp-aimlapi

An [omp](https://github.com/can1357/oh-my-pi) extension that adds **API-key `/login`** support for [AIML API](https://aimlapi.com/) and **automatic live model discovery**.

## Features

- `/login` → **AIML API**: opens https://aimlapi.com/app/keys/, accepts a masked API key, stores it under the built-in `aimlapi` provider, and refreshes the model list.
- Validates the key with a 1-token `deepseek/deepseek-chat` probe; only HTTP 401 rejects the key (model/billing/network issues do not block saving).
- Fetches `GET https://api.aimlapi.com/v1/models` and keeps only `openai/chat-completions` entries (no image/video/audio/embedding SKUs).
- Reads display names, context window, and max output from the live `info` metadata (`info.name`, `info.contextLength`, `info.outputMax`).
- Leaves cost, input modalities, and reasoning metadata to omp's bundled model references / provider policy.
- Does not fetch or cache a roster until an API key is available.

## Requirements

- omp `19.8.15` (tested)

## Installation

Copy the extension into your omp extensions directory:

```bash
mkdir -p ~/.omp/agent/extensions
cp AIML-models.ts ~/.omp/agent/extensions/AIML-models.ts
```

Or load it for a single run:

```bash
omp --extension /path/to/AIML-models.ts
```

## Usage

1. Start omp and run `/login`.
2. Select **AIML API**.
3. Paste your API key from https://aimlapi.com/app/keys/.
4. The extension validates the key, stores it under `aimlapi`, and discovers the live chat model list.

Terminal login also works:

```bash
omp login aimlapi-login
```

Select models as usual, for example:

```text
aimlapi/deepseek/deepseek-chat
```

To log out:

```text
/logout aimlapi-login
```

## How it works

- **Login**: omp's built-in `aimlapi` provider definition shadows custom OAuth providers with the same id during login (in omp 19.8.15), so the extension registers a separate login id, `aimlapi-login`, with `storeCredentialsAs: "aimlapi"`. The stored API key then authenticates the built-in `aimlapi` provider.
- **Discovery**: registering `fetchDynamicModels` for `aimlapi` creates a runtime model manager, which makes omp skip its bundled `aimlapi` discovery source. The extension maps the live `/v1/models` payload directly, preserving chat-only filtering and live limits.

## Disclaimer

Not affiliated with AIML API or omp. Use at your own risk.

## License

MIT
