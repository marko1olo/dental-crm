import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { describe, it } from "node:test";
import Fastify from "fastify";
import {
	generateLabGuestPortalToken,
	getLabPortalSecret,
	validateLabGuestPortalToken,
} from "../../routes/lab/portalModules/labPortalTokenSecurity.js";
import {
	handleDirectStorageDownload,
	handleDirectStorageUpload,
} from "../../routes/lab/scansLocalStorageHandlers.js";
import {
	assertNonBannedSecret,
	deriveAuthTokenEnvDomainSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	createDirectStorageSignature,
	getDirectStorageSecret,
	getLabScanUploadPresignedUrl,
} from "../../services/labScanDirectUpload.js";

const SECRET_ENV_KEYS = [
	"NODE_ENV",
	"AUTH_TOKEN_SECRET",
	"AUTH_SECRET",
	"JWT_SECRET",
	"LAB_PORTAL_SECRET",
	"STORAGE_SIGNING_SECRET",
	"DENTAL_STATE_DIR",
] as const;

const TOKEN_SECRET_A = "b295-auth-token-secret-alpha-32-chars-min";
const TOKEN_SECRET_B = "b295-auth-token-secret-bravo-32-chars-min";
const DEDICATED_LAB_SECRET = "b295-dedicated-lab-portal-secret-32-chars";
const DEDICATED_STORAGE_SECRET = "b295-dedicated-storage-signing-32-chars-ok";
const LEGACY_JWT_SECRET = "b295-legacy-jwt-secret-value-32-chars-min";
const LEGACY_AUTH_SECRET = "b295-legacy-auth-secret-value-32-chars-ok";

async function withSavedSecretEnv(
	overrides: Partial<Record<(typeof SECRET_ENV_KEYS)[number], string | undefined>>,
	fn: () => Promise<void> | void,
): Promise<void> {
	const saved: Record<string, string | undefined> = {};
	for (const key of SECRET_ENV_KEYS) {
		saved[key] = process.env[key];
		if (Object.hasOwn(overrides, key)) {
			const next = overrides[key];
			if (next === undefined) {
				Reflect.deleteProperty(process.env, key);
			} else {
				process.env[key] = next;
			}
		}
	}
	resetAuthSecretCacheForTests();
	try {
		await fn();
	} finally {
		for (const key of SECRET_ENV_KEYS) {
			const prev = saved[key];
			if (prev === undefined) {
				Reflect.deleteProperty(process.env, key);
			} else {
				process.env[key] = prev;
			}
		}
		resetAuthSecretCacheForTests();
	}
}

