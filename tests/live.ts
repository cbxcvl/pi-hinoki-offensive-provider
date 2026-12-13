/**
 * Live integration test against the real Hinoki endpoint.
 *
 * Tiers, cheapest first — every tier requires `HINOKI_API_KEY`:
 *
 *   npm run test:live
 *     Token-free: key validation, `/v1/models` mapping onto pi models, `/v1/usage`.
 *
 *   HINOKI_LIVE_COMPLETION=1 npm run test:live
 *     Adds one raw Chat Completions request with `max_tokens: 16` (fractions of a cent).
 *
 *   HINOKI_LIVE_AGENT=1 npm run test:live
 *     Adds a full `pi -e .` agent run through this provider (tool call + answer).
 *     Costs roughly US$ 0.01–0.05 per run because of the system prompt.
 *
 * This file is intentionally not matched by the `tests/*.test.ts` glob, so
 * `npm test` stays offline and free.
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { sanitizeApiKey, validateApiKey } from "../src/api-key.ts";
import {
	catalogToModels,
	fetchHinokiCatalog,
	modelOptionsFromEnv,
	resolveBaseUrl,
	type HinokiModel,
} from "../src/catalog.ts";
import { API_KEY_ENV, PROVIDER_ID } from "../src/constants.ts";
import { fetchHinokiUsage } from "../src/usage.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const baseUrl = resolveBaseUrl();
const apiKey = process.env[API_KEY_ENV] ? sanitizeApiKey(process.env[API_KEY_ENV] as string) : "";
const skipReason = apiKey ? false : `${API_KEY_ENV} is not set`;
const completionEnabled = process.env.HINOKI_LIVE_COMPLETION === "1";
const agentEnabled = process.env.HINOKI_LIVE_AGENT === "1";

/** Resolve the live catalog once; every tier asserts against the same list. */
let liveModels: HinokiModel[] | undefined;
async function models(): Promise<HinokiModel[]> {
	if (liveModels) return liveModels;
	const catalog = await fetchHinokiCatalog({ apiKey, baseUrl });
	if (!catalog.ok) throw new Error(`Hinoki catalog read failed: ${catalog.error}`);
	liveModels = catalogToModels(catalog.entries, modelOptionsFromEnv(baseUrl));
	assert.ok(liveModels.length > 0, "Hinoki returned no usable models");
	return liveModels;
}

test("live: the key is accepted", { skip: skipReason }, async () => {
	const result = await validateApiKey({ apiKey, baseUrl });
	assert.deepEqual(result, { ok: true });
});

test("live: /v1/models maps onto pi models", { skip: skipReason }, async () => {
	const modelsList = await models();
	for (const model of modelsList) {
		assert.equal(model.provider, PROVIDER_ID);
		assert.equal(model.api, "openai-completions");
		assert.equal(model.baseUrl, baseUrl, "models use the configured base URL");
		assert.ok(model.id.length > 0);
		assert.ok(model.name.length > 0);
		assert.ok(model.contextWindow > 0);
		assert.ok(model.maxTokens > 0 && model.maxTokens <= model.contextWindow);
		assert.ok(model.cost.input >= 0 && model.cost.output >= 0 && model.cost.cacheRead >= 0);
		assert.equal(model.compat?.supportsStore, false);
	}
	console.log(`live models: ${modelsList.map((model) => `${model.id} (${model.contextWindow} ctx)`).join(", ")}`);
});

test("live: /v1/models advertises pricing", { skip: skipReason }, async () => {
	const modelsList = await models();
	const priced = modelsList.filter((model) => model.cost.input > 0 || model.cost.output > 0);
	assert.ok(priced.length > 0, "no model advertises per-million-token pricing");
});

test("live: /v1/usage returns an account snapshot", { skip: skipReason }, async () => {
	const result = await fetchHinokiUsage({ apiKey, baseUrl });
	if (!result.ok) throw new Error(`Hinoki usage read failed: ${result.error}`);
	const usage = result.usage;
	const hasData =
		usage.creditsBalanceUsd !== undefined ||
		usage.requests !== undefined ||
		usage.models.length > 0;
	assert.ok(hasData, "usage payload carried no credits, requests, or model quotas");
	if (usage.requests) {
		assert.ok(usage.requests.remaining <= usage.requests.limit);
	}
	console.log(
		`live usage: credits=${usage.creditsBalanceUsd ?? "n/a"} requests=${
			usage.requests ? `${usage.requests.remaining}/${usage.requests.limit}` : "n/a"
		}`,
	);
});

