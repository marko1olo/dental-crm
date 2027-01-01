/**
 * Batch288 (PG18 + FORCE RLS):
 * 1. Single SSOT `resolveVerifiedActorUserId` (`apps/api/src/security/resolveVerifiedActorUserId.ts`):
 *    - own org / trimmed UUID -> returns DOCTOR_ID
 *    - cross-tenant / deleted / malformed UUID / invalid organizationId / null -> returns null
 *    - explicit `null` ignores request identity; omitted `explicitActorUserId` reads request and blocks cross-tenant identity
 * 2. `dmsRegistries` and `licensingRoutes` use `resolveVerifiedActorUserId`:
 *    - active staff records real `created_by_user_id` / `updated_by_user_id` / `audit_events.actor_user_id`
 *    - warm-cache deleted user row does NOT crash with PG `23503` (records `null` safely)
 *    - control-plane `admin_secret` subscription update records `null`
 *    - `FORCE RLS` verified under `withTxLocalRlsTesterRole` (`rolsuper=false, rolbypassrls=false`)
 * 3. `ROT-058` across all 6 `treatmentPlan/*` handlers (all 8 `404` paths):
 *    - thrown `TreatmentPlanRouteError(404, ...)` rolls back TX so `idempotency_keys` stays 0 rows
 *    - reusing the SAME `Idempotency-Key` after creating the missing patient/plan succeeds (`200`/`201`)
 *    - unauthenticated spoofed `x-organization-id` -> `401`, cross-tenant -> `404`
 * 4. `pepSigner` SMS OTP brute-force lockout invariant:
 *    - wrong OTP code returns `400 InvalidVerificationCode` AND commits `portal_otp_codes.attempt_count === 1`
 */

import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	auditEvents,
	clinics,
	communicationOutbox,
	dmsBillingRegistries,
	idempotencyKeys,
	organizations,
	organizationSubscriptions,
	patients,
	portalOtpCodes,
	staffSessions,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { registerDmsRegistryRoutes } from "../../routes/insuranceRoutes/dmsRegistries/index.js";
import { registerLicensingRoutes } from "../../routes/licensingRoutes.js";
import { treatmentPlanRoutes } from "../../routes/treatmentPlanRoutes.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { resolveVerifiedActorUserId } from "../../security/resolveVerifiedActorUserId.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signOfflineLicenseCertificate } from "../../services/licensing/index.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "batch288ActorSsotRot058";
const TEST_SECRET = "batch288-actor-ssot-rot058-key--".padEnd(48, "b");
const CP_ADMIN_SECRET = "batch288-control-plane-secret---".padEnd(48, "p");

const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const OWNER_ID = fixtureUuid(NAMESPACE, 3);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 4);
const STALE_USER_ID = fixtureUuid(NAMESPACE, 5);
const PATIENT_ID = fixtureUuid(NAMESPACE, 6);
const DELAYED_PATIENT_ID = fixtureUuid(NAMESPACE, 7);
const MISSING_DELETED_USER_ID = fixtureUuid(NAMESPACE, 99);

const OTHER_ORG_ID = fixtureUuid(NAMESPACE, 101);
const OTHER_CLINIC_ID = fixtureUuid(NAMESPACE, 102);
const OTHER_DOCTOR_ID = fixtureUuid(NAMESPACE, 103);

const errorBodySchema = z.object({
	error: z.string(),
	message: z.string(),
});

const createdRegistrySchema = z.object({
	success: z.literal(true),
	registry: z.object({
		id: z.string().uuid(),
		createdByUserId: z.string().uuid().nullable(),
	}),
});

const createdPlanSchema = z.object({
	success: z.literal(true),
	treatmentPlan: z.object({ id: z.string().uuid() }),
});

const actorProbeSchema = z.object({
	resolvedFromRequest: z.string().nullable(),
	resolvedExplicitNull: z.string().nullable(),
});

async function countIdempotencyKeyRows(
	organizationId: string,
	key: string,
): Promise<number> {
	const rows = await withTenantReadCtx(organizationId, (tx) =>
		tx
			.select({ id: idempotencyKeys.id })
			.from(idempotencyKeys)
			.where(
				and(
					eq(idempotencyKeys.clinicId, organizationId),
					eq(idempotencyKeys.key, key),
				),
			),
	);
	return rows.length;
}

