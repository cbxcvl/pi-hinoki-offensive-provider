/**
 * Provider registration for both pi hosts.
 *
 * pi exposes the native `createProvider` API: proper API-key login, a persisted
 * catalog, and pi-ai's own refresh contract. Oh My Pi (omp) ships an older
 * extension host where `@earendil-works/pi-ai/compat` resolves but
 * `createProvider`/`openAICompletionsApi` are absent, `refreshModels` is never
 * called, and models are listed without availability filtering.
 *
 * So: use the native contract when the host provides it, and otherwise fall
 * back to the legacy `registerProvider(name, config)` form, discovering the
 * catalog once at load time so the model list is still live.
 */

import * as piAi from "@earendil-works/pi-ai/compat";
import type { Credential, Provider } from "@earendil-works/pi-ai/compat";
import type {
	ExtensionAPI,
	ProviderConfig,
	ProviderModelConfig,
} from "@earendil-works/pi-coding-agent";
import { sanitizeApiKey, validateApiKey } from "./api-key.ts";
import {
	catalogToModels,
	fetchHinokiCatalog,
	staticModels,
	type HinokiModel,
	type ModelOptions,
} from "./catalog.ts";
import { API_KEY_ENV, PROVIDER_ID, PROVIDER_NAME } from "./constants.ts";

/** API keys do not expire; legacy OAuth credentials need an expiry anyway. */
const TEN_YEARS_MS = 10 * 365 * 24 * 60 * 60 * 1000;

/** The trimmed key from `HINOKI_API_KEY`, when present. */
export function envApiKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
	const raw = env[API_KEY_ENV];
	if (!raw) return undefined;
	const key = sanitizeApiKey(raw);
	return key.length > 0 ? key : undefined;
}

/** Whether this host implements pi-ai's native provider contract. */
export function hostSupportsNativeProvider(): boolean {
	const module = piAi as unknown as Record<string, unknown>;
	return (
		typeof module.createProvider === "function" &&
		typeof module.openAICompletionsApi === "function"
	);
}

/** Message shown wherever a key is required but missing. */
export const MISSING_KEY_MESSAGE = `No Hinoki API key. Run /login and pick Hinoki Security, or set ${API_KEY_ENV}.`;

/** Key for a native refresh: stored credential first, then the environment. */
function refreshApiKey(credential: Credential | undefined): string | undefined {
	const storedKey = credential?.type === "api_key" ? credential.key : undefined;
	const stored = storedKey ? sanitizeApiKey(storedKey) : "";
	return stored || envApiKey();
}

/** Prompt for a key, validate it, and accept it when Hinoki does not reject it. */
async function promptForApiKey(
	baseUrl: string,
	onPrompt: (prompt: {
		message: string;
		placeholder?: string;
	}) => Promise<string>,
	notify: (message: string) => void,
	signal?: AbortSignal,
): Promise<string> {
	const answer = await onPrompt({
		message: "Hinoki API key (hnk_...). Create or revoke keys on the Hinoki API keys page.",
		placeholder: "hnk_...",
	});
	const key = sanitizeApiKey(answer);
	if (!key) throw new Error("No API key entered.");

	const check = await validateApiKey({ apiKey: key, baseUrl, signal });
	if (check.ok) return key;
	if (check.status === 401 || check.status === 403) {
		throw new Error("Hinoki rejected that API key. Create a new key and try again.");
	}
	notify(`Saved without verification: ${check.error}`);
	return key;
}

/** Map a catalog model onto the legacy provider model shape. */
export function toProviderModelConfig(model: HinokiModel): ProviderModelConfig {
	return {
		id: model.id,
		name: model.name,
		reasoning: model.reasoning,
		input: model.input,
		cost: model.cost,
		contextWindow: model.contextWindow,
		maxTokens: model.maxTokens,
		compat: model.compat,
	};
}

