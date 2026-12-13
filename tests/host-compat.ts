/**
 * Host compatibility test: proves the provider loads and completes a chat on
 * both extension hosts, against a local mock endpoint, with no network and no
 * spend.
 *
 *   npm run test:hosts
 *
 * Each host is skipped when its binary is not on PATH. Set PI_BIN / OMP_BIN to
 * point at a specific binary.
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { accessSync, constants, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { startMockHinoki } from "./mock-hinoki.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MOCK_KEY = "hnk_mock_key_for_tests";

function findBinary(name: string): string | undefined {
	const explicit = process.env[name.toUpperCase() + "_BIN"];
	if (explicit) return explicit;
	for (const entry of (process.env.PATH ?? "").split(delimiter)) {
		const candidate = resolve(entry, name);
		try {
			accessSync(candidate, constants.X_OK);
			return candidate;
		} catch {
			// try the next PATH entry
		}
	}
	return undefined;
}

interface RunResult {
	code: number | null;
	stdout: string;
	stderr: string;
}

function run(binary: string, args: string[], env: Record<string, string | undefined>): Promise<RunResult> {
	return new Promise((resolveRun) => {
		const child = spawn(binary, args, {
			cwd: repoRoot,
			env: { ...process.env, ...env },
			stdio: ["ignore", "pipe", "pipe"],
		});
		let stdout = "";
		let stderr = "";
		child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
		child.on("error", (error) => resolveRun({ code: -1, stdout, stderr: `${stderr}${error.message}` }));
		child.on("close", (code) => resolveRun({ code, stdout, stderr }));
	});
}

const piBinary = findBinary("pi");
const ompBinary = findBinary("omp");

void test(
	"host compatibility: pi loads the provider and completes",
	{ skip: piBinary ? false : "pi is not on PATH", timeout: 180_000 },
	async () => {
		const mock = await startMockHinoki({ reply: "pi-mock-ok" });
		const home = mkdtempSync(join(tmpdir(), "pi-host-"));
		try {
			const result = await run(
				piBinary as string,
				[
					"-ne",
					"-e",
					repoRoot,
					"--no-session",
					"--model",
					"hinoki/hinoki-offensive",
					"--tools",
					"read",
					"--print",
					"Reply with only the word: hi",
				],
				{
					HOME: home,
					PI_CODING_AGENT_DIR: join(home, "agent"),
					HINOKI_BASE_URL: mock.baseUrl,
					HINOKI_API_KEY: MOCK_KEY,
				},
			);

			assert.equal(result.code, 0, `pi exited ${result.code}: ${result.stderr.slice(0, 800)}`);
			assert.match(result.stdout, /pi-mock-ok/);

			const contextPost = mock.requests.find(
				(request) => request.method === "POST" && request.path.endsWith("/chat/completions"),
			);
			assert.ok(contextPost, "pi never called /chat/completions");
			assert.equal(contextPost.authorization, `Bearer ${MOCK_KEY}`, "api key reached the provider");
			assert.equal(
				(contextPost.body as { model?: string }).model,
				"hinoki-offensive",
				"the requested model is passed through",
			);
			// pi refreshes on an explicit /hinoki-refresh or interactive session,
			// not in one-shot print mode, so the catalog read is not asserted here.
		} finally {
			await mock.close();
			rmSync(home, { recursive: true, force: true });
		}
	},
);

void test(
	"host compatibility: omp loads the provider and completes",
	{ skip: ompBinary ? false : "omp is not on PATH", timeout: 180_000 },
	async () => {
		const mock = await startMockHinoki({ reply: "omp-mock-ok" });
		const home = mkdtempSync(join(tmpdir(), "omp-host-"));
		try {
			const result = await run(
				ompBinary as string,
				[
					"--no-extensions",
					"-e",
					repoRoot,
					"--model",
					"hinoki/hinoki-offensive",
					"--print",
					"Reply with only the word: hi",
				],
				{
					HOME: home,
					PI_CODING_AGENT_DIR: join(home, "agent"),
					HINOKI_BASE_URL: mock.baseUrl,
					HINOKI_API_KEY: MOCK_KEY,
				},
			);

			assert.equal(result.code, 0, `omp exited ${result.code}: ${result.stderr.slice(0, 1200)}`);
			assert.match(result.stdout, /omp-mock-ok/);

			const completion = mock.requests.find(
				(request) => request.method === "POST" && request.path.endsWith("/chat/completions"),
			);
			assert.ok(completion, "omp never called /chat/completions");
			assert.equal(
				completion.authorization,
				`Bearer ${MOCK_KEY}`,
				"api key reached the provider from HINOKI_API_KEY",
			);
			assert.equal((completion.body as { model?: string }).model, "hinoki-offensive");
			assert.ok(
				mock.requests.some((request) => request.path.endsWith("/models")),
				"omp read /v1/models while loading the extension",
			);
		} finally {
			await mock.close();
			rmSync(home, { recursive: true, force: true });
		}
	},
);
