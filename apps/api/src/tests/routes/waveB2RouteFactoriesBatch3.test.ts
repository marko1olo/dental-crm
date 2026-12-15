/**
 * waveB2RouteFactoriesBatch3.test.ts — Интеграционные 6Г-тесты изоляции PG18 (`FORCE RLS`),
 * типизированных фабрик `routeFactories.ts` и периметра авторизации для Wave B2 Phase 2 (Batch 3).
 *
 * Покрывает все 18 маршрутных файлов Batch 3:
 *  - cashbox/balanceModules/balanceRoutes
 *  - cashbox/cashboxShiftModules/{shiftLifecycleRoutes,shiftReconciliationRoutes}
 *  - cashbox/installmentModules/{installmentContractsRoutes,installmentTranchePayRoutes}
 *  - family/familyGroupWriteRoutes
 *  - fiscal/receiptRoutes/index
 *  - payments/sberWebhook/index & sberbankRoutes/* & sbp/sbpRouteHandlers
 *  - scheduleModules/{scheduleClipboardRoutes,scheduleTimeReservationsRoutes}
 *  - patientDuplicates & patientRelationships
 *  - settings/clinicProfileRoutes & settings/staff/memberRoutes
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import Fastify from "fastify";
import { z } from "zod";
import { db, dbRaw } from "../../db/client.js";
import {
	appointments,
	chairs,
	clinics,
	organizations,
	patients,
	scheduleTimeReservations,
	users,
} from "../../db/schema.js";
import { registerBalanceModuleRoutes } from "../../routes/cashbox/balanceModules/balanceRoutes.js";
import { registerShiftLifecycleRoutes } from "../../routes/cashbox/cashboxShiftModules/shiftLifecycleRoutes.js";
import { registerShiftReconciliationRoutes } from "../../routes/cashbox/cashboxShiftModules/shiftReconciliationRoutes.js";
import { registerInstallmentContractsRoutes } from "../../routes/cashbox/installmentModules/installmentContractsRoutes.js";
import { registerInstallmentTranchePayRoutes } from "../../routes/cashbox/installmentModules/installmentTranchePayRoutes.js";
import { registerFamilyGroupWriteRoutes } from "../../routes/family/familyGroupWriteRoutes.js";
import { registerFiscalReceiptRoutes } from "../../routes/fiscal/receiptRoutes/index.js";
import { registerPatientDuplicateRoutes } from "../../routes/patientDuplicates.js";
import { registerPatientRelationshipsRoutes } from "../../routes/patientRelationships.js";
import { registerSberPosWebhookRoutes } from "../../routes/payments/sberWebhook/index.js";
import { registerSberbankCancelReconcileRoute } from "../../routes/sberbankRoutes/sberbankCancelReconcileRoute.js";
import { registerSberbankPayRoute } from "../../routes/sberbankRoutes/sberbankPayRoute.js";
import { registerSberbankStatusRoutes } from "../../routes/sberbankRoutes/sberbankStatusRoute.js";
import { registerSbpRoutes } from "../../routes/sbp/sbpRouteHandlers.js";
import { registerScheduleClipboardRoutes } from "../../routes/scheduleModules/scheduleClipboardRoutes.js";
import { registerScheduleTimeReservationsRoutes } from "../../routes/scheduleModules/scheduleTimeReservationsRoutes.js";
import { registerClinicProfileRoutes } from "../../routes/settings/clinicProfileRoutes.js";
import { registerStaffMemberRoutes } from "../../routes/settings/staff/memberRoutes.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	getRequestIdentity,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withSuperuserBypass, withTenantReadCtx } from "../../db/rls.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `wave-b2-batch3-${randomUUID()}`;
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);
const CLINIC_A_ID = fixtureUuid(NS, 5);
const CHAIR_A_ID = fixtureUuid(NS, 6);
const OWNER_A_ID = fixtureUuid(NS, 11);
const DOCTOR_A_ID = fixtureUuid(NS, 12);
const ASSISTANT_A_ID = fixtureUuid(NS, 13);
const HEAD_DOC_A_ID = fixtureUuid(NS, 14);
const OWNER_B_ID = fixtureUuid(NS, 21);
const PATIENT_A_ID = fixtureUuid(NS, 31);
const PATIENT_A2_ID = fixtureUuid(NS, 32);
const PATIENT_B_ID = fixtureUuid(NS, 33);
const APPT_A_ID = fixtureUuid(NS, 41);
const SESSION_OWNER_A = fixtureUuid(NS, 51);
const SESSION_DOCTOR_A = fixtureUuid(NS, 52);
const SESSION_ASSISTANT_A = fixtureUuid(NS, 53);
const SESSION_HEAD_DOC_A = fixtureUuid(NS, 54);
const SESSION_OWNER_B = fixtureUuid(NS, 55);

const errorBodySchema = z.object({ error: z.string() });
const balanceCreditSchema = z.object({
	success: z.boolean(),
	isDuplicate: z.boolean(),
});
const reconciliationSchema = z.object({
	success: z.boolean(),
	hasOpenShift: z.boolean(),
});

function buildClinicHeader(organizationId: string): Record<string, string> {
	const token = signToken({ organizationId, type: "clinic" }, authTokenSecret(), 3600);
	return { [CLINIC_TOKEN_HEADER]: token };
}

function buildStaffHeaders(params: {
	organizationId: string;
	userId: string;
	role: string;
	sessionId: string;
}): Record<string, string> {
	const secret = authTokenSecret();
	const clinicToken = signToken(
		{ organizationId: params.organizationId, type: "clinic" },
		secret,
		3600,
	);
	const staffToken = signToken(
		{
			organizationId: params.organizationId,
			userId: params.userId,
			role: params.role,
			sessionId: params.sessionId,
		},
		secret,
		3600,
	);
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
	};
}

describe("Wave B2 Phase 2 (Batch 3) — Typed Route Factories & PG18 RLS Security Perimeter", () => {
	let app: FastifyInstance;
	let idempotentApp: FastifyInstance;
	let reservationAId = "";

	before(async () => {
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache(OWNER_A_ID, ORG_A_ID);
		invalidateStaffSessionCache(DOCTOR_A_ID, ORG_A_ID);
		invalidateStaffSessionCache(ASSISTANT_A_ID, ORG_A_ID);
		invalidateStaffSessionCache(HEAD_DOC_A_ID, ORG_A_ID);
		invalidateStaffSessionCache(OWNER_B_ID, ORG_B_ID);

		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		await withFixtureTenant(ORG_A_ID, async () => {
			await db.insert(organizations).values({
				id: ORG_A_ID,
				name: "Клиника А (Wave B2 Batch 3)",
			});
			await db.insert(clinics).values({
				id: CLINIC_A_ID,
				organizationId: ORG_A_ID,
				name: "Отделение А",
				timezone: "Europe/Moscow",
			});
			await db.insert(chairs).values({
				id: CHAIR_A_ID,
				organizationId: ORG_A_ID,
				clinicId: CLINIC_A_ID,
				name: "Кресло 1",
				isActive: true,
			});
			await db.insert(users).values([
				{
					id: OWNER_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Владелец А",
					role: "owner",
					isActive: true,
					currentSessionId: SESSION_OWNER_A,
				},
				{
					id: DOCTOR_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Врач А",
					role: "doctor",
					isActive: true,
					currentSessionId: SESSION_DOCTOR_A,
				},
				{
					id: ASSISTANT_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Ассистент А",
					role: "assistant",
					isActive: true,
					currentSessionId: SESSION_ASSISTANT_A,
				},
				{
					id: HEAD_DOC_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Главврач А",
					role: "head_doctor",
					isActive: true,
					currentSessionId: SESSION_HEAD_DOC_A,
				},
			]);
			await db.insert(patients).values([
				{
					id: PATIENT_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Пациент А Первый",
					phone: "+79990000001",
				},
				{
					id: PATIENT_A2_ID,
					organizationId: ORG_A_ID,
					fullName: "Пациент А Второй",
					phone: "+79990000002",
				},
			]);
			const startAt = new Date(Date.now() + 86_400_000);
			const endAt = new Date(startAt.getTime() + 1_800_000);
			await db.insert(appointments).values({
				id: APPT_A_ID,
				organizationId: ORG_A_ID,
				patientId: PATIENT_A_ID,
				doctorUserId: DOCTOR_A_ID,
				chairId: CHAIR_A_ID,
				status: "planned",
				startsAt: startAt,
				endsAt: endAt,
				reason: "Консультация",
			});
		});

		await withFixtureTenant(ORG_B_ID, async () => {
			await db.insert(organizations).values({
				id: ORG_B_ID,
				name: "Клиника Б (Wave B2 Batch 3)",
			});
			await db.insert(users).values({
				id: OWNER_B_ID,
				organizationId: ORG_B_ID,
				fullName: "Владелец Б",
				role: "owner",
				isActive: true,
				currentSessionId: SESSION_OWNER_B,
			});
			await db.insert(patients).values({
				id: PATIENT_B_ID,
				organizationId: ORG_B_ID,
				fullName: "Пациент Б",
				phone: "+79990000003",
			});
		});

		const registerAll = async (targetApp: FastifyInstance) => {
			registerBalanceModuleRoutes(targetApp);
			registerShiftLifecycleRoutes(targetApp);
			registerShiftReconciliationRoutes(targetApp);
			registerInstallmentContractsRoutes(targetApp);
			registerInstallmentTranchePayRoutes(targetApp);
			registerFamilyGroupWriteRoutes(targetApp);
			await registerFiscalReceiptRoutes(targetApp);
			await registerSberPosWebhookRoutes(targetApp);
			await registerSberbankPayRoute(targetApp);
			await registerSberbankStatusRoutes(targetApp);
			await registerSberbankCancelReconcileRoute(targetApp);
			registerSbpRoutes(targetApp);
			await registerScheduleClipboardRoutes(targetApp);
			await registerScheduleTimeReservationsRoutes(targetApp);
			await registerPatientDuplicateRoutes(targetApp);
			await registerPatientRelationshipsRoutes(targetApp);
			registerClinicProfileRoutes(targetApp);
			registerStaffMemberRoutes(targetApp);
		};

		app = Fastify({ logger: false });
		app.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});
		await registerAll(app);
		await app.ready();

		idempotentApp = await createIdempotentTenantTestApp();
		await registerAll(idempotentApp);
		await idempotentApp.ready();
	});

	after(async () => {
		await app.close();
		await idempotentApp.close();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
	});

	test("1. Fail-closed 401 AuthRequired without tokens across all Batch 3 tenant routes", async () => {
		const checks: Array<{ method: "GET" | "POST" | "PUT" | "DELETE"; url: string; payload?: object }> = [
			{ method: "GET", url: `/api/cashbox/patients/${PATIENT_A_ID}/balance` },
			{ method: "GET", url: "/api/cashbox/shifts" },
			{ method: "GET", url: "/api/cashbox/shift" },
			{ method: "GET", url: "/api/installments" },
			{ method: "POST", url: "/api/finance/family", payload: { name: "Test" } },
			{ method: "POST", url: "/api/fiscal/validate", payload: {} },
			{ method: "POST", url: "/api/sberbank/pay", payload: { patientId: PATIENT_A_ID, amountKopecks: 1000 } },
			{ method: "GET", url: "/api/sbp/status/nonexistent" },
			{ method: "GET", url: "/api/payments/sberbank/pos/status/nonexistent" },
			{ method: "GET", url: "/api/schedule/clipboard-items" },
			{ method: "GET", url: "/api/schedule/time-reservations" },
			{ method: "GET", url: "/api/patients/duplicates" },
			{ method: "GET", url: `/api/patients/${PATIENT_A_ID}/relationships` },
			{ method: "GET", url: "/api/settings/clinic" },
			{ method: "POST", url: "/api/settings/staff", payload: {} },
		];

		for (const item of checks) {
			const res = await app.inject({
				method: item.method,
				url: item.url,
				...(item.payload ? { payload: item.payload } : {}),
			});
			assert.equal(res.statusCode, 401, `${item.method} ${item.url} -> ${res.statusCode}: ${res.body}`);
			const parsed = errorBodySchema.parse(res.json());
			assert.equal(parsed.error, "AuthRequired");
		}
	});

	test("2. Staff-strict routes reject clinicToken-only with 401 StaffAuthRequired", async () => {
		const clinicOnly = buildClinicHeader(ORG_A_ID);
		const staffStrictChecks: Array<{ method: "POST" | "PUT"; url: string; payload?: object }> = [
			{
				method: "POST",
				url: `/api/cashbox/patients/${PATIENT_A_ID}/advance/credit`,
				payload: { amountKopecks: 100_00, method: "cash" },
			},
			{ method: "POST", url: "/api/cashbox/shift/open", payload: {} },
			{ method: "POST", url: "/api/installments", payload: {} },
			{ method: "POST", url: "/api/finance/family", payload: { name: "Семья" } },
			{ method: "POST", url: "/api/sberbank/pay", payload: { patientId: PATIENT_A_ID, amountKopecks: 1000 } },
			{ method: "POST", url: "/api/payments/sberbank/pos/initiate", payload: {} },
			{ method: "POST", url: "/api/settings/staff", payload: {} },
			{ method: "PUT", url: "/api/settings/clinic/profile", payload: {} },
		];

		for (const item of staffStrictChecks) {
			const res = await app.inject({
				method: item.method,
				url: item.url,
				headers: {
					...clinicOnly,
					"idempotency-key": randomUUID(),
				},
				...(item.payload ? { payload: item.payload } : {}),
			});
			assert.equal(res.statusCode, 401, `${item.method} ${item.url} -> ${res.statusCode}: ${res.body}`);
			const parsed = errorBodySchema.parse(res.json());
			assert.equal(parsed.error, "StaffAuthRequired");
		}
	});

	test("3. Granular RBAC rejects unprivileged roles with 403 PermissionDenied and permits authorized reads", async () => {
		const assistantHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: ASSISTANT_A_ID,
			role: "assistant",
			sessionId: SESSION_ASSISTANT_A,
		});
		const headDocHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: HEAD_DOC_A_ID,
			role: "head_doctor",
			sessionId: SESSION_HEAD_DOC_A,
		});
		const doctorHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: DOCTOR_A_ID,
			role: "doctor",
			sessionId: SESSION_DOCTOR_A,
		});

		const assistantDenied: Array<{ method: "GET" | "POST"; url: string; payload?: object }> = [
			{ method: "GET", url: `/api/cashbox/patients/${PATIENT_A_ID}/balance` },
			{ method: "GET", url: "/api/fiscal/x-report" },
			{ method: "GET", url: "/api/installments" },
			{ method: "POST", url: "/api/patients/duplicates/dismiss", payload: {} },
			{ method: "POST", url: "/api/schedule/time-reservations", payload: {} },
			{ method: "GET", url: "/api/settings/clinic/fiscal" },
		];
		for (const item of assistantDenied) {
			const res = await app.inject({
				method: item.method,
				url: item.url,
				headers: assistantHeaders,
				...(item.payload ? { payload: item.payload } : {}),
			});
			assert.equal(res.statusCode, 403, `assistant ${item.method} ${item.url} -> ${res.statusCode}`);
			assert.equal(errorBodySchema.parse(res.json()).error, "PermissionDenied");
		}

		// head_doctor has finance.read and settings.read, NOT finance.write or settings.write
		const headDocReadShifts = await app.inject({
			method: "GET",
			url: "/api/cashbox/shifts",
			headers: headDocHeaders,
		});
		assert.equal(headDocReadShifts.statusCode, 200);

		const headDocDeniedWrite = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/open",
			headers: headDocHeaders,
			payload: {},
		});
		assert.equal(headDocDeniedWrite.statusCode, 403);

		// doctor can read clinic settings profile & manage schedule reservations, but NOT edit clinic profile
		const doctorSettingsRead = await app.inject({
			method: "GET",
			url: "/api/settings/clinic",
			headers: doctorHeaders,
		});
		assert.equal(doctorSettingsRead.statusCode, 200, doctorSettingsRead.body);

		const doctorSettingsWrite = await app.inject({
			method: "PUT",
			url: "/api/settings/clinic/profile",
			headers: doctorHeaders,
			payload: { clinicName: "Запрещено врачу" },
		});
		assert.equal(doctorSettingsWrite.statusCode, 403);
	});

	test("4. READ ONLY GET routes succeed on zero-cashbox org without PG 25006 write errors", async () => {
		const ownerBHeaders = buildStaffHeaders({
			organizationId: ORG_B_ID,
			userId: OWNER_B_ID,
			role: "owner",
			sessionId: SESSION_OWNER_B,
		});

		const shiftRes = await app.inject({
			method: "GET",
			url: "/api/cashbox/shift",
			headers: ownerBHeaders,
		});
		assert.equal(shiftRes.statusCode, 200, `${shiftRes.statusCode}: ${shiftRes.body}`);
		const parsed = reconciliationSchema.parse(shiftRes.json());
		assert.equal(parsed.hasOpenShift, false);

		const removedAliasRes = await app.inject({
			method: "GET",
			url: "/api/cash/shift-reconciliation",
			headers: ownerBHeaders,
		});
		assert.equal(removedAliasRes.statusCode, 404);

		const xReportRes = await app.inject({
			method: "GET",
			url: "/api/fiscal/x-report",
			headers: ownerBHeaders,
		});
		assert.equal(xReportRes.statusCode, 200, xReportRes.body);
	});

	test("5. Cross-tenant FORCE RLS isolation blocks ORG_B from ORG_A entities", async () => {
		const ownerAHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: OWNER_A_ID,
			role: "owner",
			sessionId: SESSION_OWNER_A,
		});
		const ownerBHeaders = buildStaffHeaders({
			organizationId: ORG_B_ID,
			userId: OWNER_B_ID,
			role: "owner",
			sessionId: SESSION_OWNER_B,
		});

		// Seed reservation in ORG_A
		const startIso = new Date(Date.now() + 172_800_000).toISOString();
		const endIso = new Date(Date.now() + 176_400_000).toISOString();
		const createRes = await app.inject({
			method: "POST",
			url: "/api/schedule/time-reservations",
			headers: ownerAHeaders,
			payload: {
				chairName: "Кресло 1",
				reservationType: "maintenance",
				startTime: startIso,
				endTime: endIso,
				note: "Санация ORG_A",
			},
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		reservationAId = String(createRes.json().data.id);

		// ORG_B cannot read ORG_A balance, relationships, duplicates, copy ORG_A appointment, or delete ORG_A reservation
		const balCross = await app.inject({
			method: "GET",
			url: `/api/cashbox/patients/${PATIENT_A_ID}/balance`,
			headers: ownerBHeaders,
		});
		assert.equal(balCross.statusCode, 404);

		const relCross = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_A_ID}/relationships`,
			headers: ownerBHeaders,
		});
		assert.equal(relCross.statusCode, 404);

		const dupCross = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_A_ID}/duplicates`,
			headers: ownerBHeaders,
		});
		assert.equal(dupCross.statusCode, 404);

		const clipCross = await app.inject({
			method: "POST",
			url: "/api/schedule/clipboard-items",
			headers: ownerBHeaders,
			payload: { appointmentId: APPT_A_ID },
		});
		assert.equal(clipCross.statusCode, 404);

		const resDeleteCross = await app.inject({
			method: "DELETE",
			url: `/api/schedule/time-reservations/${reservationAId}`,
			headers: ownerBHeaders,
		});
		assert.equal(resDeleteCross.statusCode, 404);

		const [stillExists] = await withFixtureTenant(ORG_A_ID, async (tx) =>
			tx
				.select({ id: scheduleTimeReservations.id })
				.from(scheduleTimeReservations)
				.where(
					and(
						eq(scheduleTimeReservations.id, reservationAId),
						eq(scheduleTimeReservations.organizationId, ORG_A_ID),
					),
				),
		);
		assert.ok(stillExists, "ORG_B delete must leave ORG_A reservation intact");
	});

	test("6. Advance credit enforces Idempotency-Key & replays cleanly without double-crediting", async () => {
		const ownerAHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: OWNER_A_ID,
			role: "owner",
			sessionId: SESSION_OWNER_A,
		});

		// Without Idempotency-Key -> 400 IdempotencyKeyRequired
		const missingKeyRes = await idempotentApp.inject({
			method: "POST",
			url: `/api/cashbox/patients/${PATIENT_A_ID}/advance/credit`,
			headers: ownerAHeaders,
			payload: {
				amountKopecks: 250_000,
				method: "cash",
			},
		});
		assert.equal(missingKeyRes.statusCode, 400);
		assert.equal(errorBodySchema.parse(missingKeyRes.json()).error, "IdempotencyKeyRequired");

		// With valid UUIDv7 key -> 201, and replay with same key + payload -> replay without doubling balance
		const idemKey = randomUUID();
		const firstRes = await idempotentApp.inject({
			method: "POST",
			url: `/api/cashbox/patients/${PATIENT_A_ID}/advance/credit`,
			headers: {
				...ownerAHeaders,
				"idempotency-key": idemKey,
			},
			payload: {
				amountKopecks: 250_000,
				method: "cash",
			},
		});
		assert.equal(firstRes.statusCode, 201, firstRes.body);
		const firstBody = balanceCreditSchema.parse(firstRes.json());
		assert.equal(firstBody.success, true);
		assert.equal(firstBody.isDuplicate, false);

		const replayRes = await idempotentApp.inject({
			method: "POST",
			url: `/api/cashbox/patients/${PATIENT_A_ID}/advance/credit`,
			headers: {
				...ownerAHeaders,
				"idempotency-key": idemKey,
			},
			payload: {
				amountKopecks: 250_000,
				method: "cash",
			},
		});
		assert.equal(replayRes.statusCode, 201, replayRes.body);
		assert.equal(replayRes.headers["idempotency-replayed"], "true");

		const balanceAfterRes = await idempotentApp.inject({
			method: "GET",
			url: `/api/cashbox/patients/${PATIENT_A_ID}/balance`,
			headers: ownerAHeaders,
		});
		assert.equal(balanceAfterRes.statusCode, 200);
		const balData = balanceAfterRes.json().data;
		assert.equal(balData.personalAdvanceKopecks, 250_000);

		// Same Idempotency-Key with mismatched payload must be rejected cleanly (409/422) without mutating balance
		const conflictRes = await idempotentApp.inject({
			method: "POST",
			url: `/api/cashbox/patients/${PATIENT_A_ID}/advance/credit`,
			headers: {
				...ownerAHeaders,
				"idempotency-key": idemKey,
			},
			payload: {
				amountKopecks: 999_000,
				method: "cash",
			},
		});
		assert.ok(
			conflictRes.statusCode === 409 || conflictRes.statusCode === 422,
			`Expected 409/422 on Idempotency-Key payload conflict, got ${conflictRes.statusCode}: ${conflictRes.body}`,
		);
		errorBodySchema.parse(conflictRes.json());

		const balanceAfterConflict = await idempotentApp.inject({
			method: "GET",
			url: `/api/cashbox/patients/${PATIENT_A_ID}/balance`,
			headers: ownerAHeaders,
		});
		assert.equal(balanceAfterConflict.statusCode, 200);
		assert.equal(balanceAfterConflict.json().data.personalAdvanceKopecks, 250_000);
	});

	test("7. Strict validation rejects malformed/extra fields (400/422) without 500s across Batch 3", async () => {
		const ownerAHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: OWNER_A_ID,
			role: "owner",
			sessionId: SESSION_OWNER_A,
		});

		const invalidRequests: Array<{ method: "POST" | "PUT"; url: string; payload: object }> = [
			{
				method: "POST",
				url: `/api/cashbox/patients/${PATIENT_A_ID}/advance/credit`,
				payload: { amountKopecks: -500, method: "cash", unexpectedField: true },
			},
			{
				method: "POST",
				url: "/api/schedule/time-reservations",
				payload: {
					chairName: "Кресло 1",
					reservationType: "maintenance",
					startTime: new Date(Date.now() + 7200_000).toISOString(),
					endTime: new Date(Date.now() + 3600_000).toISOString(),
					note: "Некорректный интервал",
				},
			},
			{
				method: "POST",
				url: "/api/finance/family",
				payload: { name: "   " },
			},
			{
				method: "POST",
				url: `/api/patients/${PATIENT_A_ID}/relationships`,
				payload: { relatedPatientId: PATIENT_A_ID, relationshipType: "parent" },
			},
			{
				method: "PUT",
				url: "/api/settings/clinic/profile",
				payload: { clinicName: "" },
			},
		];

		for (const item of invalidRequests) {
			const res = await app.inject({
				method: item.method,
				url: item.url,
				headers: {
					...ownerAHeaders,
					"idempotency-key": randomUUID(),
				},
				payload: item.payload,
			});
			assert.ok(
				res.statusCode === 400 || res.statusCode === 422,
				`Expected 400/422 for ${item.method} ${item.url}, got ${res.statusCode}: ${res.body}`,
			);
			errorBodySchema.parse(res.json());
		}
	});

	test("8. Direct PG18 SET LOCAL ROLE + FORCE RLS filters out ORG_A rows under ORG_B and empty tenant", async () => {
		const roleMeta = await withSuperuserBypass((tx) =>
			tx.execute(
				sql`SELECT current_user AS role_name, (rolsuper OR rolbypassrls) AS is_privileged FROM pg_roles WHERE rolname = current_user`,
			),
		);
		const firstMeta = roleMeta.rows[0];
		const isPrivileged = Boolean(
			firstMeta && "is_privileged" in firstMeta && firstMeta.is_privileged,
		);
		const currentRoleName =
			firstMeta && "role_name" in firstMeta && typeof firstMeta.role_name === "string"
				? firstMeta.role_name
				: "dental";

		// If running as superuser/bypassrls in local environment, ensure a non-bypass role exists for SET LOCAL ROLE check
		if (isPrivileged) {
			await withSuperuserBypass((tx) =>
				tx.execute(sql`
					DO $$ BEGIN
						IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
							CREATE ROLE dente_rls_tester NOSUPERUSER NOBYPASSRLS;
						END IF;
					END $$;
					GRANT USAGE ON SCHEMA public TO dente_rls_tester;
					GRANT SELECT ON ALL TABLES IN SCHEMA public TO dente_rls_tester;
				`),
			);
		}

		// Under ORG_B tenant context + non-bypass role, direct SQL SELECT sees 0 ORG_A patients and 0 ORG_A reservations
		await withTenantReadCtx(ORG_B_ID, async (tx) => {
			if (isPrivileged) {
				await tx.execute(sql`SET LOCAL ROLE dente_rls_tester`);
			} else {
				await tx.execute(sql.raw(`SET LOCAL ROLE "${currentRoleName.replace(/"/g, "\"\"")}"`));
			}

			const orgAPatientsVisibleToB = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(eq(patients.organizationId, ORG_A_ID));
			assert.equal(orgAPatientsVisibleToB.length, 0);

			const orgAReservationsVisibleToB = await tx
				.select({ id: scheduleTimeReservations.id })
				.from(scheduleTimeReservations)
				.where(eq(scheduleTimeReservations.organizationId, ORG_A_ID));
			assert.equal(orgAReservationsVisibleToB.length, 0);
		});

		// Without app.current_tenant in a non-bypass transaction, FORCE RLS returns 0 rows
		await dbRaw.transaction(async (tx) => {
			if (isPrivileged) {
				await tx.execute(sql`SET LOCAL ROLE dente_rls_tester`);
			} else {
				await tx.execute(sql.raw(`SET LOCAL ROLE "${currentRoleName.replace(/"/g, "\"\"")}"`));
			}
			await tx.execute(sql`SELECT set_config('app.current_tenant', '', true)`);
			const patientsWithoutTenant = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(eq(patients.organizationId, ORG_A_ID));
			assert.equal(patientsWithoutTenant.length, 0);
		});
	});
});
