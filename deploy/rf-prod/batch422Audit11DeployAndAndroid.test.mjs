import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { XMLParser } from "fast-xml-parser";
import yaml from "js-yaml";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "../..");

function resolveBashExecutable() {
	if (process.platform !== "win32") return "bash";
	const gitBash = "C:\\Program Files\\Git\\bin\\bash.exe";
	return fs.existsSync(gitBash) ? gitBash : "bash";
}

function toPosixPath(p) {
	if (process.platform !== "win32") return p;
	return p.replace(/\\/g, "/").replace(/^([A-Za-z]):\//, (_m, d) => `/${d.toLowerCase()}/`);
}

function asArray(value) {
	if (value === undefined || value === null) return [];
	return Array.isArray(value) ? value : [value];
}

function loadNetworkSecurityConfig() {
	const xmlPath = path.join(repoRoot, "android/app/src/main/res/xml/network_security_config.xml");
	const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" });
	return parser.parse(fs.readFileSync(xmlPath, "utf8"));
}

function loadProdComposeConfig() {
	const composePath = path.join(repoRoot, "deploy/rf-prod/docker-compose.prod.yml");
	return yaml.load(fs.readFileSync(composePath, "utf8"));
}

function parseDockerCallsLog(logFilePath) {
	const lines = fs.readFileSync(logFilePath, "utf8").split(/\r?\n/).filter(Boolean);
	return lines;
}

function writeAdaptedWalPushScript(markerPath, statusPath, destPath) {
	const walPushPath = path.join(repoRoot, "deploy/rf-prod/postgres/dente-wal-push.sh");
	const origScript = fs.readFileSync(walPushPath, "utf8");
	const adaptedScript = origScript
		.replaceAll("/tmp/walg-last-successful-push", toPosixPath(markerPath))
		.replaceAll("/tmp/walg-archive-status", toPosixPath(statusPath));
	fs.writeFileSync(destPath, adaptedScript, { mode: 0o755 });
}

describe("Batch422 Audit11 P0 — Android TLS XML, RF-Prod Compose YAML, WAL-G sentinel, deploy.sh DATABASE_MIGRATE_URL", () => {
	it("network_security_config.xml parsed AST forbids cleartext on dente.local/clinic.local and isolates user CA to debug-overrides", () => {
		const doc = loadNetworkSecurityConfig();
		const cfg = doc["network-security-config"];
		assert.equal(cfg["base-config"]["@_cleartextTrafficPermitted"], "false");

		const baseCerts = asArray(cfg["base-config"]["trust-anchors"]?.certificates).map((c) => c["@_src"]);
		assert.deepEqual(baseCerts, ["system"]);

		const domainConfigs = asArray(cfg["domain-config"]);
		const cleartextAllowed = new Set();
		const cleartextDenied = new Set();
		const releaseUserCaDomains = [];

		for (const block of domainConfigs) {
			const domains = asArray(block.domain).map((d) => (typeof d === "string" ? d : d["#text"]));
			const allowed = block["@_cleartextTrafficPermitted"] === "true";
			for (const d of domains) {
				if (allowed) cleartextAllowed.add(d);
				else cleartextDenied.add(d);
			}
			const certs = asArray(block["trust-anchors"]?.certificates).map((c) => c["@_src"]);
			if (certs.includes("user")) {
				releaseUserCaDomains.push(...domains);
			}
		}

		assert.equal(cleartextDenied.has("lan.dentecrm.ru"), true);
		assert.equal(cleartextDenied.has("dente.local"), true);
		assert.equal(cleartextDenied.has("clinic.local"), true);
		assert.equal(cleartextAllowed.has("dente.local"), false);
		assert.equal(cleartextAllowed.has("clinic.local"), false);
		assert.deepEqual(releaseUserCaDomains, []);

		const debugCerts = asArray(cfg["debug-overrides"]?.["trust-anchors"]?.certificates).map((c) => c["@_src"]);
		assert.deepEqual(debugCerts, ["system", "user"]);
	});

	it("docker-compose.prod.yml parsed YAML enforces pgbouncer pg_isready, Valkey noeviction, and honest pg18-tenant WAL healthcheck", () => {
		const compose = loadProdComposeConfig();
		const services = compose.services;

		const pgbouncerTest = asArray(services.pgbouncer.healthcheck.test).join(" ");
		assert.equal(pgbouncerTest.includes("pg_isready"), true);
		assert.equal(pgbouncerTest.includes("nc -z"), false);

		const valkeyCmd = asArray(services.valkey.command);
		const policyIdx = valkeyCmd.indexOf("--maxmemory-policy");
		assert.ok(policyIdx >= 0, "Valkey must declare --maxmemory-policy");
		assert.equal(valkeyCmd[policyIdx + 1], "noeviction");

		const hcSpec = asArray(services["pg18-tenant"].healthcheck.test);
		assert.equal(hcSpec[0], "CMD-SHELL");
		const bashBin = resolveBashExecutable();
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b422-hc-"));
		try {
			const markerPath = path.join(tmpDir, "walg-last-successful-push");
			const statusPath = path.join(tmpDir, "walg-archive-status");
			const rawScript = String(hcSpec[1])
				.replaceAll("$$", "$")
				.replaceAll("${PG_TENANT_USER:?PG_TENANT_USER is required}", "pg_user")
				.replaceAll("${PG_TENANT_DB:-dente_tenant_med}", "dente_tenant_med")
				.replaceAll("/tmp/walg-last-successful-push", toPosixPath(markerPath))
				.replaceAll("/tmp/walg-archive-status", toPosixPath(statusPath));

			const binDir = path.join(tmpDir, "bin");
			fs.mkdirSync(binDir, { recursive: true });
			fs.writeFileSync(path.join(binDir, "pg_isready"), "#!/usr/bin/env bash\nexit 0\n", { mode: 0o755 });
			fs.writeFileSync(path.join(binDir, "psql"), "#!/usr/bin/env bash\necho \"${MOCK_ARCHIVER_STATE:-stale}\"\n", { mode: 0o755 });

			const runHc = (mockArchiverState = "stale") =>
				spawnSync(bashBin, ["-c", `export PATH="${toPosixPath(binDir)}:$PATH"; export MOCK_ARCHIVER_STATE="${mockArchiverState}";\n${rawScript}`], {
					encoding: "utf8",
				});

			assert.notEqual(runHc("stale").status, 0);
			assert.equal(runHc("ok").status, 0);

			fs.writeFileSync(markerPath, String(Math.floor(Date.now() / 1000)), "utf8");
			fs.writeFileSync(statusPath, "status=failed ts=100 segment=0001\n", "utf8");
			assert.notEqual(runHc("ok").status, 0);

			fs.writeFileSync(statusPath, "status=ok ts=100 segment=0001\n", "utf8");
			assert.equal(runHc("ok").status, 0);

			fs.writeFileSync(markerPath, String(Math.floor(Date.now() / 1000) - 901), "utf8");
			assert.notEqual(runHc("ok").status, 0);
		} finally {
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	});

	it("dente-wal-push.sh writes status=failed on wal-g error and status=ok + epoch on success", () => {
		const bashBin = resolveBashExecutable();
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b422-walpush-"));
		try {
			const markerPath = path.join(tmpDir, "walg-last-successful-push");
			const statusPath = path.join(tmpDir, "walg-archive-status");
			const adaptedPath = path.join(tmpDir, "dente-wal-push-test.sh");
			writeAdaptedWalPushScript(markerPath, statusPath, adaptedPath);

			const binDir = path.join(tmpDir, "bin");
			fs.mkdirSync(binDir, { recursive: true });
			fs.writeFileSync(path.join(binDir, "wal-g"), "#!/usr/bin/env bash\nexit \"${MOCK_WALG_RC:-0}\"\n", { mode: 0o755 });

			const failRes = spawnSync(
				bashBin,
				["-c", `export PATH="${toPosixPath(binDir)}:$PATH"; export MOCK_WALG_RC=1; sh "${toPosixPath(adaptedPath)}" /wal/0001 0001`],
				{ encoding: "utf8" },
			);
			assert.notEqual(failRes.status, 0);
			assert.equal(fs.existsSync(markerPath), false);
			assert.deepEqual(
				parseDockerCallsLog(statusPath).map((line) => line.replace(/ts=\d+/, "ts=N")),
				["status=failed ts=N segment=0001"],
			);

			const okRes = spawnSync(
				bashBin,
				["-c", `export PATH="${toPosixPath(binDir)}:$PATH"; export MOCK_WALG_RC=0; sh "${toPosixPath(adaptedPath)}" /wal/0002 0002`],
				{ encoding: "utf8" },
			);
			assert.equal(okRes.status, 0);
			const markerEpoch = Number(parseDockerCallsLog(markerPath)[0] ?? "");
			assert.equal(Number.isSafeInteger(markerEpoch) && markerEpoch > 1_700_000_000, true);
			assert.deepEqual(
				parseDockerCallsLog(statusPath).map((line) => line.replace(/ts=\d+/, "ts=N")),
				["status=ok ts=N segment=0002"],
			);
		} finally {
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	});

	it("deploy.sh prefers separate DATABASE_MIGRATE_URL, rejects :6432 in it, and warns on DATABASE_DIRECT_URL fallback", () => {
		const bashBin = resolveBashExecutable();
		const deployPath = path.join(repoRoot, "deploy/rf-prod/deploy.sh");
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b422-deploy-"));
		try {
			const binDir = path.join(tmpDir, "bin");
			const logFile = path.join(tmpDir, "calls.log");
			const preflightStub = path.join(tmpDir, "preflight.mjs");
			fs.mkdirSync(binDir, { recursive: true });
			fs.writeFileSync(preflightStub, "console.log('ok');\n", "utf8");
			fs.writeFileSync(
				path.join(binDir, "docker"),
				`#!/usr/bin/env bash\necho "DOCKER:$*" >> "${toPosixPath(logFile)}"\nif [[ "$1" == "inspect" ]]; then echo "sha256:prev"; exit 0; fi\nexit 0\n`,
				{ mode: 0o755 },
			);
			fs.writeFileSync(path.join(binDir, "curl"), "#!/usr/bin/env bash\nprintf '200'\n", { mode: 0o755 });

			const runDeploy = (envLines) => {
				const envFile = path.join(tmpDir, ".env.case");
				fs.writeFileSync(envFile, envLines.join("\n") + "\n", "utf8");
				fs.writeFileSync(logFile, "", "utf8");
				const res = spawnSync(
					bashBin,
					[
						"-c",
						`export PATH="${toPosixPath(binDir)}:$PATH"; export PREFLIGHT_SCRIPT="${toPosixPath(preflightStub)}"; export READY_TIMEOUT_SECONDS=1; export READY_POLL_INTERVAL_SECONDS=0; bash "${toPosixPath(deployPath)}" --skip-build --skip-walg-check --env-file "${toPosixPath(envFile)}"`,
					],
					{ encoding: "utf8" },
				);
				return { res, calls: parseDockerCallsLog(logFile) };
			};

			const sep = runDeploy([
				"DATABASE_DIRECT_URL=postgresql://runtime_app:pass1@pg18-tenant:5432/dente_tenant_med",
				"DATABASE_MIGRATE_URL=postgresql://schema_owner:pass2@pg18-tenant:5432/dente_tenant_med",
			]);
			assert.equal(sep.res.status, 0, sep.res.stderr + sep.res.stdout);
			const sepMigrateLine = sep.calls.find((line) => line.includes("dist/scripts/migrate.js")) ?? "";
			assert.ok(sepMigrateLine.includes("DATABASE_URL=postgresql://schema_owner:pass2@pg18-tenant:5432/dente_tenant_med"));
			assert.equal(sepMigrateLine.includes("runtime_app"), false);

			const badMig = runDeploy([
				"DATABASE_DIRECT_URL=postgresql://runtime_app:pass1@pg18-tenant:5432/dente_tenant_med",
				"DATABASE_MIGRATE_URL=postgresql://schema_owner:pass2@pgbouncer:6432/dente_tenant_med",
			]);
			assert.notEqual(badMig.res.status, 0);
			assert.match(badMig.res.stderr, /DATABASE_MIGRATE_URL/);

			const fallback = runDeploy([
				"DATABASE_DIRECT_URL=postgresql://runtime_app:pass1@pg18-tenant:5432/dente_tenant_med",
			]);
			assert.equal(fallback.res.status, 0, fallback.res.stderr + fallback.res.stdout);
			assert.match(fallback.res.stdout, /WARNING: DATABASE_MIGRATE_URL is not set/);
			const fallbackMigrateLine = fallback.calls.find((line) => line.includes("dist/scripts/migrate.js")) ?? "";
			assert.ok(fallbackMigrateLine.includes("DATABASE_URL=postgresql://runtime_app:pass1@pg18-tenant:5432/dente_tenant_med"));
		} finally {
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	});
});