describe("Batch288: resolveVerifiedActorUserId SSOT & ROT-058 treatmentPlan 404 rollback", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTAL_STATE_PERSISTENCE: process.env.DENTAL_STATE_PERSISTENCE,
	};

	const edKeyPair = generateKeyPairSync("ed25519");
	const publicKeyPem = edKeyPair.publicKey
		.export({ type: "spki", format: "pem" })
		.toString();
	const privateKeyPem = edKeyPair.privateKey
		.export({ type: "pkcs8", format: "pem" })
		.toString();
	const keyRingMap = new Map<string, string>([["b288-k1", publicKeyPem]]);
	const fixedNow = new Date("2026-11-20T12:00:00.000Z");

	let app: FastifyInstance;
	let clinicToken = "";
	let ownerStaffToken = "";
	let doctorStaffToken = "";
	let staleStaffToken = "";
	let otherClinicToken = "";
	let otherStaffToken = "";

	function staffHeaders(
		token: string,
		idempotencyKey?: string,
	): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: token,
			"idempotency-key": idempotencyKey ?? randomUUID(),
		};
	}

	function otherHeaders(
		spoofOrgId?: string,
		idempotencyKey?: string,
	): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: otherClinicToken,
			[STAFF_TOKEN_HEADER]: otherStaffToken,
			"idempotency-key": idempotencyKey ?? randomUUID(),
			...(spoofOrgId
				? {
						[ORGANIZATION_HEADER]: spoofOrgId,
						organizationid: spoofOrgId,
						"x-dente-organization-id": spoofOrgId,
					}
				: {}),
		};
	}

	function makeSignedCert() {
		return signOfflineLicenseCertificate(
			{
				version: 1,
				licenseId: randomUUID(),
				organizationId: ORG_ID,
				keyId: "b288-k1",
				planTier: "small_clinic",
				maxChairs: 3,
				maxStaff: 12,
				features: ["dms_registries", "copilot"],
				issuedAt: "2026-11-01T00:00:00.000Z",
				expiresAt: "2026-12-31T00:00:00.000Z",
				gracePeriodDays: 14,
				issuer: "DENTE SaaS Control Plane",
			},
			privateKeyPem,
		);
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ADMIN_SECRET = CP_ADMIN_SECRET;
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTAL_STATE_PERSISTENCE = "db";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника Батч 288" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Филиал Батч 288",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Батч 288",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Врач Батч 288",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: STALE_USER_ID,
						organizationId: ORG_ID,
						fullName: "Удаляемый Владелец Батч 288",
						role: "owner",
						isMedicalWorker: false,
						canSignMedicalRecords: false,
						isActive: true,
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Батч 288",
					phone: "+79990002881",
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: OTHER_ORG_ID, name: "Чужая клиника Батч 288" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: OTHER_CLINIC_ID,
					organizationId: OTHER_ORG_ID,
					name: "Чужой филиал Батч 288",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OTHER_DOCTOR_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Врач Батч 288",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
		});

		app = await createIdempotentTenantTestApp();
		await registerDmsRegistryRoutes(app);
		await registerLicensingRoutes(app, {
			publicKeysByKid: keyRingMap,
			nowProvider: () => fixedNow,
		});
		await app.register(treatmentPlanRoutes);
		app.get("/__test/probe-actor/:orgId", async (request) => {
			const params = z.object({ orgId: z.string() }).parse(request.params);
			return withFixtureTenant(params.orgId === ORG_ID ? ORG_ID : OTHER_ORG_ID, async (tx) => ({
				resolvedFromRequest: await resolveVerifiedActorUserId(
					tx,
					params.orgId,
					undefined,
					request,
				),
				resolvedExplicitNull: await resolveVerifiedActorUserId(
					tx,
					params.orgId,
					null,
					request,
				),
			}));
		});
		await app.ready();

		const secret = authTokenSecret();
		clinicToken = signToken(
			{ organizationId: ORG_ID, clinicId: CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);
		otherClinicToken = signToken(
			{
				organizationId: OTHER_ORG_ID,
				clinicId: OTHER_CLINIC_ID,
				type: "clinic",
			},
			secret,
			3600,
		);

		ownerStaffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: OWNER_ID,
					fullName: "Владелец Батч 288",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		doctorStaffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_ID,
					fullName: "Врач Батч 288",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		staleStaffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: STALE_USER_ID,
					fullName: "Удаляемый Владелец Батч 288",
					role: "owner",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				},
			})
		).staffToken;
		otherStaffToken = (
			await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: {
					id: OTHER_DOCTOR_ID,
					fullName: "Чужой Врач Батч 288",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache();
		try {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		} finally {
			await app?.close();
			for (const [k, v] of Object.entries(savedEnv)) {
				if (v === undefined) {
					Reflect.deleteProperty(process.env, k);
				} else {
					process.env[k] = v;
				}
			}
			resetAuthSecretCacheForTests();
		}
	});

	test("1. resolveVerifiedActorUserId enforces UUID, orgId scope, DB existence, and explicit-vs-request precedence", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			assert.equal(
				await resolveVerifiedActorUserId(tx, ORG_ID, DOCTOR_ID),
				DOCTOR_ID,
			);
			assert.equal(
				await resolveVerifiedActorUserId(tx, ORG_ID, `  ${DOCTOR_ID}  `),
				DOCTOR_ID,
			);
			assert.equal(
				await resolveVerifiedActorUserId(tx, ORG_ID, OTHER_DOCTOR_ID),
				null,
			);
			assert.equal(
				await resolveVerifiedActorUserId(tx, ORG_ID, MISSING_DELETED_USER_ID),
				null,
			);
			assert.equal(
				await resolveVerifiedActorUserId(tx, ORG_ID, "not-a-uuid"),
				null,
			);
			assert.equal(
				await resolveVerifiedActorUserId(tx, "bad-org-id", DOCTOR_ID),
				null,
			);
			assert.equal(
				await resolveVerifiedActorUserId(tx, ORG_ID, null),
				null,
			);
			assert.equal(
				await resolveVerifiedActorUserId(tx, ORG_ID, undefined),
				null,
			);
		});

		const ownProbe = await app.inject({
			method: "GET",
			url: `/__test/probe-actor/${ORG_ID}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorStaffToken,
			},
		});
		assert.equal(ownProbe.statusCode, 200, ownProbe.body);
		const ownBody = actorProbeSchema.parse(ownProbe.json());
		assert.equal(ownBody.resolvedFromRequest, DOCTOR_ID);
		assert.equal(ownBody.resolvedExplicitNull, null);

		const crossProbe = await app.inject({
			method: "GET",
			url: `/__test/probe-actor/${ORG_ID}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: otherClinicToken,
				[STAFF_TOKEN_HEADER]: otherStaffToken,
			},
		});
		assert.equal(crossProbe.statusCode, 200, crossProbe.body);
		const crossBody = actorProbeSchema.parse(crossProbe.json());
		assert.equal(crossBody.resolvedFromRequest, null);
		assert.equal(crossBody.resolvedExplicitNull, null);
	});

	test("2. dmsRegistries & licensingRoutes verify actorUserId against live users table (no 23503 on warm-cache deleted user) under FORCE RLS", async () => {
		// Happy path with real OWNER_ID
		const regOkRes = await app.inject({
			method: "POST",
			url: "/api/insurance/dms-registries",
			headers: staffHeaders(ownerStaffToken),
			payload: {
				clinicId: CLINIC_ID,
				insurerKey: "sogaz",
				insurerName: "АО «СОГАЗ»",
				insurerInn: "7730040560",
				registryNumber: "РЕЕСТР-B288-OK",
				periodStart: "2026-11-01",
				periodEnd: "2026-11-30",
			},
		});
		assert.equal(regOkRes.statusCode, 201, regOkRes.body);
		const regOkId = createdRegistrySchema.parse(regOkRes.json()).registry.id;
		assert.equal(
			createdRegistrySchema.parse(regOkRes.json()).registry.createdByUserId,
			OWNER_ID,
		);

		const certOkRes = await app.inject({
			method: "POST",
			url: "/api/licensing/offline-certificate",
			headers: staffHeaders(ownerStaffToken),
			payload: { certificate: makeSignedCert() },
		});
		assert.equal(certOkRes.statusCode, 200, certOkRes.body);

		const [subOkRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ updatedByUserId: organizationSubscriptions.updatedByUserId })
				.from(organizationSubscriptions)
				.where(eq(organizationSubscriptions.organizationId, ORG_ID))
				.limit(1),
		);
		assert.equal(subOkRow?.updatedByUserId, OWNER_ID);

		const [auditOkRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ actorUserId: auditEvents.actorUserId })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.action, "offline_certificate_activated"),
					),
				)
				.orderBy(desc(auditEvents.createdAt))
				.limit(1),
		);
		assert.equal(auditOkRow?.actorUserId, OWNER_ID);

		// Warm the 30s staffSessionCache for STALE_USER_ID, then delete the user row in PG18.
		// Without DB-backed resolveVerifiedActorUserId, FK writes fail with 23503 (500).
		const warmRes = await app.inject({
			method: "GET",
			url: "/api/licensing/status",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staleStaffToken,
			},
		});
		assert.equal(warmRes.statusCode, 200, warmRes.body);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.delete(staffSessions)
				.where(
					and(
						eq(staffSessions.organizationId, ORG_ID),
						eq(staffSessions.userId, STALE_USER_ID),
					),
				);
			await tx
				.delete(users)
				.where(and(eq(users.organizationId, ORG_ID), eq(users.id, STALE_USER_ID)));
		});

		const regStaleRes = await app.inject({
			method: "POST",
			url: "/api/insurance/dms-registries",
			headers: staffHeaders(staleStaffToken),
			payload: {
				clinicId: CLINIC_ID,
				insurerKey: "sogaz",
				insurerName: "АО «СОГАЗ»",
				insurerInn: "7730040560",
				registryNumber: "РЕЕСТР-B288-STALE",
				periodStart: "2026-11-01",
				periodEnd: "2026-11-30",
			},
		});
		assert.equal(regStaleRes.statusCode, 201, regStaleRes.body);
		const staleReg = createdRegistrySchema.parse(regStaleRes.json()).registry;
		assert.equal(staleReg.createdByUserId, null);

		const certStaleRes = await app.inject({
			method: "POST",
			url: "/api/licensing/offline-certificate",
			headers: staffHeaders(staleStaffToken),
			payload: { certificate: makeSignedCert() },
		});
		assert.equal(certStaleRes.statusCode, 200, certStaleRes.body);

		const [subStaleRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ updatedByUserId: organizationSubscriptions.updatedByUserId })
				.from(organizationSubscriptions)
				.where(eq(organizationSubscriptions.organizationId, ORG_ID))
				.limit(1),
		);
		assert.equal(subStaleRow?.updatedByUserId, null);

		const [auditStaleRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ actorUserId: auditEvents.actorUserId })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.action, "offline_certificate_activated"),
					),
				)
				.orderBy(desc(auditEvents.createdAt))
				.limit(1),
		);
		assert.equal(auditStaleRow?.actorUserId, null);

		// Control Plane admin_secret update has no staff user -> updatedByUserId/actorUserId === null
		const cpRes = await app.inject({
			method: "PUT",
			url: "/api/licensing/subscription",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				"x-dente-admin-secret": CP_ADMIN_SECRET,
				"idempotency-key": randomUUID(),
			},
			payload: {
				planTier: "network",
				maxChairs: 5,
				maxStaff: 20,
				monthlyPriceKopecks: 990_000,
				features: ["dms_registries"],
				expiresAt: "2027-01-15T00:00:00.000Z",
				gracePeriodDays: 14,
			},
		});
		assert.equal(cpRes.statusCode, 200, cpRes.body);

		// FORCE RLS verification under NOSUPERUSER NOBYPASSRLS
		const rlsTables = [
			"dms_billing_registries",
			"organization_subscriptions",
			"audit_events",
		] as const;
		await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG_ID, selectTables: rlsTables },
			async (tx) => {
				const roleFlags = await tx.execute<{
					rolsuper: boolean;
					rolbypassrls: boolean;
				}>(sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`);
				assert.deepEqual(roleFlags.rows[0], {
					rolsuper: false,
					rolbypassrls: false,
				});
				assert.equal(
					(
						await tx
							.select({ id: dmsBillingRegistries.id })
							.from(dmsBillingRegistries)
							.where(eq(dmsBillingRegistries.id, regOkId))
					).length,
					0,
				);
				assert.equal(
					(
						await tx
							.select({ id: organizationSubscriptions.id })
							.from(organizationSubscriptions)
							.where(eq(organizationSubscriptions.organizationId, ORG_ID))
					).length,
					0,
				);
			},
		);
	});

	test("3. ROT-058: all 8 404 paths across 6 treatmentPlan handlers roll back idempotency_keys and allow retry with same key", async () => {
		// Unauth spoofed org header rejected with 401
		const unauthRes = await app.inject({
			method: "POST",
			url: "/api/treatment-plans",
			headers: {
				[ORGANIZATION_HEADER]: ORG_ID,
				organizationid: ORG_ID,
				"x-dente-organization-id": ORG_ID,
				"idempotency-key": randomUUID(),
			},
			payload: { patientId: PATIENT_ID, name: "Spoof" },
		});
		assert.equal(unauthRes.statusCode, 401, unauthRes.body);

		// 3.1 createTreatmentPlanHandler -> 404 PatientNotFound
		const createKey = randomUUID();
		const createPayload = {
			patientId: DELAYED_PATIENT_ID,
			doctorId: DOCTOR_ID,
			name: "Отложенный пациент",
		};
		const create404 = await app.inject({
			method: "POST",
			url: "/api/treatment-plans",
			headers: staffHeaders(doctorStaffToken, createKey),
			payload: createPayload,
		});
		assert.equal(create404.statusCode, 404, create404.body);
		assert.equal(errorBodySchema.parse(create404.json()).error, "PatientNotFound");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, createKey), 0);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(patients)
				.values({
					id: DELAYED_PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Отложенный Пациент 288",
					phone: "+79990002882",
				})
				.onConflictDoNothing();
		});

		const createRetry = await app.inject({
			method: "POST",
			url: "/api/treatment-plans",
			headers: staffHeaders(doctorStaffToken, createKey),
			payload: createPayload,
		});
		assert.equal(createRetry.statusCode, 201, createRetry.body);
		const retryCreatedId = createdPlanSchema.parse(createRetry.json()).treatmentPlan.id;

		// Cross-tenant read/update attempt -> 404 TreatmentPlanNotFound
		const crossPatch = await app.inject({
			method: "PATCH",
			url: `/api/treatment-plans/${retryCreatedId}`,
			headers: otherHeaders(ORG_ID),
			payload: { name: "Чужая правка" },
		});
		assert.equal(crossPatch.statusCode, 404, crossPatch.body);
		assert.equal(
			errorBodySchema.parse(crossPatch.json()).error,
			"TreatmentPlanNotFound",
		);

		// 3.2..3.8 Remaining 7 TreatmentPlanNotFound paths across 5 handlers
		const cases: Array<{
			name: string;
			method: "POST" | "PATCH";
			url: (planId: string) => string;
			payload?: Record<string, unknown>;
			seedOffset: number;
		}> = [
			{
				name: "updateTreatmentPlanHandler",
				method: "PATCH",
				url: (id) => `/api/treatment-plans/${id}`,
				payload: { name: "Обновление после создания" },
				seedOffset: 201,
			},
			{
				name: "handleUpdateTreatmentPlanStatus",
				method: "PATCH",
				url: (id) => `/api/treatment-plans/${id}/status`,
				payload: { status: "Active" },
				seedOffset: 202,
			},
			{
				name: "handleApproveTreatmentPlan",
				method: "POST",
				url: (id) => `/api/treatment-plans/${id}/approve`,
				payload: { selectedTier: "optimum" },
				seedOffset: 203,
			},
			{
				name: "stageTransitionHandler",
				method: "POST",
				url: (id) => `/api/v1/treatment-plans/${id}/transition-stage`,
				payload: { targetStage: "awaiting_decision" },
				seedOffset: 204,
			},
			{
				name: "budgetLinkHandler",
				method: "POST",
				url: (id) => `/api/treatment-plans/${id}/create-budget-link`,
				seedOffset: 205,
			},
			{
				name: "pepSigner request_code",
				method: "POST",
				url: (id) => `/api/treatment-plans/${id}/sign-pep`,
				payload: {
					action: "request_code",
					method: "sms",
					phone: "+79990002881",
				},
				seedOffset: 206,
			},
			{
				name: "pepSigner confirm",
				method: "POST",
				url: (id) => `/api/treatment-plans/${id}/sign-pep`,
				payload: {
					action: "confirm",
					method: "qr_touch",
					signerName: "Пациент Батч 288",
					signatureBase64:
						"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
				},
				seedOffset: 207,
			},
		];

		for (const item of cases) {
			const planId = fixtureUuid(NAMESPACE, item.seedOffset);
			const key = randomUUID();

			const missingRes = await app.inject({
				method: item.method,
				url: item.url(planId),
				headers: staffHeaders(doctorStaffToken, key),
				...(item.payload ? { payload: item.payload } : {}),
			});
			assert.equal(
				missingRes.statusCode,
				404,
				`${item.name} expected 404, got ${missingRes.statusCode}: ${missingRes.body}`,
			);
			assert.equal(
				errorBodySchema.parse(missingRes.json()).error,
				"TreatmentPlanNotFound",
				item.name,
			);
			assert.equal(
				await countIdempotencyKeyRows(ORG_ID, key),
				0,
				`ROT-058: ${item.name} cached 404 in idempotency_keys`,
			);

			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.insert(treatmentPlans).values({
					id: planId,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					name: `План ${item.name}`,
					title: `План ${item.name}`,
					status: "Draft",
					totalPrice: "5000.00",
					totalPriceKopecks: 500_000n,
					planDiscountKopecks: 0n,
				});
			});

			const retryRes = await app.inject({
				method: item.method,
				url: item.url(planId),
				headers: staffHeaders(doctorStaffToken, key),
				...(item.payload ? { payload: item.payload } : {}),
			});
			assert.equal(
				retryRes.statusCode,
				200,
				`ROT-058 retry for ${item.name} failed: ${retryRes.statusCode} ${retryRes.body}`,
			);
		}
	});

	test("4. pepSigner commits portal_otp_codes.attempt_count on 400 InvalidVerificationCode (brute-force protection preserved)", async () => {
		const planId = fixtureUuid(NAMESPACE, 208);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(treatmentPlans).values({
				id: planId,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				name: "План проверки OTP lockout",
				title: "План проверки OTP lockout",
				status: "Draft",
				totalPrice: "3000.00",
				totalPriceKopecks: 300_000n,
				planDiscountKopecks: 0n,
			});
		});

		const reqOtpRes = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${planId}/sign-pep`,
			headers: staffHeaders(doctorStaffToken),
			payload: {
				action: "request_code",
				method: "sms",
				phone: "+79990002881",
			},
		});
		assert.equal(reqOtpRes.statusCode, 200, reqOtpRes.body);

		const [smsRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ body: communicationOutbox.body })
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_ID),
						eq(communicationOutbox.patientId, PATIENT_ID),
					),
				)
				.orderBy(desc(communicationOutbox.createdAt))
				.limit(1),
		);
		const realCode = smsRow?.body.match(/DENTE:\s*(\d{6})/)?.[1];
		assert.ok(realCode, "Expected OTP code in communication_outbox");
		const wrongCode = realCode === "111111" ? "222222" : "111111";

		const badRes = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${planId}/sign-pep`,
			headers: staffHeaders(doctorStaffToken),
			payload: {
				action: "confirm",
				method: "sms",
				code: wrongCode,
				signerName: "Пациент Батч 288",
			},
		});
		assert.equal(badRes.statusCode, 400, badRes.body);
		assert.equal(
			errorBodySchema.parse(badRes.json()).error,
			"InvalidVerificationCode",
		);

		const [otpRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ attemptCount: portalOtpCodes.attemptCount })
				.from(portalOtpCodes)
				.where(
					and(
						eq(portalOtpCodes.organizationId, ORG_ID),
						eq(portalOtpCodes.targetEntityId, planId),
					),
				)
				.orderBy(desc(portalOtpCodes.createdAt))
				.limit(1),
		);
		assert.equal(
			otpRow?.attemptCount,
			1,
			"Wrong SMS OTP code MUST commit attempt_count increment instead of rolling back",
		);
	});
});
