/**
 * batch580CrossDomainHardening6G.test.ts
 *
 * Live PostgreSQL 18 6G verification suite for Batch580 (7 cross-domain fixes):
 * 1. PUT /api/lab/orders/:id (labOrderMutateDb.ts):
 *    - cross-patient fittingAppointmentId -> 404 AppointmentNotFound;
 *    - invalid/rollover dueDate ("2026-02-30", "not-a-date") -> 400 ValidationError (existing dueDate intact);
 *    - invalid kopecks ("oops", 12.5, -100) -> 400 ValidationError;
 *    - patient_fault warranty -> isWarranty: false, price preserved, honest clinicalNotes header;
 *    - locked_installed + allowlisted clinicalNotes allowed (200), locked_installed + clinicalNotes + labCostKopecks/laboratoryId/fittingAppointmentId -> 409 locked_installed.
 * 2. POST /api/sanpin/sterilization (createSterilizationLogHandler.ts):
 *    - foreign/nonexistent autoclaveId (UUID & serialNumber) -> 404 AutoclaveNotFound BEFORE insert & deduction;
 *    - owned autoclaveId -> 201 and stored cleanly.
 * 3. clinicSetupProvisioner.ts:
 *    - userInvitations stores SHA-256 hash (hashInviteToken(rawToken)), never plaintext UUID.
 * 4. slotLeaseAndBookingService.ts + bookingHubRoutes.ts:
 *    - 50 bps = 0.5% (5000 коп. от 1_000_000 коп.), NOT 50% (500_000 коп.!);
 *    - 100 bps = 1.0%, 0 bps = 0, >10000 bps rejected (400) on PUT /api/integrations/booking-channels/:channelCode.
 * 5. GET /api/audit/logs (audit.ts) & GET /api/cash/operation-list (cashboxPaymentRoutes.ts):
 *    - rollover "2026-02-30" -> 400 ValidationError;
 *    - valid "2026-02-28" -> 200.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	appointments,
	cashBoxes,
	clinics,
	dentalLabPartners,
	inventoryTransactions,
	labOrders,
	organizations,
	patients,
	sterilizationLogs,
	sterilizerEquipments,
	userInvitations,
	users,
} from "../../db/schema.js";
import { provisionDoctorsAndShifts } from "../../ai/dentalTools/databaseModules/clinicSetupProvisioner.js";
import { hashInviteToken } from "../../routes/auth/invitationManagementRoutes.js";
import { registerAuditRoutes } from "../../routes/audit.js";
import { registerCashboxPaymentRoutes } from "../../routes/cashbox/cashboxPaymentRoutes.js";
import { registerLabRoutes } from "../../routes/lab/index.js";
import { insertLabOrderInDb } from "../../routes/lab/ordersCrudModules/labOrderInsertDb.js";
import { updateLabOrderInDb } from "../../routes/lab/ordersCrudModules/labOrderMutateDb.js";
import { registerSanpinSterilizationRoutes } from "../../routes/sanpin/sterilizationRoutes.js";
import { registerBookingHubRoutes } from "../../routes/v3b4/bookingHubRoutes.js";
import { computeAttributedCommissionKopecks } from "../../services/bookingHub/slotLeaseAndBookingService.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch580CrossDomain-${randomUUID()}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const CLINIC_B = fixtureUuid(NS, 4);
const OWNER_A = fixtureUuid(NS, 10);
const OWNER_B = fixtureUuid(NS, 11);
const CHAIR_A = fixtureUuid(NS, 12);
const INACTIVE_DOC_A = fixtureUuid(NS, 13);
const PATIENT_A1 = fixtureUuid(NS, 20);
const PATIENT_A2 = fixtureUuid(NS, 21);
const APPT_A1 = fixtureUuid(NS, 30);
const APPT_A2 = fixtureUuid(NS, 31);
const LAB_A = fixtureUuid(NS, 40);
const AUTOCLAVE_A = fixtureUuid(NS, 50);
const AUTOCLAVE_B = fixtureUuid(NS, 51);
const CASHBOX_A = fixtureUuid(NS, 60);

describe("Batch580: Cross-Domain Hardening Suite (6G PG18)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let ownerAToken = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET =
			process.env.AUTH_TOKEN_SECRET || "batch580-test-secret-minimum-32-chars!!";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Batch580 A",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал Batch580 A",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_A,
					organizationId: ORG_A,
					fullName: "Владелец Batch580 A",
					role: "owner",
					isActive: true,
				},
				{
					id: INACTIVE_DOC_A,
					organizationId: ORG_A,
					fullName: "Архивный Врач Batch580 A",
					role: "doctor",
					isActive: false,
				},
			]);
			await tx.insert(patients).values([
				{ id: PATIENT_A1, organizationId: ORG_A, fullName: "Пациент Первый 580", phone: "+79005800001", status: "active" },
				{ id: PATIENT_A2, organizationId: ORG_A, fullName: "Пациент Второй 580", phone: "+79005800002", status: "active" },
			]);
			await tx.insert(appointments).values([
				{
					id: APPT_A1,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					doctorUserId: OWNER_A,
					startsAt: new Date("2026-10-12T09:00:00.000Z"),
					endsAt: new Date("2026-10-12T10:00:00.000Z"),
					status: "planned",
				},
				{
					id: APPT_A2,
					organizationId: ORG_A,
					patientId: PATIENT_A2,
					doctorUserId: OWNER_A,
					startsAt: new Date("2026-10-12T11:00:00.000Z"),
					endsAt: new Date("2026-10-12T12:00:00.000Z"),
					status: "planned",
				},
			]);
			await tx.insert(dentalLabPartners).values({
				id: LAB_A,
				organizationId: ORG_A,
				name: "Лаборатория Своя 580",
			});
			await tx.insert(sterilizerEquipments).values({
				id: AUTOCLAVE_A,
				organizationId: ORG_A,
				name: "Автоклав Свой 580",
				brandModel: "Паровой класс B",
				serialNumber: "SN-580-OWN",
			});
			await tx.insert(cashBoxes).values({
				id: CASHBOX_A,
				organizationId: ORG_A,
				name: "Основная касса 580",
				type: "main",
				isMain: true,
				isCashless: false,
				balanceKopecks: 0n,
			});

			ownerAToken = (
				await issueStaffSession({
					organizationId: ORG_A,
					user: { id: OWNER_A, fullName: "Владелец Batch580 A", role: "owner" },
					tx,
				})
			).staffToken;
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Batch580 B",
				clinicMode: "solo_doctor",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B,
				organizationId: ORG_B,
				name: "Филиал Batch580 B",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_B,
				organizationId: ORG_B,
				fullName: "Владелец Batch580 B",
				role: "owner",
				isActive: true,
			});
			await tx.insert(sterilizerEquipments).values({
				id: AUTOCLAVE_B,
				organizationId: ORG_B,
				name: "Автоклав Чужой 580",
				brandModel: "Паровой класс B",
				serialNumber: "SN-580-ALIEN",
			});
		});

		app = await createIdempotentTenantTestApp();
		await registerLabRoutes(app);
		registerSanpinSterilizationRoutes(app);
		await registerBookingHubRoutes(app);
		await registerAuditRoutes(app);
		await registerCashboxPaymentRoutes(app);
		await app.ready();

		assert.ok(authTokenSecret().length > 0);
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. PUT /api/lab/orders/:id enforces patientId on fittingAppointmentId, strict dueDate, strict kopecks, honest patient_fault, and allowlist on locked_installed", async () => {
		const created = await withFixtureTenant(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A1,
				doctorId: OWNER_A,
				laboratoryId: LAB_A,
				appointmentId: APPT_A1,
				orderNumber: "ЛАБ-580-PUT",
				material: "ZrO2",
				dueDate: "2026-11-15",
				priceKopecks: 2_500_000,
				labCostKopecks: 800_000,
			}),
		);
		assert.equal(created.kind, "ok");

		const labHdrs = () => ({
			[STAFF_TOKEN_HEADER]: ownerAToken,
			"idempotency-key": generateUuidV7(),
		});

		// Cross-patient fittingAppointmentId -> 404 AppointmentNotFound
		const crossPatientRes = await app.inject({
			method: "PUT",
			url: `/api/lab/orders/${created.order.id}`,
			headers: labHdrs(),
			payload: { fittingAppointmentId: APPT_A2 },
		});
		assert.equal(crossPatientRes.statusCode, 404, crossPatientRes.body);
		assert.equal(crossPatientRes.json<{ error: string }>().error, "AppointmentNotFound");

		// Same-patient fittingAppointmentId -> 200
		const ownPatientRes = await app.inject({
			method: "PUT",
			url: `/api/lab/orders/${created.order.id}`,
			headers: labHdrs(),
			payload: { fittingAppointmentId: APPT_A1 },
		});
		assert.equal(ownPatientRes.statusCode, 200, ownPatientRes.body);

		// Rollover / invalid dueDate -> 400 and preserves existing dueDate
		for (const badDate of ["2026-02-30", "not-a-date"]) {
			const res = await app.inject({
				method: "PUT",
				url: `/api/lab/orders/${created.order.id}`,
				headers: labHdrs(),
				payload: { dueDate: badDate },
			});
			assert.equal(res.statusCode, 400, `Expected 400 for ${badDate}: ${res.body}`);
		}
		const [afterBadDue] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ dueDate: labOrders.dueDate }).from(labOrders).where(eq(labOrders.id, created.order.id)),
		);
		assert.equal(afterBadDue?.dueDate?.toISOString(), "2026-11-15T00:00:00.000Z");

		// Invalid kopecks -> 400 (no Math.round(Number(...)) coercion or NaN 500)
		for (const badPayload of [
			{ priceKopecks: "oops" },
			{ priceKopecks: 12.5 },
			{ labCostKopecks: -100 },
			{ labCostKopecks: "12.5" },
		]) {
			const res = await app.inject({
				method: "PUT",
				url: `/api/lab/orders/${created.order.id}`,
				headers: labHdrs(),
				payload: badPayload,
			});
			assert.equal(res.statusCode, 400, `Expected 400 for ${JSON.stringify(badPayload)}: ${res.body}`);
		}

		// Inactive doctorId -> 404 DoctorNotFound
		const inactiveDocRes = await app.inject({
			method: "PUT",
			url: `/api/lab/orders/${created.order.id}`,
			headers: labHdrs(),
			payload: { doctorId: INACTIVE_DOC_A },
		});
		assert.equal(inactiveDocRes.statusCode, 404, inactiveDocRes.body);
		assert.equal(inactiveDocRes.json<{ error: string }>().error, "DoctorNotFound");

		// patient_fault warranty -> isWarranty: false, price preserved, honest header
		const pfRes = await app.inject({
			method: "PUT",
			url: `/api/lab/orders/${created.order.id}`,
			headers: labHdrs(),
			payload: {
				isWarranty: true,
				warrantyLiabilityType: "patient_fault",
				remakeReason: "Падение протеза дома",
			},
		});
		assert.equal(pfRes.statusCode, 200, pfRes.body);
		const pfData = pfRes.json<{ data: { isWarranty: boolean; priceKopecks: number; clinicalNotes: string | null } }>().data;
		assert.equal(pfData.isWarranty, false);
		assert.equal(pfData.priceKopecks, 2_500_000);
		assert.ok(pfData.clinicalNotes?.includes("[Повторное изготовление по вине пациента]"));
		assert.equal(pfData.clinicalNotes?.includes("[Гарантийная рекламация]"), false);

		// Lock order as installed/completed via valid FSM transition (draft -> in_progress -> completed)
		const stepInProgress = await withFixtureTenant(ORG_A, (tx) =>
			updateLabOrderInDb(tx, ORG_A, created.order.id, { status: "in_progress" }),
		);
		assert.equal(stepInProgress.kind, "ok");
		const lockOrder = await withFixtureTenant(ORG_A, (tx) =>
			updateLabOrderInDb(tx, ORG_A, created.order.id, { status: "completed" }),
		);
		assert.equal(lockOrder.kind, "ok");

		// Allowlisted note update on locked_installed succeeds
		const allowedNoteRes = await app.inject({
			method: "PUT",
			url: `/api/lab/orders/${created.order.id}`,
			headers: labHdrs(),
			payload: { clinicalNotes: "Контроль прикуса — норма" },
		});
		assert.equal(allowedNoteRes.statusCode, 200, allowedNoteRes.body);

		// Any non-allowlisted field mixed with clinicalNotes returns 409 locked_installed
		for (const bypassPayload of [
			{ clinicalNotes: "Обход цены", labCostKopecks: 0 },
			{ clinicalNotes: "Обход лаборатории", laboratoryId: LAB_A },
			{ clinicalNotes: "Обход визита примерки", fittingAppointmentId: APPT_A1 },
			{ clinicalNotes: "Обход виновного", warrantyLiabilityType: "lab_defect" },
			{ clinicalNotes: "Обход срока", dueDate: "2026-12-01" },
		]) {
			const res = await app.inject({
				method: "PUT",
				url: `/api/lab/orders/${created.order.id}`,
				headers: labHdrs(),
				payload: bypassPayload,
			});
			assert.equal(res.statusCode, 409, `Expected 409 for ${JSON.stringify(bypassPayload)}: ${res.body}`);
			assert.equal(res.json<{ error: string }>().error, "locked_installed");
		}
	});

	it("2. POST /api/sanpin/sterilization rejects foreign/nonexistent autoclaveId with 404 BEFORE insert & stock deduction", async () => {
		const beforeLogs = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ id: sterilizationLogs.id }).from(sterilizationLogs).where(eq(sterilizationLogs.organizationId, ORG_A)),
		);
		const beforeTx = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ id: inventoryTransactions.id }).from(inventoryTransactions).where(eq(inventoryTransactions.organizationId, ORG_A)),
		);

		for (const badAutoclaveId of [AUTOCLAVE_B, "SN-580-ALIEN", randomUUID()]) {
			const res = await app.inject({
				method: "POST",
				url: "/api/sanpin/sterilization",
				headers: { [STAFF_TOKEN_HEADER]: ownerAToken, "idempotency-key": generateUuidV7() },
				payload: {
					autoclaveId: badAutoclaveId,
					deviceName: "Автоклав B",
					cycleNumber: 901,
					itemsDescription: "Лотки",
					packagingType: "kraft_heat_sealed",
					temperatureCelsius: 134,
					pressureBar: 2.15,
					durationMin: 5,
					indicatorType: "class5_integrating",
					passedIndicator: true,
				},
			});
			assert.equal(res.statusCode, 404, `Expected 404 for ${badAutoclaveId}: ${res.body}`);
			assert.equal(res.json<{ error: string }>().error, "AutoclaveNotFound");
		}

		const afterRejectLogs = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ id: sterilizationLogs.id }).from(sterilizationLogs).where(eq(sterilizationLogs.organizationId, ORG_A)),
		);
		const afterRejectTx = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ id: inventoryTransactions.id }).from(inventoryTransactions).where(eq(inventoryTransactions.organizationId, ORG_A)),
		);
		assert.equal(afterRejectLogs.length, beforeLogs.length);
		assert.equal(afterRejectTx.length, beforeTx.length);

		// Packaging types outside Zod/CHECK fail closed with 400 (no silent PG18 23514 / no row inserted)
		for (const badPkg of ["bix_no_filter", "unwrapped_open_tray"]) {
			const res = await app.inject({
				method: "POST",
				url: "/api/sanpin/sterilization",
				headers: { [STAFF_TOKEN_HEADER]: ownerAToken, "idempotency-key": generateUuidV7() },
				payload: {
					autoclaveId: AUTOCLAVE_A,
					deviceName: "Автоклав Свой 580",
					cycleNumber: 902,
					itemsDescription: "Лотки",
					packagingType: badPkg,
					temperatureCelsius: 134,
					pressureBar: 2.15,
					durationMin: 5,
					indicatorType: "class5_integrating",
					passedIndicator: true,
				},
			});
			assert.equal(res.statusCode, 400, `Expected 400 for packagingType=${badPkg}: ${res.body}`);
		}

		// Owned autoclave with CHECK-valid packagingType succeeds in PG18
		const okRes = await app.inject({
			method: "POST",
			url: "/api/sanpin/sterilization",
			headers: { [STAFF_TOKEN_HEADER]: ownerAToken, "idempotency-key": generateUuidV7() },
			payload: {
				autoclaveId: AUTOCLAVE_A,
				deviceName: "Автоклав Свой 580",
				cycleNumber: 1,
				itemsDescription: "Терапевтический набор",
				packagingType: "kraft_heat_sealed",
				temperatureCelsius: 134,
				pressureBar: 2.15,
				durationMin: 5,
				indicatorType: "class5_integrating",
				passedIndicator: true,
			},
		});
		assert.equal(okRes.statusCode, 201, okRes.body);
		const createdLog = okRes.json<{ id: string; autoclaveId: string | null; packagingType: string | null }>();
		assert.equal(createdLog.autoclaveId, AUTOCLAVE_A);
		assert.equal(createdLog.packagingType, "kraft_heat_sealed");
		const [persistedLog] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ id: sterilizationLogs.id, autoclaveId: sterilizationLogs.autoclaveId, packagingType: sterilizationLogs.packagingType })
				.from(sterilizationLogs)
				.where(and(eq(sterilizationLogs.organizationId, ORG_A), eq(sterilizationLogs.id, createdLog.id))),
		);
		assert.equal(persistedLog?.autoclaveId, AUTOCLAVE_A);
		assert.equal(persistedLog?.packagingType, "kraft_heat_sealed");
	});

	it("3. clinicSetupProvisioner hashes inviteToken with SHA-256 in user_invitations (never plaintext UUID)", async () => {
		const docEmail = `doc.b580.${randomUUID().slice(0, 8)}@dente-test.local`;
		const { createdDoctors } = await withFixtureTenant(ORG_A, (tx) =>
			provisionDoctorsAndShifts(
				tx,
				ORG_A,
				[{ fullName: "Доктор Инвайт 580", specialty: "Терапевт", email: docEmail }],
				{ startHour: 9, endHour: 18, workDays: [1, 2, 3, 4, 5], timezone: "Europe/Moscow" },
				[{ id: CHAIR_A, name: "Кабинет 1" }],
			),
		);
		assert.equal(createdDoctors.length, 1);
		const rawToken = createdDoctors[0]?.inviteToken;
		assert.ok(rawToken && rawToken.length > 20, "Raw invite token returned to caller");

		const [stored] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ inviteToken: userInvitations.inviteToken })
				.from(userInvitations)
				.where(and(eq(userInvitations.organizationId, ORG_A), eq(userInvitations.email, docEmail))),
		);
		assert.ok(stored, "Invitation row must exist");
		assert.notEqual(stored.inviteToken, rawToken, "Plaintext inviteToken MUST NOT be stored in DB");
		assert.equal(stored.inviteToken, hashInviteToken(rawToken));
		assert.match(stored.inviteToken, /^[a-f0-9]{64}$/);
	});

	it("4. slotLeaseAndBookingService computes percent_first_visit strictly in basis points (50 bps = 0.5%, never 50%)", async () => {
		const basePayload = {
			externalClinicId: "clinic-580",
			externalBookingId: "bk-580-1",
			action: "create" as const,
			doctorUserId: OWNER_A,
			startsAt: "2027-06-10T10:00:00.000Z",
			endsAt: "2027-06-10T10:30:00.000Z",
			patient: { fullName: "Пациент Комиссия", phone: "+79005800099" },
			serviceTotalKopecks: 1_000_000,
		};

		// 50 bps = 0.5% of 1_000_000 kop = 5_000 kop (NOT 500_000!)
		assert.equal(computeAttributedCommissionKopecks("percent_first_visit", 50, basePayload), 5_000);
		assert.equal(computeAttributedCommissionKopecks("percent_first_visit", 100, basePayload), 10_000);
		assert.equal(computeAttributedCommissionKopecks("percent_first_visit", 1500, basePayload), 150_000);
		// Non-round amounts prevent *100 / /100 masking on round hundreds
		const nonRoundPayload = { ...basePayload, serviceTotalKopecks: 12_345 };
		assert.equal(computeAttributedCommissionKopecks("percent_first_visit", 123, nonRoundPayload), 152);
		assert.equal(computeAttributedCommissionKopecks("percent_first_visit", 50, nonRoundPayload), 62);
		assert.equal(computeAttributedCommissionKopecks("percent_first_visit", 123, { ...basePayload, serviceTotalKopecks: 0 }), 0);
		const { serviceTotalKopecks: _omittedTotal, ...payloadWithoutTotal } = basePayload;
		assert.equal(computeAttributedCommissionKopecks("percent_first_visit", 123, payloadWithoutTotal), 0);
		assert.equal(computeAttributedCommissionKopecks("percent_first_visit", 0, basePayload), 0);
		assert.equal(computeAttributedCommissionKopecks("percent_first_visit", 10_000, basePayload), 1_000_000);
		// Clamps overflow to 100%
		assert.equal(computeAttributedCommissionKopecks("percent_first_visit", 25_000, basePayload), 1_000_000);
		// fixed_per_visit stays literal kopecks
		assert.equal(computeAttributedCommissionKopecks("fixed_per_visit", 45_000, basePayload), 45_000);

		// Route rejects > 10_000 bps for percent_first_visit
		const rejectRes = await app.inject({
			method: "PUT",
			url: "/api/integrations/booking-channels/prodoctorov_medflex",
			headers: { [STAFF_TOKEN_HEADER]: ownerAToken, "idempotency-key": generateUuidV7() },
			payload: {
				clinicId: CLINIC_A,
				externalClinicId: "ext-580-a",
				commissionModel: "percent_first_visit",
				commissionValue: 10_001,
				slotHorizonDays: 30,
				isEnabled: true,
			},
		});
		assert.equal(rejectRes.statusCode, 400, rejectRes.body);
	});

	it("5. audit.ts & cashboxPaymentRoutes.ts reject rollover Y-M-D dates like 2026-02-30 with 400 and accept 2026-02-28 with 200", async () => {
		for (const url of [
			"/api/audit/logs?startDate=2026-02-30",
			"/api/audit/logs?endDate=2026-02-30T23:59:59Z",
			"/api/cash/operation-list?dateFrom=2026-02-30",
			"/api/cash/operation-list?dateTo=2026-02-30T23:59:59Z",
		]) {
			const badRes = await app.inject({
				method: "GET",
				url,
				headers: { [STAFF_TOKEN_HEADER]: ownerAToken },
			});
			assert.equal(badRes.statusCode, 400, `Expected 400 for ${url}: ${badRes.body}`);
		}

		for (const url of [
			"/api/audit/logs?startDate=2026-02-28&endDate=2026-02-28T23:59:59Z",
			"/api/cash/operation-list?dateFrom=2026-02-28&dateTo=2026-02-28T23:59:59Z",
		]) {
			const okRes = await app.inject({
				method: "GET",
				url,
				headers: { [STAFF_TOKEN_HEADER]: ownerAToken },
			});
			assert.equal(okRes.statusCode, 200, `Expected 200 for ${url}: ${okRes.body}`);
		}
	});
});