describe("Batch295: AUTH_TOKEN_SECRET unification, domain separation & lab signing security (6G)", () => {
	it("1. production works with AUTH_TOKEN_SECRET alone and derives distinct domain-separated subkeys", async () => {
		const tmpStateDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b295-state-"));
		try {
			await withSavedSecretEnv(
				{
					NODE_ENV: "production",
					AUTH_TOKEN_SECRET: TOKEN_SECRET_A,
					AUTH_SECRET: undefined,
					JWT_SECRET: undefined,
					LAB_PORTAL_SECRET: undefined,
					STORAGE_SIGNING_SECRET: undefined,
					DENTAL_STATE_DIR: tmpStateDir,
				},
				async () => {
					const labSecret = getLabPortalSecret();
					const storageSecret = getDirectStorageSecret();

					assert.equal(labSecret.length, 64);
					assert.equal(storageSecret.length, 64);
					assert.notEqual(labSecret, TOKEN_SECRET_A);
					assert.notEqual(storageSecret, TOKEN_SECRET_A);
					assert.notEqual(labSecret, storageSecret);

					const token = generateLabGuestPortalToken("order-b295", "org-b295");
					const validCheck = validateLabGuestPortalToken(token, null, undefined, {
						orderId: "order-b295",
						orgId: "org-b295",
					});
					assert.equal(validCheck.valid, true);

					// Tampered signature must fail with 401-class InvalidSignature reason
					const tampered = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
					const tamperedCheck = validateLabGuestPortalToken(tampered, null, undefined, {
						orderId: "order-b295",
						orgId: "org-b295",
					});
					assert.equal(tamperedCheck.valid, false);
					assert.equal(tamperedCheck.reason, "InvalidSignature");

					// Claim mismatch must fail
					const wrongOrgCheck = validateLabGuestPortalToken(token, null, undefined, {
						orderId: "order-b295",
						orgId: "org-other",
					});
					assert.equal(wrongOrgCheck.valid, false);
					assert.equal(wrongOrgCheck.reason, "OrganizationMismatch");

					// Rotating AUTH_TOKEN_SECRET must invalidate old guest token and direct storage signature
					const oldSig = createDirectStorageSignature({
						storageKey: "org_b295/lab_orders/order-b295/scan.stl",
						action: "upload",
						expiresAtSeconds: 1900000000,
					});
					await withSavedSecretEnv({ AUTH_TOKEN_SECRET: TOKEN_SECRET_B }, () => {
						assert.notEqual(getLabPortalSecret(), labSecret);
						assert.notEqual(getDirectStorageSecret(), storageSecret);

						const afterRotate = validateLabGuestPortalToken(token, null, undefined, {
							orderId: "order-b295",
							orgId: "org-b295",
						});
						assert.equal(afterRotate.valid, false);
						assert.equal(afterRotate.reason, "InvalidSignature");

						const newSig = createDirectStorageSignature({
							storageKey: "org_b295/lab_orders/order-b295/scan.stl",
							action: "upload",
							expiresAtSeconds: 1900000000,
						});
						assert.notEqual(newSig, oldSig);
					});
				},
			);
			// Ensure no dev-auth-secret file was created
			assert.equal(fs.existsSync(path.join(tmpStateDir, "dev-auth-secret")), false);
		} finally {
			fs.rmSync(tmpStateDir, { recursive: true, force: true });
		}
	});

	it("2. dedicated secrets override AUTH_TOKEN_SECRET, and AUTH_TOKEN_SECRET overrides stale AUTH_SECRET/JWT_SECRET", async () => {
		await withSavedSecretEnv(
			{
				NODE_ENV: "production",
				AUTH_TOKEN_SECRET: TOKEN_SECRET_A,
				AUTH_SECRET: LEGACY_AUTH_SECRET,
				JWT_SECRET: LEGACY_JWT_SECRET,
				LAB_PORTAL_SECRET: undefined,
				STORAGE_SIGNING_SECRET: undefined,
			},
			async () => {
				const derivedLab = deriveAuthTokenEnvDomainSecret("dente-lab-portal-v1", {
					strictMinLength: true,
				});
				const derivedStorage = deriveAuthTokenEnvDomainSecret("dente-direct-storage-v1", {
					strictMinLength: true,
				});
				assert.ok(derivedLab);
				assert.ok(derivedStorage);

				// Stale AUTH_SECRET/JWT_SECRET must NOT shadow canonical AUTH_TOKEN_SECRET
				assert.equal(getLabPortalSecret(), derivedLab);
				assert.equal(getDirectStorageSecret(), derivedStorage);

				// Dedicated keys override AUTH_TOKEN_SECRET
				await withSavedSecretEnv(
					{
						LAB_PORTAL_SECRET: DEDICATED_LAB_SECRET,
						STORAGE_SIGNING_SECRET: DEDICATED_STORAGE_SECRET,
					},
					() => {
						assert.equal(getLabPortalSecret(), DEDICATED_LAB_SECRET);
						assert.equal(getDirectStorageSecret(), DEDICATED_STORAGE_SECRET);
					},
				);
			},
		);

		// Legacy AUTH_SECRET / JWT_SECRET still work when AUTH_TOKEN_SECRET is absent
		await withSavedSecretEnv(
			{
				NODE_ENV: "production",
				AUTH_TOKEN_SECRET: undefined,
				LAB_PORTAL_SECRET: undefined,
				STORAGE_SIGNING_SECRET: undefined,
				JWT_SECRET: undefined,
				AUTH_SECRET: LEGACY_AUTH_SECRET,
			},
			async () => {
				assert.equal(getLabPortalSecret(), LEGACY_AUTH_SECRET);
				assert.equal(getDirectStorageSecret(), LEGACY_AUTH_SECRET);
				await withSavedSecretEnv({ JWT_SECRET: LEGACY_JWT_SECRET }, () => {
					assert.equal(getLabPortalSecret(), LEGACY_JWT_SECRET);
					assert.equal(getDirectStorageSecret(), LEGACY_AUTH_SECRET);
				});
			},
		);
	});

	it("3. rejects whitespace-only secrets, banned literals, and short production secrets fail-closed", async () => {
		const tmpStateDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b295-empty-"));
		try {
			await withSavedSecretEnv(
				{
					NODE_ENV: "production",
					AUTH_TOKEN_SECRET: "   ",
					AUTH_SECRET: "   ",
					JWT_SECRET: "",
					LAB_PORTAL_SECRET: "  ",
					STORAGE_SIGNING_SECRET: "  ",
					DENTAL_STATE_DIR: tmpStateDir,
				},
				() => {
					assert.equal(deriveAuthTokenEnvDomainSecret("dente-lab-portal-v1"), null);
					assert.equal(fs.existsSync(path.join(tmpStateDir, "dev-auth-secret")), false);
					assert.throws(
						() => getLabPortalSecret(),
						/FATAL_SECURITY_ERROR: LAB_PORTAL_SECRET.*AUTH_TOKEN_SECRET/,
					);
					assert.throws(
						() => getDirectStorageSecret(),
						/FATAL_SECURITY_ERROR: AUTH_SECRET.*AUTH_TOKEN_SECRET/,
					);
				},
			);
		} finally {
			fs.rmSync(tmpStateDir, { recursive: true, force: true });
		}

		// Banned literals rejected even in test mode
		await withSavedSecretEnv(
			{
				NODE_ENV: "test",
				AUTH_TOKEN_SECRET: "changeme",
				LAB_PORTAL_SECRET: undefined,
				STORAGE_SIGNING_SECRET: undefined,
				JWT_SECRET: undefined,
				AUTH_SECRET: undefined,
			},
			async () => {
				assert.throws(() => getLabPortalSecret(), /публичному демо-значению/);
				assert.throws(() => getDirectStorageSecret(), /публичному демо-значению/);
				assert.throws(
					() => assertNonBannedSecret("dente_jwt_secret_demo", "LAB_PORTAL_SECRET", false),
					/публичному демо-значению/,
				);
				await withSavedSecretEnv(
					{
						AUTH_TOKEN_SECRET: undefined,
						LAB_PORTAL_SECRET: "secret",
						STORAGE_SIGNING_SECRET: "dente_jwt_secret_demo",
					},
					() => {
						assert.throws(() => getLabPortalSecret(), /публичному демо-значению/);
						assert.throws(() => getDirectStorageSecret(), /публичному демо-значению/);
					},
				);
			},
		);

		// Short secrets rejected in production
		await withSavedSecretEnv(
			{
				NODE_ENV: "production",
				AUTH_TOKEN_SECRET: "too-short-secret",
				LAB_PORTAL_SECRET: undefined,
				STORAGE_SIGNING_SECRET: undefined,
				JWT_SECRET: undefined,
				AUTH_SECRET: undefined,
			},
			() => {
				assert.throws(() => getLabPortalSecret(), /слишком короткий для production/);
				assert.throws(() => getDirectStorageSecret(), /слишком короткий для production/);
			},
		);

		// Short dedicated secrets rejected in production
		await withSavedSecretEnv(
			{
				NODE_ENV: "production",
				AUTH_TOKEN_SECRET: undefined,
				LAB_PORTAL_SECRET: "short-lab",
				STORAGE_SIGNING_SECRET: "short-storage",
				JWT_SECRET: undefined,
				AUTH_SECRET: undefined,
			},
			() => {
				assert.throws(() => getLabPortalSecret(), /LAB_PORTAL_SECRET слишком короткий/);
				assert.throws(() => getDirectStorageSecret(), /STORAGE_SIGNING_SECRET слишком короткий/);
			},
		);
	});

	it("4. local direct-storage upload/download verifies AUTH_TOKEN_SECRET-derived signature and rejects rotated or missing sig", async () => {
		const prevCwd = process.cwd();
		const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b295-upload-"));
		const app = Fastify({ logger: false });
		try {
			process.chdir(tmpRoot);
			app.addContentTypeParser("model/stl", (_req, payload, done) => {
				done(null, payload);
			});
			app.put("/api/portal/direct-storage/upload", handleDirectStorageUpload);
			app.get("/api/portal/direct-storage/download", handleDirectStorageDownload);
			await app.ready();

			await withSavedSecretEnv(
				{
					NODE_ENV: "production",
					AUTH_TOKEN_SECRET: TOKEN_SECRET_A,
					AUTH_SECRET: undefined,
					JWT_SECRET: undefined,
					LAB_PORTAL_SECRET: undefined,
					STORAGE_SIGNING_SECRET: undefined,
				},
				async () => {
					const presigned = getLabScanUploadPresignedUrl({
						organizationId: "orgb295",
						labOrderId: "orderb295",
						fileName: "upper_jaw.stl",
						fileSizeBytes: 24,
					});
					assert.equal(presigned.provider, "direct_storage_fallback");

					// Missing signature -> 401
					const noSigRes = await app.inject({
						method: "PUT",
						url: `/api/portal/direct-storage/upload?key=${encodeURIComponent(presigned.storageKey)}`,
						headers: { "content-type": "model/stl" },
						payload: Readable.from(Buffer.from("solid b295\nendsolid b295")),
					});
					assert.equal(noSigRes.statusCode, 401);

					// Valid signature -> 200 upload & 200 download
					const uploadRes = await app.inject({
						method: "PUT",
						url: presigned.uploadUrl,
						headers: { "content-type": "model/stl" },
						payload: Readable.from(Buffer.from("solid b295\nendsolid b295")),
					});
					assert.equal(uploadRes.statusCode, 200, uploadRes.body);
					const uploadJson: unknown = uploadRes.json();
					const storedPath =
						typeof uploadJson === "object" && uploadJson !== null
							? Reflect.get(uploadJson, "storedPath")
							: undefined;
					try {
						const dlRes = await app.inject({
							method: "GET",
							url: presigned.downloadUrl,
						});
						assert.equal(dlRes.statusCode, 200);
						assert.equal(dlRes.body, "solid b295\nendsolid b295");

						// After AUTH_TOKEN_SECRET rotation, old presigned download URL MUST fail with 403
						await withSavedSecretEnv({ AUTH_TOKEN_SECRET: TOKEN_SECRET_B }, async () => {
							const dlAfterRotate = await app.inject({
								method: "GET",
								url: presigned.downloadUrl,
							});
							assert.equal(dlAfterRotate.statusCode, 403);
						});
					} finally {
						if (typeof storedPath === "string" && storedPath) {
							fs.rmSync(storedPath, { force: true });
						}
					}
				},
			);
		} finally {
			await app.close();
			process.chdir(prevCwd);
			fs.rmSync(tmpRoot, { recursive: true, force: true });
		}
	});
});
