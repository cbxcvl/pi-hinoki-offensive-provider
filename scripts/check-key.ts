/**
 * Token-free account check: validates the key against GET /v1/models, prints
 * the discovered catalog, then prints the usage snapshot. No completions are
 * requested, so this costs nothing.
 *
 *   HINOKI_API_KEY=hnk_... npm run check-key
 */

import { looksLikeHinokiKey, maskApiKey, sanitizeApiKey, validateApiKey } from "../src/api-key.ts";
import {
	catalogToModels,
	fetchHinokiCatalog,
	modelOptionsFromEnv,
	resolveBaseUrl,
} from "../src/catalog.ts";
import { API_KEY_ENV } from "../src/constants.ts";
import { formatUsage } from "../src/format.ts";
import { fetchHinokiUsage } from "../src/usage.ts";

const rawKey = process.env[API_KEY_ENV];
if (!rawKey) {
	console.error(`Set ${API_KEY_ENV} first, e.g. ${API_KEY_ENV}=hnk_... npm run check-key`);
	process.exit(2);
}

const apiKey = sanitizeApiKey(rawKey);
const baseUrl = resolveBaseUrl();
console.log(`Endpoint: ${baseUrl}`);
console.log(`Key:      ${maskApiKey(apiKey)}${looksLikeHinokiKey(apiKey) ? "" : "  (no hnk_ prefix)"}`);

const validation = await validateApiKey({ apiKey, baseUrl });
if (!validation.ok) {
	console.error(`Key check failed: ${validation.error}`);
	process.exit(1);
}
console.log("Key check: accepted\n");

const catalog = await fetchHinokiCatalog({ apiKey, baseUrl });
if (!catalog.ok) {
	console.error(`Catalog read failed: ${catalog.error}`);
	process.exit(1);
}

console.log("Models:");
for (const model of catalogToModels(catalog.entries, modelOptionsFromEnv(baseUrl))) {
	const cost = `$${model.cost.input.toFixed(2)}/$${model.cost.output.toFixed(2)} per M tokens`;
	console.log(`  ${model.id} — ${model.name}`);
	console.log(
		`    context ${model.contextWindow.toLocaleString("en-US")} · output ${model.maxTokens.toLocaleString("en-US")} · ${cost}`,
	);
}

const usage = await fetchHinokiUsage({ apiKey, baseUrl });
console.log("");
if (!usage.ok) {
	console.error(`Usage read failed: ${usage.error}`);
	process.exit(1);
}
console.log(formatUsage(usage.usage));
