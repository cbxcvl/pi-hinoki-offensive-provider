import assert from "node:assert/strict";
import { test } from "node:test";
import { formatCount, formatUsage, formatUsd } from "../src/format.ts";
import { fetchHinokiUsage, parseUsage } from "../src/usage.ts";

/** Real `/v1/usage` payload shape. */
const LIVE_USAGE = {
	pool: "customer",
	refill_period_seconds: 60,
	requests: { limit: 50000, remaining: 50000, reset_after_seconds: 0 },
	models: [
		{
			model: "hinoki-offensive",
			name: "Hinoki Offensive One",
			tokens: { limit: 100000000, remaining: 100000000, reset_after_seconds: 0 },
		},
	],
	subscription: {
		status: "none",
		active: false,
		period: "daily",
		used_percent: null,
		remaining_percent: null,
		resets_at: null,
		week: { used_percent: null, remaining_percent: null, resets_at: null },
		limit_reached: null,
		paid_through: null,
	},
	credits: { currency: "USD", balance_cents: 198.4754144 },
};

test("parseUsage reads credits, request quota and per-model quotas", () => {
	const usage = parseUsage(LIVE_USAGE);
	assert.equal(usage.pool, "customer");
	assert.equal(usage.currency, "USD");
	assert.equal(usage.creditsBalanceUsd, 1.984754144);
	assert.deepEqual(usage.requests, { limit: 50000, remaining: 50000, resetAfterSeconds: 0 });
	assert.equal(usage.models.length, 1);
	assert.equal(usage.models[0]?.model, "hinoki-offensive");
	assert.equal(usage.models[0]?.limit, 100000000);
	assert.equal(usage.subscription?.status, "none");
	assert.equal(usage.subscription?.active, false);
});

test("parseUsage tolerates an unknown or partial payload", () => {
	assert.deepEqual(parseUsage(null).models, []);
	assert.equal(parseUsage(null).creditsBalanceUsd, undefined);
	assert.deepEqual(parseUsage({ models: "nope" }).models, []);
	assert.deepEqual(parseUsage({ models: [{ model: "m", tokens: { limit: 5, remaining: 2 } }] }).models, [
		{ limit: 5, remaining: 2, resetAfterSeconds: undefined, model: "m", name: undefined },
	]);
	assert.deepEqual(parseUsage({ requests: { limit: "10", remaining: "4" } }).requests, {
		limit: 10,
		remaining: 4,
		resetAfterSeconds: undefined,
	});
});

test("formatUsage renders a readable summary", () => {
	const text = formatUsage(parseUsage(LIVE_USAGE));
	assert.match(text, /^Hinoki usage/);
	assert.match(text, /Credits: \$1\.98 USD/);
	assert.match(text, /Requests: 50,000 of 50,000 left/);
	assert.match(text, /Hinoki Offensive One: 100,000,000 of 100,000,000 tokens left/);
	assert.match(text, /Subscription: none daily/);
	assert.match(text, /Pool: customer/);
	assert.doesNotMatch(text, /undefined/);
});

test("formatUsage explains an empty snapshot", () => {
	assert.match(formatUsage(parseUsage({})), /no usage details/);
});

test("format helpers", () => {
	assert.equal(formatCount(1048576), "1,048,576");
	assert.equal(formatUsd(1.9847), "$1.98");
});

test("fetchHinokiUsage reads GET /usage and never throws", async () => {
	const urls: string[] = [];
	const ok = await fetchHinokiUsage({
		apiKey: "hnk_test",
		baseUrl: "https://example.test/v1",
		fetchImpl: (async (url: string) => {
			urls.push(String(url));
			return new Response(JSON.stringify(LIVE_USAGE), { status: 200 });
		}) as unknown as typeof fetch,
	});
	assert.equal(ok.ok, true);
	assert.equal(ok.ok && ok.usage.creditsBalanceUsd, 1.984754144);
	assert.deepEqual(urls, ["https://example.test/v1/usage"]);

	const denied = await fetchHinokiUsage({
		apiKey: "bad",
		baseUrl: "https://example.test/v1",
		fetchImpl: (async () => new Response("", { status: 401 })) as unknown as typeof fetch,
	});
	assert.equal(denied.ok, false);
	assert.match(denied.ok === false ? denied.error : "", /rejected the API key/);
});
