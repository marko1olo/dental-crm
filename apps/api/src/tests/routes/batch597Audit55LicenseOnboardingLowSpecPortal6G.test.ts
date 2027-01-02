/**
 * batch597Audit55LicenseOnboardingLowSpecPortal6G.test.ts
 *
 * Batch597 (Audit55-RO) real PG18 + FORCE RLS + cross-app round-trip tests:
 * 1. ROT-AUDIT55-01: Control Plane `issueLicenseTokenV2` (`DENTE2.`) -> apps/api `verifyDenteV2LicenseToken`
 *    & `activateOfflineLicenseCertificate` / `evaluateOrganizationLicense` (clinic -> small_clinic,
 *    tenantId -> organizationId, kid -> keyId, chairsLimit -> maxChairs, tampered sig/payload/DB JSONB,
 *    wrong key, proto/unknown kid, cross-tenant 403, grace_period, expired_soft_warning, rejectExpired,
 *    DENTE1 UnsupportedLicenseVersion, malformed/inverted dates).
 * 2. ROT-AUDIT55-05: `GET/PATCH /api/onboarding/v2/my-progress` returns `roleTrackId: null` under
 *    pre-PIN `clinic_token` (`userId === null`), never `"owner"`, and parses with `onboardingV2MyProgressSchema`.
 * 3. ROT-AUDIT55-06: Unified `DENTE_LOW_SPEC` / `DENTE_LOW_SPEC_MODE` across `hddPerformanceConfig`,
 *    `daemonJobRegistry`, `installer/shared/service-bootstrap-core.mjs`, and `electron/src/windowLifecycleAndUpdater.cjs`.
 * 4. ROT-AUDIT55-08: `fetchPatientMedicalRecords` caps `generatedDocuments` to 200 newest `issued` rows.
 * 5. B590 shared contract: `staffMemberPresenceItemSchema` accepts `lastSeenAt: null` for offline staff.
 */

import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { after, before, describe, it } from "node:test";
import {
	generateUuidV7,
	onboardingV2MyProgressSchema,
	staffMemberPresenceItemSchema,
} from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	computeGraceUntilIso,
	getPlanEntitlements,
	issueLicenseTokenV1Legacy,
	issueLicenseTokenV2,
} from "../../../../control-plane/src/services/licenseTokenV2.js";
import {
	buildClinicEnvContent,
	resolveCrossOsBootstrapConfig,
} from "../../../../../installer/shared/service-bootstrap-core.mjs";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	generatedDocuments,
	organizations,
	organizationSubscriptions,
	patients,
	users,
} from "../../db/schema.js";
import {
	applyHddPerformanceDefaults,
	HDD_DEFAULT_POOL_MAX,
	HDD_LOW_SPEC_POOL_MAX,
	isLowSpecEnv,
} from "../../lib/hddPerformanceConfig.js";
import { registerOnboardingV2Routes } from "../../routes/onboarding/onboardingV2Routes.js";
import { fetchPatientMedicalRecords } from "../../routes/portal/profile/portalProfileMedicalRecords.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	ACTION_TASK_LOW_SPEC_INTERVAL_MS,
	ACTION_TASK_MATERIALIZE_INTERVAL_MS,
	resolveActionTaskMaterializeIntervalMs,
} from "../../services/daemons/daemonJobRegistry.js";
import {
	activateOfflineLicenseCertificate,
	evaluateOrganizationLicense,
	LicenseServiceError,
	signOfflineLicenseCertificate,
	verifyDenteV2LicenseToken,
	verifyOfflineLicenseCertificate,
} from "../../services/licensing/index.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const require = createRequire(import.meta.url);
const windowLifecycle = require("../../../../../electron/src/windowLifecycleAndUpdater.cjs") as {
	applyGpuCommandLineSwitches: (
		app: {
			commandLine: { appendSwitch: (name: string, value?: string) => void };
			disableHardwareAcceleration?: () => void;
		},
		userDataDir?: string | null,
	) => { disableGpu: boolean; skipped: boolean };
};

const NS = "batch597Audit55";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const OWNER_A = fixtureUuid(NS, 10);
const DOCTOR_A = fixtureUuid(NS, 11);
const PATIENT_A = fixtureUuid(NS, 20);

