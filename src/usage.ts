/**
 * Account usage: `/v1/usage` reports credits, request and token quotas. The
 * payload is parsed leniently because it is an undocumented companion
 * endpoint, not part of the OpenAI-compatible surface.
 */

import { REQUEST_TIMEOUT_MS } from "./constants.ts";
import { errorMessage } from "./catalog.ts";

export interface UsageQuota {
	limit: number;
	remaining: number;
	resetAfterSeconds?: number;
}

export interface UsageModelQuota extends UsageQuota {
	model?: string;
	name?: string;
}

export interface UsageSubscription {
	status?: string;
	active?: boolean;
	period?: string;
	usedPercent?: number;
	remainingPercent?: number;
	resetsAt?: string;
	weekUsedPercent?: number;
	weekRemainingPercent?: number;
	weekResetsAt?: string;
	limitReached?: boolean;
	paidThrough?: string;
}

export interface HinokiUsage {
	pool?: string;
	refillPeriodSeconds?: number;
	requests?: UsageQuota;
	models: UsageModelQuota[];
	subscription?: UsageSubscription;
	creditsBalanceUsd?: number;
	currency?: string;
}

function finite(value: unknown): number | undefined {
	const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
	return Number.isFinite(parsed) ? parsed : undefined;
}

function text(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

function bool(value: unknown): boolean | undefined {
	return typeof value === "boolean" ? value : undefined;
}

function quotaOf(value: unknown): UsageQuota | undefined {
	if (!value || typeof value !== "object") return undefined;
	const record = value as Record<string, unknown>;
	const limit = finite(record.limit);
	const remaining = finite(record.remaining);
	if (limit === undefined || remaining === undefined) return undefined;
	return { limit, remaining, resetAfterSeconds: finite(record.reset_after_seconds) };
}

/** Parse a `/v1/usage` payload. Unknown fields are ignored. */
export function parseUsage(payload: unknown): HinokiUsage {
	const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};

	const models: UsageModelQuota[] = [];
	if (Array.isArray(record.models)) {
		for (const entry of record.models) {
			if (!entry || typeof entry !== "object") continue;
			const modelRecord = entry as Record<string, unknown>;
			// Quotas may sit on the row itself or under a nested `tokens` object.
			const quota =
				quotaOf(modelRecord.tokens) ??
				quotaOf(modelRecord) ??
				undefined;
			if (!quota) continue;
			models.push({
				...quota,
				model: text(modelRecord.model) ?? text(modelRecord.id),
				name: text(modelRecord.name),
			});
		}
	}

	const subscriptionRecord =
		record.subscription && typeof record.subscription === "object"
			? (record.subscription as Record<string, unknown>)
			: undefined;
	const weekRecord =
		subscriptionRecord?.week && typeof subscriptionRecord.week === "object"
			? (subscriptionRecord.week as Record<string, unknown>)
			: undefined;

	const creditsRecord =
		record.credits && typeof record.credits === "object"
			? (record.credits as Record<string, unknown>)
			: undefined;
	const balanceCents = finite(creditsRecord?.balance_cents);

	return {
		pool: text(record.pool),
		refillPeriodSeconds: finite(record.refill_period_seconds),
		requests: quotaOf(record.requests),
		models,
		subscription: subscriptionRecord
			? {
					status: text(subscriptionRecord.status),
					active: bool(subscriptionRecord.active),
					period: text(subscriptionRecord.period),
					usedPercent: finite(subscriptionRecord.used_percent),
					remainingPercent: finite(subscriptionRecord.remaining_percent),
					resetsAt: text(subscriptionRecord.resets_at),
					weekUsedPercent: finite(weekRecord?.used_percent),
					weekRemainingPercent: finite(weekRecord?.remaining_percent),
					weekResetsAt: text(weekRecord?.resets_at),
					limitReached: bool(subscriptionRecord.limit_reached),
					paidThrough: text(subscriptionRecord.paid_through),
				}
			: undefined,
		creditsBalanceUsd: balanceCents === undefined ? undefined : balanceCents / 100,
		currency: text(creditsRecord?.currency),
	};
}

export interface FetchUsageOptions {
	apiKey: string;
	baseUrl: string;
	signal?: AbortSignal;
	fetchImpl?: typeof fetch;
	timeoutMs?: number;
}

export type UsageResult = { ok: true; usage: HinokiUsage } | { ok: false; error: string };

/** GET `/usage`. Never throws. */
export async function fetchHinokiUsage(options: FetchUsageOptions): Promise<UsageResult> {
	const url = `${options.baseUrl.replace(/\/+$/, "")}/usage`;
	const timeout = AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS);
	const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
	try {
		const response = await (options.fetchImpl ?? fetch)(url, {
			headers: { authorization: `Bearer ${options.apiKey}`, accept: "application/json" },
			signal,
		});
		if (!response.ok) {
			if (response.status === 401 || response.status === 403) {
				return { ok: false, error: "Hinoki rejected the API key while reading usage." };
			}
			return { ok: false, error: `Hinoki usage endpoint returned HTTP ${response.status}.` };
		}
		return { ok: true, usage: parseUsage(await response.json()) };
	} catch (error) {
		return { ok: false, error: `Hinoki usage request failed: ${errorMessage(error)}` };
	}
}
