import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	clinics,
	organizations,
	patients,
	users,
	warrantyCertificates,
} from "../../db/schema.js";
import {
	resolvePhotoBridgeHmacSecret,
	signPhotoBridgeLanOrigin,
	verifyPhotoBridgeLanOrigin,
} from "../../routes/photoBridgeModules/photoBridgeCrypto.js";
import { registerWarrantyRoutes } from "../../routes/warranty/index.js";
import {
	authTokenSecret,
	deriveAuthTokenEnvDomainSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	issueGapOfferCsrfNonce,
	verifyGapOfferCsrfNonce,
} from "../../services/revenue/gapFiller/gapFillerClaimService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch308HmacSecretsWarrantyTz6G";
const ORG_VL = fixtureUuid(NS, 1);
const CLINIC_VL_OLD = fixtureUuid(NS, 2);
const CLINIC_VL_NEW = fixtureUuid(NS, 3);
const DOCTOR_VL = fixtureUuid(NS, 4);
const PATIENT_VL = fixtureUuid(NS, 5);
const ORG_DEFAULT = fixtureUuid(NS, 11);
const DOCTOR_DEFAULT = fixtureUuid(NS, 14);
const PATIENT_DEFAULT = fixtureUuid(NS, 15);

const SECRET_ENV_KEYS = [
	"NODE_ENV",
	"AUTH_TOKEN_SECRET",
	"DENTE_PHOTO_BRIDGE_HMAC_SECRET",
	"DENTE_CSRF_SECRET",
	"DENTE_JWT_SECRET",
	"DENTE_ENCRYPTION_KEY",
	"DENTE_DEV_ALLOW_HEADER_ORG",
	"DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS",
	"DENTE_CLINICAL_ALLOW_UNGUARDED_READS",
	"DENTAL_STATE_DIR",
] as const;

const AUTH_SECRET_A = "b308-auth-token-secret-alpha-32-chars-min";
const AUTH_SECRET_B = "b308-auth-token-secret-bravo-32-chars-min";
const DEDICATED_BRIDGE = "b308-dedicated-photo-bridge-hmac-32-chars";
const DEDICATED_CSRF = "b308-dedicated-gap-offer-csrf-32-chars-ok";
const LEGACY_JWT = "b308-legacy-dente-jwt-secret-32-chars-min";
const LEGACY_ENC = "b308-legacy-dente-enc-secret-32-chars-min";
const OLD_BRIDGE_LITERAL = "dente-photo-bridge-local-hmac-dev";
const OLD_GAP_OFFER_LITERAL = "dente-gap-offer-local-nonce-secret";

const publicCertSchema = z.object({
	success: z.literal(true),
	certificate: z.object({
		certificateNumber: z.string(),
		clinicTimezone: z.string(),
		clinicName: z.string(),
	}),
});

const createdCertSchema = z.object({
	success: z.literal(true),
	certificate: z.object({
		id: z.string().uuid(),
		certificateNumber: z.string(),
	}),
});

