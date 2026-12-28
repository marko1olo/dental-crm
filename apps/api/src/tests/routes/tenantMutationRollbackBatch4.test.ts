import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	appointmentWaitlists,
	chairs,
	clinics,
	fleetNodes,
	idempotencyKeys,
	importBatches,
	installmentContracts,
	internalClinicalHandoffs,
	migrationBundles,
	organizations,
	patients,
	recentPatientHistory,
	staffChatChannels,
	users,
} from "../../db/schema.js";
import { clearInMemoryIdempotencyCache } from "../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import { registerAppointmentsRoutes } from "../../routes/appointments/appointmentsMutationRoutes.js";
import { registerInstallmentContractsRoutes } from "../../routes/cashbox/installmentModules/installmentContractsRoutes.js";
import { registerClinicalDiagnosisRoutes } from "../../routes/clinicalRoutes/clinicalDiagnosisHandlers.js";
import { registerImportRoutes } from "../../routes/imports.js";
import { registerMigrationBundleInteractiveRoutes } from "../../routes/migrationRoutes/migrationBundleInteractiveRoutes.js";
import { registerRevenueR4R5Routes } from "../../routes/revenueModules/revenueR4R5Routes.js";
import { registerUiPreferencesRoutes } from "../../routes/settings/uiPreferencesRoutes.js";
import { registerStaffChatChannelRoutes } from "../../routes/staffChat/channelRoutes.js";
import { registerV3B5FleetRoutes } from "../../routes/v3b5/fleetRoutes.js";
import { registerWaitlistRoutes } from "../../routes/waitlist.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { wsBroker } from "../../services/websocketBroker.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `tenantMutationRollbackBatch4-${crypto.randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const ORG_SOLO_ID = fixtureUuid(NS, 2);
const ORG_OTHER_ID = fixtureUuid(NS, 3);
const CLINIC_ID = fixtureUuid(NS, 10);
const CLINIC_SOLO_ID = fixtureUuid(NS, 11);
const CLINIC_OTHER_ID = fixtureUuid(NS, 12);
const CHAIR_ID = fixtureUuid(NS, 15);
const OWNER_ID = fixtureUuid(NS, 20);
const DOCTOR_ID = fixtureUuid(NS, 21);
const DOCTOR_2_ID = fixtureUuid(NS, 22);
const SOLO_OWNER_ID = fixtureUuid(NS, 23);
const OTHER_OWNER_ID = fixtureUuid(NS, 24);
const SESSION_OWNER_ID = fixtureUuid(NS, 30);
const SESSION_DOCTOR_ID = fixtureUuid(NS, 31);
const SESSION_SOLO_ID = fixtureUuid(NS, 32);
const SESSION_OTHER_ID = fixtureUuid(NS, 33);
const PATIENT_ID = fixtureUuid(NS, 40);
const SOLO_PATIENT_ID = fixtureUuid(NS, 41);
const APPT_EXISTING_ID = fixtureUuid(NS, 50);
const APPT_COMPLETED_ID = fixtureUuid(NS, 51);
const BUNDLE_NO_SESSION_ID = fixtureUuid(NS, 60);
const MISSING_ID = fixtureUuid(NS, 90);
const MISSING_DOCTOR_ID = fixtureUuid(NS, 91);
const MISSING_PATIENT_ID = fixtureUuid(NS, 92);
const MISSING_BUNDLE_ID = fixtureUuid(NS, 93);

const TEST_ED25519_PUB_KEY = crypto
	.generateKeyPairSync("ed25519")
	.publicKey.export({ type: "spki", format: "pem" })
	.toString();

const FLEET_FINGERPRINT = `b4-node-${crypto.randomUUID().slice(0, 12)}`;

function headers(token: string, idempotencyKey?: string): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		"content-type": "application/json",
		...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
	};
}

function parseBody(raw: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(raw);
	return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
		? Object.fromEntries(Object.entries(parsed))
		: {};
}

async function countIdempotencyKeyRows(orgId: string, key: string): Promise<number> {
	return withTenantReadCtx(orgId, async (tx) => {
		const rows = await tx
			.select({ id: idempotencyKeys.id })
			.from(idempotencyKeys)
			.where(
				and(
					eq(idempotencyKeys.clinicId, orgId),
					eq(idempotencyKeys.key, key),
				),
			);
		return rows.length;
	});
}

describe("Batch 4 — defineTenantMutation spec.onHandlerError rollback & idempotency hygiene (PG18)", () => {
	let app: FastifyInstance;
	let ownerToken = "";
	let doctorToken = "";
	let soloToken = "";
	let otherToken = "";
	const originalBroadcast = wsBroker.broadcastToOrganization.bind(wsBroker);
	let capturedBroadcasts: Array<{ orgId: string; type: string }> = [];

	before(async () => {
		clearInMemoryIdempotencyCache();
		await purgeFixtureOrganizations([ORG_ID, ORG_SOLO_ID, ORG_OTHER_ID]);

		wsBroker.broadcastToOrganization = (orgId, message, branchId) => {
			const rawType: unknown = Reflect.get(message, "type");
			capturedBroadcasts.push({
				orgId,
				type: typeof rawType === "string" ? rawType : "unknown",
			});
			return originalBroadcast(orgId, message, branchId);
		};

		app = await createIdempotentTenantTestApp();
		await registerAppointmentsRoutes(app);
		await registerWaitlistRoutes(app);
		registerInstallmentContractsRoutes(app);
		await registerClinicalDiagnosisRoutes(app);
		await registerRevenueR4R5Routes(app);
		registerUiPreferencesRoutes(app);
		await registerV3B5FleetRoutes(app);
		await registerImportRoutes(app);
		await registerMigrationBundleInteractiveRoutes(app);
		registerStaffChatChannelRoutes(app);
		await app.ready();

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Тестовая клиника Rollback Batch 4",
				inn: "7701234569",
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Основной Б4",
				legalInn: "7701234569",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values({
				id: CHAIR_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				name: "Кабинет 1 Б4",
				isActive: true,
			});
			await tx.insert(users).values([
				{
					id: OWNER_ID,
					organizationId: ORG_ID,
					email: `owner-${ORG_ID.slice(0, 8)}@dente.local`,
					fullName: "Владелец Тестовый Б4",
					role: "owner",
					isActive: true,
				},
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					email: `doctor-${ORG_ID.slice(0, 8)}@dente.local`,
					fullName: "Доктор Первый Б4",
					role: "head_doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				},
				{
					id: DOCTOR_2_ID,
					organizationId: ORG_ID,
					email: `doctor2-${ORG_ID.slice(0, 8)}@dente.local`,
					fullName: "Доктор Второй Б4",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Основной Б4",
				phone: "+79005550401",
				status: "active",
			});
			await tx.insert(appointments).values([
				{
					id: APPT_EXISTING_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					status: "planned",
					startsAt: new Date("2027-06-15T07:00:00.000Z"),
					endsAt: new Date("2027-06-15T08:00:00.000Z"),
					reason: "Первичный осмотр",
				},
				{
					id: APPT_COMPLETED_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					status: "completed",
					startsAt: new Date("2027-06-14T07:00:00.000Z"),
					endsAt: new Date("2027-06-14T08:00:00.000Z"),
					reason: "Завершённый приём Б4",
				},
			]);
			await tx.insert(migrationBundles).values({
				id: BUNDLE_NO_SESSION_ID,
				organizationId: ORG_ID,
				title: "Пакет без сессии уточнений Б4",
				connectorKind: "file_bundle",
				status: "draft",
			});
		});

		await withTenantWriteCtx(ORG_SOLO_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO_ID,
				name: "Соло клиника Б4",
				inn: "7701234570",
				clinicMode: "solo_doctor",
			});
			await tx.insert(clinics).values({
				id: CLINIC_SOLO_ID,
				organizationId: ORG_SOLO_ID,
				name: "Кабинет соло Б4",
				legalInn: "7701234570",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: SOLO_OWNER_ID,
				organizationId: ORG_SOLO_ID,
				email: `solo-${ORG_SOLO_ID.slice(0, 8)}@dente.local`,
				fullName: "Врач Соло Б4",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: SOLO_PATIENT_ID,
				organizationId: ORG_SOLO_ID,
				fullName: "Пациент Соло Б4",
				phone: "+79005550402",
				status: "active",
			});
		});

		await withTenantWriteCtx(ORG_OTHER_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_OTHER_ID,
				name: "Другая клиника Б4",
				inn: "7701234571",
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_OTHER_ID,
				organizationId: ORG_OTHER_ID,
				name: "Филиал Другой Б4",
				legalInn: "7701234571",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OTHER_OWNER_ID,
				organizationId: ORG_OTHER_ID,
				email: `other-${ORG_OTHER_ID.slice(0, 8)}@dente.local`,
				fullName: "Владелец Другой Б4",
				role: "owner",
				isActive: true,
			});
		});

		ownerToken = (
			await issueStaffSession({
				sessionId: SESSION_OWNER_ID,
				organizationId: ORG_ID,
				user: { id: OWNER_ID, fullName: "Владелец Тестовый Б4", role: "owner" },
			})
		).staffToken;
		doctorToken = (
			await issueStaffSession({
				sessionId: SESSION_DOCTOR_ID,
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_ID,
					fullName: "Доктор Первый Б4",
					role: "head_doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		soloToken = (
			await issueStaffSession({
				sessionId: SESSION_SOLO_ID,
				organizationId: ORG_SOLO_ID,
				user: {
					id: SOLO_OWNER_ID,
					fullName: "Врач Соло Б4",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		otherToken = (
			await issueStaffSession({
				sessionId: SESSION_OTHER_ID,
				organizationId: ORG_OTHER_ID,
				user: { id: OTHER_OWNER_ID, fullName: "Владелец Другой Б4", role: "owner" },
			})
		).staffToken;
	});

	after(async () => {
		wsBroker.broadcastToOrganization = originalBroadcast;
		await app.close();
		clearInMemoryIdempotencyCache();
		await purgeFixtureOrganizations([ORG_ID, ORG_SOLO_ID, ORG_OTHER_ID]);
	});

	it("POST /api/waitlist: missing preferredDoctorId does NOT commit orphan lightweight patient, clears idempotency_keys & ws, and retry with same key succeeds", async () => {
		const key = crypto.randomUUID();
		capturedBroadcasts = [];

		const failRes = await app.inject({
			method: "POST",
			url: "/api/waitlist",
			headers: headers(ownerToken, key),
			payload: {
				patientName: "Пациент Сирота Б4",
				patientPhone: "+79005559911",
				preferredDoctorId: MISSING_DOCTOR_ID,
				priorityLevel: "high",
			},
		});
		assert.equal(failRes.statusCode, 404, failRes.body);
		assert.equal(parseBody(failRes.body).error, "DoctorNotFound");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, key), 0);
		assert.equal(
			capturedBroadcasts.filter((b) => b.type === "WAITLIST_UPDATED").length,
			0,
		);

		const orphanCount = await withTenantReadCtx(ORG_ID, async (tx) => {
			const rows = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, ORG_ID),
						eq(patients.phone, "+79005559911"),
					),
				);
			return rows.length;
		});
		assert.equal(orphanCount, 0, "Orphan lightweight patient MUST NOT be committed on 404");

		const retryRes = await app.inject({
			method: "POST",
			url: "/api/waitlist",
			headers: headers(ownerToken, key),
			payload: {
				patientName: "Пациент Сирота Б4",
				patientPhone: "+79005559911",
				preferredDoctorId: DOCTOR_ID,
				priorityLevel: "high",
			},
		});
		assert.equal(retryRes.statusCode, 200, retryRes.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, key), 1);

		const createdWaitlists = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({ id: appointmentWaitlists.id })
				.from(appointmentWaitlists)
				.where(
					and(
						eq(appointmentWaitlists.organizationId, ORG_ID),
						eq(appointmentWaitlists.patientPhone, "+79005559911"),
					),
				),
		);
		assert.equal(createdWaitlists.length, 1);
	});

	it("POST /api/appointments: overlap conflict rolls back, suppresses ws broadcast, clears idempotency_keys, and retry with same key succeeds", async () => {
		const key = crypto.randomUUID();
		capturedBroadcasts = [];

		const conflictRes = await app.inject({
			method: "POST",
			url: "/api/appointments",
			headers: headers(ownerToken, key),
			payload: {
				patientId: PATIENT_ID,
				doctorUserId: DOCTOR_ID,
				chairId: CHAIR_ID,
				startsAt: "2027-06-15T07:15:00.000Z",
				endsAt: "2027-06-15T07:45:00.000Z",
				status: "planned",
				reason: "Пересекающаяся запись Б4",
			},
		});
		assert.equal(conflictRes.statusCode, 409, conflictRes.body);
		assert.equal(parseBody(conflictRes.body).code, "AppointmentCreateRejected");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, key), 0);
		assert.equal(
			capturedBroadcasts.filter((b) => b.type === "APPOINTMENT_CREATED").length,
			0,
		);

		const retryRes = await app.inject({
			method: "POST",
			url: "/api/appointments",
			headers: headers(ownerToken, key),
			payload: {
				patientId: PATIENT_ID,
				doctorUserId: DOCTOR_ID,
				chairId: CHAIR_ID,
				startsAt: "2027-06-15T09:00:00.000Z",
				endsAt: "2027-06-15T09:30:00.000Z",
				status: "planned",
				reason: "Свободная запись Б4",
			},
		});
		assert.equal(retryRes.statusCode, 201, retryRes.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, key), 1);
		assert.equal(
			capturedBroadcasts.filter((b) => b.type === "APPOINTMENT_CREATED").length,
			1,
		);
	});

	it("PATCH /api/appointments/:id/status: wired onHandlerError maps invalid transition to 409 without caching idempotency_keys", async () => {
		const key = crypto.randomUUID();
		capturedBroadcasts = [];

		const badTransitionRes = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${APPT_COMPLETED_ID}/status`,
			headers: headers(ownerToken, key),
			payload: { status: "planned" },
		});
		assert.equal(badTransitionRes.statusCode, 409, badTransitionRes.body);
		assert.equal(
			parseBody(badTransitionRes.body).code,
			"AppointmentStatusTransitionForbidden",
		);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, key), 0);
		assert.equal(
			capturedBroadcasts.filter((b) => b.type === "APPOINTMENT_UPDATED").length,
			0,
		);

		const retryRes = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${APPT_COMPLETED_ID}/status`,
			headers: headers(ownerToken, key),
			payload: {
				status: "planned",
				reason: "Возврат на повторное уточнение плана",
			},
		});
		assert.equal(retryRes.statusCode, 200, retryRes.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, key), 1);
	});

	it("PATCH /api/appointments/:id: missing appointment returns 404 without caching idempotency_keys", async () => {
		const key = crypto.randomUUID();
		const res = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${MISSING_ID}`,
			headers: headers(ownerToken, key),
			payload: { reason: "Несуществующий приём" },
		});
		assert.equal(res.statusCode, 404, res.body);
		assert.equal(parseBody(res.body).code, "AppointmentNotFound");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, key), 0);
	});

	it("POST /api/installments: invalid startDateIso (400) & missing patient (404) do NOT cache idempotency_keys, and retry succeeds", async () => {
		const badDateKey = crypto.randomUUID();
		const badDateRes = await app.inject({
			method: "POST",
			url: "/api/installments",
			headers: headers(ownerToken, badDateKey),
			payload: {
				patientId: PATIENT_ID,
				totalAmountRub: 30000,
				downPaymentRub: 0,
				monthsCount: 3,
				startDateIso: "2026-02-31",
			},
		});
		assert.equal(badDateRes.statusCode, 400, badDateRes.body);
		assert.equal(parseBody(badDateRes.body).error, "ValidationError");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, badDateKey), 0);

		const missingPatientKey = crypto.randomUUID();
		const missingRes = await app.inject({
			method: "POST",
			url: "/api/installments",
			headers: headers(ownerToken, missingPatientKey),
			payload: {
				patientId: MISSING_PATIENT_ID,
				totalAmountRub: 30000,
				downPaymentRub: 0,
				monthsCount: 3,
			},
		});
		assert.equal(missingRes.statusCode, 404, missingRes.body);
		assert.equal(parseBody(missingRes.body).error, "PatientNotFound");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, missingPatientKey), 0);

		const retryRes = await app.inject({
			method: "POST",
			url: "/api/installments",
			headers: headers(ownerToken, missingPatientKey),
			payload: {
				patientId: PATIENT_ID,
				totalAmountRub: 30000,
				downPaymentRub: 0,
				monthsCount: 3,
			},
		});
		assert.equal(retryRes.statusCode, 201, retryRes.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, missingPatientKey), 1);

		const contracts = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({ id: installmentContracts.id })
				.from(installmentContracts)
				.where(eq(installmentContracts.organizationId, ORG_ID)),
		);
		assert.equal(contracts.length, 1);
	});

	it("POST /api/hr/recent-patients: invalid UUID returns 400 (never PG 22P02 500) and retry with same key records view", async () => {
		const key = crypto.randomUUID();
		const badUuidRes = await app.inject({
			method: "POST",
			url: "/api/hr/recent-patients",
			headers: headers(doctorToken, key),
			payload: { patientId: "not-a-uuid" },
		});
		assert.equal(badUuidRes.statusCode, 400, badUuidRes.body);
		assert.equal(parseBody(badUuidRes.body).error, "ValidationError");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, key), 0);

		const okRes = await app.inject({
			method: "POST",
			url: "/api/hr/recent-patients",
			headers: headers(doctorToken, key),
			payload: { patientId: PATIENT_ID },
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		assert.equal(parseBody(okRes.body).recorded, true);

		const historyRows = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({ patientId: recentPatientHistory.patientId })
				.from(recentPatientHistory)
				.where(
					and(
						eq(recentPatientHistory.organizationId, ORG_ID),
						eq(recentPatientHistory.userId, DOCTOR_ID),
					),
				),
		);
		assert.equal(historyRows.length, 1);
		assert.equal(historyRows[0]?.patientId, PATIENT_ID);
	});

	it("POST /api/revenue/handoffs: 404 ToDoctorNotFound & 403 SoloDoctorModeRestriction do NOT cache idempotency_keys, retry succeeds", async () => {
		const key = crypto.randomUUID();
		const failRes = await app.inject({
			method: "POST",
			url: "/api/revenue/handoffs",
			headers: headers(ownerToken, key),
			payload: {
				clinicId: CLINIC_ID,
				patientId: PATIENT_ID,
				fromDoctorId: DOCTOR_ID,
				toDoctorId: MISSING_DOCTOR_ID,
				targetSpecialty: "Ортопедия",
				urgency: "routine",
				reason: "Консультация по коронке",
			},
		});
		assert.equal(failRes.statusCode, 404, failRes.body);
		assert.equal(parseBody(failRes.body).error, "ToDoctorNotFound");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, key), 0);

		const retryRes = await app.inject({
			method: "POST",
			url: "/api/revenue/handoffs",
			headers: headers(ownerToken, key),
			payload: {
				clinicId: CLINIC_ID,
				patientId: PATIENT_ID,
				fromDoctorId: DOCTOR_ID,
				toDoctorId: DOCTOR_2_ID,
				targetSpecialty: "Ортопедия",
				urgency: "routine",
				reason: "Консультация по коронке",
			},
		});
		assert.equal(retryRes.statusCode, 201, retryRes.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, key), 1);

		const handoffs = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({ id: internalClinicalHandoffs.id })
				.from(internalClinicalHandoffs)
				.where(eq(internalClinicalHandoffs.organizationId, ORG_ID)),
		);
		assert.equal(handoffs.length, 1);

		const soloKey = crypto.randomUUID();
		const soloRes = await app.inject({
			method: "POST",
			url: "/api/revenue/handoffs",
			headers: headers(soloToken, soloKey),
			payload: {
				clinicId: CLINIC_SOLO_ID,
				patientId: SOLO_PATIENT_ID,
				fromDoctorId: SOLO_OWNER_ID,
				targetSpecialty: "Хирургия",
				urgency: "routine",
				reason: "Проверка ограничения соло",
			},
		});
		assert.equal(soloRes.statusCode, 403, soloRes.body);
		assert.equal(parseBody(soloRes.body).error, "SoloDoctorModeRestriction");
		assert.equal(await countIdempotencyKeyRows(ORG_SOLO_ID, soloKey), 0);
	});

	it("POST /api/imports/patients/commit: 422 MigrationEncodingError does NOT cache idempotency_keys, retry with valid UTF-8 succeeds", async () => {
		const key = crypto.randomUUID();
		const badRes = await app.inject({
			method: "POST",
			url: "/api/imports/patients/commit",
			headers: headers(ownerToken, key),
			payload: {
				sourceName: "bad_export.csv",
				sourceKind: "csv_text",
				rawText: "ФИО;Телефон\nИванов\uFFFD Петр;+79001112233",
			},
		});
		assert.equal(badRes.statusCode, 422, badRes.body);
		assert.equal(parseBody(badRes.body).error, "MigrationEncodingError");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, key), 0);

		const batchesBefore = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({ id: importBatches.id })
				.from(importBatches)
				.where(eq(importBatches.organizationId, ORG_ID)),
		);
		assert.equal(batchesBefore.length, 0);

		const retryRes = await app.inject({
			method: "POST",
			url: "/api/imports/patients/commit",
			headers: headers(ownerToken, key),
			payload: {
				sourceName: "good_export.csv",
				sourceKind: "csv_text",
				rawText: "ФИО;Телефон\nСидоров Алексей;+79007778899",
			},
		});
		assert.equal(retryRes.statusCode, 200, retryRes.body);
		assert.equal(parseBody(retryRes.body).importedCount, 1);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, key), 1);
	});

	it("migrationBundleInteractiveRoutes: typed MigrationBundleNotFoundError (404) & MigrationBundleValidationError (400) clear idempotency_keys without raw SQL leak", async () => {
		const clarifyKey = crypto.randomUUID();
		const clarifyRes = await app.inject({
			method: "POST",
			url: `/api/migration/bundles/${BUNDLE_NO_SESSION_ID}/clarify`,
			headers: headers(ownerToken, clarifyKey),
			payload: {
				answer: {
					questionId: "q1",
					selectedOptionId: "opt1",
				},
			},
		});
		assert.equal(clarifyRes.statusCode, 400, clarifyRes.body);
		assert.equal(parseBody(clarifyRes.body).error, "BundleClarifyError");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, clarifyKey), 0);

		const specKey = crypto.randomUUID();
		const specMissingRes = await app.inject({
			method: "PUT",
			url: `/api/migration/bundles/${MISSING_BUNDLE_ID}/spec`,
			headers: headers(ownerToken, specKey),
			payload: {
				vendorCode: "ident",
				tableOverrides: [],
			},
		});
		assert.equal(specMissingRes.statusCode, 404, specMissingRes.body);
		assert.equal(parseBody(specMissingRes.body).error, "MigrationBundleNotFound");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, specKey), 0);

		const specRetryRes = await app.inject({
			method: "PUT",
			url: `/api/migration/bundles/${BUNDLE_NO_SESSION_ID}/spec`,
			headers: headers(ownerToken, specKey),
			payload: {
				vendorCode: "ident",
				tableOverrides: [],
			},
		});
		assert.equal(specRetryRes.statusCode, 200, specRetryRes.body);

		const quarantineMissing = await app.inject({
			method: "GET",
			url: `/api/migration/bundles/${MISSING_BUNDLE_ID}/quarantine`,
			headers: headers(ownerToken),
		});
		assert.equal(quarantineMissing.statusCode, 404, quarantineMissing.body);
		assert.equal(parseBody(quarantineMissing.body).error, "MigrationBundleNotFound");
	});

	it("POST /api/staff-chat/channels/direct: self (400) & missing user (404) do NOT cache idempotency_keys, retry succeeds", async () => {
		const selfKey = crypto.randomUUID();
		const selfRes = await app.inject({
			method: "POST",
			url: "/api/staff-chat/channels/direct",
			headers: headers(ownerToken, selfKey),
			payload: { targetUserId: OWNER_ID },
		});
		assert.equal(selfRes.statusCode, 400, selfRes.body);
		assert.equal(parseBody(selfRes.body).error, "ValidationError");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, selfKey), 0);

		const missingKey = crypto.randomUUID();
		const missingRes = await app.inject({
			method: "POST",
			url: "/api/staff-chat/channels/direct",
			headers: headers(ownerToken, missingKey),
			payload: { targetUserId: MISSING_DOCTOR_ID },
		});
		assert.equal(missingRes.statusCode, 404, missingRes.body);
		assert.equal(parseBody(missingRes.body).error, "NotFound");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, missingKey), 0);

		const retryRes = await app.inject({
			method: "POST",
			url: "/api/staff-chat/channels/direct",
			headers: headers(ownerToken, missingKey),
			payload: { targetUserId: DOCTOR_ID },
		});
		assert.equal(retryRes.statusCode, 200, retryRes.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, missingKey), 1);

		const directs = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({ id: staffChatChannels.id })
				.from(staffChatChannels)
				.where(
					and(
						eq(staffChatChannels.organizationId, ORG_ID),
						eq(staffChatChannels.type, "direct"),
					),
				),
		);
		assert.equal(directs.length, 1);
	});

	it("POST /api/fleet/nodes & PUT /api/settings/preferences: conflict errors route through onHandlerError without corrupting state", async () => {
		const registerKey = crypto.randomUUID();
		const createdRes = await app.inject({
			method: "POST",
			url: "/api/fleet/nodes",
			headers: headers(ownerToken, registerKey),
			payload: {
				clinicId: CLINIC_ID,
				nodeFingerprint: FLEET_FINGERPRINT,
				ed25519PublicKeyPem: TEST_ED25519_PUB_KEY,
				releaseChannel: "stable",
				appVersion: "2026.12.0",
				migrationHead: "0364",
				osPlatform: "win32-x64",
			},
		});
		assert.equal(createdRes.statusCode, 200, createdRes.body);

		const conflictKey = crypto.randomUUID();
		const conflictRes = await app.inject({
			method: "POST",
			url: "/api/fleet/nodes",
			headers: headers(otherToken, conflictKey),
			payload: {
				clinicId: CLINIC_OTHER_ID,
				nodeFingerprint: FLEET_FINGERPRINT,
				ed25519PublicKeyPem: TEST_ED25519_PUB_KEY,
				releaseChannel: "stable",
				appVersion: "2026.12.0",
				migrationHead: "0364",
				osPlatform: "win32-x64",
			},
		});
		assert.equal(conflictRes.statusCode, 409, conflictRes.body);
		assert.equal(parseBody(conflictRes.body).error, "FleetNodeOwnershipConflict");
		assert.equal(await countIdempotencyKeyRows(ORG_OTHER_ID, conflictKey), 0);

		const ownerNode = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({ organizationId: fleetNodes.organizationId })
				.from(fleetNodes)
				.where(eq(fleetNodes.nodeFingerprint, FLEET_FINGERPRINT))
				.limit(1),
		);
		assert.equal(ownerNode[0]?.organizationId, ORG_ID);

		const freshSavedAt = "2026-12-28T12:00:00.000Z";
		const firstPref = await app.inject({
			method: "PUT",
			url: "/api/settings/preferences",
			headers: headers(ownerToken, crypto.randomUUID()),
			payload: {
				selectedWorkspaceRole: "owner",
				scheduleDateFilter: "2026-12-28",
				savedAt: freshSavedAt,
			},
		});
		assert.equal(firstPref.statusCode, 200, firstPref.body);

		const stalePref = await app.inject({
			method: "PUT",
			url: "/api/settings/preferences",
			headers: headers(ownerToken, crypto.randomUUID()),
			payload: {
				selectedWorkspaceRole: "assistant",
				scheduleDateFilter: "2026-12-27",
				savedAt: "2026-12-28T11:00:00.000Z",
			},
		});
		assert.equal(stalePref.statusCode, 409, stalePref.body);
		assert.equal(parseBody(stalePref.body).error, "UiPreferencesStaleSave");
	});
});
