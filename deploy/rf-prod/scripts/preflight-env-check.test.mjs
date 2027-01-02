/**
 * Behavioral tests for RF-Prod preflight-env-check.mjs:
 *   - Offline Ed25519 license public keys (JSON map, JSON array, single PEM + KEY_ID)
 *   - Strict rejection of malformed JSON, empty ring, duplicate keyId, RSA/garbage PEM, placeholder values (without leaking PEM)
 *   - DENTE_PROCESS_ROLE allowlist ("all" | "api" | "worker") and rejection of unknown roles
 *   - Mismatched boolean flag warnings (TRUST_PROXY, DENTE_TRUST_PROXY, DENTE_DISABLE_MDNS, DISABLE_LAN_MESH)
 *   - CLI exit codes (0 on valid .env, 1 on invalid license JSON or process role)
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
	VALID_DENTE_PROCESS_ROLES,
	validateProductionEnv,
} from "./preflight-env-check.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PREFLIGHT_CLI = path.join(__dirname, "preflight-env-check.mjs");

const tempDirs = [];

async function makeTempDir() {
	const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-preflight-test-"));
	tempDirs.push(dir);
	return dir;
}

function hex(bytes = 32) {
	return crypto.randomBytes(bytes).toString("hex");
}

function makeEd25519KeyPairPem() {
	const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519", {
		publicKeyEncoding: { type: "spki", format: "pem" },
		privateKeyEncoding: { type: "pkcs8", format: "pem" },
	});
	return {
		publicPem: String(publicKey).trim(),
		privatePem: String(privateKey).trim(),
	};
}

function makeEd25519PublicPem() {
	return makeEd25519KeyPairPem().publicPem;
}

function makeRsaPublicPem() {
	const { publicKey } = crypto.generateKeyPairSync("rsa", {
		modulusLength: 2048,
		publicKeyEncoding: { type: "spki", format: "pem" },
		privateKeyEncoding: { type: "pkcs8", format: "pem" },
	});
	return String(publicKey).trim();
}

function makeValidBaseEnv() {
	const tenantPass = hex(16);
	const cpPass = hex(16);
	return {
		NODE_ENV: "production",
		WEB_ORIGIN: "https://app.dentecrm.ru",
		CORS_ALLOWED_ORIGINS: "https://app.dentecrm.ru,https://portal.dentecrm.ru",
		PG_TENANT_DB: "dente_tenant_med",
		PG_CONTROL_PLANE_DB: "dente_control_plane",
		DATABASE_URL: `postgresql://dente_med_runtime:${tenantPass}@10.20.0.10:5432/dente_tenant_med`,
		CONTROL_PLANE_DATABASE_URL: `postgresql://dente_cp_app:${cpPass}@10.30.0.20:5432/dente_control_plane`,
		PG_TENANT_USER: "dente_med_admin",
		PG_TENANT_PASSWORD: tenantPass,
		PG_TENANT_APP_USER: "dente_med_runtime",
		PG_TENANT_APP_PASSWORD: hex(16),
		PG_CONTROL_PLANE_PASSWORD: cpPass,
		VALKEY_PASSWORD: hex(16),
		AUTH_TOKEN_SECRET: hex(32),
		CLINIC_ENCRYPTION_KEY: hex(32),
		VAULT_KEK_HEX: hex(32),
		DENTE_SETTINGS_ADMIN_SECRET: hex(24),
		DENTE_SCHEDULE_ADMIN_SECRET: hex(24),
		DENTE_CLINICAL_ADMIN_SECRET: hex(24),
		DENTE_COMMUNICATION_RECEIPT_SECRET: hex(24),
		DENTE_WEBHOOK_SECRET: hex(24),
		RELAY_AUTH_TOKEN: hex(32),
		CONTROL_PLANE_ADMIN_SECRET: hex(32),
		WALG_LIBSODIUM_KEY_HEX: hex(32),
		AWS_ENDPOINT: "https://s3.ru-1.storage.selcloud.ru",
		AWS_ACCESS_KEY_ID: hex(12),
		AWS_SECRET_ACCESS_KEY: hex(24),
		ED25519_MANIFEST_PUBLIC_KEY_B64: crypto.randomBytes(44).toString("base64"),
		RELAY_MANIFEST_ED25519_PRIVATE_KEY: hex(32),
		RELAY_MANIFEST_ED25519_PUBLIC_KEY: hex(32),
		DENTE_PROCESS_ROLE: "api",
		DENTE_DISABLE_MDNS: "1",
		DENTE_DISABLE_LAN_DISCOVERY: "1",
		DISABLE_LAN_MESH: "true",
		TRUST_PROXY: "1",
		DENTE_TRUST_PROXY: "true",
	};
}

afterEach(async () => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) {
			await fsp.rm(dir, { recursive: true, force: true });
		}
	}
});

describe("RF-Prod preflight-env-check.mjs: Ed25519 license keys, process role & runtime flags", () => {
	const { publicPem: edPem, privatePem: edPrivatePem } = makeEd25519KeyPairPem();
	const edPem2 = makeEd25519PublicPem();
	const rsaPem = makeRsaPublicPem();

	it("accepts valid JSON map, JSON array, and single PEM + KEY_ID forms", () => {
		assert.deepEqual([...VALID_DENTE_PROCESS_ROLES].sort(), ["all", "api", "worker"]);

		const mapRes = validateProductionEnv({
			...makeValidBaseEnv(),
			DENTE_LICENSE_PUBLIC_KEYS_JSON: JSON.stringify({ "dente-cp-ed25519-v1": edPem }),
			DENTE_PROCESS_ROLE: " ALL ",
		});
		assert.equal(mapRes.ok, true, JSON.stringify(mapRes.errors));
		assert.equal(
			mapRes.warnings.some((w) => w.includes("DENTE_LICENSE_PUBLIC_KEYS_JSON")),
			false,
		);

		const arrRes = validateProductionEnv({
			...makeValidBaseEnv(),
			DENTE_LICENSE_PUBLIC_KEYS_JSON: JSON.stringify([
				{ keyId: "k1", publicKeyPem: edPem },
				{ keyId: "k2", publicKeyPem: edPem2 },
			]),
			DENTE_PROCESS_ROLE: "worker",
		});
		assert.equal(arrRes.ok, true, JSON.stringify(arrRes.errors));

		const singleRes = validateProductionEnv({
			...makeValidBaseEnv(),
			DENTE_LICENSE_PUBLIC_KEY_PEM: edPem,
			DENTE_LICENSE_PUBLIC_KEY_ID: "dente-cp-ed25519-v1",
		});
		assert.equal(singleRes.ok, true, JSON.stringify(singleRes.errors));
	});

	it("warns (without failing) when no offline license public key is configured", () => {
		const res = validateProductionEnv(makeValidBaseEnv());
		assert.equal(res.ok, true, JSON.stringify(res.errors));
		assert.equal(
			res.warnings.some((w) => w.includes("DENTE_LICENSE_PUBLIC_KEYS_JSON")),
			true,
		);
	});

	it("rejects malformed JSON, empty/duplicate entries, non-Ed25519 keys, and placeholders without leaking raw values", () => {
		const base = makeValidBaseEnv();
		const leakedMarker = "changeme-do-not-leak-license-value";

		const badJson = validateProductionEnv({
			...base,
			DENTE_LICENSE_PUBLIC_KEYS_JSON: `{"broken": "${leakedMarker}"`,
		});
		assert.equal(badJson.ok, false);
		assert.equal(badJson.errors.some((e) => e.code === "INVALID_LICENSE_PUBLIC_KEYS_JSON"), true);
		assert.equal(JSON.stringify(badJson).includes(leakedMarker), false);

		const emptyObj = validateProductionEnv({ ...base, DENTE_LICENSE_PUBLIC_KEYS_JSON: "{}" });
		assert.equal(emptyObj.ok, false);
		assert.equal(emptyObj.errors.some((e) => e.code === "INVALID_LICENSE_PUBLIC_KEYS_JSON"), true);

		const emptyArr = validateProductionEnv({ ...base, DENTE_LICENSE_PUBLIC_KEYS_JSON: "[]" });
		assert.equal(emptyArr.ok, false);
		assert.equal(emptyArr.errors.some((e) => e.code === "INVALID_LICENSE_PUBLIC_KEYS_JSON"), true);

		const dupArr = validateProductionEnv({
			...base,
			DENTE_LICENSE_PUBLIC_KEYS_JSON: JSON.stringify([
				{ keyId: "dup-1", publicKeyPem: edPem },
				{ keyId: "dup-1", publicKeyPem: edPem2 },
			]),
		});
		assert.equal(dupArr.ok, false);
		assert.equal(
			dupArr.errors.some((e) => e.code === "INVALID_LICENSE_PUBLIC_KEYS_JSON" && e.message.includes("dup-1")),
			true,
		);

		const rsaInJson = validateProductionEnv({
			...base,
			DENTE_LICENSE_PUBLIC_KEYS_JSON: JSON.stringify({ "rsa-key": rsaPem }),
		});
		assert.equal(rsaInJson.ok, false);
		assert.equal(
			rsaInJson.errors.some((e) => e.code === "INVALID_LICENSE_PUBLIC_KEY_PEM" && e.message.includes("rsa")),
			true,
		);

		const placeholderPem = validateProductionEnv({
			...base,
			DENTE_LICENSE_PUBLIC_KEY_PEM: leakedMarker,
		});
		assert.equal(placeholderPem.ok, false);
		assert.equal(
			placeholderPem.errors.some((e) => e.key === "DENTE_LICENSE_PUBLIC_KEY_PEM" && e.code === "FORBIDDEN_DEFAULT_SECRET"),
			true,
		);
		assert.equal(JSON.stringify(placeholderPem).includes(leakedMarker), false);

		const escapedNewlinePem = validateProductionEnv({
			...base,
			DENTE_LICENSE_PUBLIC_KEY_PEM: edPem.replaceAll("\n", "\\n"),
		});
		assert.equal(escapedNewlinePem.ok, false);
		assert.equal(
			escapedNewlinePem.errors.some((e) => e.key === "DENTE_LICENSE_PUBLIC_KEY_PEM" && e.code === "INVALID_LICENSE_PUBLIC_KEY_PEM"),
			true,
		);

		const privateKeyInPublicEnv = validateProductionEnv({
			...base,
			DENTE_LICENSE_PUBLIC_KEY_PEM: edPrivatePem,
		});
		assert.equal(privateKeyInPublicEnv.ok, false);
		assert.equal(
			privateKeyInPublicEnv.errors.some(
				(e) => e.key === "DENTE_LICENSE_PUBLIC_KEY_PEM" && e.code === "PRIVATE_KEY_IN_PUBLIC_KEY_ENV",
			),
			true,
		);
		assert.equal(JSON.stringify(privateKeyInPublicEnv).includes(edPrivatePem.slice(27, 60)), false);

		const privateKeyInJsonEnv = validateProductionEnv({
			...base,
			DENTE_LICENSE_PUBLIC_KEYS_JSON: JSON.stringify({ "leaked-priv": edPrivatePem }),
		});
		assert.equal(privateKeyInJsonEnv.ok, false);
		assert.equal(
			privateKeyInJsonEnv.errors.some(
				(e) => e.key === "DENTE_LICENSE_PUBLIC_KEYS_JSON" && e.code === "PRIVATE_KEY_IN_PUBLIC_KEY_ENV",
			),
			true,
		);

		const encryptedPrivateKeyEnv = validateProductionEnv({
			...base,
			DENTE_LICENSE_PUBLIC_KEY_PEM: "-----BEGIN ENCRYPTED PRIVATE KEY-----\nMIIF...\n-----END ENCRYPTED PRIVATE KEY-----",
		});
		assert.equal(encryptedPrivateKeyEnv.ok, false);
		assert.equal(
			encryptedPrivateKeyEnv.errors.some(
				(e) => e.key === "DENTE_LICENSE_PUBLIC_KEY_PEM" && e.code === "PRIVATE_KEY_IN_PUBLIC_KEY_ENV",
			),
			true,
		);

		const badUserPass = validateProductionEnv({
			...base,
			DATABASE_URL: `postgresql://postgres:${base.PG_TENANT_APP_PASSWORD}@10.20.0.10:5432/dente_tenant_med`,
			PG_TENANT_PASSWORD: "postgres",
		});
		assert.equal(badUserPass.ok, false);
		assert.equal(
			badUserPass.errors.some((e) => e.key === "DATABASE_URL" && e.code === "RUNTIME_DB_SUPERUSER_FORBIDDEN"),
			true,
		);
		assert.equal(
			badUserPass.errors.some((e) => e.key === "PG_TENANT_PASSWORD" && e.code === "FORBIDDEN_DEFAULT_SECRET"),
			true,
		);
	});

	it("rejects invalid DENTE_PROCESS_ROLE and warns on mismatched boolean flag conventions", () => {
		const base = makeValidBaseEnv();

		const badRole = validateProductionEnv({ ...base, DENTE_PROCESS_ROLE: "scheduler" });
		assert.equal(badRole.ok, false);
		assert.equal(
			badRole.errors.some((e) => e.key === "DENTE_PROCESS_ROLE" && e.code === "INVALID_DENTE_PROCESS_ROLE"),
			true,
		);

		const mismatchedFlags = validateProductionEnv({
			...base,
			TRUST_PROXY: "true",
			DENTE_TRUST_PROXY: "1",
			DENTE_DISABLE_MDNS: "true",
			DISABLE_LAN_MESH: "1",
			DENTE_DISABLE_LAN_DISCOVERY: "yes",
			DENTE_LICENSE_PUBLIC_KEY_PEM: edPem,
			DENTE_LICENSE_PUBLIC_KEY_ID: "   ",
		});
		assert.equal(mismatchedFlags.ok, true, JSON.stringify(mismatchedFlags.errors));
		for (const expectedKey of [
			"TRUST_PROXY",
			"DENTE_TRUST_PROXY",
			"DENTE_DISABLE_MDNS",
			"DISABLE_LAN_MESH",
			"DENTE_DISABLE_LAN_DISCOVERY",
			"DENTE_LICENSE_PUBLIC_KEY_ID",
		]) {
			assert.equal(
				mismatchedFlags.warnings.some((w) => w.includes(expectedKey)),
				true,
				`Expected warning for ${expectedKey}, got: ${JSON.stringify(mismatchedFlags.warnings)}`,
			);
		}
	});

	it("CLI exits 0 on valid .env with JSON Ed25519 keys and exits 1 on malformed keys or invalid process role", async () => {
		const dir = await makeTempDir();
		const validObj = {
			...makeValidBaseEnv(),
			DENTE_LICENSE_PUBLIC_KEYS_JSON: `'${JSON.stringify({ "dente-cp-ed25519-v1": edPem })}'`,
		};
		const validPath = path.join(dir, ".env.ok");
		await fsp.writeFile(
			validPath,
			`${Object.entries(validObj).map(([k, v]) => `${k}=${v}`).join("\n")}\n`,
			"utf8",
		);
		const passCli = spawnSync(process.execPath, [PREFLIGHT_CLI, "--env-file", validPath, "--skip-ntp"], {
			encoding: "utf8",
		});
		assert.equal(passCli.status, 0, `Expected exit 0, stderr=${passCli.stderr}`);
		assert.match(passCli.stdout, /PASS:/);

		const badKeysPath = path.join(dir, ".env.bad-keys");
		await fsp.writeFile(
			badKeysPath,
			`${Object.entries({ ...makeValidBaseEnv(), DENTE_LICENSE_PUBLIC_KEYS_JSON: "'{not-json'" }).map(([k, v]) => `${k}=${v}`).join("\n")}\n`,
			"utf8",
		);
		const badKeysCli = spawnSync(process.execPath, [PREFLIGHT_CLI, "--env-file", badKeysPath, "--skip-ntp"], {
			encoding: "utf8",
		});
		assert.equal(badKeysCli.status, 1);
		assert.match(badKeysCli.stderr, /INVALID_LICENSE_PUBLIC_KEYS_JSON/);

		const badRolePath = path.join(dir, ".env.bad-role");
		await fsp.writeFile(
			badRolePath,
			`${Object.entries({ ...makeValidBaseEnv(), DENTE_PROCESS_ROLE: "cron_only" }).map(([k, v]) => `${k}=${v}`).join("\n")}\n`,
			"utf8",
		);
		const badRoleCli = spawnSync(process.execPath, [PREFLIGHT_CLI, "--env-file", badRolePath, "--skip-ntp"], {
			encoding: "utf8",
		});
		assert.equal(badRoleCli.status, 1);
		assert.match(badRoleCli.stderr, /INVALID_DENTE_PROCESS_ROLE/);
	});

	it("rejects NODE_TLS_REJECT_UNAUTHORIZED=0, private keys / invalid CA bundle, and warns on missing CA bundle path", async () => {
		const base = makeValidBaseEnv();
		const insecureTls = validateProductionEnv({
			...base,
			NODE_TLS_REJECT_UNAUTHORIZED: "0",
		});
		assert.equal(insecureTls.ok, false);
		assert.equal(
			insecureTls.errors.some(
				(e) =>
					e.key === "NODE_TLS_REJECT_UNAUTHORIZED" &&
					e.code === "INSECURE_TLS_VERIFICATION_DISABLED",
			),
			true,
		);

		const dir = await makeTempDir();
		const missingPath = path.join(dir, "absent-russian-trusted-ca.pem");
		const missingCa = validateProductionEnv({
			...base,
			NODE_EXTRA_CA_CERTS: missingPath,
		});
		assert.equal(missingCa.ok, true, JSON.stringify(missingCa.errors));
		assert.equal(
			missingCa.warnings.some((w) => w.includes("NODE_EXTRA_CA_CERTS")),
			true,
		);

		const privKeyPath = path.join(dir, "bad-priv.pem");
		await fsp.writeFile(privKeyPath, edPrivatePem, "utf8");
		const privKeyRes = validateProductionEnv({
			...base,
			NODE_EXTRA_CA_CERTS: privKeyPath,
		});
		assert.equal(privKeyRes.ok, false);
		assert.equal(
			privKeyRes.errors.some((e) => e.code === "PRIVATE_KEY_IN_CA_BUNDLE"),
			true,
		);

		const garbagePath = path.join(dir, "bad-bundle.pem");
		await fsp.writeFile(garbagePath, "not a pem certificate", "utf8");
		const garbageRes = validateProductionEnv({
			...base,
			NODE_EXTRA_CA_CERTS: garbagePath,
		});
		assert.equal(garbageRes.ok, false);
		assert.equal(
			garbageRes.errors.some((e) => e.code === "INVALID_CA_BUNDLE"),
			true,
		);

		const cliFailPath = path.join(dir, ".env.tls-fail");
		await fsp.writeFile(
			cliFailPath,
			`${Object.entries({ ...base, NODE_TLS_REJECT_UNAUTHORIZED: "0" }).map(([k, v]) => `${k}=${v}`).join("\n")}\n`,
			"utf8",
		);
		const failCli = spawnSync(process.execPath, [PREFLIGHT_CLI, "--env-file", cliFailPath, "--skip-ntp"], {
			encoding: "utf8",
		});
		assert.equal(failCli.status, 1);
		assert.match(failCli.stderr, /INSECURE_TLS_VERIFICATION_DISABLED/);
	});

	it("validates --profile rf_phi/rf_cp/sealed_vps, rejects RELAY_MANIFEST_ED25519_PRIVATE_KEY on rf_phi, M2M placeholders, backup/low-spec enums, embed wildcards, and BIP-39 mnemonic", async () => {
		const validMnemonic = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
		const badChecksumMnemonic = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon";
		const tenantPass = hex(16);
		const cpPass = hex(16);

		// rf_phi profile: passes WITHOUT control-plane/relay-private-key vars
		const rfPhiEnv = {
			NODE_ENV: "production",
			WEB_ORIGIN: "https://app.dentecrm.ru",
			CORS_ALLOWED_ORIGINS: "https://app.dentecrm.ru",
			DATABASE_URL: `postgresql://dente_med_runtime:${tenantPass}@10.20.0.10:5432/dente_tenant_med`,
			PG_TENANT_USER: "dente_med_admin",
			PG_TENANT_PASSWORD: tenantPass,
			PG_TENANT_APP_USER: "dente_med_runtime",
			VALKEY_PASSWORD: hex(16),
			AUTH_TOKEN_SECRET: hex(32),
			CLINIC_ENCRYPTION_KEY: hex(32),
			VAULT_KEK_HEX: hex(32),
			DENTE_SETTINGS_ADMIN_SECRET: hex(24),
			DENTE_SCHEDULE_ADMIN_SECRET: hex(24),
			DENTE_CLINICAL_ADMIN_SECRET: hex(24),
			DENTE_COMMUNICATION_RECEIPT_SECRET: hex(24),
			DENTE_WEBHOOK_SECRET: hex(24),
			WALG_LIBSODIUM_KEY_HEX: hex(32),
			AWS_ENDPOINT: "https://s3.ru-1.storage.selcloud.ru",
			AWS_ACCESS_KEY_ID: hex(12),
			AWS_SECRET_ACCESS_KEY: hex(24),
			ED25519_MANIFEST_PUBLIC_KEY_B64: crypto.randomBytes(44).toString("base64"),
			RELAY_MANIFEST_ED25519_PUBLIC_KEY: hex(32),
			DENTE_BACKUP_MODE: "s3",
			DENTE_CLOUD_BACKUP_MNEMONIC: validMnemonic,
			DENTE_LOW_SPEC: "1",
			DENTE_LAN_MESH_SECRET: hex(24),
			DENTE_SYNC_REPLICATION_SECRET: hex(24),
			DENTE_MOBILE_COMPANION_SECRET: hex(24),
			DENTE_PBX_BRIDGE_SECRET: hex(24),
			DENTE_OFFSITE_BACKUP_TOKEN: hex(24),
			DENTE_WARM_STANDBY_HMAC_SECRET: hex(24),
			DENTE_WARM_STANDBY_PULL_TOKEN: hex(24),
			DENTE_EMBED_FRAME_ANCESTORS: "'self' https://clinic.example.com",
		};
		const phiOk = validateProductionEnv(rfPhiEnv, { profile: "rf_phi" });
		assert.equal(phiOk.ok, true, JSON.stringify(phiOk.errors));

		// rf_phi MUST reject RELAY_MANIFEST_ED25519_PRIVATE_KEY leakage onto Node 1
		const phiLeakedKey = validateProductionEnv(
			{ ...rfPhiEnv, RELAY_MANIFEST_ED25519_PRIVATE_KEY: hex(32) },
			{ profile: "rf_phi" },
		);
		assert.equal(phiLeakedKey.ok, false);
		assert.equal(
			phiLeakedKey.errors.some((e) => e.code === "PRIVATE_RELAY_KEY_ON_PHI_NODE"),
			true,
		);

		// Invalid enums, missing/bad BIP-39 mnemonic, weak M2M secret, and insecure embed frame-ancestors
		const badRuntime = validateProductionEnv(
			{
				...rfPhiEnv,
				DENTE_BACKUP_MODE: "s4",
				DENTE_LOW_SPEC: "yes",
				DENTE_ALLOW_LEGACY_BACKUP_KEY_DERIVATION: "true",
				DENTE_CLOUD_BACKUP_MNEMONIC: badChecksumMnemonic,
				DENTE_PBX_BRIDGE_SECRET: "change_me_weak",
				DENTE_EMBED_FRAME_ANCESTORS: "'self' https:",
			},
			{ profile: "rf_phi" },
		);
		assert.equal(badRuntime.ok, false);
		for (const expectedCode of [
			"INVALID_DENTE_BACKUP_MODE",
			"INVALID_DENTE_LOW_SPEC",
			"INVALID_LEGACY_BACKUP_FLAG",
			"INVALID_CLOUD_BACKUP_MNEMONIC",
			"FORBIDDEN_DEFAULT_SECRET",
			"INSECURE_EMBED_FRAME_ANCESTORS",
		]) {
			assert.equal(
				badRuntime.errors.some((e) => e.code === expectedCode),
				true,
				`Expected error code ${expectedCode}, got: ${JSON.stringify(badRuntime.errors)}`,
			);
		}
		assert.equal(
			badRuntime.errors.some(
				(e) => e.code === "INSECURE_EMBED_FRAME_ANCESTORS" && /broad wildcard/i.test(e.message),
			),
			true,
		);
		assert.equal(JSON.stringify(badRuntime).includes(badChecksumMnemonic), false);

		// S3 backup mode without mnemonic fails closed unless legacy derivation flag is "1"
		const envMissingMnemonic = { ...rfPhiEnv, DENTE_CLOUD_BACKUP_MNEMONIC: "" };
		const missingMnem = validateProductionEnv(envMissingMnemonic, { profile: "rf_phi" });
		assert.equal(missingMnem.ok, false);
		assert.equal(missingMnem.errors.some((e) => e.code === "MISSING_CLOUD_BACKUP_MNEMONIC"), true);

		const legacyAllowed = validateProductionEnv(
			{ ...envMissingMnemonic, DENTE_ALLOW_LEGACY_BACKUP_KEY_DERIVATION: "1" },
			{ profile: "rf_phi" },
		);
		assert.equal(legacyAllowed.ok, true, JSON.stringify(legacyAllowed.errors));

		// rf_cp profile passes WITHOUT tenant PHI secrets when mandatory CP secrets & HTTPS payment URL are set
		const rfCpBase = {
			NODE_ENV: "production",
			CONTROL_PLANE_DATABASE_URL: `postgresql://dente_cp:${cpPass}@10.30.0.20:5432/dente_control_plane`,
			PG_CONTROL_PLANE_PASSWORD: cpPass,
			RELAY_AUTH_TOKEN: hex(32),
			CONTROL_PLANE_ADMIN_SECRET: hex(32),
			RELAY_MANIFEST_ED25519_PRIVATE_KEY: hex(32),
			RELAY_MANIFEST_ED25519_PUBLIC_KEY: hex(32),
			CLOUD_RELAY_OFFSITE_VAULT_TOKEN: hex(24),
			CONTROL_PLANE_ORDER_TOKEN_SECRET: hex(24),
			CONTROL_PLANE_IP_HASH_SALT: hex(16),
			APP_PAYMENT_BASE_URL: "https://dentecrm.ru/pay",
		};
		const rfCpOk = validateProductionEnv(rfCpBase, { profile: "rf_cp" });
		assert.equal(rfCpOk.ok, true, JSON.stringify(rfCpOk.errors));

		// F-03: rf_cp fails closed when order secret, IP salt, or HTTPS payment URL is missing / reused / insecure
		const rfCpMissing = validateProductionEnv(
			{
				...rfCpBase,
				CONTROL_PLANE_ORDER_TOKEN_SECRET: "",
				CONTROL_PLANE_IP_HASH_SALT: "",
				APP_PAYMENT_BASE_URL: "",
			},
			{ profile: "rf_cp" },
		);
		assert.equal(rfCpMissing.ok, false);
		assert.equal(rfCpMissing.errors.some((e) => e.key === "CONTROL_PLANE_ORDER_TOKEN_SECRET" && e.code === "MISSING_SECRET"), true);
		assert.equal(rfCpMissing.errors.some((e) => e.key === "CONTROL_PLANE_IP_HASH_SALT" && e.code === "MISSING_SECRET"), true);
		assert.equal(rfCpMissing.errors.some((e) => e.key === "APP_PAYMENT_BASE_URL" && e.code === "MISSING_PAYMENT_BASE_URL"), true);

		const rfCpBadPayAndReuse = validateProductionEnv(
			{
				...rfCpBase,
				CONTROL_PLANE_ORDER_TOKEN_SECRET: rfCpBase.CONTROL_PLANE_ADMIN_SECRET,
				APP_PAYMENT_BASE_URL: "http://127.0.0.1:4050/pay",
			},
			{ profile: "rf_cp" },
		);
		assert.equal(rfCpBadPayAndReuse.ok, false);
		assert.equal(rfCpBadPayAndReuse.errors.some((e) => e.code === "REUSED_ADMIN_SECRET"), true);
		assert.equal(rfCpBadPayAndReuse.errors.some((e) => e.code === "INSECURE_PAYMENT_BASE_URL"), true);
		assert.equal(rfCpBadPayAndReuse.errors.some((e) => e.code === "LOCALHOST_PAYMENT_BASE_URL"), true);

		// When Control Plane API is disabled (e.g. sealed relay), those 3 vars are not required
		const rfCpDisabledApi = validateProductionEnv(
			{
				...rfCpBase,
				CLOUD_RELAY_DISABLE_CONTROL_PLANE_API: "true",
				CONTROL_PLANE_DATABASE_URL: "",
				CONTROL_PLANE_ORDER_TOKEN_SECRET: "",
				CONTROL_PLANE_IP_HASH_SALT: "",
				APP_PAYMENT_BASE_URL: "",
			},
			{ profile: "rf_cp" },
		);
		assert.equal(rfCpDisabledApi.ok, true, JSON.stringify(rfCpDisabledApi.errors));

		// F-02: RU_TRUSTED_CA_BUNDLE_PATH warns when unset/missing (create_host_path=false) and rejects directory
		assert.equal(
			phiOk.warnings.some((w) => w.includes("RU_TRUSTED_CA_BUNDLE_PATH") && w.includes("create_host_path=false")),
			true,
		);
		const caDir = await makeTempDir();
		const ruCaDirErr = validateProductionEnv({ ...rfPhiEnv, RU_TRUSTED_CA_BUNDLE_PATH: caDir }, { profile: "rf_phi" });
		assert.equal(ruCaDirErr.ok, false);
		assert.equal(
			ruCaDirErr.errors.some((e) => e.key === "RU_TRUSTED_CA_BUNDLE_PATH" && e.code === "INVALID_CA_BUNDLE"),
			true,
		);

		// sealed_vps profile accepts DENTE_CONTROL_PLANE_ADMIN_SECRET and allows foreign AI keys
		const sealedOk = validateProductionEnv(
			{
				NODE_ENV: "production",
				DENTE_CONTROL_PLANE_ADMIN_SECRET: hex(32),
				RELAY_MANIFEST_ED25519_PRIVATE_KEY: hex(32),
				RELAY_MANIFEST_ED25519_PUBLIC_KEY: hex(32),
				GEMINI_API_KEY: `AIzaSy_${hex(16)}`,
			},
			{ profile: "sealed_vps" },
		);
		assert.equal(sealedOk.ok, true, JSON.stringify(sealedOk.errors));

		// CLI --profile validation (invalid -> exit 2, rf_phi with private key -> exit 1)
		const dir = await makeTempDir();
		const phiPath = path.join(dir, ".env.phi");
		await fsp.writeFile(
			phiPath,
			`${Object.entries({ ...rfPhiEnv, DENTE_CLOUD_BACKUP_MNEMONIC: `"${validMnemonic}"`, DENTE_EMBED_FRAME_ANCESTORS: `"'self' https://clinic.example.com"` }).map(([k, v]) => `${k}=${v}`).join("\n")}\n`,
			"utf8",
		);
		const cliOk = spawnSync(process.execPath, [PREFLIGHT_CLI, "--profile", "rf_phi", "--env-file", phiPath, "--skip-ntp"], {
			encoding: "utf8",
		});
		assert.equal(cliOk.status, 0, cliOk.stderr);
		assert.match(cliOk.stdout, /profile=rf_phi/);

		const cliBadProfile = spawnSync(process.execPath, [PREFLIGHT_CLI, "--profile", "unknown", "--env-file", phiPath, "--skip-ntp"], {
			encoding: "utf8",
		});
		assert.equal(cliBadProfile.status, 2);
	});
});
