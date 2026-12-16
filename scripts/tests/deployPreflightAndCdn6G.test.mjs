/**
 * 6G Behavioral Tests — W27 RF Production Preflight Gate & External CDN Zero-Dependency Gate.
 *
 * Covers:
 *   1. preflight-env-check.mjs rejects default/placeholder secrets, low-entropy keys, localhost/wildcard CORS,
 *      shared Dual-DB violation, foreign AWS S3 endpoint, and excessive NTP clock skew; passes on valid RU prod config.
 *   2. CLI exit codes (0 vs 1) for preflight-env-check.mjs on temp .env files.
 *   3. check-external-cdn.mjs catches injected fonts.googleapis.com, cloudflare, jsdelivr, unpkg, github.com;
 *      ignores OSS license comments; passes cleanly on clean local HTML AND real repo apps/web/index.html + dist/.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
	calculateShannonEntropy,
	checkNtpSync,
	parseEnvFile,
	runPreflightCheck,
	validateProductionEnv,
} from "../../deploy/rf-prod/scripts/preflight-env-check.mjs";
import {
	scanHtmlOrAssetContent,
	scanTargetPaths,
} from "../../deploy/rf-prod/scripts/check-external-cdn.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const PREFLIGHT_CLI = path.join(REPO_ROOT, "deploy", "rf-prod", "scripts", "preflight-env-check.mjs");
const CDN_CLI = path.join(REPO_ROOT, "deploy", "rf-prod", "scripts", "check-external-cdn.mjs");

const tempDirs = [];

async function makeTempDir(prefix) {
	const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function makeHighEntropyHex(bytes = 32) {
	return crypto.randomBytes(bytes).toString("hex");
}

function makeValidProdEnv() {
	const tenantPass = makeHighEntropyHex(16);
	const cpPass = makeHighEntropyHex(16);
	return {
		NODE_ENV: "production",
		WEB_ORIGIN: "https://app.dentecrm.ru",
		CORS_ALLOWED_ORIGINS: "https://app.dentecrm.ru,https://portal.dentecrm.ru",
		DATABASE_URL: `postgresql://dente_med:${tenantPass}@10.20.0.10:5432/dente_tenant_med`,
		CONTROL_PLANE_DATABASE_URL: `postgresql://dente_cp:${cpPass}@10.30.0.20:5432/dente_control_plane`,
		PG_TENANT_PASSWORD: tenantPass,
		PG_CONTROL_PLANE_PASSWORD: cpPass,
		VALKEY_PASSWORD: makeHighEntropyHex(16),
		AUTH_TOKEN_SECRET: makeHighEntropyHex(32),
		CLINIC_ENCRYPTION_KEY: makeHighEntropyHex(32),
		VAULT_KEK_HEX: makeHighEntropyHex(32),
		DENTE_SETTINGS_ADMIN_SECRET: makeHighEntropyHex(24),
		DENTE_SCHEDULE_ADMIN_SECRET: makeHighEntropyHex(24),
		DENTE_CLINICAL_ADMIN_SECRET: makeHighEntropyHex(24),
		DENTE_COMMUNICATION_RECEIPT_SECRET: makeHighEntropyHex(24),
		DENTE_WEBHOOK_SECRET: makeHighEntropyHex(24),
		RELAY_AUTH_TOKEN: makeHighEntropyHex(32),
		CONTROL_PLANE_ADMIN_SECRET: makeHighEntropyHex(32),
		WALG_LIBSODIUM_KEY_HEX: makeHighEntropyHex(32),
		RU_DNS_API_TOKEN: crypto.randomBytes(24).toString("hex"),
		AWS_ENDPOINT: "https://s3.ru-1.storage.selcloud.ru",
		AWS_ACCESS_KEY_ID: makeHighEntropyHex(12),
		AWS_SECRET_ACCESS_KEY: makeHighEntropyHex(24),
		ED25519_MANIFEST_PUBLIC_KEY_B64: crypto.randomBytes(44).toString("base64"),
	};
}

const HEALTHY_CHRONYC_OUTPUT = [
	"Reference ID    : 5DB8D822 (ntp1.msk-ix.ru)",
	"Stratum         : 2",
	"System time     : 0.000421300 seconds fast of NTP time",
	"Leap status     : Normal",
].join("\n");

afterEach(async () => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) {
			await fsp.rm(dir, { recursive: true, force: true });
		}
	}
});

describe("W27 RF Production Preflight Gate (preflight-env-check.mjs)", () => {
	it("1. Rejects default/weak secrets, low entropy, localhost/wildcard CORS, shared Dual-DB, and foreign S3", () => {
		const base = makeValidProdEnv();
		const validReport = validateProductionEnv(base);
		assert.equal(validReport.ok, true, `Expected valid env to pass, got: ${JSON.stringify(validReport.errors)}`);

		// Default / forbidden secret patterns
		const withDefaultSecret = validateProductionEnv({
			...base,
			AUTH_TOKEN_SECRET: "changeme-super-long-default-dev-secret-value-123456",
			CLINIC_ENCRYPTION_KEY: "dev-clinic-encryption-key-change-me",
		});
		assert.equal(withDefaultSecret.ok, false);
		assert.equal(
			withDefaultSecret.errors.some((e) => e.key === "AUTH_TOKEN_SECRET" && e.code === "FORBIDDEN_DEFAULT_SECRET"),
			true,
		);
		assert.equal(
			withDefaultSecret.errors.some(
				(e) => e.key === "CLINIC_ENCRYPTION_KEY" && e.code === "FORBIDDEN_DEFAULT_SECRET",
			),
			true,
		);

		// Low entropy repeating key
		const lowEntropyVal = "a".repeat(64);
		assert.equal(calculateShannonEntropy(lowEntropyVal), 0);
		const withLowEntropy = validateProductionEnv({
			...base,
			VAULT_KEK_HEX: lowEntropyVal,
		});
		assert.equal(withLowEntropy.ok, false);
		assert.equal(
			withLowEntropy.errors.some((e) => e.key === "VAULT_KEK_HEX" && e.code === "LOW_SECRET_ENTROPY"),
			true,
		);

		// Localhost & wildcard in CORS
		const withBadCors = validateProductionEnv({
			...base,
			WEB_ORIGIN: "http://localhost:5173",
			CORS_ALLOWED_ORIGINS: "https://app.dentecrm.ru,*",
		});
		assert.equal(withBadCors.ok, false);
		assert.equal(
			withBadCors.errors.some((e) => e.key === "WEB_ORIGIN" && e.code === "LOCALHOST_CORS_FORBIDDEN"),
			true,
		);
		assert.equal(
			withBadCors.errors.some((e) => e.key === "CORS_ALLOWED_ORIGINS" && e.code === "WILDCARD_CORS_FORBIDDEN"),
			true,
		);

		// Dual-DB isolation breach (control plane pointing to tenant DB host)
		const withSharedDb = validateProductionEnv({
			...base,
			CONTROL_PLANE_DATABASE_URL: base.DATABASE_URL,
		});
		assert.equal(withSharedDb.ok, false);
		assert.equal(
			withSharedDb.errors.some((e) => e.code === "DUAL_DB_ISOLATION_VIOLATION"),
			true,
		);

		// Foreign AWS S3 endpoint forbidden under 152-FZ
		const withForeignS3 = validateProductionEnv({
			...base,
			AWS_ENDPOINT: "https://s3.eu-central-1.amazonaws.com",
		});
		assert.equal(withForeignS3.ok, false);
		assert.equal(
			withForeignS3.errors.some((e) => e.code === "FOREIGN_S3_ENDPOINT_FORBIDDEN"),
			true,
		);

		// S77/D6: missing or weak RU_DNS_API_TOKEN must fail the gate (LAN
		// wildcard TLS is DNS-01 only — a bad token surfaces at ACME renewal).
		const { RU_DNS_API_TOKEN: _omit, ...withoutDnsToken } = base;
		const withMissingDnsToken = validateProductionEnv(withoutDnsToken);
		assert.equal(withMissingDnsToken.ok, false);
		assert.equal(
			withMissingDnsToken.errors.some((e) => e.key === "RU_DNS_API_TOKEN" && e.code === "MISSING_SECRET"),
			true,
		);
		const withWeakDnsToken = validateProductionEnv({ ...base, RU_DNS_API_TOKEN: "tok" });
		assert.equal(withWeakDnsToken.ok, false);
		assert.equal(
			withWeakDnsToken.errors.some((e) => e.key === "RU_DNS_API_TOKEN" && e.code === "SECRET_TOO_SHORT"),
			true,
		);
	});

	it("2. Validates NTP synchronization and rejects excessive clock skew or unsynchronized daemon", () => {
		const synced = checkNtpSync({ execFn: () => HEALTHY_CHRONYC_OUTPUT, maxSkewSeconds: 1.0 });
		assert.equal(synced.ok, true);
		assert.equal(synced.code, "NTP_SYNCED");
		assert.equal(synced.skewSeconds < 0.01, true);

		const skewed = checkNtpSync({
			execFn: () => "System time : 4.250000000 seconds slow of NTP time\nLeap status : Normal\n",
			maxSkewSeconds: 1.0,
		});
		assert.equal(skewed.ok, false);
		assert.equal(skewed.code, "NTP_CLOCK_SKEW_EXCEEDED");

		const unsynced = checkNtpSync({
			execFn: () => "System time : 0.000100000 seconds fast of NTP time\nLeap status : Not synchronised\n",
		});
		assert.equal(unsynced.ok, false);
		assert.equal(unsynced.code, "NTP_NOT_SYNCHRONIZED");

		const fullPass = runPreflightCheck({
			env: makeValidProdEnv(),
			execNtpFn: () => HEALTHY_CHRONYC_OUTPUT,
		});
		assert.equal(fullPass.ok, true);
		assert.equal(fullPass.ntp.ok, true);
	});

	it("3. CLI exits non-zero on .env.prod.example (empty secrets) and exits 0 on valid generated prod .env", async () => {
		const examplePath = path.join(REPO_ROOT, "deploy", "rf-prod", ".env.prod.example");
		const sampleEnvText = "NODE_ENV=production\nAUTH_TOKEN_SECRET=\n";
		const parsedSample = parseEnvFile(sampleEnvText);
		assert.equal(parsedSample.NODE_ENV, "production");
		assert.equal(parsedSample.AUTH_TOKEN_SECRET, "");

		const failRun = spawnSync(process.execPath, [PREFLIGHT_CLI, "--env-file", examplePath, "--skip-ntp"], {
			encoding: "utf8",
		});
		assert.equal(failRun.status, 1);
		assert.equal(failRun.stderr.includes("MISSING_SECRET"), true);

		const tmpDir = await makeTempDir("dente-w27-env-");
		const validEnvFile = path.join(tmpDir, ".env.valid");
		const validObj = makeValidProdEnv();
		const lines = Object.entries(validObj).map(([k, v]) => `${k}=${v}`);
		await fsp.writeFile(validEnvFile, `${lines.join("\n")}\n`, "utf8");

		const passRun = spawnSync(process.execPath, [PREFLIGHT_CLI, "--env-file", validEnvFile, "--skip-ntp"], {
			encoding: "utf8",
		});
		assert.equal(passRun.status, 0, `Expected exit 0, stderr=${passRun.stderr}`);
		assert.equal(passRun.stdout.includes("PASS"), true);
	});
});

describe("W27 External Foreign CDN Gate (check-external-cdn.mjs)", () => {
	it("4. Catches injected fonts.googleapis.com, cloudflare, jsdelivr, unpkg, and github.com while passing clean local HTML", async () => {
		const dirtyHtml = [
			"<!doctype html>",
			"<html><head>",
			'  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600">',
			'  <script src="https://cdnjs.cloudflare.com/ajax/libs/alpinejs/3.14.0/cdn.min.js"></script>',
			'  <script src="https://cdn.jsdelivr.net/npm/chart.js"></script>',
			'  <script src="https://unpkg.com/htmx.org@2.0.0"></script>',
			'  <a href="https://github.com/org/repo/releases/latest/download/app.exe">Download</a>',
			"</head><body></body></html>",
		].join("\n");

		const hits = scanHtmlOrAssetContent(dirtyHtml, "dirty.html");
		assert.equal(hits.length, 5);
		const caughtHosts = hits.map((h) => h.host);
		assert.equal(caughtHosts.includes("fonts.googleapis.com"), true);
		assert.equal(caughtHosts.includes("cdnjs.cloudflare.com"), true);
		assert.equal(caughtHosts.includes("cdn.jsdelivr.net"), true);
		assert.equal(caughtHosts.includes("unpkg.com"), true);
		assert.equal(caughtHosts.includes("github.com"), true);

		// OSS license comments in JS bundles must NOT false-positive, while active fetch() MUST fail
		const jsWithCommentOnly = [
			"/* Ported from https://github.com/mapbox/earcut */",
			"// See https://github.com/mrdoob/three.js/pull/123",
			'export const localFontUrl = "/fonts/inter-var.woff2";',
		].join("\n");
		assert.deepEqual(scanHtmlOrAssetContent(jsWithCommentOnly, "vendor.js"), []);

		const jsWithActiveFetch = 'const url = "https://fonts.googleapis.com/css?family=Roboto";\nfetch(url);\n';
		const jsHits = scanHtmlOrAssetContent(jsWithActiveFetch, "bundle.js");
		assert.equal(jsHits.length, 1);
		assert.equal(jsHits[0].host, "fonts.googleapis.com");

		// Clean local HTML passes both API and CLI
		const tmpDir = await makeTempDir("dente-w27-cdn-");
		const cleanHtmlPath = path.join(tmpDir, "index.html");
		await fsp.writeFile(
			cleanHtmlPath,
			'<!doctype html><html><head><link rel="stylesheet" href="/assets/app.css"><script src="/assets/app.js"></script></head><body>OK</body></html>\n',
			"utf8",
		);
		const cleanReport = scanTargetPaths([cleanHtmlPath]);
		assert.equal(cleanReport.ok, true);
		assert.equal(cleanReport.violations.length, 0);

		const dirtyHtmlPath = path.join(tmpDir, "dirty.html");
		await fsp.writeFile(dirtyHtmlPath, dirtyHtml, "utf8");
		const cliFail = spawnSync(process.execPath, [CDN_CLI, dirtyHtmlPath], { encoding: "utf8" });
		assert.equal(cliFail.status, 1);
		assert.match(cliFail.stderr, /fonts\.googleapis\.com/);

		const cliPass = spawnSync(process.execPath, [CDN_CLI, cleanHtmlPath], { encoding: "utf8" });
		assert.equal(cliPass.status, 0, `Expected exit 0, stderr=${cliPass.stderr}`);
	});

	it("5. Real repository apps/web/index.html and apps/web/dist/ contain 0 external foreign CDN references", () => {
		const targets = [path.join(REPO_ROOT, "apps", "web", "index.html")];
		const distDir = path.join(REPO_ROOT, "apps", "web", "dist");
		if (fs.existsSync(distDir)) {
			targets.push(distDir);
		}
		const report = scanTargetPaths(targets);
		assert.equal(
			report.ok,
			true,
			`Unexpected external CDN references in repo web assets: ${JSON.stringify(report.violations)}`,
		);
		assert.equal(report.scannedFiles >= 1, true);
	});

	it("6. S77/D10: forbidden hosts match as exact domains — merged-host names pass, subdomains and dot look-alikes fail", () => {
		// Hosts MERGED into longer names must NOT be flagged (old regex matched
		// any [a-z0-9.-]* prefix glued to the forbidden host)
		assert.deepEqual(scanHtmlOrAssetContent('<script src="https://mygithub.com/x.js"></script>', "x.html"), []);
		assert.deepEqual(scanHtmlOrAssetContent('<script src="https://notunpkg.com/x.js"></script>', "x.html"), []);

		// Subdomains of forbidden hosts ARE flagged
		const subHits = scanHtmlOrAssetContent('<script src="https://cdn.jsdelivr.net/npm/x"></script>', "x.html");
		assert.equal(subHits.length, 1);
		assert.equal(subHits[0].host, "cdn.jsdelivr.net");

		// Most-specific host wins the report (cdnjs.cloudflare.com, not cloudflare.com)
		const cdnjsHits = scanHtmlOrAssetContent('<script src="https://cdnjs.cloudflare.com/x.js"></script>', "x.html");
		assert.equal(cdnjsHits.length, 1);
		assert.equal(cdnjsHits[0].host, "cdnjs.cloudflare.com");

		// Dot look-alikes (github.com.evil.io) stay flagged — conservative gate
		const lookalike = scanHtmlOrAssetContent('<a href="https://github.com.evil.io/steal">x</a>', "x.html");
		assert.equal(lookalike.length, 1);
		assert.equal(lookalike[0].host, "github.com");
	});
});
