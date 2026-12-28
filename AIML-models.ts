/**
 * AIML API (/login support + automatic model discovery)
 *
 * omp ships an `aimlapi` provider (OpenAI-compatible, https://api.aimlapi.com/v1), but
 * its built-in discovery drops the live catalog's `info` metadata (display name,
 * context length, output length) and keeps non-chat SKUs. This extension:
 *
 * 1. Adds the missing `/login` flow that stores an AIML API key under `aimlapi`.
 * 2. Replaces model discovery for `aimlapi` with a mapper over GET /v1/models that
 *    keeps only `openai/chat-completions` models and reads their `info` metadata.
 *
 * Usage:
 *   omp -> /login -> "AIML API" -> paste a key from https://aimlapi.com/app/keys/
 *   omp login aimlapi-login
 *
 * `/login aimlapi` can't register an extension OAuth flow in this omp version: the
 * built-in `aimlapi` provider definition shadows custom OAuth providers during login.
 * The login id stays separate and stores the key under `aimlapi` via
 * `storeCredentialsAs`, the same mechanism built-in login aliases use.
 */
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

const PROVIDER_ID = "aimlapi";
const LOGIN_ID = "aimlapi-login";
const BASE_URL = "https://api.aimlapi.com/v1";
const KEYS_URL = "https://aimlapi.com/app/keys/";
// Cheap text model used for a 1-token auth probe; only a 401 proves the key bad.
const VALIDATION_MODEL = "deepseek/deepseek-chat";
const VALIDATION_TIMEOUT_MS = 15_000;
const MODELS_TIMEOUT_MS = 12_000;

type ProviderConfig = Parameters<ExtensionAPI["registerProvider"]>[1];
type ModelConfig = NonNullable<ProviderConfig["models"]>[number];
type LoginConfig = NonNullable<ProviderConfig["oauth"]> & {
	/** Store the resulting credential under another provider id (`aimlapi`). */
	storeCredentialsAs: string;
};

type AimlModelEntry = {
	id?: unknown;
	name?: unknown;
	type?: unknown;
	info?: {
		name?: unknown;
		contextLength?: unknown;
		outputMax?: unknown;
	};
};

function positiveInteger(value: unknown): number | undefined {
	const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
	return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : undefined;
}

async function validateApiKey(key: string, signal: AbortSignal | undefined, fetchImpl: typeof fetch): Promise<void> {
	const timeout = AbortSignal.timeout(VALIDATION_TIMEOUT_MS);
	const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
	let response: Response;
	try {
		response = await fetchImpl(`${BASE_URL}/chat/completions`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${key}`,
			},
			body: JSON.stringify({
				model: VALIDATION_MODEL,
				messages: [{ role: "user", content: "ping" }],
				max_tokens: 1,
				temperature: 0,
			}),
			signal: combined,
		});
	} catch (error) {
		if (signal?.aborted) throw error;
		// Network or endpoint hiccup is not proof of a bad key; save it and let discovery/inference report.
		return;
	}
	if (response.status === 401) {
		throw new Error(`AIML API rejected the key (HTTP 401). Create or copy a key at ${KEYS_URL}`);
	}
	// 200 succeeds without spending beyond one token; other statuses (model/plan/billing errors) must not block.
}

/**
 * Fetch the live chat model roster. Only `openai/chat-completions` entries are
 * kept: the same response also lists image/video/audio/embedding SKUs and
 * Anthropic/Batch endpoint variants.
 *
 * Fields left unset (input, cost, reasoning) are filled by omp from its bundled
 * model reference or provider defaults, so the live metadata refines the catalog
 * instead of discarding it.
 */
async function fetchAimlModels(apiKey: string | undefined): Promise<ModelConfig[]> {
	// Match the built-in provider's credential gate: don't fetch/cache a roster
	// until a stored login or AIMLAPI_API_KEY authenticates the provider.
	if (!apiKey) return [];
	const headers: Record<string, string> = {
		Accept: "application/json",
		Authorization: `Bearer ${apiKey}`,
	};
	const response = await fetch(`${BASE_URL}/models`, {
		headers,
		signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
	});
	if (!response.ok) {
		throw new Error(`AIML API model list request failed (HTTP ${response.status})`);
	}
	const payload = (await response.json()) as { data?: unknown };
	if (!payload || !Array.isArray(payload.data)) {
		throw new Error("AIML API model list returned an unexpected payload");
	}
	const models = new Map<string, ModelConfig>();
	for (const raw of payload.data as AimlModelEntry[]) {
		if (!raw || typeof raw !== "object" || raw.type !== "openai/chat-completions") continue;
		const id = typeof raw.id === "string" ? raw.id.trim() : "";
		if (!id) continue;
		const info = raw.info && typeof raw.info === "object" ? raw.info : {};
		const name =
			(typeof info.name === "string" && info.name.trim()) ||
			(typeof raw.name === "string" && raw.name.trim()) ||
			id;
		const contextWindow = positiveInteger(info.contextLength);
		const maxTokens = positiveInteger(info.outputMax);
		// The host's CustomModelDefinition builder fills omitted input/cost/reasoning
		// from the bundled reference or defaults (useDefaults: true).
		const row = {
			id,
			name,
			...(contextWindow !== undefined ? { contextWindow } : {}),
			...(maxTokens !== undefined ? { maxTokens } : {}),
		};
		models.set(id, row as ModelConfig);
	}
	return [...models.values()].sort((left, right) => left.id.localeCompare(right.id));
}

export default function aimlApiLogin(pi: ExtensionAPI) {
	// Overriding discovery registers a runtime model manager for `aimlapi`, which
	// makes the host skip its bundled aimlapi discovery source.
	pi.registerProvider(PROVIDER_ID, {
		baseUrl: BASE_URL,
		api: "openai-completions",
		fetchDynamicModels: fetchAimlModels,
	});

	const oauth: LoginConfig = {
		name: "AIML API",
		storeCredentialsAs: PROVIDER_ID,
		async login(callbacks) {
			callbacks.onAuth?.({
				url: KEYS_URL,
				instructions: "Create or copy an API key in the Keys tab, then paste it here.",
			});
			const answer = await callbacks.onPrompt({
				message: "Paste your AIML API key",
				placeholder: "API key",
				secret: true,
			});
			if (callbacks.signal?.aborted) throw new Error("Login cancelled");
			const key = answer.trim().replace(/^bearer\b\s*/i, "").trim();
			if (!key) throw new Error("AIML API key cannot be empty");
			callbacks.onProgress?.("Validating AIML API key...");
			await validateApiKey(key, callbacks.signal, callbacks.fetch ?? fetch);
			return key;
		},
	};
	pi.registerProvider(LOGIN_ID, { oauth });
}
