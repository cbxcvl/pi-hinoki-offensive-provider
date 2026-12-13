import assert from "node:assert/strict";
import { test } from "node:test";
import {
	looksLikeHinokiKey,
	maskApiKey,
	sanitizeApiKey,
	validateApiKey,
} from "../src/api-key.ts";

const ESC = String.fromCharCode(27);

test("sanitizeApiKey strips whitespace, control chars and bracketed paste", () => {
	assert.equal(sanitizeApiKey("  hnk_abc123\n"), "hnk_abc123");
	assert.equal(sanitizeApiKey(`${ESC}[200~hnk_abc${ESC}[201~`), "hnk_abc");
	assert.equal(sanitizeApiKey("[200~hnk_abc[201~"), "hnk_abc");
	assert.equal(sanitizeApiKey("hnk_\tabc"), "hnk_abc");
});

test("looksLikeHinokiKey and maskApiKey", () => {
	assert.equal(looksLikeHinokiKey("hnk_abc"), true);
	assert.equal(looksLikeHinokiKey("sk-abc"), false);
	assert.equal(maskApiKey("hnk_60903ba2d2cc5a24e6cd306cb2298fad1"), "hnk_6090…fad1");
	assert.equal(maskApiKey("short"), "***");
});

test("validateApiKey only calls /models", async () => {
	const calls: string[] = [];
	const result = await validateApiKey({
		apiKey: "hnk_test",
		baseUrl: "https://example.test/v1/",
		fetchImpl: (async (url: string) => {
			calls.push(String(url));
			return new Response(JSON.stringify({ data: [] }), { status: 200 });
		}) as unknown as typeof fetch,
	});
	assert.deepEqual(result, { ok: true });
	assert.deepEqual(calls, ["https://example.test/v1/models"]);
});

test("validateApiKey surfaces rejected and unreachable keys", async () => {
	const rejected = await validateApiKey({
		apiKey: "bad",
		baseUrl: "https://example.test/v1",
		fetchImpl: (async () => new Response("nope", { status: 403 })) as unknown as typeof fetch,
	});
	assert.equal(rejected.ok, false);
	assert.equal(rejected.ok === false && rejected.status, 403);

	const unreachable = await validateApiKey({
		apiKey: "hnk_test",
		baseUrl: "https://example.test/v1",
		fetchImpl: (async () => {
			throw new Error("ECONNREFUSED");
		}) as unknown as typeof fetch,
	});
	assert.equal(unreachable.ok, false);
	assert.match(unreachable.ok === false ? unreachable.error : "", /ECONNREFUSED/);
});
