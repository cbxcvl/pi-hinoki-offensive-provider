/**
 * Hinoki Security provider for pi.
 *
 * Registers the `hinoki` provider on Hinoki's OpenAI-compatible inference API
 * (https://inference.hinoki.security/v1), discovers the live model catalog, and
 * adds account-usage commands.
 *
 * The endpoint speaks OpenAI Chat Completions, so streaming is delegated to the
 * host's built-in implementation; this extension only owns authentication,
 * model metadata, and catalog refresh. See `src/register.ts` for the pi/omp
 * host differences.
 */

import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import {
	catalogToModels,
	fetchHinokiCatalog,
	modelOptionsFromEnv,
	resolveBaseUrl,
} from "./src/catalog.ts";
import { API_KEY_ENV, PROVIDER_ID } from "./src/constants.ts";
import { formatUsage } from "./src/format.ts";
import {
	envApiKey,
	hostSupportsNativeProvider,
	MISSING_KEY_MESSAGE,
	registerHinokiProvider,
} from "./src/register.ts";
import { fetchHinokiUsage } from "./src/usage.ts";

/** Notify through whichever UI surface this host provides. */
function notify(ctx: ExtensionCommandContext, message: string, type: "info" | "warning" | "error"): void {
	ctx.ui?.notify?.(message, type);
}

export default async function hinokiProvider(pi: ExtensionAPI): Promise<void> {
	const baseUrl = resolveBaseUrl();
	// Re-read on every refresh so environment edits apply without a restart.
	const options = () => modelOptionsFromEnv(baseUrl);

	await registerHinokiProvider(pi, baseUrl, options);

	pi.registerCommand("hinoki-usage", {
		description: "Show Hinoki credits, request quota and token quota",
		handler: async (_args: string, ctx: ExtensionCommandContext) => {
			await ctx.waitForIdle?.();
			const apiKey = await ctx.modelRegistry?.getApiKeyForProvider?.(PROVIDER_ID);
			if (!apiKey) {
				notify(ctx, MISSING_KEY_MESSAGE, "warning");
				return;
			}
			const result = await fetchHinokiUsage({ apiKey, baseUrl, signal: ctx.signal });
			if (!result.ok) {
				notify(ctx, result.error, "error");
				return;
			}
			notify(ctx, formatUsage(result.usage), "info");
		},
	});

	pi.registerCommand("hinoki-refresh", {
		description: "Refetch the Hinoki model catalog",
		handler: async (_args: string, ctx: ExtensionCommandContext) => {
			await ctx.waitForIdle?.();

			if (hostSupportsNativeProvider()) {
				const result = await ctx.modelRegistry.refresh({
					providers: [PROVIDER_ID],
					force: true,
					signal: ctx.signal,
				});
				const error = result.errors.get(PROVIDER_ID);
				if (error) {
					notify(ctx, `Hinoki catalog refresh failed: ${error.message}`, "error");
					return;
				}
				notify(ctx, describeModels(ctx), "info");
				return;
			}

			// Hosts without a provider refresh hook get a fresh registration instead.
			const apiKey = await ctx.modelRegistry?.getApiKeyForProvider?.(PROVIDER_ID);
			if (!apiKey) {
				notify(ctx, MISSING_KEY_MESSAGE, "warning");
				return;
			}
			const catalog = await fetchHinokiCatalog({ apiKey, baseUrl, signal: ctx.signal });
			if (!catalog.ok) {
				notify(ctx, catalog.error, "error");
				return;
			}
			const models = catalogToModels(catalog.entries, options());
			if (models.length === 0) {
				notify(ctx, "Hinoki returned no usable models.", "error");
				return;
			}
			await registerHinokiProvider(pi, baseUrl, options, apiKey);
			notify(ctx, `Hinoki catalog refreshed: ${models.length} model(s) (${models.map((m) => m.id).join(", ")}).`, "info");
		},
	});
}

/** Summarize the registered Hinoki models for a status message. */
function describeModels(ctx: ExtensionCommandContext): string {
	const models = ctx.modelRegistry.getModelsOfType?.("chat", PROVIDER_ID) ?? [];
	const ids = models.map((model) => model.id).join(", ");
	return `Hinoki catalog refreshed: ${models.length} model${models.length === 1 ? "" : "s"}${ids ? ` (${ids})` : ""}.`;
}

export { API_KEY_ENV, envApiKey };
