/**
 * Hinoki model catalog: the `/v1/models` payload, the pricing it advertises,
 * and the mapping onto pi-ai model entries.
 *
 * The endpoint is OpenAI Chat Completions compatible, so every model keeps the
 * `openai-completions` wire and only metadata (context window, output limit,
 * per-million-token cost) comes from Hinoki.
 */

import type { Model, ModelCost, OpenAICompletionsCompat } from "@earendil-works/pi-ai/compat";
import {
	BASE_URL_ENV,
	CHAT_API,
	DEFAULT_BASE_URL,
	DEFAULT_CONTEXT_WINDOW,
	DEFAULT_MAX_OUTPUT_TOKENS,
	MAX_OUTPUT_TOKENS_ENV,
	PROVIDER_ID,
	REASONING_ENV,
	REQUEST_TIMEOUT_MS,
} from "./constants.ts";

export type HinokiModel = Model<typeof CHAT_API>;

/**
 * Hinoki does not implement OpenAI's server-side response storage, so the
 * `store` request field must not be sent (matches the published models.json
 * example).
 */
export const HINOKI_COMPAT: OpenAICompletionsCompat = {
	supportsStore: false,
};

/** Per-million-token pricing as advertised by `/v1/models`. */
export interface HinokiPricing {
	currency?: string;
	input_per_million_tokens?: number;
	cached_input_per_million_tokens?: number;
	output_per_million_tokens?: number;
	web_search_per_thousand?: number;
}

/** One `/v1/models` entry. Fields are unknown until validated. */
export interface HinokiCatalogEntry {
	id?: unknown;
	name?: unknown;
	display_name?: unknown;
	description?: unknown;
	context_window?: unknown;
	max_output_tokens?: unknown;
	max_completion_tokens?: unknown;
	pricing?: HinokiPricing;
	[key: string]: unknown;
}

/** Metadata knobs applied to every discovered model. */
export interface ModelOptions {
	baseUrl: string;
	/** Output limit used only when the catalog does not declare one. */
	maxOutputTokens?: number;
	/** Whether the account's models accept reasoning controls. Default: false. */
	reasoning?: boolean;
	input?: ("text" | "image")[];
}

/** Baseline catalog so the provider has a usable model before the first refresh. */
export const FALLBACK_CATALOG: readonly HinokiCatalogEntry[] = [
	{
		id: "hinoki-offensive",
		display_name: "Hinoki Offensive One",
		description: "Offensive-security model, based on DeepSeek-V4.1-Flash",
		context_window: DEFAULT_CONTEXT_WINDOW,
		pricing: {
			currency: "usd",
			input_per_million_tokens: 0.8,
			cached_input_per_million_tokens: 0.08,
			output_per_million_tokens: 1.2,
			web_search_per_thousand: 15,
		},
	},
];

function trimmed(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const text = value.trim();
	return text.length > 0 ? text : undefined;
}

