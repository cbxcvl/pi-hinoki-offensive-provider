import assert from "node:assert/strict";
import { test } from "node:test";
import {
	HINOKI_COMPAT,
	catalogToModels,
	costFromPricing,
	fetchHinokiCatalog,
	modelOptionsFromEnv,
	resolveBaseUrl,
	staticModels,
	toHinokiModel,
	type HinokiCatalogEntry,
} from "../src/catalog.ts";

/** Real `/v1/models` payload shape. */
const LIVE_ENTRY: HinokiCatalogEntry = {
	id: "hinoki-offensive",
	object: "model",
	type: "model",
	owned_by: "Hinoki Security",
	name: "Hinoki Offensive One",
	display_name: "Hinoki Offensive One",
	description: "A model for offensive security tasks, based on DeepSeek-V4.1-Flash-1017",
	context_window: 1048576,
	pricing: {
		currency: "usd",
		input_per_million_tokens: 0.8,
		cached_input_per_million_tokens: 0.08,
		output_per_million_tokens: 1.2,
		web_search_per_thousand: 15,
	},
};

const OPTIONS = { baseUrl: "https://inference.hinoki.security/v1" };

test("costFromPricing maps per-million prices onto pi cost rates", () => {
	assert.deepEqual(costFromPricing(LIVE_ENTRY.pricing), {
		input: 0.8,
		output: 1.2,
		cacheRead: 0.08,
		cacheWrite: 0.8,
	});
});

test("costFromPricing tolerates missing or invalid pricing", () => {
	assert.deepEqual(costFromPricing(undefined), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
	assert.deepEqual(
		costFromPricing({ input_per_million_tokens: Number.NaN, output_per_million_tokens: -1 }),
		{ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	);
});

test("toHinokiModel keeps the catalog metadata", () => {
	const model = toHinokiModel(LIVE_ENTRY, OPTIONS);
	assert.equal(model.id, "hinoki-offensive");
	assert.equal(model.name, "Hinoki Offensive One");
	assert.equal(model.provider, "hinoki");
	assert.equal(model.api, "openai-completions");
	assert.equal(model.baseUrl, OPTIONS.baseUrl);
	assert.equal(model.contextWindow, 1048576);
	assert.equal(model.maxTokens, 32768);
	assert.equal(model.reasoning, false);
	assert.deepEqual(model.input, ["text", "image"]);
	assert.deepEqual(model.cost, { input: 0.8, output: 1.2, cacheRead: 0.08, cacheWrite: 0.8 });
	assert.deepEqual(model.compat, HINOKI_COMPAT);
	assert.equal(HINOKI_COMPAT.supportsStore, false);
});

test("toHinokiModel honors declared output limits and env overrides", () => {
	const declared = toHinokiModel({ ...LIVE_ENTRY, max_output_tokens: 8192 }, OPTIONS);
	assert.equal(declared.maxTokens, 8192);

	const override = toHinokiModel(LIVE_ENTRY, { ...OPTIONS, maxOutputTokens: 65536, reasoning: true });
	assert.equal(override.maxTokens, 65536);
	assert.equal(override.reasoning, true);

	const clamped = toHinokiModel(
		{ ...LIVE_ENTRY, max_output_tokens: 5_000_000 },
		{ ...OPTIONS, maxOutputTokens: 65536 },
	);
	assert.equal(clamped.maxTokens, 1048576, "output limit never exceeds the context window");
});

test("toHinokiModel rejects an entry without an id", () => {
	assert.throws(() => toHinokiModel({ name: "nameless" }, OPTIONS), /missing a model id/);
});

test("catalogToModels skips malformed rows but keeps valid ones", () => {
	const models = catalogToModels([LIVE_ENTRY, { name: "no id" }, { id: "" }, {}], OPTIONS);
	assert.equal(models.length, 1);
	assert.equal(models[0]?.id, "hinoki-offensive");
});

test("staticModels provides the offline baseline", () => {
	const models = staticModels(OPTIONS);
	assert.equal(models.length, 1);
	assert.equal(models[0]?.id, "hinoki-offensive");
	assert.equal(models[0]?.cost.input, 0.8);
});

test("resolveBaseUrl trims trailing slashes and honors the env override", () => {
	assert.equal(
		resolveBaseUrl({} as NodeJS.ProcessEnv),
		"https://inference.hinoki.security/v1",
	);
	assert.equal(
		resolveBaseUrl({ HINOKI_BASE_URL: "https://example.test/v1///" } as NodeJS.ProcessEnv),
		"https://example.test/v1",
	);
});

test("modelOptionsFromEnv reads the documented knobs", () => {
	const base = resolveBaseUrl({} as NodeJS.ProcessEnv);
	assert.deepEqual(modelOptionsFromEnv(base, {} as NodeJS.ProcessEnv), {
		baseUrl: base,
		maxOutputTokens: undefined,
		reasoning: false,
	});
	assert.deepEqual(
		modelOptionsFromEnv("https://x.test/v1", {
			HINOKI_MAX_OUTPUT_TOKENS: "64000",
			HINOKI_REASONING: "true",
		} as NodeJS.ProcessEnv),
		{ baseUrl: "https://x.test/v1", maxOutputTokens: 64000, reasoning: true },
	);
});

test("fetchHinokiCatalog returns entries without throwing", async () => {
	const ok = await fetchHinokiCatalog({
		apiKey: "hnk_test",
		baseUrl: OPTIONS.baseUrl,
		fetchImpl: (async () =>
			new Response(JSON.stringify({ object: "list", data: [LIVE_ENTRY], has_more: false }), {
				status: 200,
			})) as unknown as typeof fetch,
	});
	assert.equal(ok.ok, true);
	assert.equal(ok.ok && ok.entries.length, 1);
});

test("fetchHinokiCatalog reports rejection status", async () => {
	const unauthorized = await fetchHinokiCatalog({
		apiKey: "bad",
		baseUrl: OPTIONS.baseUrl,
		fetchImpl: (async () =>
			new Response("invalid api key", { status: 401 })) as unknown as typeof fetch,
	});
	assert.equal(unauthorized.ok, false);
	assert.equal(unauthorized.ok === false && unauthorized.status, 401);
	assert.match(unauthorized.ok === false ? unauthorized.error : "", /HTTP 401/);
});

test("fetchHinokiCatalog reports an empty catalog and network failures", async () => {
	const empty = await fetchHinokiCatalog({
		apiKey: "hnk_test",
		baseUrl: OPTIONS.baseUrl,
		fetchImpl: (async () =>
			new Response(JSON.stringify({ data: [] }), { status: 200 })) as unknown as typeof fetch,
	});
	assert.equal(empty.ok, false);

	const failing = await fetchHinokiCatalog({
		apiKey: "hnk_test",
		baseUrl: OPTIONS.baseUrl,
		fetchImpl: (async () => {
			throw new Error("boom");
		}) as unknown as typeof fetch,
	});
	assert.equal(failing.ok, false);
	assert.match(failing.ok === false ? failing.error : "", /boom/);
});
