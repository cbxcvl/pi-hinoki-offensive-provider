/**
 * Link the host-provided `@earendil-works/*` packages into `node_modules` so
 * `tsc` can resolve their types without installing a physical copy.
 *
 * A physical copy of a host package can bypass pi's extension module mapping
 * (duplicate classes/registries), so the manifest keeps them as optional peers
 * and this script only creates symlinks for typechecking.
 *
 *   node scripts/link-host-types.mjs
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const SCOPE = "@earendil-works";
const REQUIRED = ["pi-ai", "pi-coding-agent"];

/** Base directories that may hold the `@earendil-works` scope. */
function baseDirs() {
	const found = new Set();
	if (process.env.PI_HOST_MODULES) found.add(process.env.PI_HOST_MODULES);

	try {
		const root = execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim();
		if (root) found.add(root);
	} catch {
		// npm is optional here
	}

	// Walk up from the `pi` executable, e.g. <prefix>/lib/node_modules/pi-*/bin/pi.
	try {
		let current = dirname(realpathSync(execFileSync("which", ["pi"], { encoding: "utf8" }).trim()));
		for (let depth = 0; depth < 8; depth += 1) {
			found.add(current);
			found.add(join(current, "node_modules"));
			current = dirname(current);
		}
	} catch {
		// pi may not be on PATH
	}

	return [...found];
}

/** Locate one package, either hoisted or nested inside pi-coding-agent. */
function findPackage(name) {
	for (const base of baseDirs()) {
		for (const candidate of [
			join(base, SCOPE, name),
			join(base, SCOPE, "pi-coding-agent", "node_modules", SCOPE, name),
		]) {
			if (existsSync(join(candidate, "package.json"))) return candidate;
		}
	}
	return undefined;
}

const resolved = new Map();
for (const name of REQUIRED) {
	const found = findPackage(name);
	if (!found) {
		console.warn(
			`[link-host-types] Could not find ${SCOPE}/${name}. Set PI_HOST_MODULES to a directory ` +
				"containing the scope, then rerun.",
		);
		process.exit(0);
	}
	resolved.set(name, found);
}

const nodeModules = resolve("node_modules");
const scopeDir = join(nodeModules, SCOPE);
mkdirSync(scopeDir, { recursive: true });

for (const [name, target] of resolved) {
	const link = join(scopeDir, name);
	if (existsSync(link)) {
		console.log(`[link-host-types] ${link} already exists; leaving it alone.`);
		continue;
	}
	symlinkSync(target, link, "dir");
	console.log(`[link-host-types] ${link} -> ${target}`);
}
