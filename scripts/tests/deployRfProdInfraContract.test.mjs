/**
 * 6G Behavioral Tests — RF-prod deploy contract (S24 fix wave).
 *
 * Guards the F-01/F-02/F-04/F-11 fixes from the S24 deploy dossier:
 *   1. Every key the preflight gate requires exists in .env.prod.example, and
 *      no secret value is pre-filled in the template (F-01).
 *   2. Every `{$VAR}` placeholder the Caddyfile reads is passed into the caddy
 *      container environment by docker-compose.prod.yml (F-04).
 *   3. The pg18-tenant healthcheck marker-freshness expression is valid shell
 *      arithmetic — exits 0 on a fresh marker, non-zero on a stale one, and
 *      never the 5-arg `test` error "unexpected operator" (F-02).
 *   4. The telegram-bot compose references a Dockerfile that exists, does not
 *      use curl in its healthcheck, and carries no default DB credential (F-11).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const ENV_EXAMPLE = path.join(REPO_ROOT, "deploy", "rf-prod", ".env.prod.example");
const PREFLIGHT_SCRIPT = path.join(REPO_ROOT, "deploy", "rf-prod", "scripts", "preflight-env-check.mjs");
const PROD_COMPOSE = path.join(REPO_ROOT, "deploy", "rf-prod", "docker-compose.prod.yml");
const CADDYFILE = path.join(REPO_ROOT, "deploy", "rf-prod", "Caddyfile");
const TELEGRAM_COMPOSE = path.join(REPO_ROOT, "deploy", "docker-compose.telegram-bot.yml");

const tempDirs = [];

afterEach(async () => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		await fsp.rm(dir, { recursive: true, force: true });
	}
});

async function makeTempDir(prefix) {
	const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function parseEnvKeys(content) {
	const keys = new Map();
	for (const line of content.split("\n")) {
		const trimmed = line.trim();
		if (trimmed === "" || trimmed.startsWith("#")) continue;
		const eq = trimmed.indexOf("=");
		if (eq <= 0) continue;
		keys.set(trimmed.slice(0, eq), trimmed.slice(eq + 1));
	}
	return keys;
}

/**
 * Extracts the raw YAML block of one top-level compose service (2-space indent)
 * without pulling in a YAML dependency.
 */
function extractServiceBlock(composeContent, serviceName) {
	const lines = composeContent.split("\n");
	const start = lines.findIndex((l) => l === `  ${serviceName}:`);
	assert.ok(start !== -1, `service "${serviceName}" not found in compose file`);
	let end = lines.length;
	for (let i = start + 1; i < lines.length; i++) {
		if (/^  \S/.test(lines[i])) {
			end = i;
			break;
		}
	}
	return lines.slice(start, end).join("\n");
}

function extractEnvVarNames(serviceBlock) {
	const names = new Set();
	for (const line of serviceBlock.split("\n")) {
		const m = line.match(/^\s*-\s*([A-Z0-9_]+)=/);
		if (m) names.add(m[1]);
	}
	return names;
}

/** Extracts the healthcheck `test` CMD-SHELL string of a service block. */
function extractHealthcheckTest(serviceBlock) {
	const m = serviceBlock.match(/test:\s*\["CMD-SHELL",\s*"((?:[^"\\]|\\.)*)"\]/);
	assert.ok(m, "CMD-SHELL healthcheck test not found in service block");
	return m[1];
}

/**
 * Resolves a compose CMD-SHELL string to plain shell: compose escapes a literal
 * dollar as `$$` and passes `${VAR:...}` interpolations through to the host env.
 */
function resolveComposeShell(cmdShell, varSubstitutions) {
	return cmdShell
		.replaceAll("$$", "$")
		.replace(/\$\{([A-Z0-9_]+)(:[?+-][^}]*)?\}/g, (_all, name) => {
			assert.ok(name in varSubstitutions, `unsubstituted compose variable ${name}`);
			return varSubstitutions[name];
		});
}

describe("S24 deploy contract: env example satisfies the preflight gate (F-01)", () => {
	it("every key required by preflight-env-check.mjs is present in .env.prod.example", () => {
		const preflightSource = fs.readFileSync(PREFLIGHT_SCRIPT, "utf8");
		const requiredKeys = [...preflightSource.matchAll(/\{\s*name:\s*"([A-Z0-9_]+)"/g)].map((m) => m[1]);
		assert.ok(requiredKeys.includes("AWS_ACCESS_KEY_ID"), "preflight must still require AWS_ACCESS_KEY_ID");
		assert.ok(requiredKeys.includes("AWS_SECRET_ACCESS_KEY"), "preflight must still require AWS_SECRET_ACCESS_KEY");

		const exampleKeys = parseEnvKeys(fs.readFileSync(ENV_EXAMPLE, "utf8"));
		const missing = requiredKeys.filter((key) => !exampleKeys.has(key));
		assert.deepEqual(missing, [], "preflight-required keys missing from the env template — an operator copying .env.prod from it would FAIL the preflight gate");
	});

	it("no sensitive value is pre-filled in the template (leak guard)", () => {
		const exampleKeys = parseEnvKeys(fs.readFileSync(ENV_EXAMPLE, "utf8"));
		const sensitive = ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "WALG_LIBSODIUM_KEY_HEX", "AUTH_TOKEN_SECRET", "PG_TENANT_PASSWORD", "RU_DNS_API_TOKEN"];
		const filled = sensitive.filter((key) => exampleKeys.has(key) && exampleKeys.get(key) !== "");
		assert.deepEqual(filled, [], "env template must ship empty secret values only");
	});
});