test(
	"live: a minimal completion streams text and reports usage",
	{
		skip: skipReason || (!completionEnabled && "set HINOKI_LIVE_COMPLETION=1 to run"),
		timeout: 120_000,
	},
	async () => {
		const model = (await models())[0];
		assert.ok(model, "no model to call");

		const response = await fetch(`${baseUrl}/chat/completions`, {
			method: "POST",
			headers: {
				authorization: `Bearer ${apiKey}`,
				"content-type": "application/json",
			},
			body: JSON.stringify({
				model: model.id,
				messages: [{ role: "user", content: "Reply with the single word: ok" }],
				max_tokens: 16,
				stream: false,
			}),
			signal: AbortSignal.timeout(110_000),
		});
		assert.equal(response.status, 200, `completion failed with HTTP ${response.status}`);

		const payload = (await response.json()) as {
			choices?: { message?: { content?: string | null } }[];
			usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
		};
		const content = payload.choices?.[0]?.message?.content?.trim() ?? "";
		assert.ok(content.length > 0, "the completion returned no text");

		const promptTokens = payload.usage?.prompt_tokens ?? 0;
		const completionTokens = payload.usage?.completion_tokens ?? 0;
		assert.ok(promptTokens > 0, "the completion reported no prompt tokens");

		const cost = (promptTokens * model.cost.input + completionTokens * model.cost.output) / 1_000_000;
		console.log(`live completion: "${content}" · ${promptTokens}+${completionTokens} tokens · $${cost.toFixed(8)}`);
	},
);

interface PiEvent {
	type?: string;
	message?: {
		role?: string;
		stopReason?: string;
		content?: { type?: string; text?: string }[];
		usage?: { input?: number; output?: number; totalTokens?: number; cost?: { total?: number } };
	};
}

test(
	"live: the pi provider answers a prompt and calls a tool",
	{
		skip: skipReason || (!agentEnabled && "set HINOKI_LIVE_AGENT=1 to run"),
		timeout: 300_000,
	},
	async () => {
		const model = (await models())[0];
		assert.ok(model, "no model to call");

		const args = [
			"-ne",
			"-e",
			repoRoot,
			"--no-session",
			"--model",
			`${PROVIDER_ID}/${model.id}`,
			"--tools",
			"read",
			"--mode",
			"json",
			"--print",
			"Use the read tool on package.json and reply with only the value of the name field.",
		];

		const child = spawn(process.env.PI_BIN ?? "pi", args, {
			cwd: repoRoot,
			env: { ...process.env, [API_KEY_ENV]: apiKey },
			stdio: ["ignore", "pipe", "pipe"],
		});

		let stdout = "";
		let stderr = "";
		child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
			stdout += chunk;
		});
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			stderr += chunk;
		});

		const exitCode = await new Promise<number | null>((resolveExit) => {
			child.on("close", resolveExit);
			child.on("error", () => resolveExit(-1));
		});
		assert.equal(exitCode, 0, `pi exited with ${exitCode}: ${stderr.slice(0, 800)}`);

		const events = stdout
			.split("\n")
			.filter((line) => line.trim().startsWith("{"))
			.flatMap((line) => {
				try {
					return [JSON.parse(line) as PiEvent];
				} catch {
					return [];
				}
			});
		const assistant = events
			.map((event) => event.message)
			.filter((message): message is NonNullable<PiEvent["message"]> => message?.role === "assistant");
		assert.ok(assistant.length > 0, "pi produced no assistant message");
		assert.ok(
			events.some((event) => event.type === "tool_execution_end"),
			"pi did not finish a tool call",
		);

		const final = assistant.at(-1);
		const text = (final?.content ?? [])
			.filter((block) => block.type === "text")
			.map((block) => block.text ?? "")
			.join("")
			.trim();
		assert.match(text, /pi-hinoki-offensive-provider/);

		const spend = assistant.reduce(
			(total, message) => total + (message.usage?.cost?.total ?? 0),
			0,
		);
		const tokens = assistant.reduce(
			(total, message) => total + (message.usage?.totalTokens ?? 0),
			0,
		);
		console.log(`live agent: "${text}" · ${tokens} tokens · $${spend.toFixed(6)}`);
	},
);
