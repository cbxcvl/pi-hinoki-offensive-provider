/** API key hygiene and validation for the Hinoki provider. */

import { API_KEY_PREFIX, REQUEST_TIMEOUT_MS } from "./constants.ts";
import { errorMessage } from "./catalog.ts";

/**
 * Strip terminal paste wrappers (bracketed paste), control characters and
 * surrounding whitespace from a pasted key.
 */
export function sanitizeApiKey(input: string): string {
	const escape = String.fromCharCode(27);
	return String(input)
		.replaceAll(`${escape}[200~`, "")
		.replaceAll(`${escape}[201~`, "")
		.replaceAll("[200~", "")
		.replaceAll("[201~", "")
		// eslint-disable-next-line no-control-regex
		.replace(/[\u0000-\u001f\u007f]/g, "")
		.trim();
}

/** Whether a key looks like a Hinoki key. Advisory only. */
export function looksLikeHinokiKey(key: string): boolean {
	return key.startsWith(API_KEY_PREFIX);
}

/** Mask a key for display: `hnk_ab12…9z8y`. */
export function maskApiKey(key: string): string {
	if (key.length <= 12) return "***";
	return `${key.slice(0, 8)}…${key.slice(-4)}`;
}

export interface ValidateApiKeyOptions {
	apiKey: string;
	baseUrl: string;
	signal?: AbortSignal;
	fetchImpl?: typeof fetch;
	timeoutMs?: number;
}

export type ValidateApiKeyResult =
	| { ok: true }
	| { ok: false; status?: number; error: string };

/**
 * Check a key against the model catalog: the cheapest authenticated call that
 * does not consume tokens. Never throws.
 */
export async function validateApiKey(
	options: ValidateApiKeyOptions,
): Promise<ValidateApiKeyResult> {
	const url = `${options.baseUrl.replace(/\/+$/, "")}/models`;
	const timeout = AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS);
	const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
	try {
		const response = await (options.fetchImpl ?? fetch)(url, {
			headers: { authorization: `Bearer ${options.apiKey}`, accept: "application/json" },
			signal,
		});
		if (response.ok) return { ok: true };
		if (response.status === 401 || response.status === 403) {
			return { ok: false, status: response.status, error: "the key was rejected" };
		}
		return { ok: false, status: response.status, error: `HTTP ${response.status}` };
	} catch (error) {
		return { ok: false, error: errorMessage(error) };
	}
}
