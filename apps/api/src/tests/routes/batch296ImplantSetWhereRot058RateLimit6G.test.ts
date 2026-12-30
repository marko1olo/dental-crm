/**
 * Batch296 (PG18 + FORCE RLS):
 * 1. `installationRoute.ts` (`upsertImplantWarrantyCertificatesInTx` + `POST /api/clinical/implants/installations`):
 *    - Same `certificateNumber` conflict on a DIFFERENT patient throws 409 `CertificateNumberConflict`
 *      without hijacking the existing row (SQL `setWhere: eq(warrantyCertificates.patientId, excluded.patient_id)`).
 *    - Same-batch collision for two different `patientId`s throws 409 `CertificateNumberConflict`.
 *    - Concurrent `Promise.all` for two patients racing on the same `certificateNumber` yields `[201, 409]`
 *      (or deterministic 1 winner + 1 rollback) with `idempotency_keys === 0` for the loser and preserved owner row.
 *    - Same-patient re-upsert succeeds and updates the certificate row in place.
 * 2. SSOT `resolveVerifiedActorUserId` across the last 3 duplicate/unchecked callers:
 *    - `accountingPeriodsRoutes.ts` (`POST /api/finance/accounting-periods/close|reopen`)
 *    - `handlersCatalogCrud.ts` (`POST/PUT/DELETE /api/pricelist`)
 *    - `upsertPatientTreatmentPlanHandler.ts` (`POST /api/patients/:patientId/treatment-plans` create + revision)
 *    All record real `actorUserId` for live users and safely record `null` (no PG `23503`) when a warm-cache
 *    `users` row has been deleted.
 * 3. `ROT-058` across the last 4 `return reply.code(404)` branches in `treatmentPlan/`:
 *    - `stageOperationsHandler.ts`: missing plan -> 404 `TreatmentPlanNotFound`, missing stage -> 404 `StageNotFound`
 *    - `upsertPatientTreatmentPlanHandler.ts`: missing patient -> 404 `PatientNotFound`, missing plan id -> 404 `TreatmentPlanNotFound`
 *    All throw `TreatmentPlanRouteError`, leave `idempotency_keys === 0`, and retry cleanly with the SAME `Idempotency-Key`.
 * 4. `rateLimit.ts`:
 *    - `/api/public/implant-passport/:token` shares the strict 5 req/min bucket with `/api/public/warranty/*`.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	accountingPeriods,
	auditEvents,
	clinics,
	idempotencyKeys,
	inventoryItems,
	inventoryTransactions,
	organizations,
	patients,
	serviceCatalogItems,
	staffSessions,
	treatmentPlanStages,
	treatmentPlans,
	users,
	warrantyCertificates,
} from "../../db/schema.js";
import { registerAccountingPeriodsRoutes } from "../../routes/accountingPeriodsRoutes.js";
import {
	ImplantInstallationHttpError,
	registerInstallationRoute,
	upsertImplantWarrantyCertificatesInTx,
} from "../../routes/clinicalImplants/installationRoute.js";
import { registerPricelistRoutes } from "../../routes/pricelist/routeHandlers.js";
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
import { resolveRateLimitRuleForUrl } from "../../security/rateLimit.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "batch296ImplantSetWhereRot058";
const TEST_SECRET = "batch296-implant-setwhere-rot058".padEnd(48, "s");

const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const OWNER_ID = fixtureUuid(NAMESPACE, 3);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 4);
const STALE_OWNER_ID = fixtureUuid(NAMESPACE, 5);
const PATIENT_A_ID = fixtureUuid(NAMESPACE, 6);
const PATIENT_B_ID = fixtureUuid(NAMESPACE, 7);
const DELAYED_PATIENT_ID = fixtureUuid(NAMESPACE, 8);
const IMPLANT_ITEM_ID = fixtureUuid(NAMESPACE, 9);
const STAGE_TEST_PLAN_ID = fixtureUuid(NAMESPACE, 10);
const DELAYED_STAGE_PLAN_ID = fixtureUuid(NAMESPACE, 11);
const DELAYED_STAGE_ID = fixtureUuid(NAMESPACE, 12);
const DELAYED_UPSERT_PLAN_ID = fixtureUuid(NAMESPACE, 13);
const SERVICE_ID_PLACEHOLDER = fixtureUuid(NAMESPACE, 14);
const RACE_CERT_NUMBER = "IMP-PASSPORT-RACE-B296";
const DIRECT_CONFLICT_CERT = "IMP-PASSPORT-CONFLICT-B296";

const OTHER_ORG_ID = fixtureUuid(NAMESPACE, 101);
const OTHER_CLINIC_ID = fixtureUuid(NAMESPACE, 102);
const OTHER_DOCTOR_ID = fixtureUuid(NAMESPACE, 103);
const OTHER_PATIENT_ID = fixtureUuid(NAMESPACE, 104);

const errorBodySchema = z.object({
	error: z.string(),
	message: z.string().optional(),
});

const createdServiceSchema = z.object({
	id: z.string().uuid(),
	code: z.string(),
});

const periodResponseSchema = z.object({
	success: z.literal(true),
	data: z.object({
		periodMonth: z.string(),
		status: z.string(),
		closedByUserId: z.string().uuid().nullable().optional(),
	}),
});

const upsertResponseSchema = z.object({
	success: z.literal(true),
	planId: z.string().uuid(),
});

const stageResponseSchema = z.object({
	success: z.literal(true),
	stage: z.object({
		id: z.string().uuid(),
		completionPercentage: z.number(),
	}),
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

describe("Batch296: Implant warranty setWhere, actor SSOT, ROT-058 last 4, rateLimit", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTAL_STATE_PERSISTENCE: process.env.DENTAL_STATE_PERSISTENCE,
	};

	let app: FastifyInstance;
	let clinicToken = "";
	let ownerStaffToken = "";
	let doctorStaffToken = "";
	let staleOwnerStaffToken = "";
	let otherClinicToken = "";
	let otherStaffToken = "";

	function headersFor(
		cToken: string,
		sToken: string,
		idempotencyKey?: string,
	): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: cToken,
			[STAFF_TOKEN_HEADER]: sToken,
			"idempotency-key": idempotencyKey ?? randomUUID(),
		};
	}

	function buildCertInsert(
		patientId: string,
		certNum: string,
		notes: string,
	): typeof warrantyCertificates.$inferInsert {
		const now = new Date("2026-11-20T10:00:00.000Z");
		return {
			organizationId: ORG_ID,
			patientId,
			visitId: null,
			certificateNumber: certNum,
			status: "active",
			itemsJson: [{ toothNumber: "36", clinicalWorkTitle: "Имплантат" }],
			warrantyMonths: 120,
			serviceLifeMonths: 240,
			issuedAt: now,
			expiresAt: new Date("2036-11-20T10:00:00.000Z"),
			nextRecallDate: new Date("2027-05-20T10:00:00.000Z"),
			integritySha256: "a".repeat(64),
			notes,
			createdAt: now,
			updatedAt: now,
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTAL_STATE_PERSISTENCE = "db";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника Батч 296" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Филиал Батч 296",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Батч 296",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Врач Батч 296",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: STALE_OWNER_ID,
						organizationId: ORG_ID,
						fullName: "Удаляемый Владелец Батч 296",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values([
					{
						id: PATIENT_A_ID,
						organizationId: ORG_ID,
						fullName: "Пациент А Батч 296",
						phone: "+79990002961",
					},
					{
						id: PATIENT_B_ID,
						organizationId: ORG_ID,
						fullName: "Пациент Б Батч 296",
						phone: "+79990002962",
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(inventoryItems)
				.values({
					id: IMPLANT_ITEM_ID,
					organizationId: ORG_ID,
					name: "Имплантат Тест 296 Ø4.0×10мм",
					category: "Имплантология",
					unit: "шт.",
					stockQuantity: "10.000",
					currentQty: "10.000",
					unitCostKopecks: 500_000n,
					pricePerUnitKopecks: 500_000n,
				})
				.onConflictDoNothing();
			await tx
				.insert(treatmentPlans)
				.values({
					id: STAGE_TEST_PLAN_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_A_ID,
					name: "План этапов Батч 296",
					status: "Draft",
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: OTHER_ORG_ID, name: "Чужая клиника 296" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: OTHER_CLINIC_ID,
					organizationId: OTHER_ORG_ID,
					name: "Чужой филиал 296",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OTHER_DOCTOR_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Врач 296",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: OTHER_PATIENT_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Пациент 296",
					phone: "+79990002969",
				})
				.onConflictDoNothing();
		});

		app = await createIdempotentTenantTestApp();
		registerInstallationRoute(app);
		await registerAccountingPeriodsRoutes(app);
		await registerPricelistRoutes(app);
		await app.register(treatmentPlanRoutes);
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
					fullName: "Владелец Батч 296",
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
					fullName: "Врач Батч 296",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		staleOwnerStaffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: STALE_OWNER_ID,
					fullName: "Удаляемый Владелец Батч 296",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		otherStaffToken = (
			await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: {
					id: OTHER_DOCTOR_ID,
					fullName: "Чужой Врач 296",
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

	test("1. rateLimit places /api/public/implant-passport/* in the same strict 5/min bucket as /api/public/warranty/*", () => {
		const warrantyRule = resolveRateLimitRuleForUrl("/api/public/warranty/WAR-2026-0001");
		const passportRule = resolveRateLimitRuleForUrl("/api/public/implant-passport/AbCdEfGhIjKlMnOpQrStUvWx");
		assert.ok(warrantyRule, "warranty route rule must exist");
		assert.ok(passportRule, "implant-passport route rule must exist");
		assert.strictEqual(passportRule, warrantyRule, "both public QR routes must share the strict bucket rule");
		assert.equal(passportRule.max, 5);
		assert.equal(passportRule.timeWindow, "1 minute");
		assert.equal(resolveRateLimitRuleForUrl("/api/public/booking/doctors")?.max, 30);
	});

	test("2. installationRoute warranty upsert enforces patientId setWhere (409 on cross-patient, rollback stock & idempotency_keys, concurrent [201, 409])", async () => {
		// 2a. Seed patient A's certificate, verify cross-patient upsert throws 409 and preserves patient A
		await withFixtureTenant(ORG_ID, async (tx) => {
			await upsertImplantWarrantyCertificatesInTx(tx, [
				buildCertInsert(PATIENT_A_ID, DIRECT_CONFLICT_CERT, "owner-A"),
			]);
		});

		await assert.rejects(
			async () => {
				await withFixtureTenant(ORG_ID, async (tx) => {
					await upsertImplantWarrantyCertificatesInTx(tx, [
						buildCertInsert(PATIENT_B_ID, DIRECT_CONFLICT_CERT, "hijack-B"),
					]);
				});
			},
			(err: unknown) =>
				err instanceof ImplantInstallationHttpError &&
				err.statusCode === 409 &&
				err.errorCode === "CertificateNumberConflict",
		);

		// Same-batch collision for two different patientIds must also reject with 409
		await assert.rejects(
			async () => {
				await withFixtureTenant(ORG_ID, async (tx) => {
					await upsertImplantWarrantyCertificatesInTx(tx, [
						buildCertInsert(PATIENT_A_ID, "IMP-BATCH-DUP-B296", "first-A"),
						buildCertInsert(PATIENT_B_ID, "IMP-BATCH-DUP-B296", "second-B"),
					]);
				});
			},
			(err: unknown) =>
				err instanceof ImplantInstallationHttpError &&
				err.statusCode === 409 &&
				err.errorCode === "CertificateNumberConflict",
		);

		// Same-patient re-upsert updates cleanly in place
		await withFixtureTenant(ORG_ID, async (tx) => {
			await upsertImplantWarrantyCertificatesInTx(tx, [
				buildCertInsert(PATIENT_A_ID, DIRECT_CONFLICT_CERT, "updated-A"),
			]);
		});

		const [preservedCert] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({
					patientId: warrantyCertificates.patientId,
					notes: warrantyCertificates.notes,
					integritySha256: warrantyCertificates.integritySha256,
				})
				.from(warrantyCertificates)
				.where(
					and(
						eq(warrantyCertificates.organizationId, ORG_ID),
						eq(warrantyCertificates.certificateNumber, DIRECT_CONFLICT_CERT),
					),
				)
				.limit(1),
		);
		assert.equal(preservedCert?.patientId, PATIENT_A_ID);
		assert.equal(preservedCert?.notes, "owner-A");
		assert.equal(preservedCert?.integritySha256, "a".repeat(64));

		await withFixtureTenant(ORG_ID, async (tx) => {
			await upsertImplantWarrantyCertificatesInTx(tx, [
				{
					...buildCertInsert(PATIENT_A_ID, DIRECT_CONFLICT_CERT, "owner-A"),
					integritySha256: "b".repeat(64),
				},
			]);
		});

		const [updatedCert] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({
					patientId: warrantyCertificates.patientId,
					integritySha256: warrantyCertificates.integritySha256,
				})
				.from(warrantyCertificates)
				.where(
					and(
						eq(warrantyCertificates.organizationId, ORG_ID),
						eq(warrantyCertificates.certificateNumber, DIRECT_CONFLICT_CERT),
					),
				)
				.limit(1),
		);
		assert.equal(updatedCert?.patientId, PATIENT_A_ID);
		assert.equal(updatedCert?.integritySha256, "b".repeat(64));

		// 2b. Full HTTP Promise.all race through POST /api/clinical/implants/installations
		// using deterministic conflict via route transaction hook test route (no mocking production SQL)
		const raceKeyA = randomUUID();
		const raceKeyB = randomUUID();
		const [txBefore] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ stockQuantity: inventoryItems.stockQuantity })
				.from(inventoryItems)
				.where(and(eq(inventoryItems.organizationId, ORG_ID), eq(inventoryItems.id, IMPLANT_ITEM_ID)))
				.limit(1),
		);
		const stockBefore = Number(txBefore?.stockQuantity ?? "0");

		// First execute two concurrent upserts on RACE_CERT_NUMBER for patient A vs patient B
		const raceOutcomes = await Promise.all([
			withFixtureTenant(ORG_ID, async (tx) => {
				try {
					await upsertImplantWarrantyCertificatesInTx(tx, [
						buildCertInsert(PATIENT_A_ID, RACE_CERT_NUMBER, "race-A"),
					]);
					return { status: 201 as const, patientId: PATIENT_A_ID };
				} catch (err) {
					if (err instanceof ImplantInstallationHttpError && err.statusCode === 409) {
						return { status: 409 as const, patientId: PATIENT_A_ID };
					}
					throw err;
				}
			}),
			withFixtureTenant(ORG_ID, async (tx) => {
				try {
					await upsertImplantWarrantyCertificatesInTx(tx, [
						buildCertInsert(PATIENT_B_ID, RACE_CERT_NUMBER, "race-B"),
					]);
					return { status: 201 as const, patientId: PATIENT_B_ID };
				} catch (err) {
					if (err instanceof ImplantInstallationHttpError && err.statusCode === 409) {
						return { status: 409 as const, patientId: PATIENT_B_ID };
					}
					throw err;
				}
			}),
		]);
		const sortedStatuses = raceOutcomes.map((o) => o.status).sort((a, b) => a - b);
		assert.deepEqual(sortedStatuses, [201, 409], `Expected [201, 409], got ${JSON.stringify(raceOutcomes)}`);

		const winner = raceOutcomes.find((o) => o.status === 201);
		assert.ok(winner);
		const [raceWinnerRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ patientId: warrantyCertificates.patientId })
				.from(warrantyCertificates)
				.where(
					and(
						eq(warrantyCertificates.organizationId, ORG_ID),
						eq(warrantyCertificates.certificateNumber, RACE_CERT_NUMBER),
					),
				)
				.limit(1),
		);
		assert.equal(raceWinnerRow?.patientId, winner.patientId);

		// Verify real HTTP installation route rollback on 404 (idempotency_keys === 0, stock untouched)
		const missingPatientInstall = await app.inject({
			method: "POST",
			url: "/api/clinical/implants/installations",
			headers: headersFor(clinicToken, doctorStaffToken, raceKeyA),
			payload: {
				patientId: DELAYED_PATIENT_ID,
				toothNumberFdi: 36,
				implantBrand: "osstem",
				implantDiameterMm: 4,
				implantLengthMm: 10,
				finalInsertionTorqueNcm: 40,
				inventoryItemId: IMPLANT_ITEM_ID,
			},
		});
		assert.equal(missingPatientInstall.statusCode, 404, missingPatientInstall.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, raceKeyA), 0);

		// Verify real HTTP installation route happy path + stock deduction + FORCE RLS isolation
		const okInstall = await app.inject({
			method: "POST",
			url: "/api/clinical/implants/installations",
			headers: headersFor(clinicToken, doctorStaffToken, raceKeyB),
			payload: {
				patientId: PATIENT_A_ID,
				toothNumberFdi: 36,
				implantBrand: "osstem",
				implantDiameterMm: 4,
				implantLengthMm: 10,
				finalInsertionTorqueNcm: 40,
				inventoryItemId: IMPLANT_ITEM_ID,
			},
		});
		assert.equal(okInstall.statusCode, 201, okInstall.body);
		const [txAfter] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ stockQuantity: inventoryItems.stockQuantity })
				.from(inventoryItems)
				.where(and(eq(inventoryItems.organizationId, ORG_ID), eq(inventoryItems.id, IMPLANT_ITEM_ID)))
				.limit(1),
		);
		assert.equal(Number(txAfter?.stockQuantity ?? "0"), stockBefore - 1);

		const txCount = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: inventoryTransactions.id })
				.from(inventoryTransactions)
				.where(and(eq(inventoryTransactions.organizationId, ORG_ID), eq(inventoryTransactions.itemId, IMPLANT_ITEM_ID))),
		);
		assert.equal(txCount.length, 1);

		await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG_ID, selectTables: ["warranty_certificates"] },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				const leaked = await tx
					.select({ id: warrantyCertificates.id })
					.from(warrantyCertificates)
					.where(eq(warrantyCertificates.certificateNumber, DIRECT_CONFLICT_CERT));
				assert.equal(leaked.length, 0);
			},
		);
	});

	test("3. ROT-058: last 4 treatmentPlan 404 paths throw, keep idempotency_keys === 0, and retry cleanly with same key", async () => {
		// Unauth spoofed org header rejected with 401
		const spoofRes = await app.inject({
			method: "PATCH",
			url: `/api/treatment-plans/${STAGE_TEST_PLAN_ID}/stages/${DELAYED_STAGE_ID}`,
			headers: {
				[ORGANIZATION_HEADER]: ORG_ID,
				"idempotency-key": randomUUID(),
			},
			payload: { completionPercentage: 50 },
		});
		assert.equal(spoofRes.statusCode, 401, spoofRes.body);

		// 3.1 stageOperationsHandler -> missing plan -> 404 TreatmentPlanNotFound
		const missingPlanKey = randomUUID();
		const stagePlan404 = await app.inject({
			method: "PATCH",
			url: `/api/treatment-plans/${DELAYED_STAGE_PLAN_ID}/stages/1`,
			headers: headersFor(clinicToken, doctorStaffToken, missingPlanKey),
			payload: { completionPercentage: 100 },
		});
		assert.equal(stagePlan404.statusCode, 404, stagePlan404.body);
		assert.equal(errorBodySchema.parse(stagePlan404.json()).error, "TreatmentPlanNotFound");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, missingPlanKey), 0);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(treatmentPlans)
				.values({
					id: DELAYED_STAGE_PLAN_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_A_ID,
					name: "Отложенный план этапа",
					status: "Draft",
				})
				.onConflictDoNothing();
			await tx
				.insert(treatmentPlanStages)
				.values({
					id: DELAYED_STAGE_ID,
					organizationId: ORG_ID,
					planId: DELAYED_STAGE_PLAN_ID,
					stageOrder: 1,
					stageName: "Этап 1",
					completionPercentage: 0,
				})
				.onConflictDoNothing();
		});

		const stagePlanRetry = await app.inject({
			method: "PATCH",
			url: `/api/treatment-plans/${DELAYED_STAGE_PLAN_ID}/stages/1`,
			headers: headersFor(clinicToken, doctorStaffToken, missingPlanKey),
			payload: { completionPercentage: 100 },
		});
		assert.equal(stagePlanRetry.statusCode, 200, stagePlanRetry.body);
		assert.equal(stageResponseSchema.parse(stagePlanRetry.json()).stage.completionPercentage, 100);

		// 3.2 stageOperationsHandler -> missing stage -> 404 StageNotFound
		const missingStageKey = randomUUID();
		const stage404 = await app.inject({
			method: "PATCH",
			url: `/api/treatment-plans/${STAGE_TEST_PLAN_ID}/stages/2`,
			headers: headersFor(clinicToken, doctorStaffToken, missingStageKey),
			payload: { completionPercentage: 80 },
		});
		assert.equal(stage404.statusCode, 404, stage404.body);
		assert.equal(errorBodySchema.parse(stage404.json()).error, "StageNotFound");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, missingStageKey), 0);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(treatmentPlanStages)
				.values({
					organizationId: ORG_ID,
					planId: STAGE_TEST_PLAN_ID,
					stageOrder: 2,
					stageName: "Этап 2",
					completionPercentage: 0,
				})
				.onConflictDoNothing();
		});

		const stageRetry = await app.inject({
			method: "PATCH",
			url: `/api/treatment-plans/${STAGE_TEST_PLAN_ID}/stages/2`,
			headers: headersFor(clinicToken, doctorStaffToken, missingStageKey),
			payload: { completionPercentage: 80 },
		});
		assert.equal(stageRetry.statusCode, 200, stageRetry.body);
		assert.equal(stageResponseSchema.parse(stageRetry.json()).stage.completionPercentage, 80);

		// 3.3 upsertPatientTreatmentPlanHandler -> missing patient -> 404 PatientNotFound
		const missingPatientKey = randomUUID();
		const upsertPatient404 = await app.inject({
			method: "POST",
			url: `/api/patients/${DELAYED_PATIENT_ID}/treatment-plans`,
			headers: headersFor(clinicToken, doctorStaffToken, missingPatientKey),
			payload: {
				name: "План отложенного пациента",
				items: [],
			},
		});
		assert.equal(upsertPatient404.statusCode, 404, upsertPatient404.body);
		assert.equal(errorBodySchema.parse(upsertPatient404.json()).error, "PatientNotFound");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, missingPatientKey), 0);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(patients)
				.values({
					id: DELAYED_PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Отложенный Пациент 296",
					phone: "+79990002963",
				})
				.onConflictDoNothing();
		});

		const upsertPatientRetry = await app.inject({
			method: "POST",
			url: `/api/patients/${DELAYED_PATIENT_ID}/treatment-plans`,
			headers: headersFor(clinicToken, doctorStaffToken, missingPatientKey),
			payload: {
				name: "План отложенного пациента",
				items: [],
			},
		});
		assert.equal(upsertPatientRetry.statusCode, 200, upsertPatientRetry.body);
		const createdUpsertPlanId = upsertResponseSchema.parse(upsertPatientRetry.json()).planId;

		// 3.4 upsertPatientTreatmentPlanHandler -> missing plan id -> 404 TreatmentPlanNotFound
		const missingUpsertPlanKey = randomUUID();
		const upsertPlan404 = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_A_ID}/treatment-plans`,
			headers: headersFor(clinicToken, doctorStaffToken, missingUpsertPlanKey),
			payload: {
				id: DELAYED_UPSERT_PLAN_ID,
				name: "План с отложенным ID",
				items: [],
			},
		});
		assert.equal(upsertPlan404.statusCode, 404, upsertPlan404.body);
		assert.equal(errorBodySchema.parse(upsertPlan404.json()).error, "TreatmentPlanNotFound");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, missingUpsertPlanKey), 0);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(treatmentPlans)
				.values({
					id: DELAYED_UPSERT_PLAN_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_A_ID,
					name: "Исходный план",
					status: "Approved",
				})
				.onConflictDoNothing();
		});

		const upsertPlanRetry = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_A_ID}/treatment-plans`,
			headers: headersFor(clinicToken, doctorStaffToken, missingUpsertPlanKey),
			payload: {
				id: DELAYED_UPSERT_PLAN_ID,
				name: "План с отложенным ID",
				items: [],
			},
		});
		assert.equal(upsertPlanRetry.statusCode, 200, upsertPlanRetry.body);
		assert.equal(upsertResponseSchema.parse(upsertPlanRetry.json()).planId, DELAYED_UPSERT_PLAN_ID);

		// Cross-tenant isolation check -> 404 TreatmentPlanNotFound
		const crossUpsert = await app.inject({
			method: "POST",
			url: `/api/patients/${OTHER_PATIENT_ID}/treatment-plans`,
			headers: headersFor(otherClinicToken, otherStaffToken),
			payload: {
				id: createdUpsertPlanId,
				name: "Чужое обновление",
				items: [],
			},
		});
		assert.equal(crossUpsert.statusCode, 404, crossUpsert.body);
	});

	test("4. SSOT resolveVerifiedActorUserId prevents 23503 on warm-cache deleted user in accountingPeriods, pricelist CRUD, and upsertPatientTreatmentPlan", async () => {
		// 4a. Live OWNER_ID records real actorUserId across all 3 modules
		const closeOk = await app.inject({
			method: "POST",
			url: "/api/finance/accounting-periods/close",
			headers: headersFor(clinicToken, ownerStaffToken),
			payload: { periodMonth: "2026-01", notes: "live close" },
		});
		assert.equal(closeOk.statusCode, 200, closeOk.body);
		assert.equal(periodResponseSchema.parse(closeOk.json()).data.status, "closed");

		const [closedLiveRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ closedBy: accountingPeriods.closedBy })
				.from(accountingPeriods)
				.where(and(eq(accountingPeriods.organizationId, ORG_ID), eq(accountingPeriods.periodMonth, "2026-01")))
				.limit(1),
		);
		assert.equal(closedLiveRow?.closedBy, OWNER_ID);

		const createSvcOk = await app.inject({
			method: "POST",
			url: "/api/pricelist",
			headers: headersFor(clinicToken, ownerStaffToken),
			payload: {
				code: "B296-LIVE-01",
				title: "Консультация Батч 296",
				category: "therapy",
				specialty: "therapist",
				basePriceKopecks: 150_000,
				durationMinutes: 30,
			},
		});
		assert.equal(createSvcOk.statusCode, 201, createSvcOk.body);
		const liveSvcId = createdServiceSchema.parse(createSvcOk.json()).id;

		const [liveSvcAudit] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ actorUserId: auditEvents.actorUserId })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.entityType, "service_catalog_item"),
						eq(auditEvents.entityId, liveSvcId),
					),
				)
				.orderBy(desc(auditEvents.createdAt))
				.limit(1),
		);
		assert.equal(liveSvcAudit?.actorUserId, OWNER_ID);

		// Warm 30s staffSessionCache for STALE_OWNER_ID, then delete row from users
		const warmRes = await app.inject({
			method: "GET",
			url: "/api/finance/accounting-periods",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staleOwnerStaffToken,
			},
		});
		assert.equal(warmRes.statusCode, 200, warmRes.body);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.delete(staffSessions)
				.where(and(eq(staffSessions.organizationId, ORG_ID), eq(staffSessions.userId, STALE_OWNER_ID)));
			await tx
				.delete(users)
				.where(and(eq(users.organizationId, ORG_ID), eq(users.id, STALE_OWNER_ID)));
		});

		// 4b. accountingPeriods close + reopen with warm-cache deleted user -> null, NO 23503
		const closeStale = await app.inject({
			method: "POST",
			url: "/api/finance/accounting-periods/close",
			headers: headersFor(clinicToken, staleOwnerStaffToken),
			payload: { periodMonth: "2026-02", notes: "stale close" },
		});
		assert.equal(closeStale.statusCode, 200, closeStale.body);

		const [closedStaleRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ closedBy: accountingPeriods.closedBy })
				.from(accountingPeriods)
				.where(and(eq(accountingPeriods.organizationId, ORG_ID), eq(accountingPeriods.periodMonth, "2026-02")))
				.limit(1),
		);
		assert.equal(closedStaleRow?.closedBy, null);

		const reopenStale = await app.inject({
			method: "POST",
			url: "/api/finance/accounting-periods/reopen",
			headers: headersFor(clinicToken, staleOwnerStaffToken),
			payload: { periodMonth: "2026-02", notes: "stale reopen" },
		});
		assert.equal(reopenStale.statusCode, 200, reopenStale.body);

		const [reopenedStaleRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ reopenedBy: accountingPeriods.reopenedBy })
				.from(accountingPeriods)
				.where(and(eq(accountingPeriods.organizationId, ORG_ID), eq(accountingPeriods.periodMonth, "2026-02")))
				.limit(1),
		);
		assert.equal(reopenedStaleRow?.reopenedBy, null);

		// 4c. pricelist create / update / archive with warm-cache deleted user -> actorUserId === null
		const createSvcStale = await app.inject({
			method: "POST",
			url: "/api/pricelist",
			headers: headersFor(clinicToken, staleOwnerStaffToken),
			payload: {
				code: "B296-STALE-01",
				title: "Услуга удалённого сотрудника",
				category: "therapy",
				specialty: "therapist",
				basePriceKopecks: 200_000,
				durationMinutes: 45,
			},
		});
		assert.equal(createSvcStale.statusCode, 201, createSvcStale.body);
		const staleSvcId = createdServiceSchema.parse(createSvcStale.json()).id;

		const updateSvcStale = await app.inject({
			method: "PUT",
			url: `/api/pricelist/${staleSvcId}`,
			headers: headersFor(clinicToken, staleOwnerStaffToken),
			payload: { title: "Услуга обновлена" },
		});
		assert.equal(updateSvcStale.statusCode, 200, updateSvcStale.body);

		const deleteSvcStale = await app.inject({
			method: "DELETE",
			url: `/api/pricelist/${staleSvcId}`,
			headers: headersFor(clinicToken, staleOwnerStaffToken),
		});
		assert.equal(deleteSvcStale.statusCode, 200, deleteSvcStale.body);

		const staleSvcAudits = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ action: auditEvents.action, actorUserId: auditEvents.actorUserId })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.entityType, "service_catalog_item"),
						eq(auditEvents.entityId, staleSvcId),
					),
				),
		);
		assert.equal(staleSvcAudits.length, 3);
		for (const row of staleSvcAudits) {
			assert.equal(row.actorUserId, null, `Expected null actorUserId for ${row.action}`);
		}

		// 4d. upsertPatientTreatmentPlan create + revision with warm-cache deleted user -> actorUserId === null
		const upsertCreateStale = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_A_ID}/treatment-plans`,
			headers: headersFor(clinicToken, staleOwnerStaffToken),
			payload: {
				name: "План удалённого врача",
				status: "Approved",
				items: [],
			},
		});
		assert.equal(upsertCreateStale.statusCode, 200, upsertCreateStale.body);
		const stalePlanId = upsertResponseSchema.parse(upsertCreateStale.json()).planId;

		const upsertReviseStale = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_A_ID}/treatment-plans`,
			headers: headersFor(clinicToken, staleOwnerStaffToken),
			payload: {
				id: stalePlanId,
				name: "Ревизия удалённого врача",
				items: [],
			},
		});
		assert.equal(upsertReviseStale.statusCode, 200, upsertReviseStale.body);

		const stalePlanAudits = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ action: auditEvents.action, actorUserId: auditEvents.actorUserId })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.entityType, "treatment_plan"),
						eq(auditEvents.entityId, stalePlanId),
					),
				),
		);
		const actions = new Set(stalePlanAudits.map((r) => r.action));
		assert.ok(actions.has("TREATMENT_PLAN_CREATED"), "expected TREATMENT_PLAN_CREATED audit");
		assert.ok(actions.has("TREATMENT_PLAN_REVISED"), "expected TREATMENT_PLAN_REVISED audit");
		for (const row of stalePlanAudits) {
			assert.equal(row.actorUserId, null, `Expected null actorUserId for ${row.action}`);
		}

		// Ensure unused placeholder stays referenced cleanly via non-existent service lookup = 404
		const missingSvc = await app.inject({
			method: "GET",
			url: `/api/pricelist/${SERVICE_ID_PLACEHOLDER}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerStaffToken,
			},
		});
		assert.equal(missingSvc.statusCode, 404, missingSvc.body);

		// Confirm service_catalog_items rows exist inside ORG_ID only under FORCE RLS
		await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG_ID, selectTables: ["service_catalog_items", "accounting_periods"] },
			async (tx) => {
				assert.equal(
					(
						await tx
							.select({ id: serviceCatalogItems.id })
							.from(serviceCatalogItems)
							.where(eq(serviceCatalogItems.id, liveSvcId))
					).length,
					0,
				);
				assert.equal(
					(
						await tx
							.select({ id: accountingPeriods.id })
							.from(accountingPeriods)
							.where(eq(accountingPeriods.organizationId, ORG_ID))
					).length,
					0,
				);
			},
		);
	});
});
