/**
 * Hinoki Security provider for pi.
 *
 * Registers the `hinoki` provider on Hinoki's OpenAI-compatible inference API
 * (https://inference.hinoki.security/v1), discovers the live model catalog, and
 * adds account-usage commands.
 *
 * The endpoint speaks OpenAI Chat Completions, so streaming is delegated to
 * pi-ai's built-in implementation; this extension only owns authentication,
 * model metadata, and catalog refresh.
 */

import {
	createProvider,
	openAICompletionsApi,
	type Credential,
	type Provider,
} from "@earendil-works/pi-ai/compat";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { sanitizeApiKey, validateApiKey } from "./src/api-key.ts";
import {
	catalogToModels,
	fetchHinokiCatalog,
	modelOptionsFromEnv,
	resolveBaseUrl,
	staticModels,
} from "./src/catalog.ts";
import { API_KEY_ENV, PROVIDER_ID, PROVIDER_NAME } from "./src/constants.ts";
import { formatUsage } from "./src/format.ts";
import { fetchHinokiUsage } from "./src/usage.ts";

/** Resolve the key for a catalog refresh: stored credential, then environment. */
function refreshApiKey(credential: Credential | undefined): string | undefined {
	const storedKey = credential?.type === "api_key" ? credential.key : undefined;
	const stored = storedKey ? sanitizeApiKey(storedKey) : "";
	if (stored) return stored;
	const fromEnv = process.env[API_KEY_ENV];
	return fromEnv ? sanitizeApiKey(fromEnv) : undefined;
}

/** Message shown wherever a key is required but missing. */
const MISSING_KEY_MESSAGE = `No Hinoki API key. Run /login and pick Hinoki Security, or set ${API_KEY_ENV}.`;

export default function hinokiProvider(pi: ExtensionAPI): void {
	const baseUrl = resolveBaseUrl();
	// Re-read on every refresh so environment edits apply without a restart.
	const options = () => modelOptionsFromEnv(baseUrl);

	const provider: Provider<"openai-completions"> = createProvider({
		id: PROVIDER_ID,
		name: PROVIDER_NAME,
		baseUrl,
		auth: {
			apiKey: {
				name: "Hinoki API key",
				async login(interaction) {
					const answer = await interaction.prompt({
						type: "secret",
						message: "Hinoki API key (hnk_...). Create or revoke keys on the Hinoki API keys page.",
						placeholder: "hnk_...",
					});
					const key = sanitizeApiKey(answer);
					if (!key) throw new Error("No API key entered.");

					const check = await validateApiKey({ apiKey: key, baseUrl, signal: interaction.signal });
					if (check.ok) return { type: "api_key", key };
					if (check.status === 401 || check.status === 403) {
						throw new Error("Hinoki rejected that API key. Create a new key and try again.");
					}
					interaction.notify({
						type: "info",
						message: `Saved without verification: ${check.error}`,
					});
					return { type: "api_key", key };
				},
				async resolve({ ctx, credential }) {
					const stored = credential?.key ? sanitizeApiKey(credential.key) : "";
					if (stored) return { auth: { apiKey: stored }, source: "Hinoki login" };
					const fromEnv = await ctx.env(API_KEY_ENV);
					const key = fromEnv ? sanitizeApiKey(fromEnv) : "";
					return key ? { auth: { apiKey: key }, source: API_KEY_ENV } : undefined;
				},
			},
		},
		// Offline baseline: the current model with its published pricing.
		models: staticModels(options()),
		// Live `/v1/models` overlay. Failures keep the baseline model usable.
		fetchModels: async (context) => {
			const apiKey = refreshApiKey(context.credential);
			if (!apiKey) throw new Error(MISSING_KEY_MESSAGE);

			const result = await fetchHinokiCatalog({ apiKey, baseUrl, signal: context.signal });
			if (!result.ok) throw new Error(result.error);

			const models = catalogToModels(result.entries, options());
			if (models.length === 0) throw new Error("Hinoki returned no usable models.");
			return models;
		},
		api: { "openai-completions": openAICompletionsApi() },
	});

	pi.registerProvider(provider);

	pi.registerCommand("hinoki-usage", {
		description: "Show Hinoki credits, request quota and token quota",
		handler: async (_args: string, ctx: ExtensionCommandContext) => {
			await ctx.waitForIdle();
			const apiKey = await ctx.modelRegistry.getApiKeyForProvider(PROVIDER_ID);
			if (!apiKey) {
				ctx.ui.notify(MISSING_KEY_MESSAGE, "warning");
				return;
			}
			const result = await fetchHinokiUsage({ apiKey, baseUrl, signal: ctx.signal });
			if (!result.ok) {
				ctx.ui.notify(result.error, "error");
				return;
			}
			ctx.ui.notify(formatUsage(result.usage), "info");
		},
	});

	pi.registerCommand("hinoki-refresh", {
		description: "Refetch the Hinoki model catalog",
		handler: async (_args: string, ctx: ExtensionCommandContext) => {
			await ctx.waitForIdle();
			const result = await ctx.modelRegistry.refresh({
				providers: [PROVIDER_ID],
				force: true,
				signal: ctx.signal,
			});
			const error = result.errors.get(PROVIDER_ID);
			if (error) {
				ctx.ui.notify(`Hinoki catalog refresh failed: ${error.message}`, "error");
				return;
			}
			const models = ctx.modelRegistry.getModelsOfType("chat", PROVIDER_ID);
			const ids = models.map((model) => model.id).join(", ");
			ctx.ui.notify(
				`Hinoki catalog refreshed: ${models.length} model${models.length === 1 ? "" : "s"}${ids ? ` (${ids})` : ""}.`,
				"info",
			);
		},
	});
}