function tamperTokenPayload(token: string, mutate: (payload: Record<string, unknown>) => void): string {
	const parts = token.split(".");
	const decoded: unknown = JSON.parse(Buffer.from(parts[1] ?? "", "base64url").toString("utf8"));
	assert.ok(decoded !== null && typeof decoded === "object" && !Array.isArray(decoded));
	const record = decoded as Record<string, unknown>;
	mutate(record);
	const tamperedB64 = Buffer.from(JSON.stringify(record), "utf8").toString("base64url");
	return `${parts[0]}.${tamperedB64}.${parts[2]}`;
}

describe("Batch597 — Audit55-RO DENTE2 licensing, onboarding roleTrackId, DENTE_LOW_SPEC, portal LIMIT 200, clinicIntercom", { concurrency: 1 }, () => {
	const keyPairA = generateKeyPairSync("ed25519");
	const keyPairB = generateKeyPairSync("ed25519");
	const pubPemA = keyPairA.publicKey.export({ type: "spki", format: "pem" }).toString();
	const privPemA = keyPairA.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
	const privPemB = keyPairB.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
	const keyRing = new Map<string, string>([["cp-b597-k1", pubPemA]]);

	let app: FastifyInstance;
	let clinicTokenA = "";
	let doctorTokenA = "";
	let ownerTokenA = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "ООО Клиника B597 A",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values([
				{
					id: OWNER_A,
					organizationId: ORG_A,
					fullName: "Владелец B597",
					role: "owner",
					isActive: true,
				},
				{
					id: DOCTOR_A,
					organizationId: ORG_A,
					fullName: "Врач B597",
					role: "doctor",
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Пациент Архива Документов",
				phone: "+79990005597",
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "ООО Клиника B597 B",
				clinicMode: "solo_doctor",
			});
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken({ organizationId: ORG_A }, secret, 3600);
		ownerTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: OWNER_A, fullName: "Владелец B597", role: "owner" },
			})
		).staffToken;
		doctorTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: DOCTOR_A, fullName: "Врач B597", role: "doctor" },
			})
		).staffToken;

		app = await createIdempotentTenantTestApp();
		await registerOnboardingV2Routes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_A, ORG_A);
		invalidateStaffSessionCache(DOCTOR_A, ORG_A);
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. ROT-AUDIT55-01: round-trip control-plane DENTE2 -> apps/api verify & PG18 persist, rejects forgery/expiry/cross-org/DENTE1", async () => {
		const orderId = randomUUID();
		const issuedAt = "2026-12-01T00:00:00.000Z";
		const expiresAt = "2026-12-31T00:00:00.000Z";
		const graceUntil = computeGraceUntilIso(expiresAt, 14);
		const clinicEntitlements = getPlanEntitlements("clinic");
		const clinicTokenV2 = issueLicenseTokenV2(
			{
				schemaVersion: 2,
				kid: "cp-b597-k1",
				tenantId: ORG_A,
				orderId,
				clinicName: "ООО Клиника B597 A",
				inn: "7707083893",
				planCode: "clinic",
				chairsLimit: 7,
				issuedAt,
				expiresAt,
				graceUntil,
				features: [...clinicEntitlements.features],
				monthlyAiTokenQuota: clinicEntitlements.monthlyAiTokenQuota,
			},
			privPemA,
		);

		const verified = verifyDenteV2LicenseToken(clinicTokenV2, {
			publicKeysByKid: keyRing,
			now: new Date("2026-12-15T12:00:00.000Z"),
			expectedOrganizationId: ORG_A,
		});
		assert.equal(verified.valid, true);
		assert.equal(verified.reason, "OK");
		assert.equal(verified.status, "active");
		assert.equal(verified.cloudAiAllowed, true);
		assert.equal(verified.readExportAlwaysAllowed, true);
		assert.equal(verified.mappedPayload.planTier, "small_clinic");
		assert.equal(verified.mappedPayload.organizationId, ORG_A);
		assert.equal(verified.mappedPayload.licenseId, orderId);
		assert.equal(verified.mappedPayload.keyId, "cp-b597-k1");
		assert.equal(verified.mappedPayload.maxChairs, 7);
		assert.equal(verified.mappedPayload.maxStaff, 35);
		assert.equal(verified.mappedPayload.monthlyAiTokenQuota, clinicEntitlements.monthlyAiTokenQuota);
		assert.equal(verified.mappedPayload.gracePeriodDays, 14);
		assert.equal(verified.mappedPayload.issuer, "DENTE SaaS Control Plane");

		// Plan mappings solo -> solo, network -> network
		for (const [planCode, expectedTier] of [
			["solo", "solo"],
			["network", "network"],
		] as const) {
			const ent = getPlanEntitlements(planCode);
			const tok = issueLicenseTokenV2(
				{
					schemaVersion: 2,
					kid: "cp-b597-k1",
					tenantId: ORG_A,
					orderId: randomUUID(),
					clinicName: "ООО Клиника B597 A",
					inn: "7707083893",
					planCode,
					chairsLimit: planCode === "solo" ? 2 : 12,
					issuedAt,
					expiresAt,
					graceUntil,
					features: [...ent.features],
					monthlyAiTokenQuota: ent.monthlyAiTokenQuota,
				},
				privPemA,
			);
			const res = verifyDenteV2LicenseToken(tok, {
				publicKeysByKid: keyRing,
				now: new Date("2026-12-15T12:00:00.000Z"),
			});
			assert.equal(res.valid, true);
			assert.equal(res.mappedPayload.planTier, expectedTier);
		}

		// Persist in PG18 and re-evaluate
		const activated = await withTenantWriteCtx(ORG_A, (tx) =>
			activateOfflineLicenseCertificate(tx, ORG_A, OWNER_A, clinicTokenV2, {
				publicKeysByKid: keyRing,
				now: new Date("2026-12-15T12:00:00.000Z"),
			}),
		);
		assert.equal(activated.status, "active");
		assert.equal(activated.planTier, "small_clinic");
		assert.equal(activated.maxChairs, 7);
		assert.equal(activated.maxStaff, 35);
		assert.equal(activated.monthlyAiTokenQuota, clinicEntitlements.monthlyAiTokenQuota);
		assert.equal(activated.aiCloudEnabled, true);
		assert.equal(activated.isOfflineVerified, true);
		assert.equal(activated.signatureValid, true);
		assert.equal(activated.keyId, "cp-b597-k1");

		// Grace period (+5d after expiresAt)
		const graceEval = await withTenantReadCtx(ORG_A, (tx) =>
			evaluateOrganizationLicense(tx, ORG_A, {
				publicKeysByKid: keyRing,
				now: new Date("2027-01-05T12:00:00.000Z"),
			}),
		);
		assert.equal(graceEval.status, "grace_period");
		assert.equal(graceEval.signatureValid, true);
		assert.equal(graceEval.cloudSyncEnabled, true);
		assert.equal(graceEval.canCheckoutCashbox, true);

		// Expired past grace (+20d after expiresAt)
		const expiredEval = await withTenantReadCtx(ORG_A, (tx) =>
			evaluateOrganizationLicense(tx, ORG_A, {
				publicKeysByKid: keyRing,
				now: new Date("2027-01-20T12:00:00.000Z"),
			}),
		);
		assert.equal(expiredEval.status, "expired_soft_warning");
		assert.equal(expiredEval.cloudSyncEnabled, false);
		assert.equal(expiredEval.aiCloudEnabled, false);
		assert.equal(expiredEval.canReadClinical, true);
		assert.equal(expiredEval.canWriteClinical, true);
		assert.equal(expiredEval.canCheckoutCashbox, true);

		const rejectExpiredRes = verifyDenteV2LicenseToken(clinicTokenV2, {
			publicKeysByKid: keyRing,
			now: new Date("2027-01-20T12:00:00.000Z"),
			rejectExpired: true,
		});
		assert.equal(rejectExpiredRes.valid, false);
		assert.equal(rejectExpiredRes.reason, "LicenseExpired");

		// Negatives: tampered payload, wrong key, flipped sig, unknown/proto kid, cross-org, DENTE1, malformed, inverted dates
		const tamperedPayload = tamperTokenPayload(clinicTokenV2, (p) => {
			p.chairsLimit = 99;
		});
		assert.equal(
			verifyDenteV2LicenseToken(tamperedPayload, { publicKeysByKid: keyRing }).reason,
			"InvalidSignature",
		);
		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_A, (tx) =>
					activateOfflineLicenseCertificate(tx, ORG_A, OWNER_A, tamperedPayload, {
						publicKeysByKid: keyRing,
					}),
				),
			(err: unknown) =>
				err instanceof LicenseServiceError &&
				err.statusCode === 400 &&
				err.code === "InvalidLicenseSignature",
		);

		const wrongKeyToken = issueLicenseTokenV2(
			{
				schemaVersion: 2,
				kid: "cp-b597-k1",
				tenantId: ORG_A,
				orderId: randomUUID(),
				clinicName: "ООО Клиника B597 A",
				inn: "7707083893",
				planCode: "clinic",
				chairsLimit: 5,
				issuedAt,
				expiresAt,
				graceUntil,
				features: [...clinicEntitlements.features],
				monthlyAiTokenQuota: clinicEntitlements.monthlyAiTokenQuota,
			},
			privPemB,
		);
		assert.equal(
			verifyDenteV2LicenseToken(wrongKeyToken, { publicKeysByKid: keyRing }).reason,
			"InvalidSignature",
		);

		const flippedSigParts = clinicTokenV2.split(".");
		const sigBuf = Buffer.from(flippedSigParts[2] ?? "", "base64url");
		sigBuf[0] = (sigBuf[0] ?? 0) ^ 0xff;
		const flippedSigToken = `${flippedSigParts[0]}.${flippedSigParts[1]}.${sigBuf.toString("base64url")}`;
		assert.equal(
			verifyDenteV2LicenseToken(flippedSigToken, { publicKeysByKid: keyRing }).reason,
			"InvalidSignature",
		);

		for (const badKid of ["unknown-kid", "__proto__", "constructor", "prototype"]) {
			const badKidToken = issueLicenseTokenV2(
				{
					schemaVersion: 2,
					kid: badKid,
					tenantId: ORG_A,
					orderId: randomUUID(),
					clinicName: "ООО Клиника B597 A",
					inn: "7707083893",
					planCode: "solo",
					chairsLimit: 1,
					issuedAt,
					expiresAt,
					graceUntil,
					features: ["ai_cloud"],
					monthlyAiTokenQuota: 1000,
				},
				privPemA,
			);
			assert.equal(
				verifyDenteV2LicenseToken(badKidToken, { publicKeysByKid: keyRing }).reason,
				"UnknownSigningKey",
			);
		}

		// Cross-org activation -> 403 LicenseTenantMismatch
		assert.equal(
			verifyDenteV2LicenseToken(clinicTokenV2, {
				publicKeysByKid: keyRing,
				expectedOrganizationId: ORG_B,
			}).reason,
			"LicenseTenantMismatch",
		);
		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_B, (tx) =>
					activateOfflineLicenseCertificate(tx, ORG_B, null, clinicTokenV2, {
						publicKeysByKid: keyRing,
					}),
				),
			(err: unknown) =>
				err instanceof LicenseServiceError &&
				err.statusCode === 403 &&
				err.code === "LicenseTenantMismatch",
		);

		// Legacy DENTE1 -> explicit fail-closed UnsupportedLicenseVersion
		const legacyV1 = issueLicenseTokenV1Legacy(
			{
				tenantId: ORG_A,
				orderId: randomUUID(),
				clinicName: "ООО Клиника B597 A",
				inn: "7707083893",
				planCode: "clinic",
				chairsLimit: 3,
				issuedAt,
				expiresAt,
			},
			privPemA,
		);
		assert.equal(
			verifyDenteV2LicenseToken(legacyV1, { publicKeysByKid: keyRing }).reason,
			"UnsupportedLicenseVersion",
		);
		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_A, (tx) =>
					activateOfflineLicenseCertificate(tx, ORG_A, OWNER_A, legacyV1, {
						publicKeysByKid: keyRing,
					}),
				),
			(err: unknown) =>
				err instanceof LicenseServiceError &&
				err.statusCode === 400 &&
				err.code === "UnsupportedLicenseVersion",
		);

		// Malformed & inverted dates
		assert.equal(verifyDenteV2LicenseToken("DENTE2.not-json.AAAA", { publicKeysByKid: keyRing }).reason, "MalformedCertificate");
		assert.equal(verifyDenteV2LicenseToken("DENTE2.a", { publicKeysByKid: keyRing }).reason, "UnsupportedLicenseVersion");
		assert.equal(verifyDenteV2LicenseToken(12345, { publicKeysByKid: keyRing }).reason, "MalformedCertificate");
		const invertedDatesToken = issueLicenseTokenV2(
			{
				schemaVersion: 2,
				kid: "cp-b597-k1",
				tenantId: ORG_A,
				orderId: randomUUID(),
				clinicName: "ООО Клиника B597 A",
				inn: "7707083893",
				planCode: "solo",
				chairsLimit: 1,
				issuedAt: "2027-02-01T00:00:00.000Z",
				expiresAt: "2026-12-01T00:00:00.000Z",
				graceUntil: "2026-12-15T00:00:00.000Z",
				features: ["ai_cloud"],
				monthlyAiTokenQuota: 1000,
			},
			privPemA,
		);
		assert.equal(
			verifyDenteV2LicenseToken(invertedDatesToken, { publicKeysByKid: keyRing }).reason,
			"MalformedCertificate",
		);

		// Tampering stored JSONB envelope payload inside PG18 MUST fail closed (never trust unsigned payload)
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.update(organizationSubscriptions)
				.set({
					offlineCertificateJson: {
						format: "DENTE2",
						token: clinicTokenV2,
						payload: {
							...verified.mappedPayload,
							maxChairs: 99,
						},
					},
				})
				.where(eq(organizationSubscriptions.organizationId, ORG_A));
		});
		const tamperedDbEval = await withTenantReadCtx(ORG_A, (tx) =>
			evaluateOrganizationLicense(tx, ORG_A, {
				publicKeysByKid: keyRing,
				now: new Date("2026-12-15T12:00:00.000Z"),
			}),
		);
		assert.equal(tamperedDbEval.signatureValid, false);
		assert.equal(tamperedDbEval.isOfflineVerified, false);
		assert.equal(tamperedDbEval.cloudSyncEnabled, false);
		assert.equal(tamperedDbEval.aiCloudEnabled, false);
		assert.notEqual(tamperedDbEval.maxChairs, 99);

		// F-06: DENTE2 without "ai_cloud" feature must evaluate aiCloudEnabled === false even while active
		const noAiToken = issueLicenseTokenV2(
			{
				schemaVersion: 2,
				kid: "cp-b597-k1",
				tenantId: ORG_A,
				orderId: randomUUID(),
				clinicName: "ООО Клиника B597 A",
				inn: "7707083893",
				planCode: "clinic",
				chairsLimit: 4,
				issuedAt,
				expiresAt,
				graceUntil,
				features: ["whitelabel_pwa"],
				monthlyAiTokenQuota: 0,
			},
			privPemA,
		);
		const noAiEval = await withTenantWriteCtx(ORG_A, (tx) =>
			activateOfflineLicenseCertificate(tx, ORG_A, OWNER_A, noAiToken, {
				publicKeysByKid: keyRing,
				now: new Date("2026-12-15T12:00:00.000Z"),
			}),
		);
		assert.equal(noAiEval.status, "active");
		assert.equal(noAiEval.cloudSyncEnabled, true);
		assert.equal(noAiEval.aiCloudEnabled, false);
		assert.equal(noAiEval.monthlyAiTokenQuota, 0);

		// F-06: verifyOfflineLicenseCertificate rejects inverted issuedAt > expiresAt and __proto__ keyId
		const invertedV1Cert = signOfflineLicenseCertificate(
			{
				version: 1,
				licenseId: randomUUID(),
				organizationId: ORG_A,
				keyId: "cp-b597-k1",
				planTier: "solo",
				maxChairs: 1,
				maxStaff: 5,
				features: ["ai_cloud"],
				issuedAt: "2027-02-01T00:00:00.000Z",
				expiresAt: "2026-12-01T00:00:00.000Z",
				gracePeriodDays: 14,
				issuer: "DENTE SaaS Control Plane",
			},
			privPemA,
		);
		assert.equal(
			verifyOfflineLicenseCertificate(invertedV1Cert, { publicKeysByKid: keyRing }).reason,
			"MalformedCertificate",
		);
		const protoV1Cert = signOfflineLicenseCertificate(
			{
				version: 1,
				licenseId: randomUUID(),
				organizationId: ORG_A,
				keyId: "__proto__",
				planTier: "solo",
				maxChairs: 1,
				maxStaff: 5,
				features: ["ai_cloud"],
				issuedAt,
				expiresAt,
				gracePeriodDays: 14,
				issuer: "DENTE SaaS Control Plane",
			},
			privPemA,
		);
		assert.equal(
			verifyOfflineLicenseCertificate(protoV1Cert, { publicKeysByKid: keyRing }).reason,
			"UnknownSigningKey",
		);
	});

	it("2. ROT-AUDIT55-05: onboarding/v2/my-progress returns roleTrackId: null under pre-PIN clinic_token and doctor role for doctor", async () => {
		const prePinRes = await app.inject({
			method: "GET",
			url: "/api/onboarding/v2/my-progress",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA },
		});
		assert.equal(prePinRes.statusCode, 200, prePinRes.body);
		const prePinParsed = onboardingV2MyProgressSchema.safeParse(prePinRes.json());
		assert.equal(prePinParsed.success, true, prePinRes.body);
		assert.equal(prePinParsed.data?.roleTrackId, null);

		const doctorRes = await app.inject({
			method: "GET",
			url: "/api/onboarding/v2/my-progress",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: doctorTokenA,
			},
		});
		assert.equal(doctorRes.statusCode, 200, doctorRes.body);
		const doctorParsed = onboardingV2MyProgressSchema.safeParse(doctorRes.json());
		assert.equal(doctorParsed.success, true, doctorRes.body);
		assert.equal(doctorParsed.data?.roleTrackId, "doctor");

		const patchRes = await app.inject({
			method: "PATCH",
			url: "/api/onboarding/v2/my-progress",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: doctorTokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: { status: "in_progress", completedStepsJson: ["fork"] },
		});
		assert.equal(patchRes.statusCode, 200, patchRes.body);
		assert.equal(patchRes.json().roleTrackId, "doctor");
	});

	it("3. ROT-AUDIT55-06: unified DENTE_LOW_SPEC / DENTE_LOW_SPEC_MODE across API, daemon, installer, and Electron", () => {
		assert.equal(isLowSpecEnv({}), false);
		assert.equal(isLowSpecEnv({ DENTE_LOW_SPEC: "1" }), true);
		assert.equal(isLowSpecEnv({ DENTE_LOW_SPEC_MODE: "1" }), true);
		assert.equal(isLowSpecEnv({ DENTE_LOW_SPEC: "", DENTE_LOW_SPEC_MODE: "1" }), true);
		assert.equal(isLowSpecEnv({ DENTE_LOW_SPEC: "0", DENTE_LOW_SPEC_MODE: "1" }), false);

		assert.equal(
			resolveActionTaskMaterializeIntervalMs({ DENTE_LOW_SPEC_MODE: "1" }),
			ACTION_TASK_LOW_SPEC_INTERVAL_MS,
		);
		assert.equal(
			resolveActionTaskMaterializeIntervalMs({ DENTE_LOW_SPEC: "0", DENTE_LOW_SPEC_MODE: "1" }),
			ACTION_TASK_MATERIALIZE_INTERVAL_MS,
		);

		const prevPool = process.env.PG_POOL_MAX;
		const prevLow = process.env.DENTE_LOW_SPEC;
		const prevLowMode = process.env.DENTE_LOW_SPEC_MODE;
		const prevHdd = process.env.DENTE_HDD_MODE;
		try {
			delete process.env.DENTE_HDD_MODE;
			delete process.env.PG_POOL_MAX;
			delete process.env.DENTE_LOW_SPEC;
			process.env.DENTE_LOW_SPEC_MODE = "1";
			applyHddPerformanceDefaults();
			assert.equal(process.env.PG_POOL_MAX, String(HDD_LOW_SPEC_POOL_MAX));

			delete process.env.PG_POOL_MAX;
			process.env.DENTE_LOW_SPEC = "0";
			applyHddPerformanceDefaults();
			assert.equal(process.env.PG_POOL_MAX, String(HDD_DEFAULT_POOL_MAX));

			// Electron windowLifecycleAndUpdater respects DENTE_LOW_SPEC and DENTE_LOW_SPEC_MODE
			const switchesLow: string[] = [];
			delete process.env.DENTE_LOW_SPEC_MODE;
			process.env.DENTE_LOW_SPEC = "1";
			windowLifecycle.applyGpuCommandLineSwitches({
				commandLine: { appendSwitch: (name) => switchesLow.push(name) },
			});
			assert.equal(switchesLow.includes("force_high_performance_gpu"), false);

			const switchesLegacy: string[] = [];
			delete process.env.DENTE_LOW_SPEC;
			process.env.DENTE_LOW_SPEC_MODE = "1";
			windowLifecycle.applyGpuCommandLineSwitches({
				commandLine: { appendSwitch: (name) => switchesLegacy.push(name) },
			});
			assert.equal(switchesLegacy.includes("force_high_performance_gpu"), false);

			const switchesOverride: string[] = [];
			process.env.DENTE_LOW_SPEC = "0";
			process.env.DENTE_LOW_SPEC_MODE = "1";
			windowLifecycle.applyGpuCommandLineSwitches({
				commandLine: { appendSwitch: (name) => switchesOverride.push(name) },
			});
			assert.equal(switchesOverride.includes("force_high_performance_gpu"), true);
		} finally {
			if (prevPool === undefined) delete process.env.PG_POOL_MAX;
			else process.env.PG_POOL_MAX = prevPool;
			if (prevLow === undefined) delete process.env.DENTE_LOW_SPEC;
			else process.env.DENTE_LOW_SPEC = prevLow;
			if (prevLowMode === undefined) delete process.env.DENTE_LOW_SPEC_MODE;
			else process.env.DENTE_LOW_SPEC_MODE = prevLowMode;
			if (prevHdd === undefined) delete process.env.DENTE_HDD_MODE;
			else process.env.DENTE_HDD_MODE = prevHdd;
		}

		// Installer emits BOTH DENTE_LOW_SPEC and DENTE_LOW_SPEC_MODE
		const potatoCfg = resolveCrossOsBootstrapConfig({
			platform: "linux",
			env: {},
			totalMemoryBytes: 4 * 1024 * 1024 * 1024,
			baseDir: process.cwd(),
		});
		const potatoEnvText = buildClinicEnvContent(potatoCfg);
		assert.ok(potatoEnvText.includes("DENTE_LOW_SPEC=1\n"));
		assert.ok(potatoEnvText.includes("DENTE_LOW_SPEC_MODE=1\n"));

		const stdCfg = resolveCrossOsBootstrapConfig({
			platform: "linux",
			env: {},
			totalMemoryBytes: 8 * 1024 * 1024 * 1024,
			baseDir: process.cwd(),
		});
		const stdEnvText = buildClinicEnvContent(stdCfg);
		assert.ok(stdEnvText.includes("DENTE_LOW_SPEC=0\n"));
		assert.ok(stdEnvText.includes("DENTE_LOW_SPEC_MODE=0\n"));
	});

	it("4. ROT-AUDIT55-08: fetchPatientMedicalRecords orders generatedDocuments newest-first and caps at 200 issued rows", async () => {
		const baseMs = Date.parse("2026-01-01T00:00:00.000Z");
		const rows = Array.from({ length: 205 }, (_, idx) => {
			const num = idx + 1;
			const ts = new Date(baseMs + num * 60_000);
			return {
				organizationId: ORG_A,
				patientId: PATIENT_A,
				kind: "completed_works_act" as const,
				status: "issued" as const,
				title: `Документ №${String(num).padStart(3, "0")}`,
				issuedAt: ts,
				createdAt: ts,
			};
		});
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(generatedDocuments).values([
				...rows,
				{
					organizationId: ORG_A,
					patientId: PATIENT_A,
					kind: "completed_works_act",
					status: "draft",
					title: "Черновик (не должен попасть в портал)",
					issuedAt: new Date(baseMs + 999 * 60_000),
					createdAt: new Date(baseMs + 999 * 60_000),
				},
			]);
		});

		const records = await withFixtureTenant(ORG_A, (tx) =>
			fetchPatientMedicalRecords(PATIENT_A, ORG_A, tx),
		);
		assert.equal(records.documents.length, 200);
		assert.equal(records.documents[0]?.title, "Документ №205");
		assert.equal(records.documents[199]?.title, "Документ №006");
		assert.equal(
			records.documents.some((d) => d.status !== "issued"),
			false,
		);
	});

	it("5. B590 shared contract: staffMemberPresenceItemSchema accepts null lastSeenAt for offline staff", () => {
		const offline = staffMemberPresenceItemSchema.safeParse({
			staffId: DOCTOR_A,
			fullName: "Врач B597",
			role: "doctor",
			status: "offline",
			lastSeenAt: null,
		});
		assert.equal(offline.success, true);
		assert.equal(offline.data?.lastSeenAt, null);

		const online = staffMemberPresenceItemSchema.safeParse({
			staffId: OWNER_A,
			fullName: "Владелец B597",
			role: "owner",
			status: "online",
			lastSeenAt: "2026-12-30T10:00:00.000Z",
		});
		assert.equal(online.success, true);

		const invalid = staffMemberPresenceItemSchema.safeParse({
			staffId: OWNER_A,
			fullName: "Владелец B597",
			role: "owner",
			status: "online",
			lastSeenAt: 123456,
		});
		assert.equal(invalid.success, false);
	});
});