async function withSavedEnv(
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

function forgeGapOfferNonce(
	shortCode: string,
	claimId: string,
	secret: string,
	expMs: number,
): string {
	const sig = crypto
		.createHmac("sha256", secret)
		.update(`${shortCode}:${claimId}:${expMs}`)
		.digest("base64url");
	return `${expMs}.${sig}`;
}

describe("Batch308: photoBridge & gapFiller HMAC secrets + public warranty clinicTimezone (6G)", () => {
	it("1. photoBridgeCrypto fails closed in production when secrets are empty or whitespace-only", async () => {
		const tmpStateDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b308-pb-"));
		try {
			await withSavedEnv(
				{
					NODE_ENV: "production",
					AUTH_TOKEN_SECRET: "   ",
					DENTE_PHOTO_BRIDGE_HMAC_SECRET: "",
					DENTAL_STATE_DIR: tmpStateDir,
				},
				() => {
					assert.throws(
						() => resolvePhotoBridgeHmacSecret(),
						/FATAL_SECURITY_ERROR: DENTE_PHOTO_BRIDGE_HMAC_SECRET or AUTH_TOKEN_SECRET/,
					);
					assert.throws(
						() => signPhotoBridgeLanOrigin("https://192.168.1.10:4100", "tok-1"),
						/FATAL_SECURITY_ERROR: DENTE_PHOTO_BRIDGE_HMAC_SECRET or AUTH_TOKEN_SECRET/,
					);
					assert.equal(
						fs.existsSync(path.join(tmpStateDir, "dev-auth-secret")),
						false,
					);
				},
			);
		} finally {
			fs.rmSync(tmpStateDir, { recursive: true, force: true });
		}
	});

	it("2. photoBridgeCrypto enforces banned/short checks, dedicated priority, domain separation, and dev CSPRNG", async () => {
		await withSavedEnv(
			{
				NODE_ENV: "test",
				DENTE_PHOTO_BRIDGE_HMAC_SECRET: "changeme",
				AUTH_TOKEN_SECRET: AUTH_SECRET_A,
			},
			() => {
				assert.throws(
					() => resolvePhotoBridgeHmacSecret(),
					/публичному демо-значению/,
				);
			},
		);

		await withSavedEnv(
			{
				NODE_ENV: "production",
				DENTE_PHOTO_BRIDGE_HMAC_SECRET: "short-pb-secret",
				AUTH_TOKEN_SECRET: AUTH_SECRET_A,
			},
			() => {
				assert.throws(
					() => resolvePhotoBridgeHmacSecret(),
					/DENTE_PHOTO_BRIDGE_HMAC_SECRET слишком короткий/,
				);
			},
		);

		await withSavedEnv(
			{
				NODE_ENV: "production",
				DENTE_PHOTO_BRIDGE_HMAC_SECRET: undefined,
				AUTH_TOKEN_SECRET: "too-short-auth-token",
			},
			() => {
				assert.throws(
					() => resolvePhotoBridgeHmacSecret(),
					/AUTH_TOKEN_SECRET слишком короткий/,
				);
			},
		);

		await withSavedEnv(
			{
				NODE_ENV: "production",
				DENTE_PHOTO_BRIDGE_HMAC_SECRET: undefined,
				AUTH_TOKEN_SECRET: AUTH_SECRET_A,
			},
			async () => {
				const derived = resolvePhotoBridgeHmacSecret();
				const expectedDerived = deriveAuthTokenEnvDomainSecret(
					"dente-photo-bridge-v1",
					{ strictMinLength: true },
				);
				const labDerived = deriveAuthTokenEnvDomainSecret("dente-lab-portal-v1", {
					strictMinLength: true,
				});
				const csrfDerived = deriveAuthTokenEnvDomainSecret(
					"dente-gap-offer-csrf-v1",
					{ strictMinLength: true },
				);
				assert.equal(derived, expectedDerived);
				assert.notEqual(derived, AUTH_SECRET_A);
				assert.notEqual(derived, labDerived);
				assert.notEqual(derived, csrfDerived);

				const origin = "https://192.168.10.22:4100";
				const token = "bridge-token-b308";
				const sigA = signPhotoBridgeLanOrigin(origin, token);
				const rawKeySig = crypto
					.createHmac("sha256", AUTH_SECRET_A)
					.update(`${token}:${origin}`, "utf8")
					.digest("hex");
				assert.equal(verifyPhotoBridgeLanOrigin(origin, token, sigA), true);
				assert.equal(
					verifyPhotoBridgeLanOrigin(origin, token, rawKeySig),
					false,
				);

				await withSavedEnv({ AUTH_TOKEN_SECRET: AUTH_SECRET_B }, () => {
					assert.equal(verifyPhotoBridgeLanOrigin(origin, token, sigA), false);
				});

				await withSavedEnv(
					{ DENTE_PHOTO_BRIDGE_HMAC_SECRET: DEDICATED_BRIDGE },
					() => {
						assert.equal(resolvePhotoBridgeHmacSecret(), DEDICATED_BRIDGE);
						assert.equal(verifyPhotoBridgeLanOrigin(origin, token, sigA), false);
					},
				);
			},
		);

		const tmpStateDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b308-pbdev-"));
		try {
			await withSavedEnv(
				{
					NODE_ENV: "test",
					DENTE_PHOTO_BRIDGE_HMAC_SECRET: undefined,
					AUTH_TOKEN_SECRET: undefined,
					DENTAL_STATE_DIR: tmpStateDir,
				},
				() => {
					const secret1 = resolvePhotoBridgeHmacSecret();
					const secret2 = resolvePhotoBridgeHmacSecret();
					assert.equal(secret1.length, 64);
					assert.equal(secret1, secret2);
					assert.notEqual(secret1, OLD_BRIDGE_LITERAL);
					assert.equal(
						fs.existsSync(path.join(tmpStateDir, "dev-auth-secret")),
						false,
					);

					const origin = "https://10.0.0.5:4100";
					const token = "dev-tok";
					const sig1 = signPhotoBridgeLanOrigin(origin, token);
					const oldLiteralSig = crypto
						.createHmac("sha256", OLD_BRIDGE_LITERAL)
						.update(`${token}:${origin}`, "utf8")
						.digest("hex");
					assert.equal(verifyPhotoBridgeLanOrigin(origin, token, sig1), true);
					assert.equal(
						verifyPhotoBridgeLanOrigin(origin, token, oldLiteralSig),
						false,
					);

					resetAuthSecretCacheForTests();
					const secretAfterReset = resolvePhotoBridgeHmacSecret();
					assert.notEqual(secretAfterReset, secret1);
					assert.equal(verifyPhotoBridgeLanOrigin(origin, token, sig1), false);
				},
			);
		} finally {
			fs.rmSync(tmpStateDir, { recursive: true, force: true });
		}
	});

	it("3. gapFillerClaimService CSRF nonces enforce fail-closed prod, secret priority, domain separation, and ban old literal", async () => {
		const tmpStateDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b308-gf-"));
		const nowMs = 1_760_000_000_000;
		const shortCode = "abc123";
		const claimId = "claim-b308-001";
		try {
			await withSavedEnv(
				{
					NODE_ENV: "production",
					DENTE_CSRF_SECRET: "  ",
					AUTH_TOKEN_SECRET: "",
					DENTE_JWT_SECRET: " ",
					DENTE_ENCRYPTION_KEY: undefined,
					DENTAL_STATE_DIR: tmpStateDir,
				},
				() => {
					assert.throws(
						() => issueGapOfferCsrfNonce(shortCode, claimId, nowMs),
						/FATAL_SECURITY_ERROR: DENTE_CSRF_SECRET/,
					);
					assert.throws(
						() => verifyGapOfferCsrfNonce(shortCode, claimId, "9999999999999.sig", nowMs),
						/FATAL_SECURITY_ERROR: DENTE_CSRF_SECRET/,
					);
					assert.equal(
						fs.existsSync(path.join(tmpStateDir, "dev-auth-secret")),
						false,
					);
				},
			);
		} finally {
			fs.rmSync(tmpStateDir, { recursive: true, force: true });
		}

		// Banned literals rejected for every slot in the chain
		for (const envKey of [
			"DENTE_CSRF_SECRET",
			"AUTH_TOKEN_SECRET",
			"DENTE_JWT_SECRET",
			"DENTE_ENCRYPTION_KEY",
		] as const) {
			await withSavedEnv(
				{
					NODE_ENV: "test",
					DENTE_CSRF_SECRET: undefined,
					AUTH_TOKEN_SECRET: undefined,
					DENTE_JWT_SECRET: undefined,
					DENTE_ENCRYPTION_KEY: undefined,
					[envKey]: "dente_jwt_secret_demo",
				},
				() => {
					assert.throws(
						() => issueGapOfferCsrfNonce(shortCode, claimId, nowMs),
						/публичному демо-значению/,
						`Expected banned error for ${envKey}`,
					);
				},
			);
		}

		// Short secrets rejected in production for every slot in the chain
		for (const envKey of [
			"DENTE_CSRF_SECRET",
			"AUTH_TOKEN_SECRET",
			"DENTE_JWT_SECRET",
			"DENTE_ENCRYPTION_KEY",
		] as const) {
			await withSavedEnv(
				{
					NODE_ENV: "production",
					DENTE_CSRF_SECRET: undefined,
					AUTH_TOKEN_SECRET: undefined,
					DENTE_JWT_SECRET: undefined,
					DENTE_ENCRYPTION_KEY: undefined,
					[envKey]: "too-short-secret",
				},
				() => {
					assert.throws(
						() => issueGapOfferCsrfNonce(shortCode, claimId, nowMs),
						/слишком короткий/,
						`Expected short-secret error for ${envKey}`,
					);
				},
			);
		}

		// Priority: DENTE_CSRF_SECRET > derived AUTH_TOKEN_SECRET > DENTE_JWT_SECRET > DENTE_ENCRYPTION_KEY
		await withSavedEnv(
			{
				NODE_ENV: "production",
				DENTE_CSRF_SECRET: DEDICATED_CSRF,
				AUTH_TOKEN_SECRET: AUTH_SECRET_A,
				DENTE_JWT_SECRET: LEGACY_JWT,
				DENTE_ENCRYPTION_KEY: LEGACY_ENC,
			},
			() => {
				const nonce = issueGapOfferCsrfNonce(shortCode, claimId, nowMs);
				const expMs = nowMs + 30 * 60_000;
				assert.equal(verifyGapOfferCsrfNonce(shortCode, claimId, nonce, nowMs), true);
				assert.equal(
					nonce,
					forgeGapOfferNonce(shortCode, claimId, DEDICATED_CSRF, expMs),
				);
			},
		);

		await withSavedEnv(
			{
				NODE_ENV: "production",
				DENTE_CSRF_SECRET: undefined,
				AUTH_TOKEN_SECRET: AUTH_SECRET_A,
				DENTE_JWT_SECRET: LEGACY_JWT,
				DENTE_ENCRYPTION_KEY: LEGACY_ENC,
			},
			() => {
				const expMs = nowMs + 30 * 60_000;
				const derivedCsrf = deriveAuthTokenEnvDomainSecret(
					"dente-gap-offer-csrf-v1",
					{ strictMinLength: true },
				);
				assert.ok(derivedCsrf);
				assert.notEqual(derivedCsrf, AUTH_SECRET_A);
				const nonce = issueGapOfferCsrfNonce(shortCode, claimId, nowMs);
				assert.equal(
					nonce,
					forgeGapOfferNonce(shortCode, claimId, derivedCsrf, expMs),
				);
				const rawAuthNonce = forgeGapOfferNonce(shortCode, claimId, AUTH_SECRET_A, expMs);
				assert.equal(
					verifyGapOfferCsrfNonce(shortCode, claimId, rawAuthNonce, nowMs),
					false,
				);
				assert.equal(
					verifyGapOfferCsrfNonce(shortCode, "other-claim", nonce, nowMs),
					false,
				);
				assert.equal(
					verifyGapOfferCsrfNonce(shortCode, claimId, nonce, expMs + 1),
					false,
				);
			},
		);

		await withSavedEnv(
			{
				NODE_ENV: "production",
				DENTE_CSRF_SECRET: undefined,
				AUTH_TOKEN_SECRET: undefined,
				DENTE_JWT_SECRET: LEGACY_JWT,
				DENTE_ENCRYPTION_KEY: LEGACY_ENC,
			},
			() => {
				const expMs = nowMs + 30 * 60_000;
				assert.equal(
					issueGapOfferCsrfNonce(shortCode, claimId, nowMs),
					forgeGapOfferNonce(shortCode, claimId, LEGACY_JWT, expMs),
				);
			},
		);

		await withSavedEnv(
			{
				NODE_ENV: "production",
				DENTE_CSRF_SECRET: undefined,
				AUTH_TOKEN_SECRET: undefined,
				DENTE_JWT_SECRET: undefined,
				DENTE_ENCRYPTION_KEY: LEGACY_ENC,
			},
			() => {
				const expMs = nowMs + 30 * 60_000;
				assert.equal(
					issueGapOfferCsrfNonce(shortCode, claimId, nowMs),
					forgeGapOfferNonce(shortCode, claimId, LEGACY_ENC, expMs),
				);
			},
		);

		// Dev/test CSPRNG: stable within process, rejects old hardcoded literal, rotates on reset
		await withSavedEnv(
			{
				NODE_ENV: "test",
				DENTE_CSRF_SECRET: undefined,
				AUTH_TOKEN_SECRET: undefined,
				DENTE_JWT_SECRET: undefined,
				DENTE_ENCRYPTION_KEY: undefined,
			},
			() => {
				const expMs = nowMs + 30 * 60_000;
				const nonce = issueGapOfferCsrfNonce(shortCode, claimId, nowMs);
				assert.equal(verifyGapOfferCsrfNonce(shortCode, claimId, nonce, nowMs), true);
				const oldLiteralNonce = forgeGapOfferNonce(
					shortCode,
					claimId,
					OLD_GAP_OFFER_LITERAL,
					expMs,
				);
				assert.equal(
					verifyGapOfferCsrfNonce(shortCode, claimId, oldLiteralNonce, nowMs),
					false,
				);

				resetAuthSecretCacheForTests();
				assert.equal(verifyGapOfferCsrfNonce(shortCode, claimId, nonce, nowMs), false);
			},
		);
	});
});

describe("Batch308: Public warranty endpoints return clinicTimezone from PG18 under FORCE RLS", () => {
	const savedEnv: Record<string, string | undefined> = {};
	let app: FastifyInstance;
	let vlHeaders: Record<string, string>;
	let defaultHeaders: Record<string, string>;
	const vlCertNumber = "WAR-B308-VLAD-01";
	const defaultCertNumber = "WAR-B308-DEF-01";

	before(async () => {
		for (const key of SECRET_ENV_KEYS) {
			savedEnv[key] = process.env[key];
		}
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.AUTH_TOKEN_SECRET = AUTH_SECRET_A;
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache(DOCTOR_VL, ORG_VL);
		invalidateStaffSessionCache(DOCTOR_DEFAULT, ORG_DEFAULT);

		await purgeFixtureOrganizations([ORG_VL, ORG_DEFAULT]);

		await withFixtureTenant(ORG_VL, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_VL,
					name: "Клиника Владивосток Тест",
					clinicMode: "solo_doctor",
				})
				.onConflictDoNothing();
			await tx.insert(clinics).values([
				{
					id: CLINIC_VL_OLD,
					organizationId: ORG_VL,
					name: "Основной филиал Владивосток",
					timezone: "Asia/Vladivostok",
					createdAt: new Date("2025-01-10T00:00:00.000Z"),
				},
				{
					id: CLINIC_VL_NEW,
					organizationId: ORG_VL,
					name: "Второй филиал Самара",
					timezone: "Europe/Samara",
					createdAt: new Date("2026-01-10T00:00:00.000Z"),
				},
			]);
			await tx.insert(users).values({
				id: DOCTOR_VL,
				organizationId: ORG_VL,
				fullName: "Врач Владивосток",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_VL,
				organizationId: ORG_VL,
				fullName: "Пациент Владивосток",
			});
		});

		await withFixtureTenant(ORG_DEFAULT, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_DEFAULT,
					name: "Клиника Без Филиала",
					clinicMode: "solo_doctor",
				})
				.onConflictDoNothing();
			await tx.insert(users).values({
				id: DOCTOR_DEFAULT,
				organizationId: ORG_DEFAULT,
				fullName: "Врач Дефолт",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_DEFAULT,
				organizationId: ORG_DEFAULT,
				fullName: "Пациент Дефолт",
			});
		});

		const secret = authTokenSecret();
		const vlClinicToken = signToken(
			{ organizationId: ORG_VL, clinicId: CLINIC_VL_OLD, type: "clinic" },
			secret,
			3600,
		);
		const vlStaffToken = (
			await issueStaffSession({
				organizationId: ORG_VL,
				user: {
					id: DOCTOR_VL,
					fullName: "Врач Владивосток",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				ttlSeconds: 3600,
			})
		).staffToken;
		vlHeaders = {
			[CLINIC_TOKEN_HEADER]: vlClinicToken,
			[STAFF_TOKEN_HEADER]: vlStaffToken,
		};

		const defClinicToken = signToken(
			{ organizationId: ORG_DEFAULT, type: "clinic" },
			secret,
			3600,
		);
		const defStaffToken = (
			await issueStaffSession({
				organizationId: ORG_DEFAULT,
				user: {
					id: DOCTOR_DEFAULT,
					fullName: "Врач Дефолт",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				ttlSeconds: 3600,
			})
		).staffToken;
		defaultHeaders = {
			[CLINIC_TOKEN_HEADER]: defClinicToken,
			[STAFF_TOKEN_HEADER]: defStaffToken,
		};

		app = createTenantTestApp();
		await app.register(registerWarrantyRoutes);
		await app.ready();

		const vlCreate = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: {
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
				...vlHeaders,
			},
			payload: {
				certificateNumber: vlCertNumber,
				patientId: PATIENT_VL,
				warrantyMonths: 24,
				serviceLifeMonths: 60,
				status: "active",
				items: [{ name: "Коронка 1.1", toothNumber: 11, category: "prosthetics" }],
				integritySha256: "c".repeat(64),
			},
		});
		assert.equal(vlCreate.statusCode, 201, vlCreate.body);
		createdCertSchema.parse(vlCreate.json());

		const defCreate = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: {
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
				...defaultHeaders,
			},
			payload: {
				certificateNumber: defaultCertNumber,
				patientId: PATIENT_DEFAULT,
				warrantyMonths: 12,
				serviceLifeMonths: 24,
				status: "active",
				items: [{ name: "Пломба 2.4", toothNumber: 24, category: "therapy" }],
				integritySha256: "d".repeat(64),
			},
		});
		assert.equal(defCreate.statusCode, 201, defCreate.body);
		createdCertSchema.parse(defCreate.json());
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_VL, ORG_VL);
		invalidateStaffSessionCache(DOCTOR_DEFAULT, ORG_DEFAULT);
		await app?.close();
		await purgeFixtureOrganizations([ORG_VL, ORG_DEFAULT]);
		for (const key of SECRET_ENV_KEYS) {
			const prev = savedEnv[key];
			if (prev === undefined) {
				Reflect.deleteProperty(process.env, key);
			} else {
				process.env[key] = prev;
			}
		}
		resetAuthSecretCacheForTests();
	});

	it("4. GET /api/public/warranty/:cert and /check return Asia/Vladivostok from oldest clinic row", async () => {
		const byPath = await app.inject({
			method: "GET",
			url: `/api/public/warranty/${vlCertNumber}`,
		});
		assert.equal(byPath.statusCode, 200, byPath.body);
		const parsedPath = publicCertSchema.parse(byPath.json());
		assert.equal(parsedPath.certificate.certificateNumber, vlCertNumber);
		assert.equal(parsedPath.certificate.clinicTimezone, "Asia/Vladivostok");

		const byQuery = await app.inject({
			method: "GET",
			url: `/api/public/warranty/check?certNumber=${encodeURIComponent(vlCertNumber)}`,
		});
		assert.equal(byQuery.statusCode, 200, byQuery.body);
		const parsedQuery = publicCertSchema.parse(byQuery.json());
		assert.equal(parsedQuery.certificate.certificateNumber, vlCertNumber);
		assert.equal(parsedQuery.certificate.clinicTimezone, "Asia/Vladivostok");
	});

	it("5. GET /api/public/warranty/:cert falls back to DEFAULT_CLINIC_TIMEZONE when clinic row is absent & enforces FORCE RLS", async () => {
		const byPath = await app.inject({
			method: "GET",
			url: `/api/public/warranty/${defaultCertNumber}`,
		});
		assert.equal(byPath.statusCode, 200, byPath.body);
		const parsed = publicCertSchema.parse(byPath.json());
		assert.equal(parsed.certificate.clinicTimezone, DEFAULT_CLINIC_TIMEZONE);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_DEFAULT,
				selectTables: ["warranty_certificates"],
			},
			async (tx) => {
				const leaked = await tx
					.select({ id: warrantyCertificates.id })
					.from(warrantyCertificates)
					.where(eq(warrantyCertificates.certificateNumber, vlCertNumber));
				assert.equal(leaked.length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_VL,
				selectTables: ["warranty_certificates"],
			},
			async (tx) => {
				const own = await tx
					.select({ id: warrantyCertificates.id })
					.from(warrantyCertificates)
					.where(eq(warrantyCertificates.certificateNumber, vlCertNumber));
				assert.equal(own.length, 1);
			},
		);
	});
});
