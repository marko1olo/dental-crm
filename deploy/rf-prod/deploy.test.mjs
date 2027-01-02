import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const deployScriptPath = path.join(testDir, "deploy.sh");

function resolveBashExecutable() {
	if (process.platform !== "win32") return "bash";
	const gitBash = "C:\\Program Files\\Git\\bin\\bash.exe";
	if (existsSync(gitBash)) return gitBash;
	return "bash";
}

function toPosixPathForBash(p) {
	if (process.platform !== "win32") return p;
	return p.replace(/\\/g, "/").replace(/^([A-Za-z]):\//, (_m, d) => `/${d.toLowerCase()}/`);
}

function createFakeBinaries(binDir, logFile) {
	const logPosix = toPosixPathForBash(logFile);
	const dockerScript = `#!/usr/bin/env bash
set -euo pipefail
echo "DOCKER:$*" >> "${logPosix}"

if [[ "$1" == "inspect" ]]; then
  if [[ "$*" == *"dente-rf-api-1"* ]]; then
    echo "sha256:prev-api-image-id"
    exit 0
  fi
  if [[ "$*" == *"dente-rf-web"* ]]; then
    echo "sha256:prev-web-image-id"
    exit 0
  fi
  exit 1
fi

if [[ "$1" == "tag" || "$1" == "cp" ]]; then
  exit 0
fi

if [[ "$1" == "exec" ]]; then
  if [[ "$*" == *"dente-rf-pg18-tenant"* && "\${MOCK_WALG_PUSH_STATUS:-ok}" == "stale" ]]; then
    echo "walg-last-successful-push is stale" >&2
    exit 1
  fi
  if [[ "$*" == *"dente-rf-wal-g"* && "\${MOCK_WALG_HEARTBEAT_STATUS:-ok}" == "stale" ]]; then
    echo "walg-heartbeat.json is stale" >&2
    exit 1
  fi
  exit 0
fi

if [[ "$1" == "compose" && "$*" == *" run "* && "\${MOCK_MIGRATE_FAIL:-0}" == "1" ]]; then
  echo "migration failed" >&2
  exit 1
fi

exit 0
`;
	const curlScript = `#!/usr/bin/env bash
set -euo pipefail
url="\${@: -1}"
echo "CURL:$url" >> "${logPosix}"
case "$url" in
  *api-1*|*:4101*) printf "%s" "\${MOCK_API1_HTTP:-200}" ;;
  *api-2*|*:4102*) printf "%s" "\${MOCK_API2_HTTP:-200}" ;;
  *web*|*:8080*) printf "%s" "\${MOCK_WEB_HTTP:-200}" ;;
  *) printf "200" ;;
esac
`;
	const dockerPath = path.join(binDir, "docker");
	const curlPath = path.join(binDir, "curl");
	writeFileSync(dockerPath, dockerScript, { encoding: "utf8" });
	writeFileSync(curlPath, curlScript, { encoding: "utf8" });
	chmodSync(dockerPath, 0o755);
	chmodSync(curlPath, 0o755);
}

describe("deploy/rf-prod/deploy.sh rolling deploy & rollback contract", () => {
	const bashBin = resolveBashExecutable();
	let workDir = "";
	let binDir = "";
	let envFile = "";
	let preflightStub = "";
	let logFile = "";

	const execDeploy = (args, extraEnv = {}, overrideEnvFile = envFile) => {
		writeFileSync(logFile, "", "utf8");
		const binPosix = toPosixPathForBash(binDir);
		const deployPosix = toPosixPathForBash(deployScriptPath);
		const envPosix = toPosixPathForBash(overrideEnvFile);
		const preflightPosix = toPosixPathForBash(preflightStub);
		const quotedArgs = args.map((a) => `'${a}'`).join(" ");
		const cmd = `export PATH="${binPosix}:$PATH"; export PREFLIGHT_SCRIPT="${preflightPosix}"; export MOCK_PREFLIGHT_LOG="${toPosixPathForBash(logFile)}"; export READY_TIMEOUT_SECONDS=1; export READY_POLL_INTERVAL_SECONDS=0; bash "${deployPosix}" --env-file "${envPosix}" ${quotedArgs}`;
		const res = spawnSync(bashBin, ["-c", cmd], {
			encoding: "utf8",
			env: {
				...process.env,
				API_1_READY_URL: "http://127.0.0.1:4101/api/health/ready",
				API_2_READY_URL: "http://127.0.0.1:4102/api/health/ready",
				WEB_READY_URL: "http://127.0.0.1:8080/",
				...extraEnv,
			},
		});
		const calls = existsSync(logFile)
			? readFileSync(logFile, "utf8").split(/\r?\n/).filter(Boolean)
			: [];
		return { res, calls };
	};

	before(() => {
		workDir = mkdtempSync(path.join(tmpdir(), "dente-rf-deploy-test-"));
		binDir = path.join(workDir, "bin");
		logFile = path.join(workDir, "calls.log");
		envFile = path.join(workDir, ".env.test");
		preflightStub = path.join(workDir, "preflight-stub.mjs");

		spawnSync(bashBin, ["-c", `mkdir -p "${toPosixPathForBash(binDir)}"`], { encoding: "utf8" });
		createFakeBinaries(binDir, logFile);

		writeFileSync(
			preflightStub,
			`import { appendFileSync } from "node:fs";
if (process.env.MOCK_PREFLIGHT_LOG) {
  appendFileSync(process.env.MOCK_PREFLIGHT_LOG, "PREFLIGHT:" + process.argv.slice(2).join(" ") + "\\n");
}
if (process.env.MOCK_PREFLIGHT_FAIL === "1") {
  console.error("MOCK PREFLIGHT FAIL");
  process.exit(1);
}
console.log("PASS: stub preflight");
`,
			"utf8",
		);
		writeFileSync(
			envFile,
			[
				"DENTE_API_IMAGE=dente-api:rf-prod-v2",
				"DENTE_WEB_IMAGE=dente-web:rf-prod-v2",
				"PREV_API_TAG=dente-api:rf-prod-prev",
				"PREV_WEB_TAG=dente-web:rf-prod-prev",
				"DATABASE_DIRECT_URL=postgresql://dente_app:secret@pg18-tenant:5432/dente_tenant_med",
			].join("\n") + "\n",
			"utf8",
		);
	});

	after(() => {
		if (workDir) {
			rmSync(workDir, { recursive: true, force: true });
		}
	});

	it("verifies dry-run, 503 rollback on api-1 & api-2, WAL gate, PgBouncer guard, migration failure, and happy rollout order", () => {
		// 1. --dry-run exits 0 with zero docker mutations
		const dryRun = execDeploy(["--dry-run"]);
		assert.equal(dryRun.res.status, 0, dryRun.res.stderr + dryRun.res.stdout);
		assert.ok(dryRun.res.stdout.includes("[DRY-RUN]"));
		assert.ok(dryRun.res.stdout.includes("DATABASE_DIRECT_URL"));
		assert.ok(dryRun.res.stdout.includes("7 days"));
		assert.equal(dryRun.calls.some((line) => line.startsWith("DOCKER:")), false);
		assert.ok(dryRun.calls.some((line) => line.startsWith("PREFLIGHT:")));

		// 2. HTTP 503 on dente-api-1 triggers rollback() to PREV_API_TAG and NEVER touches dente-api-2 or dente-web
		const failApi1 = execDeploy(["--skip-build"], {
			MOCK_API1_HTTP: "503",
			MOCK_API2_HTTP: "200",
			MOCK_WEB_HTTP: "200",
		});
		assert.notEqual(failApi1.res.status, 0, "Deploy must exit non-zero when api-1 returns 503");
		assert.ok(failApi1.res.stderr.includes("rollback()"));
		assert.ok(failApi1.calls.some((l) => l.includes("DOCKER:tag dente-api:rf-prod-prev dente-api:rf-prod-v2")));
		assert.equal(failApi1.calls.filter((l) => l.includes("up -d --no-build --no-deps dente-api-1")).length, 2);
		assert.equal(failApi1.calls.some((l) => l.includes("dente-api-2")), false);
		assert.equal(failApi1.calls.some((l) => l.includes("up -d --no-build --no-deps dente-web")), false);

		// 3. HTTP 503 on dente-api-2 rolls back BOTH api-1 and api-2 without touching dente-web
		const failApi2 = execDeploy(["--skip-build"], {
			MOCK_API1_HTTP: "200",
			MOCK_API2_HTTP: "503",
			MOCK_WEB_HTTP: "200",
		});
		assert.notEqual(failApi2.res.status, 0);
		assert.ok(failApi2.calls.some((l) => l.includes("DOCKER:tag dente-api:rf-prod-prev dente-api:rf-prod-v2")));
		assert.equal(failApi2.calls.filter((l) => l.includes("up -d --no-build --no-deps dente-api-1")).length, 2);
		assert.equal(failApi2.calls.filter((l) => l.includes("up -d --no-build --no-deps dente-api-2")).length, 2);
		assert.equal(failApi2.calls.some((l) => l.includes("up -d --no-build --no-deps dente-web")), false);

		// 4. Stale WAL push marker aborts before migrations or container updates
		const staleWal = execDeploy(["--skip-build"], { MOCK_WALG_PUSH_STATUS: "stale" });
		assert.notEqual(staleWal.res.status, 0);
		assert.ok(staleWal.res.stderr.includes("WAL push freshness gate failed"));
		assert.equal(staleWal.calls.some((l) => l.includes("migrate.js")), false);
		assert.equal(staleWal.calls.some((l) => l.includes("up -d")), false);

		// 5. Rejects PgBouncer :6432 DATABASE_DIRECT_URL before touching WAL or Docker
		const badEnv = path.join(workDir, ".env.bad-direct");
		writeFileSync(
			badEnv,
			"DATABASE_DIRECT_URL=postgresql://dente_app:secret@pgbouncer:6432/dente_tenant_med\n",
			"utf8",
		);
		const badDirect = execDeploy(["--dry-run"], {}, badEnv);
		assert.notEqual(badDirect.res.status, 0);
		assert.ok(badDirect.res.stderr.includes("PgBouncer"));

		// 6. Migration failure exits non-zero and leaves live replicas untouched
		const failMigrate = execDeploy(["--skip-build"], { MOCK_MIGRATE_FAIL: "1" });
		assert.notEqual(failMigrate.res.status, 0);
		assert.ok(failMigrate.res.stderr.includes("live replicas were NOT modified"));
		assert.equal(failMigrate.calls.some((l) => l.includes("up -d")), false);

		// 7. Happy path executes exact order: preflight -> wal -> migrate -> api-1 -> api-2 -> web
		const archiveDir = path.join(workDir, "web-assets-archive");
		const happy = execDeploy(["--skip-build"], {
			MOCK_API1_HTTP: "200",
			MOCK_API2_HTTP: "200",
			MOCK_WEB_HTTP: "200",
			WEB_ASSETS_ARCHIVE_DIR: toPosixPathForBash(archiveDir),
		});
		assert.equal(happy.res.status, 0, happy.res.stderr + happy.res.stdout);
		const steps = [
			happy.calls.findIndex((l) => l.startsWith("PREFLIGHT:")),
			happy.calls.findIndex((l) => l.includes("dente-rf-pg18-tenant")),
			happy.calls.findIndex((l) => l.includes("dente-rf-wal-g")),
			happy.calls.findIndex((l) => l.includes("dist/scripts/migrate.js")),
			happy.calls.findIndex((l) => l.includes("up -d --no-build --no-deps dente-api-1")),
			happy.calls.findIndex((l) => l.includes("CURL:http://127.0.0.1:4101/api/health/ready")),
			happy.calls.findIndex((l) => l.includes("up -d --no-build --no-deps dente-api-2")),
			happy.calls.findIndex((l) => l.includes("CURL:http://127.0.0.1:4102/api/health/ready")),
			happy.calls.findIndex((l) => l.startsWith("DOCKER:cp ")),
			happy.calls.findIndex((l) => l.includes("up -d --no-build --no-deps dente-web")),
			happy.calls.findIndex((l) => l.includes("CURL:http://127.0.0.1:8080/")),
		];
		for (let i = 0; i < steps.length; i += 1) {
			assert.ok(steps[i] >= 0, `Missing expected step index ${i} in calls: ${happy.calls.join(" | ")}`);
			if (i > 0) {
				assert.ok(steps[i - 1] < steps[i], `Step ${i - 1} must precede step ${i}`);
			}
		}

		// Direct spawnSync sanity check confirming bash executes deploy.sh syntax cleanly
		const syntaxCheck = spawnSync(bashBin, ["-n", toPosixPathForBash(deployScriptPath)], { encoding: "utf8" });
		assert.equal(syntaxCheck.status, 0, syntaxCheck.stderr);

		// 8. Explicit RU_TRUSTED_CA_BUNDLE_PATH pointing to missing file or directory fails closed
		const missingCaEnv = path.join(workDir, ".env.missing-ca");
		writeFileSync(
			missingCaEnv,
			[
				"DATABASE_DIRECT_URL=postgresql://dente_app:secret@pg18-tenant:5432/dente_tenant_med",
				`RU_TRUSTED_CA_BUNDLE_PATH=${toPosixPathForBash(path.join(workDir, "nonexistent.pem"))}`,
			].join("\n") + "\n",
			"utf8",
		);
		const missingCaRes = execDeploy(["--skip-build"], {}, missingCaEnv);
		assert.notEqual(missingCaRes.res.status, 0);
		assert.ok(missingCaRes.res.stderr.includes("does not exist"));

		const dirCaEnv = path.join(workDir, ".env.dir-ca");
		writeFileSync(
			dirCaEnv,
			[
				"DATABASE_DIRECT_URL=postgresql://dente_app:secret@pg18-tenant:5432/dente_tenant_med",
				`RU_TRUSTED_CA_BUNDLE_PATH=${toPosixPathForBash(binDir)}`,
			].join("\n") + "\n",
			"utf8",
		);
		const dirCaRes = execDeploy(["--skip-build"], {}, dirCaEnv);
		assert.notEqual(dirCaRes.res.status, 0);
		assert.ok(dirCaRes.res.stderr.includes("is a directory"));
	});
});