describe("S24 deploy contract: Caddyfile placeholders reach the caddy container (F-04)", () => {
	it("every {$VAR} used by the Caddyfile is present in the caddy service environment", () => {
		const caddyfile = fs.readFileSync(CADDYFILE, "utf8");
		const compose = fs.readFileSync(PROD_COMPOSE, "utf8");
		const caddyVars = new Set([...caddyfile.matchAll(/\{\$([A-Z0-9_]+)/g)].map((m) => m[1]));
		assert.ok(caddyVars.has("RU_DNS_API_TOKEN"), "Caddyfile must use RU_DNS_API_TOKEN for DNS-01");
		assert.ok(caddyVars.has("RU_DNS_PROVIDER"), "Caddyfile must use RU_DNS_PROVIDER for DNS-01");

		const caddyEnv = extractEnvVarNames(extractServiceBlock(compose, "caddy"));
		const unpassed = [...caddyVars].filter((name) => !caddyEnv.has(name));
		assert.deepEqual(unpassed, [], "Caddyfile placeholders never passed into the caddy container env — DNS-01 wildcard issuance silently runs with an empty token");
	});
});

describe("S24 deploy contract: pg18-tenant healthcheck is valid shell arithmetic (F-02)", () => {
	async function runHealthcheck({ markerAgeSeconds }) {
		const compose = fs.readFileSync(PROD_COMPOSE, "utf8");
		const pgBlock = extractServiceBlock(compose, "pg18-tenant");
		const raw = extractHealthcheckTest(pgBlock);

		const dir = await makeTempDir("dente-pg-healthcheck-");
		const marker = path.join(dir, "walg-last-successful-push");
		await fsp.writeFile(marker, `${Math.floor(Date.now() / 1000) - markerAgeSeconds}\n`);

		// Stub pg_isready so the freshness clause is what is actually under test.
		const stubBin = path.join(dir, "bin");
		await fsp.mkdir(stubBin);
		await fsp.writeFile(path.join(stubBin, "pg_isready"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });

		const script = resolveComposeShell(raw, {
			PG_TENANT_USER: "dente_med_app",
			PG_TENANT_DB: "dente_tenant_med",
		}).replaceAll("/tmp/walg-last-successful-push", marker);

		return spawnSync("sh", ["-c", script], {
			env: { ...process.env, PATH: `${stubBin}:${process.env.PATH}` },
			encoding: "utf8",
		});
	}

	it("passes on a fresh wal-push marker (exit 0, no test-operator error)", async () => {
		const result = await runHealthcheck({ markerAgeSeconds: 60 });
		assert.equal(result.status, 0, `expected healthy on fresh marker, got exit ${result.status}: ${result.stderr}`);
		assert.ok(!/unexpected operator/.test(result.stderr), "5-arg test form detected (F-02 regression): `unexpected operator`");
	});

	it("fails on a stale wal-push marker (archiver stalled => unhealthy)", async () => {
		const result = await runHealthcheck({ markerAgeSeconds: 3600 });
		assert.notEqual(result.status, 0, "healthcheck must fail when the wal-push marker is staler than 900s");
		assert.ok(!/unexpected operator/.test(result.stderr));
	});
});

describe("S24 deploy contract: telegram-bot compose delivery path (F-11)", () => {
	it("builds from a Dockerfile that exists in the repo", () => {
		const compose = fs.readFileSync(TELEGRAM_COMPOSE, "utf8");
		const dockerfileRef = compose.match(/dockerfile:\s*(\S+)/);
		assert.ok(dockerfileRef, "telegram-bot compose must declare a dockerfile");
		// Build context is `..` (repo root) — resolve the dockerfile against it.
		const dockerfile = path.join(REPO_ROOT, dockerfileRef[1]);
		assert.ok(fs.existsSync(dockerfile), `referenced Dockerfile does not exist: ${dockerfileRef[1]}`);
	});

	it("healthcheck uses wget (no curl in node:alpine images)", () => {
		const compose = fs.readFileSync(TELEGRAM_COMPOSE, "utf8");
		const block = extractServiceBlock(compose, "telegram-bot-api");
		const test = extractHealthcheckTest(block);
		assert.ok(!/\bcurl\b/.test(test), "healthcheck depends on curl, which node:alpine does not ship");
		assert.ok(/^wget\b/.test(test), "healthcheck should use wget like the rest of the domain");
	});

	it("carries no default database credential", () => {
		const compose = fs.readFileSync(TELEGRAM_COMPOSE, "utf8");
		assert.ok(!/postgresql:\/\/[^$]*:[^$]*@/.test(compose), "compose must not embed a default DATABASE_URL credential");
	});
});