/** Native registration: pi owns auth storage, refresh, and persistence. */
function registerNative(pi: ExtensionAPI, baseUrl: string, options: () => ModelOptions): void {
	const native = piAi as unknown as {
		createProvider: (input: Record<string, unknown>) => Provider<"openai-completions">;
		openAICompletionsApi: () => Record<string, unknown>;
	};

	const provider = native.createProvider({
		id: PROVIDER_ID,
		name: PROVIDER_NAME,
		baseUrl,
		auth: {
			apiKey: {
				name: "Hinoki API key",
				async login(interaction: {
					prompt: (prompt: { type: "secret"; message: string; placeholder?: string }) => Promise<string>;
					notify: (event: { type: "info"; message: string }) => void;
					signal?: AbortSignal;
				}) {
					const key = await promptForApiKey(
						baseUrl,
						(prompt) => interaction.prompt({ type: "secret", ...prompt }),
						(message) => interaction.notify({ type: "info", message }),
						interaction.signal,
					);
					return { type: "api_key" as const, key };
				},
				async resolve({
					ctx,
					credential,
				}: {
					ctx: { env: (name: string) => Promise<string | undefined> };
					credential?: { type: string; key?: string };
				}) {
					const stored = credential?.type === "api_key" && credential.key
						? sanitizeApiKey(credential.key)
						: "";
					if (stored) return { auth: { apiKey: stored }, source: "Hinoki login" };
					const fromEnv = await ctx.env(API_KEY_ENV);
					const key = fromEnv ? sanitizeApiKey(fromEnv) : "";
					return key ? { auth: { apiKey: key }, source: API_KEY_ENV } : undefined;
				},
			},
		},
		models: staticModels(options()),
		fetchModels: async (context: {
			credential?: Credential;
			signal: AbortSignal;
		}) => {
			const apiKey = refreshApiKey(context.credential);
			if (!apiKey) throw new Error(MISSING_KEY_MESSAGE);

			const result = await fetchHinokiCatalog({ apiKey, baseUrl, signal: context.signal });
			if (!result.ok) throw new Error(result.error);

			const models = catalogToModels(result.entries, options());
			if (models.length === 0) throw new Error("Hinoki returned no usable models.");
			return models;
		},
		api: { "openai-completions": native.openAICompletionsApi() },
	});

	pi.registerProvider(provider);
}

/**
 * Legacy registration for hosts without the native contract. There is no
 * provider refresh hook, so the catalog is read once while the extension
 * loads; without a key the offline baseline is used.
 */
async function registerLegacy(
	pi: ExtensionAPI,
	baseUrl: string,
	options: () => ModelOptions,
	apiKeyOverride?: string,
): Promise<void> {
	let models = staticModels(options());

	const apiKey = apiKeyOverride ?? envApiKey();
	if (apiKey) {
		const catalog = await fetchHinokiCatalog({ apiKey, baseUrl });
		if (catalog.ok) {
			const discovered = catalogToModels(catalog.entries, options());
			if (discovered.length > 0) models = discovered;
		}
	}

	const config: ProviderConfig = {
		name: PROVIDER_NAME,
		baseUrl,
		api: "openai-completions",
		// A literal key works on every host; "$VAR" interpolation is pi-only.
		...(apiKey ? { apiKey } : {}),
		models: models.map(toProviderModelConfig),
		oauth: {
			name: PROVIDER_NAME,
			isSubscription: false,
			async login(callbacks: {
				onPrompt: (prompt: { message: string; placeholder?: string }) => Promise<string>;
				onProgress?: (message: string) => void;
				signal?: AbortSignal;
			}) {
				const key = await promptForApiKey(
					baseUrl,
					callbacks.onPrompt,
					(message) => callbacks.onProgress?.(message),
					callbacks.signal,
				);
				return { refresh: key, access: key, expires: Date.now() + TEN_YEARS_MS };
			},
			async refreshToken(credentials: {
				refresh: string;
				access: string;
				expires: number;
			}) {
				// API keys do not expire, so a refresh just renews the window.
				return { ...credentials, expires: Date.now() + TEN_YEARS_MS };
			},
			getApiKey(credentials: { access: string }) {
				return credentials.access;
			},
		},
	};

	pi.registerProvider(PROVIDER_ID, config);
}

/** Register the provider using whatever contract this host implements. */
export function registerHinokiProvider(
	pi: ExtensionAPI,
	baseUrl: string,
	options: () => ModelOptions,
	apiKeyOverride?: string,
): void | Promise<void> {
	if (hostSupportsNativeProvider()) {
		registerNative(pi, baseUrl, options);
		return;
	}
	return registerLegacy(pi, baseUrl, options, apiKeyOverride);
}
