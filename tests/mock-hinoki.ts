/**
 * Minimal OpenAI-compatible mock for host compatibility tests: `/v1/models`,
 * `/v1/usage`, and `/v1/chat/completions` (streaming and non-streaming).
 *
 * Every request is recorded so tests can assert what the host actually sent,
 * including whether the Authorization header made it through.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export const MODEL_ID = "hinoki-offensive";

export interface MockRequest {
	method: string;
	path: string;
	authorization?: string;
	body?: unknown;
}

export interface MockHinoki {
	baseUrl: string;
	requests: MockRequest[];
	close: () => Promise<void>;
}

const CATALOG = {
	object: "list",
	data: [
		{
			id: MODEL_ID,
			object: "model",
			type: "model",
			owned_by: "Hinoki Security",
			name: "Hinoki Offensive One",
			display_name: "Hinoki Offensive One",
			description: "mock catalog entry",
			context_window: 1_048_576,
			pricing: {
				currency: "usd",
				input_per_million_tokens: 0.8,
				cached_input_per_million_tokens: 0.08,
				output_per_million_tokens: 1.2,
			},
		},
	],
	has_more: false,
};

const USAGE = {
	pool: "customer",
	refill_period_seconds: 60,
	requests: { limit: 50_000, remaining: 49_999, reset_after_seconds: 60 },
	models: [
		{
			model: MODEL_ID,
			name: "Hinoki Offensive One",
			tokens: { limit: 100_000_000, remaining: 99_999_000 },
		},
	],
	subscription: { status: "none", active: false, period: "daily" },
	credits: { currency: "USD", balance_cents: 198.47 },
};

function readBody(request: IncomingMessage): Promise<string> {
	return new Promise((resolveBody) => {
		let body = "";
		request.setEncoding("utf8");
		request.on("data", (chunk: string) => (body += chunk));
		request.on("end", () => resolveBody(body));
	});
}

function json(response: ServerResponse, status: number, payload: unknown): void {
	response.writeHead(status, { "content-type": "application/json" });
	response.end(JSON.stringify(payload));
}

/** Start the mock server on a random loopback port. */
export async function startMockHinoki(options: { reply?: string } = {}): Promise<MockHinoki> {
	const reply = options.reply ?? "mock-ok";
	const requests: MockRequest[] = [];

	const server = createServer(async (request, response) => {
		const url = new URL(request.url ?? "/", "http://127.0.0.1");
		const record: MockRequest = {
			method: request.method ?? "GET",
			path: url.pathname,
			authorization: request.headers.authorization,
		};

		if (record.method === "GET" && record.path.endsWith("/models")) {
			requests.push(record);
			json(response, 200, CATALOG);
			return;
		}

		if (record.method === "GET" && record.path.endsWith("/usage")) {
			requests.push(record);
			json(response, 200, USAGE);
			return;
		}

		if (record.method === "POST" && record.path.endsWith("/chat/completions")) {
			const raw = await readBody(request);
			record.body = raw ? JSON.parse(raw) : undefined;
			requests.push(record);

			const streaming = Boolean((record.body as { stream?: boolean } | undefined)?.stream);
			const usage = { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 };
			const chunk = (
				delta: Record<string, unknown>,
				finishReason: string | null,
				extra: Record<string, unknown> = {},
			) => ({
				id: "chatcmpl-mock",
				object: "chat.completion.chunk",
				created: 1,
				model: MODEL_ID,
				choices: [{ index: 0, delta, finish_reason: finishReason }],
				...extra,
			});

			if (!streaming) {
				json(response, 200, {
					id: "chatcmpl-mock",
					object: "chat.completion",
					created: 1,
					model: MODEL_ID,
					choices: [
						{ index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" },
					],
					usage,
				});
				return;
			}

			response.writeHead(200, {
				"content-type": "text/event-stream",
				"cache-control": "no-cache",
				connection: "keep-alive",
			});
			const send = (payload: unknown) => response.write(`data: ${JSON.stringify(payload)}\n\n`);
			send(chunk({ role: "assistant", content: reply }, null));
			send(chunk({}, "stop"));
			send({ ...chunk({}, null), choices: [], usage });
			response.write("data: [DONE]\n\n");
			response.end();
			return;
		}

		requests.push(record);
		json(response, 404, { error: { message: `no mock route for ${record.path}` } });
	});

	await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
	const port = (server.address() as AddressInfo).port;

	return {
		baseUrl: `http://127.0.0.1:${port}/v1`,
		requests,
		close: () =>
			new Promise((resolveClose) => {
				server.closeAllConnections();
				server.close(() => resolveClose());
			}),
	};
}