function positiveNumber(value: unknown): number | undefined {
	const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
	return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/** Non-negative per-million rate; unknown prices fall back to zero. */
function rate(value: unknown): number {
	const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

/** Translate Hinoki's per-million pricing into pi's cost shape. */
export function costFromPricing(pricing?: HinokiPricing): ModelCost {
	const input = rate(pricing?.input_per_million_tokens);
	return {
		input,
		output: rate(pricing?.output_per_million_tokens),
		cacheRead: rate(pricing?.cached_input_per_million_tokens),
		// Hinoki bills cache writes at the ordinary input rate.
		cacheWrite: input,
	};
}

/** Display name preference: `display_name`, then `name`, then the id. */
export function displayNameFor(entry: HinokiCatalogEntry, id: string): string {
	return trimmed(entry.display_name) ?? trimmed(entry.name) ?? id;
}

/** Read the provider base URL, honoring `HINOKI_BASE_URL`. */
export function resolveBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
	const configured = trimmed(env[BASE_URL_ENV]) ?? DEFAULT_BASE_URL;
	return configured.replace(/\/+$/, "");
}

/** Read the optional catalog metadata knobs from the environment. */
export function modelOptionsFromEnv(
	baseUrl: string,
	env: NodeJS.ProcessEnv = process.env,
): ModelOptions {
	const maxOutputTokens = positiveNumber(trimmed(env[MAX_OUTPUT_TOKENS_ENV]));
	const reasoningFlag = trimmed(env[REASONING_ENV])?.toLowerCase();
	return {
		baseUrl,
		maxOutputTokens,
		reasoning: reasoningFlag === "1" || reasoningFlag === "true" || reasoningFlag === "yes",
	};
}

/** Map one catalog entry onto a pi-ai chat model. Throws without a string id. */
export function toHinokiModel(entry: HinokiCatalogEntry, options: ModelOptions): HinokiModel {
	const id = trimmed(entry.id);
	if (!id) throw new Error("Hinoki catalog entry is missing a model id");

	const contextWindow = positiveNumber(entry.context_window) ?? DEFAULT_CONTEXT_WINDOW;
	const declaredMaxTokens =
		positiveNumber(entry.max_output_tokens) ?? positiveNumber(entry.max_completion_tokens);
	const maxTokens = Math.min(
		declaredMaxTokens ?? options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
		contextWindow,
	);

	return {
		id,
		name: displayNameFor(entry, id),
		api: CHAT_API,
		provider: PROVIDER_ID,
		baseUrl: options.baseUrl,
		input: options.input ?? ["text", "image"],
		cost: costFromPricing(entry.pricing),
		reasoning: options.reasoning ?? false,
		contextWindow,
		maxTokens,
		compat: HINOKI_COMPAT,
	};
}

/**
 * Map entries onto models, skipping malformed rows instead of failing the
 * whole catalog refresh.
 */
export function catalogToModels(
	entries: readonly HinokiCatalogEntry[],
	options: ModelOptions,
): HinokiModel[] {
	const models: HinokiModel[] = [];
	for (const entry of entries) {
		try {
			models.push(toHinokiModel(entry, options));
		} catch {
			// A catalog row without an id is not addressable; ignore it.
		}
	}
	return models;
}

/** The offline baseline model list. */
export function staticModels(options: ModelOptions): HinokiModel[] {
	return catalogToModels(FALLBACK_CATALOG, options);
}

export interface FetchCatalogOptions {
	apiKey: string;
	baseUrl: string;
	signal?: AbortSignal;
	fetchImpl?: typeof fetch;
	timeoutMs?: number;
}

export type CatalogResult =
	| { ok: true; entries: HinokiCatalogEntry[] }
	| { ok: false; status?: number; error: string };

function timeoutSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
	const timeout = AbortSignal.timeout(timeoutMs);
	return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function readErrorSnippet(response: Response): Promise<string | undefined> {
	try {
		const text = (await response.text()).trim();
		if (!text) return undefined;
		return text.length > 200 ? `${text.slice(0, 200)}…` : text;
	} catch {
		return undefined;
	}
}

/** GET `/models` and return the raw entries. Never throws. */
export async function fetchHinokiCatalog(options: FetchCatalogOptions): Promise<CatalogResult> {
	const url = `${options.baseUrl.replace(/\/+$/, "")}/models`;
	try {
		const response = await (options.fetchImpl ?? fetch)(url, {
			headers: { authorization: `Bearer ${options.apiKey}`, accept: "application/json" },
			signal: timeoutSignal(options.timeoutMs ?? REQUEST_TIMEOUT_MS, options.signal),
		});
		if (!response.ok) {
			const detail = await readErrorSnippet(response);
			return {
				ok: false,
				status: response.status,
				error: `Hinoki model catalog rejected the request (HTTP ${response.status})${detail ? `: ${detail}` : ""}`,
			};
		}
		const payload = (await response.json()) as { data?: unknown };
		const entries = Array.isArray(payload?.data) ? (payload.data as HinokiCatalogEntry[]) : [];
		if (entries.length === 0) {
			return { ok: false, error: "Hinoki returned an empty model catalog" };
		}
		return { ok: true, entries };
	} catch (error) {
		return { ok: false, error: `Hinoki model catalog request failed: ${errorMessage(error)}` };
	}
}

/** Human-readable message for a thrown fetch/parse failure. */
export function errorMessage(error: unknown): string {
	if (error instanceof Error) {
		if (error.name === "TimeoutError") return "request timed out";
		return error.message;
	}
	return String(error);
}
