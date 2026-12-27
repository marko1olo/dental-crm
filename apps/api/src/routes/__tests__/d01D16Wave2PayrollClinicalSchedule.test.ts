/**
 * d01D16Wave2PayrollClinicalSchedule.test.ts
 *
 * Интеграционный PG18-сьют доказательства Волны 2 закрытия D-01 (`requireStaffToken: true`)
 * и D-16 (`idempotency: "required_header"`) на периметре:
 *   - `payroll.ts` (`GET /api/v1/doctors`, `GET /api/doctor-portal/today-summary`,
 *     `POST /api/doctor/close-settlement-period`, `POST /api/doctor/settlement-period/reopen`)
 *   - `acquiringRoutes.ts` (`GET /api/acquiring/payments/:provider/:id/status`,
 *     `POST /api/acquiring/payments`, `POST /api/acquiring/payments/:provider/:id/refund`)
 *   - `appointmentsMutationRoutes.ts` & `appointmentsStatusRoutes.ts`
 *   - `diary` (`POST /api/diaries`, `POST /api/diaries/:id/lock`, `POST /api/diaries/:id/revise`)
 *   - `clinicalRoutes` (`POST /api/hr/recent-patients`, `GET /api/analytics/lost-patients-filters`,
 *     `GET/POST/PATCH/DELETE /api/clinical/rules*`, `POST /api/clinical/phase-completions`,
 *     `GET/PATCH /api/clinical/tasks*`)
 *   - `clinicalBundlesRoutes.ts` (`POST /api/clinical-bundles/apply`; 2FP read aliases removed -> `GET /api/catalogs/clinical-bundles`)
 *   - `clinicalImplants` (`GET /stock`, `GET /:id/passport`, `POST /installations`)
 *   - `consents/index.ts` (`GET/POST /api/patients/:patientId/consents`,
 *     `POST /api/patients/:patientId/consents/share-link`, + публичный `/api/public/consents/share-info`)
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	appointments,
	chairs,
	clinics,
	clinicalRules,
	doctorPayrollStatements,
	idempotencyKeys,
	inventoryItems,
	organizations,
	patientConsents,
	patientImplantInstallations,
	patients,
	recentPatientHistory,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import { registerAcquiringRoutes } from "../acquiring/acquiringRoutes.js";
import { registerAppointmentsRoutes } from "../appointments/appointmentsMutationRoutes.js";
import clinicalBundlesRoutes, { CANONICAL_CLINICAL_BUNDLES } from "../clinicalBundlesRoutes.js";
import { registerInstallationRoute } from "../clinicalImplants/installationRoute.js";
import { registerPassportRoute } from "../clinicalImplants/passportRoute.js";
import { registerStockRoute } from "../clinicalImplants/stockRoute.js";
import { registerClinicalDiagnosisRoutes } from "../clinicalRoutes/clinicalDiagnosisHandlers.js";
import { registerClinicalProtocolRoutes } from "../clinicalRoutes/clinicalProtocolHandlers.js";
import { registerClinicalTreatmentRoutes } from "../clinicalRoutes/clinicalTreatmentHandlers.js";
import { registerConsentRoutes } from "../consents/index.js";
import registerDiaryRoutes from "../diary/index.js";
import { registerPayrollRoutes } from "../payroll.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { invalidateStaffSessionCache } from "../../security/unifiedAuthPerimeter.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../tests/support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../../tests/support/tenantTestApp.js";
import { signToken } from "../../utils/cryptoHelper.js";

const ORG_ID = fixtureUuid("d01D16Wave2PayrollClinicalSchedule", 1);
const CLINIC_ID = fixtureUuid("d01D16Wave2PayrollClinicalSchedule", 9);
const SOLO_DOCTOR_ID = fixtureUuid("d01D16Wave2PayrollClinicalSchedule", 2);
const OWNER_ID = fixtureUuid("d01D16Wave2PayrollClinicalSchedule", 3);
const PATIENT_ID = fixtureUuid("d01D16Wave2PayrollClinicalSchedule", 4);
const CHAIR_ID = fixtureUuid("d01D16Wave2PayrollClinicalSchedule", 5);
const VISIT_ID = fixtureUuid("d01D16Wave2PayrollClinicalSchedule", 6);
const PLAN_ID = fixtureUuid("d01D16Wave2PayrollClinicalSchedule", 7);
const IMPLANT_STOCK_ID = fixtureUuid("d01D16Wave2PayrollClinicalSchedule", 8);

interface JsonObj {
	readonly [key: string]: unknown;
}

function parseJsonObj(raw: string): JsonObj {
	const parsed: unknown = JSON.parse(raw);
	assert.equal(
		typeof parsed === "object" && parsed !== null && !Array.isArray(parsed),
		true,
		`Expected JSON object, got: ${raw}`,
	);
	return parsed as JsonObj;
}

describe("D-01 & D-16 Wave 2 — Payroll, Acquiring, Schedule, Diary, Clinical, Bundles, Implants, Consents (PG18)", () => {
	let app: FastifyInstance;
	let clinicToken: string;
	let soloDoctorToken: string;
	let ownerToken: string;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		invalidateStaffSessionCache();

		const soloSessionId = crypto.randomUUID();
		const ownerSessionId = crypto.randomUUID();

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "D01/D16 Wave 2 Solo Clinic",
					clinicMode: "solo_doctor",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values([
					{
						id: SOLO_DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Соло Врач Волна2",
						role: "doctor",
						isActive: true,
						currentSessionId: soloSessionId,
					},
					{
						id: OWNER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Волна2",
						role: "owner",
						isActive: true,
						currentSessionId: ownerSessionId,
					},
				])
				.onConflictDoUpdate({
					target: users.id,
					set: {
						currentSessionId: sql`excluded.current_session_id`,
						isActive: true,
						role: sql`excluded.role`,
					},
				});

			// Если организация осталась из-за append-only audit_events, сбрасываем рабочие таблицы теста
			await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.clinicId, ORG_ID));
			await tx.delete(appointments).where(eq(appointments.organizationId, ORG_ID));
			await tx.delete(doctorPayrollStatements).where(eq(doctorPayrollStatements.organizationId, ORG_ID));
			await tx.delete(clinicalRules).where(eq(clinicalRules.organizationId, ORG_ID));
			await tx.delete(patientConsents).where(eq(patientConsents.organizationId, ORG_ID));
			await tx.delete(patientImplantInstallations).where(eq(patientImplantInstallations.organizationId, ORG_ID));
			await tx.delete(recentPatientHistory).where(eq(recentPatientHistory.organizationId, ORG_ID));
			await tx.delete(treatmentPlanItemsNew).where(eq(treatmentPlanItemsNew.organizationId, ORG_ID));

			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Филиал Волна2",
				})
				.onConflictDoNothing();

			await tx
				.insert(chairs)
				.values({
					id: CHAIR_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					name: "Кресло №1",
					isActive: true,
				})
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Волна2",
					phone: "+79990002211",
				})
				.onConflictDoNothing();

			await tx
				.insert(visits)
				.values({
					id: VISIT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					status: "draft",
				})
				.onConflictDoNothing();

			await tx
				.insert(treatmentPlans)
				.values({
					id: PLAN_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					title: "План Волна2",
					name: "План Волна2",
				})
				.onConflictDoNothing();

			await tx
				.insert(inventoryItems)
				.values({
					id: IMPLANT_STOCK_ID,
					organizationId: ORG_ID,
					name: "Имплантат Osstem TSIII Ø4.0×10 мм",
					category: "Имплантология",
					sku: "OSS-TS3-4010",
					stockQuantity: "5",
					currentQty: "5",
					unitCostKopecks: 1_200_000n,
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG_ID }, secret, 3600);
		soloDoctorToken = signToken(
			{
				organizationId: ORG_ID,
				userId: SOLO_DOCTOR_ID,
				role: "doctor",
				sessionId: soloSessionId,
				canSignMedicalRecords: true,
				isMedicalWorker: true,
			},
			secret,
			3600,
		);
		ownerToken = signToken(
			{
				organizationId: ORG_ID,
				userId: OWNER_ID,
				role: "owner",
				sessionId: ownerSessionId,
				canSignMedicalRecords: true,
				isMedicalWorker: true,
			},
			secret,
			3600,
		);

		app = await createIdempotentTenantTestApp();
		await registerPayrollRoutes(app);
		await registerAcquiringRoutes(app);
		await registerAppointmentsRoutes(app);
		await registerDiaryRoutes(app);
		await registerClinicalDiagnosisRoutes(app);
		await registerClinicalProtocolRoutes(app);
		await registerClinicalTreatmentRoutes(app);
		await app.register(clinicalBundlesRoutes);
		registerInstallationRoute(app);
		registerPassportRoute(app);
		registerStockRoute(app);
		await registerConsentRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. D-01: bare clinic_token is rejected with 401 StaffAuthRequired across all Wave 2 protected routes (0 DB writes)", async () => {
		const clinicOnlyProbes: ReadonlyArray<{
			readonly method: "GET" | "POST" | "PATCH" | "DELETE";
			readonly url: string;
			readonly payload?: Record<string, unknown>;
		}> = [
			{ method: "GET", url: "/api/v1/doctors" },
			{ method: "GET", url: "/api/doctor-portal/today-summary" },
			{
				method: "POST",
				url: "/api/doctor/close-settlement-period",
				payload: {
					doctorId: SOLO_DOCTOR_ID,
					periodStart: "2026-11-01",
					periodEnd: "2026-11-30",
				},
			},
			{
				method: "POST",
				url: "/api/doctor/settlement-period/reopen",
				payload: {
					doctorId: SOLO_DOCTOR_ID,
					periodStart: "2026-11-01",
					periodEnd: "2026-11-30",
				},
			},
			{
				method: "GET",
				url: "/api/acquiring/payments/tbank/pay-probe-1/status",
			},
			{ method: "GET", url: "/api/appointments" },
			{
				method: "POST",
				url: "/api/appointments",
				payload: {
					patientId: PATIENT_ID,
					doctorUserId: SOLO_DOCTOR_ID,
					chairId: CHAIR_ID,
					startsAt: "2026-12-28T09:00:00.000Z",
					endsAt: "2026-12-28T09:30:00.000Z",
				},
			},
			{
				method: "PATCH",
				url: `/api/appointments/${crypto.randomUUID()}/status`,
				payload: { status: "confirmed" },
			},
			{
				method: "POST",
				url: "/api/diaries",
				payload: { visitId: VISIT_ID, patientId: PATIENT_ID },
			},
			{
				method: "POST",
				url: `/api/diaries/${crypto.randomUUID()}/lock`,
				payload: {},
			},
			{
				method: "POST",
				url: `/api/diaries/${crypto.randomUUID()}/revise`,
				payload: { revisionReason: "clinic_token_only" },
			},
			{
				method: "GET",
				url: `/api/diaries/${crypto.randomUUID()}/revisions`,
			},
			{
				method: "POST",
				url: "/api/hr/recent-patients",
				payload: { patientId: PATIENT_ID },
			},
			{ method: "GET", url: "/api/analytics/lost-patients-filters" },
			{ method: "GET", url: "/api/clinical/rules" },
			{
				method: "POST",
				url: "/api/clinical/rules",
				payload: { title: "Unauthorized rule", action: "warn", severity: "warning" },
			},
			{ method: "GET", url: "/api/clinical/tasks" },
			{
				method: "POST",
				url: "/api/clinical/phase-completions",
				payload: { patientId: PATIENT_ID, completedPhaseCode: "diagnostics" },
			},
			{
				method: "POST",
				url: "/api/clinical-bundles/apply",
				payload: { bundleId: "caries_simple", patientId: PATIENT_ID, planId: PLAN_ID },
			},
			{ method: "GET", url: "/api/clinical/implants/stock" },
			{
				method: "GET",
				url: `/api/clinical/implants/${crypto.randomUUID()}/passport`,
			},
			{
				method: "POST",
				url: "/api/clinical/implants/installations",
				payload: { patientId: PATIENT_ID, toothNumberFdi: 36 },
			},
			{ method: "GET", url: `/api/patients/${PATIENT_ID}/consents` },
			{
				method: "POST",
				url: `/api/patients/${PATIENT_ID}/consents`,
				payload: { title: "ИДС", kind: "informed_consent" },
			},
			{
				method: "POST",
				url: `/api/patients/${PATIENT_ID}/consents/share-link`,
				payload: { kind: "informed_consent", title: "ИДС" },
			},
		];

		for (const probe of clinicOnlyProbes) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					...(probe.payload
						? {
								"content-type": "application/json",
								"idempotency-key": generateUuidV7(),
							}
						: {}),
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				401,
				`${probe.method} ${probe.url} must reject bare clinic_token with 401, got ${res.statusCode}: ${res.body}`,
			);
			const body = parseJsonObj(res.body);
			assert.equal(
				body.error,
				"StaffAuthRequired",
				`${probe.method} ${probe.url} must return StaffAuthRequired, got: ${res.body}`,
			);
		}

		// Проверяем, что ни одна строка в БД не была создана при отказах 401
		const counts = await withFixtureTenant(ORG_ID, async (tx) => {
			const [appts, rules, consentsRows, stmts] = await Promise.all([
				tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, ORG_ID)),
				tx.select({ id: clinicalRules.id }).from(clinicalRules).where(eq(clinicalRules.organizationId, ORG_ID)),
				tx.select({ id: patientConsents.id }).from(patientConsents).where(eq(patientConsents.organizationId, ORG_ID)),
				tx.select({ id: doctorPayrollStatements.id }).from(doctorPayrollStatements).where(eq(doctorPayrollStatements.organizationId, ORG_ID)),
			]);
			return {
				appts: appts.length,
				rules: rules.length,
				consents: consentsRows.length,
				stmts: stmts.length,
			};
		});
		assert.deepEqual(counts, { appts: 0, rules: 0, consents: 0, stmts: 0 });
	});

	test("2. D-16 Payroll: close-settlement & reopen require Idempotency-Key (400), replay exactly once, conflict 409 on payload mismatch", async () => {
		const ownerHeaders = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: ownerToken,
		};

		// GET /api/v1/doctors и /api/doctor-portal/today-summary проходят с валидным staffToken
		const doctorsRes = await app.inject({
			method: "GET",
			url: "/api/v1/doctors",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: soloDoctorToken,
			},
		});
		assert.equal(doctorsRes.statusCode, 200, doctorsRes.body);

		const todayRes = await app.inject({
			method: "GET",
			url: "/api/doctor-portal/today-summary",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: soloDoctorToken,
			},
		});
		assert.equal(todayRes.statusCode, 200, todayRes.body);

		const closePayload = {
			doctorId: SOLO_DOCTOR_ID,
			periodStart: "2026-10-01",
			periodEnd: "2026-10-31",
			markPaid: false,
		};

		// Без Idempotency-Key -> 400 IdempotencyKeyRequired (0 строк в БД)
		const missingKeyClose = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: ownerHeaders,
			payload: closePayload,
		});
		assert.equal(missingKeyClose.statusCode, 400, missingKeyClose.body);
		assert.equal(parseJsonObj(missingKeyClose.body).error, "IdempotencyKeyRequired");

		const stmtsAfter400 = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ id: doctorPayrollStatements.id })
				.from(doctorPayrollStatements)
				.where(eq(doctorPayrollStatements.organizationId, ORG_ID)),
		);
		assert.equal(stmtsAfter400.length, 0);

		// С UUIDv7 Idempotency-Key -> 200 OK, 1 строка в БД
		const closeKey = generateUuidV7();
		const closeOk = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: { ...ownerHeaders, "idempotency-key": closeKey },
			payload: closePayload,
		});
		assert.equal(closeOk.statusCode, 200, closeOk.body);
		const closeJson1 = parseJsonObj(closeOk.body);
		assert.equal(closeJson1.ok, true);

		// Replay с тем же ключом и тем же payload -> idempotent-replay: true, ровно 1 строка
		const closeReplay = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: { ...ownerHeaders, "idempotency-key": closeKey },
			payload: closePayload,
		});
		assert.equal(closeReplay.statusCode, 200, closeReplay.body);
		assert.equal(closeReplay.headers["idempotent-replay"], "true");
		assert.equal(parseJsonObj(closeReplay.body).statementId, closeJson1.statementId);

		// Конфликт payload с тем же ключом -> 409 Conflict
		const closeConflict = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: { ...ownerHeaders, "idempotency-key": closeKey },
			payload: { ...closePayload, periodEnd: "2026-10-30" },
		});
		assert.equal(closeConflict.statusCode, 409, closeConflict.body);

		// Reopen без Idempotency-Key -> 400 IdempotencyKeyRequired
		const missingKeyReopen = await app.inject({
			method: "POST",
			url: "/api/doctor/settlement-period/reopen",
			headers: ownerHeaders,
			payload: {
				doctorId: SOLO_DOCTOR_ID,
				periodStart: "2026-10-01",
				periodEnd: "2026-10-31",
			},
		});
		assert.equal(missingKeyReopen.statusCode, 400, missingKeyReopen.body);
		assert.equal(parseJsonObj(missingKeyReopen.body).error, "IdempotencyKeyRequired");

		// Reopen с UUIDv7 ключом -> 200 OK + replay
		const reopenKey = generateUuidV7();
		const reopenPayload = {
			doctorId: SOLO_DOCTOR_ID,
			periodStart: "2026-10-01",
			periodEnd: "2026-10-31",
		};
		const reopenOk = await app.inject({
			method: "POST",
			url: "/api/doctor/settlement-period/reopen",
			headers: { ...ownerHeaders, "idempotency-key": reopenKey },
			payload: reopenPayload,
		});
		assert.equal(reopenOk.statusCode, 200, reopenOk.body);

		const reopenReplay = await app.inject({
			method: "POST",
			url: "/api/doctor/settlement-period/reopen",
			headers: { ...ownerHeaders, "idempotency-key": reopenKey },
			payload: reopenPayload,
		});
		assert.equal(reopenReplay.statusCode, 200, reopenReplay.body);
		assert.equal(reopenReplay.headers["idempotent-replay"], "true");
	});

	test("3. D-01/D-16 Schedule (solo_doctor): appointments POST/PATCH/status enforce Idempotency-Key, replay & 409 conflict", async () => {
		const soloHeaders = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: soloDoctorToken,
		};

		const apptPayload = {
			patientId: PATIENT_ID,
			doctorUserId: SOLO_DOCTOR_ID,
			chairId: CHAIR_ID,
			startsAt: "2026-12-29T10:00:00.000Z",
			endsAt: "2026-12-29T10:30:00.000Z",
			reason: "Осмотр соло-врача",
		};

		// Без Idempotency-Key -> 400 (0 записей в БД)
		const missingKey = await app.inject({
			method: "POST",
			url: "/api/appointments",
			headers: soloHeaders,
			payload: apptPayload,
		});
		assert.equal(missingKey.statusCode, 400, missingKey.body);
		assert.equal(parseJsonObj(missingKey.body).error, "IdempotencyKeyRequired");

		const apptsBefore = await withFixtureTenant(ORG_ID, async (tx) =>
			tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, ORG_ID)),
		);
		assert.equal(apptsBefore.length, 0);

		// Создание с UUIDv7 -> 201 Created, ровно 1 строка
		const createKey = generateUuidV7();
		const createdRes = await app.inject({
			method: "POST",
			url: "/api/appointments",
			headers: { ...soloHeaders, "idempotency-key": createKey },
			payload: apptPayload,
		});
		assert.equal(createdRes.statusCode, 201, createdRes.body);

		// Replay с тем же ключом -> idempotent-replay: true, всё ещё 1 строка в БД
		const replayRes = await app.inject({
			method: "POST",
			url: "/api/appointments",
			headers: { ...soloHeaders, "idempotency-key": createKey },
			payload: apptPayload,
		});
		assert.equal(replayRes.statusCode, 201, replayRes.body);
		assert.equal(replayRes.headers["idempotent-replay"], "true");

		// Конфликт payload с тем же ключом -> 409
		const conflictRes = await app.inject({
			method: "POST",
			url: "/api/appointments",
			headers: { ...soloHeaders, "idempotency-key": createKey },
			payload: { ...apptPayload, reason: "Другая причина приёма" },
		});
		assert.equal(conflictRes.statusCode, 409, conflictRes.body);

		const createdRows = await withFixtureTenant(ORG_ID, async (tx) =>
			tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, ORG_ID)),
		);
		assert.equal(createdRows.length, 1);
		const apptId = createdRows[0]?.id;
		assert.ok(apptId);

		// PATCH /api/appointments/:id/status без Idempotency-Key -> 400, с ключом -> 200
		const statusNoKey = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${apptId}/status`,
			headers: soloHeaders,
			payload: { status: "confirmed" },
		});
		assert.equal(statusNoKey.statusCode, 400, statusNoKey.body);
		assert.equal(parseJsonObj(statusNoKey.body).error, "IdempotencyKeyRequired");

		const statusOk = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${apptId}/status`,
			headers: { ...soloHeaders, "idempotency-key": generateUuidV7() },
			payload: { status: "confirmed" },
		});
		assert.equal(statusOk.statusCode, 200, statusOk.body);

		// GET /api/appointments с solo_doctor staffToken -> 200
		const listRes = await app.inject({
			method: "GET",
			url: "/api/appointments",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: soloDoctorToken,
			},
		});
		assert.equal(listRes.statusCode, 200, listRes.body);
	});

	test("4. D-01/D-16 Clinical, Bundles, Implants & Consents: staffToken + required Idempotency-Key + public consent share-info intact", async () => {
		const soloHeaders = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: soloDoctorToken,
		};

		// 4.1 POST /api/hr/recent-patients: 400 без ключа -> 200 с ключом + replay
		const recentNoKey = await app.inject({
			method: "POST",
			url: "/api/hr/recent-patients",
			headers: soloHeaders,
			payload: { patientId: PATIENT_ID },
		});
		assert.equal(recentNoKey.statusCode, 400, recentNoKey.body);

		const recentKey = generateUuidV7();
		const recentOk = await app.inject({
			method: "POST",
			url: "/api/hr/recent-patients",
			headers: { ...soloHeaders, "idempotency-key": recentKey },
			payload: { patientId: PATIENT_ID },
		});
		assert.equal(recentOk.statusCode, 200, recentOk.body);
		const recentRows = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ id: recentPatientHistory.id })
				.from(recentPatientHistory)
				.where(eq(recentPatientHistory.organizationId, ORG_ID)),
		);
		assert.equal(recentRows.length, 1);

		// 4.2 Removed 2FP read aliases return 404; POST /api/clinical-bundles/apply: 400 без ключа -> 200 с ключом + replay + 409 conflict
		const bundlesAliasListRes = await app.inject({
			method: "GET",
			url: "/api/clinical-bundles",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: soloDoctorToken,
			},
		});
		assert.equal(bundlesAliasListRes.statusCode, 404, bundlesAliasListRes.body);
		const bundlesAliasItemRes = await app.inject({
			method: "GET",
			url: "/api/clinical-bundles/implant_turnkey",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: soloDoctorToken,
			},
		});
		assert.equal(bundlesAliasItemRes.statusCode, 404, bundlesAliasItemRes.body);
		const firstBundleId = CANONICAL_CLINICAL_BUNDLES[0]?.id ?? "";
		assert.ok(firstBundleId.length > 0, "Canonical clinical bundles catalog must not be empty");

		const bundlePayload = {
			bundleId: firstBundleId,
			patientId: PATIENT_ID,
			planId: PLAN_ID,
			toothNumber: 36,
		};
		const bundleNoKey = await app.inject({
			method: "POST",
			url: "/api/clinical-bundles/apply",
			headers: soloHeaders,
			payload: bundlePayload,
		});
		assert.equal(bundleNoKey.statusCode, 400, bundleNoKey.body);

		const bundleKey = generateUuidV7();
		const bundleOk = await app.inject({
			method: "POST",
			url: "/api/clinical-bundles/apply",
			headers: { ...soloHeaders, "idempotency-key": bundleKey },
			payload: bundlePayload,
		});
		assert.equal(bundleOk.statusCode, 200, bundleOk.body);
		const itemsCountAfterFirst = (
			await withFixtureTenant(ORG_ID, async (tx) =>
				tx
					.select({ id: treatmentPlanItemsNew.id })
					.from(treatmentPlanItemsNew)
					.where(
						and(
							eq(treatmentPlanItemsNew.organizationId, ORG_ID),
							eq(treatmentPlanItemsNew.planId, PLAN_ID),
						),
					),
			)
		).length;
		assert.ok(itemsCountAfterFirst > 0);

		const bundleReplay = await app.inject({
			method: "POST",
			url: "/api/clinical-bundles/apply",
			headers: { ...soloHeaders, "idempotency-key": bundleKey },
			payload: bundlePayload,
		});
		assert.equal(bundleReplay.statusCode, 200, bundleReplay.body);
		assert.equal(bundleReplay.headers["idempotent-replay"], "true");
		const itemsCountAfterReplay = (
			await withFixtureTenant(ORG_ID, async (tx) =>
				tx
					.select({ id: treatmentPlanItemsNew.id })
					.from(treatmentPlanItemsNew)
					.where(
						and(
							eq(treatmentPlanItemsNew.organizationId, ORG_ID),
							eq(treatmentPlanItemsNew.planId, PLAN_ID),
						),
					),
			)
		).length;
		assert.equal(itemsCountAfterReplay, itemsCountAfterFirst);

		const bundleConflict = await app.inject({
			method: "POST",
			url: "/api/clinical-bundles/apply",
			headers: { ...soloHeaders, "idempotency-key": bundleKey },
			payload: { ...bundlePayload, toothNumber: 46 },
		});
		assert.equal(bundleConflict.statusCode, 409, bundleConflict.body);

		// 4.3 Clinical Implants: GET /stock, POST /installations (400 -> 201 -> replay), GET /:id/passport
		const stockRes = await app.inject({
			method: "GET",
			url: "/api/clinical/implants/stock",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: soloDoctorToken,
			},
		});
		assert.equal(stockRes.statusCode, 200, stockRes.body);

		const implantPayload = {
			patientId: PATIENT_ID,
			visitId: VISIT_ID,
			toothNumberFdi: 36,
			implantBrand: "osstem",
			inventoryItemId: IMPLANT_STOCK_ID,
			implantDiameterMm: 4.0,
			implantLengthMm: 10.0,
			boneDensityClass: "D2",
			finalInsertionTorqueNcm: 40,
			baselineIsqMesiodistal: 72,
			baselineIsqBuccolingual: 74,
		};
		const implantNoKey = await app.inject({
			method: "POST",
			url: "/api/clinical/implants/installations",
			headers: soloHeaders,
			payload: implantPayload,
		});
		assert.equal(implantNoKey.statusCode, 400, implantNoKey.body);
		assert.equal(parseJsonObj(implantNoKey.body).error, "IdempotencyKeyRequired");

		const implantKey = generateUuidV7();
		const implantOk = await app.inject({
			method: "POST",
			url: "/api/clinical/implants/installations",
			headers: { ...soloHeaders, "idempotency-key": implantKey },
			payload: implantPayload,
		});
		assert.equal(implantOk.statusCode, 201, implantOk.body);

		const implantReplay = await app.inject({
			method: "POST",
			url: "/api/clinical/implants/installations",
			headers: { ...soloHeaders, "idempotency-key": implantKey },
			payload: implantPayload,
		});
		assert.equal(implantReplay.statusCode, 201, implantReplay.body);
		assert.equal(implantReplay.headers["idempotent-replay"], "true");

		const implantRows = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ id: patientImplantInstallations.id })
				.from(patientImplantInstallations)
				.where(eq(patientImplantInstallations.organizationId, ORG_ID)),
		);
		assert.equal(implantRows.length, 1);
		const installationId = implantRows[0]?.id;
		assert.ok(installationId);

		const passportRes = await app.inject({
			method: "GET",
			url: `/api/clinical/implants/${installationId}/passport`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: soloDoctorToken,
			},
		});
		assert.equal(passportRes.statusCode, 200, passportRes.body);

		// 4.4 Consents: POST /api/patients/:patientId/consents (400 -> 201 -> replay), share-link + public share-info
		const consentPayload = {
			kind: "informed_consent",
			consentType: "informed_consent",
			title: "Информированное добровольное согласие на имплантацию",
			isSigned: true,
			visitId: VISIT_ID,
		};
		const consentNoKey = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: soloHeaders,
			payload: consentPayload,
		});
		assert.equal(consentNoKey.statusCode, 400, consentNoKey.body);

		const consentKey = generateUuidV7();
		const consentOk = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: { ...soloHeaders, "idempotency-key": consentKey },
			payload: consentPayload,
		});
		assert.equal(consentOk.statusCode, 201, consentOk.body);

		const consentReplay = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: { ...soloHeaders, "idempotency-key": consentKey },
			payload: consentPayload,
		});
		assert.equal(consentReplay.statusCode, 201, consentReplay.body);
		assert.equal(consentReplay.headers["idempotent-replay"], "true");

		// Публичный путь подписания согласия пациентом (/api/public/consents/share-info)
		// остаётся открытым по подписанному токену без staffToken!
		const shareLinkRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents/share-link`,
			headers: { ...soloHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				kind: "informed_consent",
				title: "ИДС пациента",
				visitId: VISIT_ID,
			},
		});
		assert.equal(shareLinkRes.statusCode, 200, shareLinkRes.body);
		const shareLinkJson = parseJsonObj(shareLinkRes.body);
		assert.equal(typeof shareLinkJson.token, "string");

		const publicInfoRes = await app.inject({
			method: "GET",
			url: `/api/public/consents/share-info?token=${encodeURIComponent(String(shareLinkJson.token))}`,
		});
		assert.equal(publicInfoRes.statusCode, 200, publicInfoRes.body);
		assert.equal(parseJsonObj(publicInfoRes.body).valid, true);
	});
});
