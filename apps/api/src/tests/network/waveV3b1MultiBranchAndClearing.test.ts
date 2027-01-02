import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { pool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	advanceDepositTaggings,
	appointments,
	branchStockTransferItems,
	branchStockTransfers,
	inventoryTransactions,
	cashBoxes,
	cashOperations,
	chairs,
	clinicServicePriceOverrides,
	clinics,
	crossOrgEmrConsents,
	doctorShiftRosters,
	interBranchClearingEntries,
	inventoryItems,
	organizations,
	patients,
	payments,
	serviceCatalogItems,
	stockBatches,
	users,
	warehouses,
} from "../../db/schema.js";
import { registerBootstrapRoutes } from "../../routes/bootstrapRoutes.js";
import { registerNetworkRoutes } from "../../routes/network/index.js";
import { registerMedicalSecrecyPayloadStripping } from "../../security/medicalSecrecyWarden.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "waveV3b1MultiBranchAndClearing";
const ORG_ID = fixtureUuid(NS, 1);
const ORG_SOLO_ID = fixtureUuid(NS, 2);

const CLINIC_A_ID = fixtureUuid(NS, 10);
const CLINIC_B_ID = fixtureUuid(NS, 11);
const CLINIC_C_ID = fixtureUuid(NS, 12);
const CLINIC_SOLO_ID = fixtureUuid(NS, 13);

const OWNER_ID = fixtureUuid(NS, 20);
const CALLCENTER_ID = fixtureUuid(NS, 21);
const DOCTOR_ID = fixtureUuid(NS, 22);
const ADMIN_ID = fixtureUuid(NS, 23);
const SOLO_OWNER_ID = fixtureUuid(NS, 24);

const SESSION_OWNER_ID = fixtureUuid(NS, 30);
const SESSION_CC_ID = fixtureUuid(NS, 31);
const SESSION_ADMIN_ID = fixtureUuid(NS, 32);
const SESSION_SOLO_ID = fixtureUuid(NS, 33);

const PATIENT_ID = fixtureUuid(NS, 40);
const SANDBOX_PATIENT_ID = fixtureUuid(NS, 53);
const SERVICE_ID = fixtureUuid(NS, 41);
const CHAIR_A_ID = fixtureUuid(NS, 42);
const CHAIR_B_ID = fixtureUuid(NS, 43);
const CHAIR_C_ID = fixtureUuid(NS, 44);
const CASHBOX_A_ID = fixtureUuid(NS, 45);
const CASH_OP_A_ID = fixtureUuid(NS, 46);
const WH_A_ID = fixtureUuid(NS, 47);
const WH_B_ID = fixtureUuid(NS, 48);
const INV_ITEM_ID = fixtureUuid(NS, 49);
const BATCH_EARLY_ID = fixtureUuid(NS, 50);
const BATCH_LATE_ID = fixtureUuid(NS, 51);
const TAGGING_A_ID = fixtureUuid(NS, 52);

function authHeaders(token: string, idempotencyKey?: string): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
	};
}

function getNextBusinessDayIso(daysAhead: number): string {
	const target = new Date(Date.now() + daysAhead * 86_400_000);
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: "Europe/Moscow",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(target);
}

describe("Wave V3-B1: Multi-Branch Network, 54-FZ Clearing, FEFO Transfers, Call-Center & FORCE RLS (PG18 6G)", () => {
	let app: FastifyInstance;
	let ownerToken: string;
	let callcenterToken: string;
	let adminToken: string;
	let soloOwnerToken: string;

	const slotDateIso = getNextBusinessDayIso(2);

	before(async () => {
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		app = await createIdempotentTenantTestApp();
		registerMedicalSecrecyPayloadStripping(app);
		await registerBootstrapRoutes(app);
		await registerNetworkRoutes(app);
		await app.ready();

		await purgeFixtureOrganizations([ORG_ID, ORG_SOLO_ID]);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "ООО Дента Сеть",
					inn: "7701123456",
					clinicMode: "network_clinic",
					clinicSchedule: {
						workdayStart: "09:00",
						workdayEnd: "21:00",
						workingDays: [1, 2, 3, 4, 5, 6],
					},
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						clinicSchedule: {
							workdayStart: "09:00",
							workdayEnd: "21:00",
							workingDays: [1, 2, 3, 4, 5, 6],
						},
					},
				});

			await tx
				.insert(clinics)
				.values([
					{
						id: CLINIC_A_ID,
						organizationId: ORG_ID,
						name: "Филиал Центр (Москва)",
						timezone: "Europe/Moscow",
						legalInn: "7701123456",
					},
					{
						id: CLINIC_B_ID,
						organizationId: ORG_ID,
						name: "Филиал Юг (Москва)",
						timezone: "Europe/Moscow",
						legalInn: "7701123456",
					},
					{
						id: CLINIC_C_ID,
						organizationId: ORG_ID,
						name: "Филиал Восток (Владивосток)",
						timezone: "Asia/Vladivostok",
						legalInn: "7702999888",
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values([
					{
						id: OWNER_ID,
						organizationId: ORG_ID,
						fullName: "Смирнов Алексей Сергеевич",
						role: "owner",
						email: `owner_${ORG_ID.slice(0, 8)}@dente.test`,
						isActive: true,
					},
					{
						id: CALLCENTER_ID,
						organizationId: ORG_ID,
						fullName: "Колл-Центр Оператор",
						role: "network_callcenter",
						email: `cc_${ORG_ID.slice(0, 8)}@dente.test`,
						allowedClinicIds: [CLINIC_A_ID, CLINIC_B_ID],
						isMedicalWorker: false,
						isActive: true,
					},
					{
						id: ADMIN_ID,
						organizationId: ORG_ID,
						fullName: "Администратор Ресепшена",
						role: "administrator",
						email: `adm_${ORG_ID.slice(0, 8)}@dente.test`,
						isMedicalWorker: false,
						isActive: true,
					},
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Доктор Ортопедов",
						role: "doctor",
						specialties: ["orthopedist"],
						allowedClinicIds: [CLINIC_A_ID, CLINIC_B_ID, CLINIC_C_ID],
						isMedicalWorker: true,
						isActive: true,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(chairs)
				.values([
					{
						id: CHAIR_A_ID,
						organizationId: ORG_ID,
						clinicId: CLINIC_A_ID,
						name: "Кресло А-1",
						specializations: "orthopedist,therapist",
						isActive: true,
					},
					{
						id: CHAIR_B_ID,
						organizationId: ORG_ID,
						clinicId: CLINIC_B_ID,
						name: "Кресло Б-1",
						specializations: "orthopedist",
						isActive: true,
					},
					{
						id: CHAIR_C_ID,
						organizationId: ORG_ID,
						clinicId: CLINIC_C_ID,
						name: "Кресло В-1",
						specializations: "orthopedist",
						isActive: true,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values([
					{
						id: PATIENT_ID,
						organizationId: ORG_ID,
						fullName: "Тестовый Пациент Клиринга",
						phone: "+79991112233",
						homeClinicId: CLINIC_A_ID,
						isTrainingSandbox: false,
					},
					{
						id: SANDBOX_PATIENT_ID,
						organizationId: ORG_ID,
						fullName: "Учебный Пациент Песочницы",
						phone: "+79991119999",
						homeClinicId: CLINIC_A_ID,
						isTrainingSandbox: true,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(serviceCatalogItems)
				.values({
					id: SERVICE_ID,
					organizationId: ORG_ID,
					code: "ORTH-01",
					title: "Коронка циркониевая",
					category: "prosthetics",
					specialty: "orthopedist",
					priceKopecks: 500000n,
					basePriceKopecks: 500000n,
					salaryPriceKopecks: 150000n,
					isActive: true,
				})
				.onConflictDoNothing();

			await tx
				.insert(cashBoxes)
				.values({
					id: CASHBOX_A_ID,
					organizationId: ORG_ID,
					name: "Основная касса Центр",
					type: "main",
					balanceKopecks: 5000000n,
					isMain: true,
				})
				.onConflictDoNothing();

			await tx
				.insert(cashOperations)
				.values({
					id: CASH_OP_A_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_A_ID,
					cashBoxId: CASHBOX_A_ID,
					operationType: "income",
					amountKopecks: 5000000n,
					balanceBeforeKopecks: 0n,
					balanceAfterKopecks: 5000000n,
					patientId: PATIENT_ID,
					reasonText: "Внесение аванса в филиале А",
				})
				.onConflictDoNothing();

			await tx
				.insert(advanceDepositTaggings)
				.values({
					id: TAGGING_A_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					patientName: "Тестовый Пациент Клиринга",
					depositAmountKopecks: 5000000n,
					taggedTargetType: "clinic",
					taggedTargetName: CLINIC_A_ID,
					allocationStatus: "pinned",
				})
				.onConflictDoNothing();

			await tx
				.insert(warehouses)
				.values([
					{
						id: WH_A_ID,
						organizationId: ORG_ID,
						clinicId: CLINIC_A_ID,
						name: "Склад Центр",
						status: "active",
						isDefault: true,
					},
					{
						id: WH_B_ID,
						organizationId: ORG_ID,
						clinicId: CLINIC_B_ID,
						name: "Склад Юг",
						status: "active",
						isDefault: true,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(inventoryItems)
				.values({
					id: INV_ITEM_ID,
					organizationId: ORG_ID,
					name: "Имплантат дентальный",
					category: "implant",
					unit: "шт",
					currentQty: "7.000",
					stockQuantity: "7.000",
					unitCostKopecks: 1200000n,
				})
				.onConflictDoNothing();

			await tx
				.insert(stockBatches)
				.values([
					{
						id: BATCH_EARLY_ID,
						organizationId: ORG_ID,
						warehouseId: WH_A_ID,
						inventoryItemId: INV_ITEM_ID,
						batchNumber: "LOT-EARLY",
						expirationDate: "2027-01-15",
						initialQty: "2.000",
						remainingQty: "2.000",
						purchasePricePerUnitKopecks: 1200000n,
						status: "active",
					},
					{
						id: BATCH_LATE_ID,
						organizationId: ORG_ID,
						warehouseId: WH_A_ID,
						inventoryItemId: INV_ITEM_ID,
						batchNumber: "LOT-LATE",
						expirationDate: "2028-06-01",
						initialQty: "5.000",
						remainingQty: "5.000",
						purchasePricePerUnitKopecks: 1350000n,
						status: "active",
					},
				])
				.onConflictDoNothing();

			// Смены врача в филиалах А, Б и В (короткое окно для быстрого расчёта)
			await tx
				.insert(doctorShiftRosters)
				.values([
					{
						id: `${NS}-roster-a`,
						organizationId: ORG_ID,
						clinicId: CLINIC_A_ID,
						doctorId: DOCTOR_ID,
						doctorName: "Доктор Ортопедов",
						chairId: CHAIR_A_ID,
						dateIso: slotDateIso,
						startTime: "10:00",
						endTime: "11:00",
						specialty: "orthopedist",
					},
					{
						id: `${NS}-roster-b`,
						organizationId: ORG_ID,
						clinicId: CLINIC_B_ID,
						doctorId: DOCTOR_ID,
						doctorName: "Доктор Ортопедов",
						chairId: CHAIR_B_ID,
						dateIso: slotDateIso,
						startTime: "14:00",
						endTime: "15:00",
						specialty: "orthopedist",
					},
					{
						id: `${NS}-roster-c`,
						organizationId: ORG_ID,
						clinicId: CLINIC_C_ID,
						doctorId: DOCTOR_ID,
						doctorName: "Доктор Ортопедов",
						chairId: CHAIR_C_ID,
						dateIso: slotDateIso,
						startTime: "10:00",
						endTime: "11:00",
						specialty: "orthopedist",
					},
				])
				.onConflictDoNothing();

			// Запись в филиале А на 10:00..10:30 (занимает слот 10:00, оставляя 10:30)
			// И отметка приёма с диагнозом для проверки P&L + secrecy warden
			const apptStartUtc = new Date("2026-12-01T08:00:00Z");
			const apptEndUtc = new Date("2026-12-01T09:00:00Z");
			const futureBusyStart = new Date(`${slotDateIso}T07:00:00Z`); // 10:00 MSK
			const futureBusyEnd = new Date(`${slotDateIso}T07:30:00Z`); // 10:30 MSK

			await tx
				.insert(appointments)
				.values([
					{
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						doctorUserId: DOCTOR_ID,
						chairId: CHAIR_A_ID,
						status: "completed",
						startsAt: apptStartUtc,
						endsAt: apptEndUtc,
						diagnosisMkb10: "K02.1",
						isTrainingSandbox: false,
					},
					{
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						doctorUserId: DOCTOR_ID,
						chairId: CHAIR_A_ID,
						status: "planned",
						startsAt: futureBusyStart,
						endsAt: futureBusyEnd,
						diagnosisMkb10: "K04.0",
						isTrainingSandbox: false,
					},
				])
				.onConflictDoNothing();

			// Платежи: реальные по А и Б, песочница по А (должна быть исключена!), и поздний по В (в Москве 2026-12-01 18:00, во Владивостоке 2026-12-02 01:00!)
			await tx
				.insert(payments)
				.values([
					{
						organizationId: ORG_ID,
						clinicId: CLINIC_A_ID,
						patientId: PATIENT_ID,
						amountKopecks: 1500000n,
						method: "card",
						status: "paid",
						paidAt: new Date("2026-12-01T09:00:00Z"),
					},
					{
						organizationId: ORG_ID,
						clinicId: CLINIC_A_ID,
						patientId: SANDBOX_PATIENT_ID,
						amountKopecks: 99000000n,
						method: "cash",
						status: "paid",
						paidAt: new Date("2026-12-01T10:00:00Z"),
					},
					{
						organizationId: ORG_ID,
						clinicId: CLINIC_B_ID,
						patientId: PATIENT_ID,
						amountKopecks: 2500000n,
						method: "card",
						status: "paid",
						paidAt: new Date("2026-12-01T11:00:00Z"),
					},
					{
						organizationId: ORG_ID,
						clinicId: CLINIC_C_ID,
						patientId: PATIENT_ID,
						amountKopecks: 1000000n,
						method: "card",
						status: "paid",
						paidAt: new Date("2026-12-01T15:00:00Z"), // 2026-12-02 01:00 Asia/Vladivostok
					},
				])
				.onConflictDoNothing();
		});

		await withTenantWriteCtx(ORG_SOLO_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_SOLO_ID,
					name: "ИП Соло Доктор",
					inn: "770300011122",
					clinicMode: "solo_doctor",
				})
				.onConflictDoNothing();

			await tx
				.insert(clinics)
				.values({
					id: CLINIC_SOLO_ID,
					organizationId: ORG_SOLO_ID,
					name: "Кабинет 1 кресло",
					timezone: "Europe/Moscow",
					legalInn: "770300011122",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values({
					id: SOLO_OWNER_ID,
					organizationId: ORG_SOLO_ID,
					fullName: "Соло Врач ИП",
					role: "owner",
					email: `solo_${ORG_SOLO_ID.slice(0, 8)}@dente.test`,
					isActive: true,
				})
				.onConflictDoNothing();
		});

		ownerToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				sessionId: SESSION_OWNER_ID,
				user: { id: OWNER_ID, fullName: "Смирнов Алексей Сергеевич", role: "owner" },
			})
		).staffToken;
		callcenterToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				sessionId: SESSION_CC_ID,
				user: { id: CALLCENTER_ID, fullName: "Колл-Центр Оператор", role: "network_callcenter" },
			})
		).staffToken;
		adminToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				sessionId: SESSION_ADMIN_ID,
				user: { id: ADMIN_ID, fullName: "Администратор Ресепшена", role: "administrator" },
			})
		).staffToken;
		soloOwnerToken = (
			await issueStaffSession({
				organizationId: ORG_SOLO_ID,
				sessionId: SESSION_SOLO_ID,
				user: { id: SOLO_OWNER_ID, fullName: "Соло Врач ИП", role: "owner" },
			})
		).staffToken;
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_ID, ORG_SOLO_ID]);
		await pool.end();
	});

	test("1. Mandate 8n: /api/bootstrap sets hasMultiBranchNetwork = false for solo clinic and true for multi-branch", async () => {
		const soloRes = await app.inject({
			method: "GET",
			url: "/api/bootstrap",
			headers: authHeaders(soloOwnerToken),
		});
		assert.equal(soloRes.statusCode, 200);
		const soloBody = soloRes.json();
		assert.equal(soloBody.capabilities.hasMultiBranchNetwork, false);
		assert.equal(soloBody.capabilities.multiBranch, false);

		const netRes = await app.inject({
			method: "GET",
			url: "/api/bootstrap",
			headers: authHeaders(ownerToken),
		});
		assert.equal(netRes.statusCode, 200);
		const netBody = netRes.json();
		assert.equal(netBody.capabilities.hasMultiBranchNetwork, true);
		assert.equal(netBody.capabilities.multiBranch, true);
	});

	test("2. Branch pricelist overrides compute COALESCE(override, base) in kopecks with Idempotency-Key", async () => {
		const idemKey = crypto.randomUUID();
		const putRes = await app.inject({
			method: "PUT",
			url: `/api/network/pricelist/overrides/${CLINIC_B_ID}`,
			headers: authHeaders(ownerToken, idemKey),
			payload: {
				items: [
					{
						serviceId: SERVICE_ID,
						priceKopecks: 650000,
						isActive: true,
					},
				],
			},
		});
		assert.equal(putRes.statusCode, 200);
		const putBody = putRes.json();
		assert.equal(putBody.upsertedCount, 1);

		const replayRes = await app.inject({
			method: "PUT",
			url: `/api/network/pricelist/overrides/${CLINIC_B_ID}`,
			headers: authHeaders(ownerToken, idemKey),
			payload: {
				items: [
					{
						serviceId: SERVICE_ID,
						priceKopecks: 650000,
						isActive: true,
					},
				],
			},
		});
		assert.equal(replayRes.statusCode, 200);
		assert.equal(replayRes.headers["idempotency-replayed"], "true");

		const getARes = await app.inject({
			method: "GET",
			url: `/api/network/pricelist/overrides/${CLINIC_A_ID}`,
			headers: authHeaders(ownerToken),
		});
		assert.equal(getARes.statusCode, 200);
		const rowA = getARes.json().items.find(
			(i: { serviceId: string }) => i.serviceId === SERVICE_ID,
		);
		assert.equal(rowA.hasOverride, false);
		assert.equal(rowA.effectivePriceKopecks, 500000);
		assert.equal(rowA.effectiveSalaryPriceKopecks, 150000);

		const getBRes = await app.inject({
			method: "GET",
			url: `/api/network/pricelist/overrides/${CLINIC_B_ID}`,
			headers: authHeaders(ownerToken),
		});
		assert.equal(getBRes.statusCode, 200);
		const rowB = getBRes.json().items.find(
			(i: { serviceId: string }) => i.serviceId === SERVICE_ID,
		);
		assert.equal(rowB.hasOverride, true);
		assert.equal(rowB.effectivePriceKopecks, 650000);
		assert.equal(rowB.effectiveSalaryPriceKopecks, 150000);
	});

	test("3. 54-FZ Advance Clearing: rejects 422 on mismatched INNs and transfers cleanly within same INN without touching append-only cash_operations", async () => {
		// Mismatched INN: Clinic A (7701123456) -> Clinic C (7702999888) MUST reject 422
		const badRes = await app.inject({
			method: "POST",
			url: "/api/network/clearing/advance-transfer",
			headers: authHeaders(ownerToken, crypto.randomUUID()),
			payload: {
				fromClinicId: CLINIC_A_ID,
				toClinicId: CLINIC_C_ID,
				patientId: PATIENT_ID,
				amountKopecks: 1000000,
			},
		});
		assert.equal(badRes.statusCode, 422);
		assert.equal(badRes.json().error, "InnMismatchAdvanceTransfer");

		// Same INN: Clinic A (7701123456) -> Clinic B (7701123456) for 30,000.00 RUB (3,000,000 kopecks)
		const transferIdem = crypto.randomUUID();
		const okRes = await app.inject({
			method: "POST",
			url: "/api/network/clearing/advance-transfer",
			headers: authHeaders(ownerToken, transferIdem),
			payload: {
				fromClinicId: CLINIC_A_ID,
				toClinicId: CLINIC_B_ID,
				patientId: PATIENT_ID,
				amountKopecks: 3000000,
				notes: "Перенос аванса на ортопедию в филиал Юг",
			},
		});
		assert.equal(okRes.statusCode, 200);
		const okBody = okRes.json();
		assert.equal(okBody.entry.amountKopecks, 3000000);
		assert.equal(okBody.entry.sourceLegalInn, "7701123456");
		assert.equal(okBody.entry.targetLegalInn, "7701123456");
		assert.equal(okBody.remainingSourceBalanceKopecks, 2000000);

		// Verify append-only cash_operations remained intact and source tagging decremented
		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [cashOp] = await tx
				.select()
				.from(cashOperations)
				.where(eq(cashOperations.id, CASH_OP_A_ID));
			assert.equal(cashOp?.amountKopecks, 5000000n);

			const [sourceTagging] = await tx
				.select()
				.from(advanceDepositTaggings)
				.where(eq(advanceDepositTaggings.id, TAGGING_A_ID));
			assert.equal(sourceTagging?.depositAmountKopecks, 2000000n);

			const [targetTagging] = await tx
				.select()
				.from(advanceDepositTaggings)
				.where(eq(advanceDepositTaggings.id, okBody.targetTaggingId));
			assert.equal(targetTagging?.depositAmountKopecks, 3000000n);
			assert.equal(targetTagging?.taggedTargetName, CLINIC_B_ID);
		});

		// Exceeding remaining 20,000.00 RUB must fail with 409 InsufficientAdvanceBalance
		const overRes = await app.inject({
			method: "POST",
			url: "/api/network/clearing/advance-transfer",
			headers: authHeaders(ownerToken, crypto.randomUUID()),
			payload: {
				fromClinicId: CLINIC_A_ID,
				toClinicId: CLINIC_B_ID,
				patientId: PATIENT_ID,
				amountKopecks: 2500000,
			},
		});
		assert.equal(overRes.statusCode, 409);
		assert.equal(overRes.json().error, "InsufficientAdvanceBalance");
	});

	test("4. 2-Phase FEFO Stock Transfer preserves lot/expiry/unitCost and flags discrepancy on short receipt", async () => {
		const createRes = await app.inject({
			method: "POST",
			url: "/api/network/stock-transfers",
			headers: authHeaders(ownerToken, crypto.randomUUID()),
			payload: {
				fromClinicId: CLINIC_A_ID,
				toClinicId: CLINIC_B_ID,
				fromWarehouseId: WH_A_ID,
				toWarehouseId: WH_B_ID,
				items: [
					{
						inventoryItemId: INV_ITEM_ID,
						qtyDispatched: 3,
					},
				],
			},
		});
		assert.equal(createRes.statusCode, 201);
		const draft = createRes.json();
		assert.equal(draft.status, "draft");

		const dispatchRes = await app.inject({
			method: "POST",
			url: `/api/network/stock-transfers/${draft.id}/dispatch`,
			headers: authHeaders(ownerToken, crypto.randomUUID()),
			payload: { notes: "Отгрузка курьером по сети" },
		});
		assert.equal(dispatchRes.statusCode, 200);
		const inTransit = dispatchRes.json();
		assert.equal(inTransit.status, "in_transit");
		assert.equal(inTransit.items.length, 2);

		const earlyLine = inTransit.items.find(
			(i: { lotNumber: string | null }) => i.lotNumber === "LOT-EARLY",
		);
		const lateLine = inTransit.items.find(
			(i: { lotNumber: string | null }) => i.lotNumber === "LOT-LATE",
		);
		assert.ok(earlyLine);
		assert.ok(lateLine);
		assert.equal(Number(earlyLine.qtyDispatched), 2);
		assert.equal(earlyLine.unitCostKopecks, 1200000);
		assert.equal(Number(lateLine.qtyDispatched), 1);
		assert.equal(lateLine.unitCostKopecks, 1350000);

		// Receive LOT-EARLY completely (2) and LOT-LATE short (0) -> discrepancy!
		const receiveRes = await app.inject({
			method: "POST",
			url: `/api/network/stock-transfers/${draft.id}/receive`,
			headers: authHeaders(ownerToken, crypto.randomUUID()),
			payload: {
				items: [
					{ itemId: earlyLine.id, qtyReceived: 2 },
					{
						itemId: lateLine.id,
						qtyReceived: 0,
						discrepancyReason: "Коробка повреждена в пути",
					},
				],
				createClearingCharge: true,
			},
		});
		assert.equal(receiveRes.statusCode, 200);
		const received = receiveRes.json();
		assert.equal(received.status, "discrepancy");

		const receivedEarly = received.items.find(
			(i: { id: string }) => i.id === earlyLine.id,
		);
		assert.ok(receivedEarly.targetBatchId);

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [targetBatch] = await tx
				.select()
				.from(stockBatches)
				.where(eq(stockBatches.id, receivedEarly.targetBatchId));
			assert.equal(targetBatch?.warehouseId, WH_B_ID);
			assert.equal(targetBatch?.batchNumber, "LOT-EARLY");
			assert.equal(targetBatch?.expirationDate, "2027-01-15");
			assert.equal(targetBatch?.purchasePricePerUnitKopecks, 1200000n);
			assert.equal(Number(targetBatch?.remainingQty), 2);

			// Списание недостачи: дельта 1 по LOT-LATE (0 из 1) должна быть
			// зафиксирована проводкой transfer_shortage с ссылкой на трансфер
			// и reason — а не «испариться» без документа.
			const shortageTxRows = await tx
				.select()
				.from(inventoryTransactions)
				.where(
					and(
						eq(inventoryTransactions.organizationId, ORG_ID),
						eq(inventoryTransactions.transactionType, "transfer_shortage"),
					),
				);
			assert.equal(shortageTxRows.length, 1);
			const shortageTx = shortageTxRows[0];
			assert.ok(shortageTx, "ожидалась проводка недостачи transfer_shortage");
			assert.equal(shortageTx.inventoryItemId, INV_ITEM_ID);
			assert.equal(shortageTx.batchId, BATCH_LATE_ID);
			assert.equal(Number(shortageTx.qty), 1);
			assert.equal(Number(shortageTx.quantityChanged), -1);
			assert.equal(shortageTx.warehouseId, WH_A_ID);
			const shortageMeta = shortageTx.metadata as {
				transferId: string;
				transferItemId: string;
				discrepancyReason: string | null;
			};
			assert.equal(shortageMeta.transferId, draft.id);
			assert.equal(shortageMeta.transferItemId, lateLine.id);
			assert.equal(shortageMeta.discrepancyReason, "Коробка повреждена в пути");

			// Полная приёмка (LOT-EARLY: 2 из 2) НЕ должна порождать
			// лишних shortage-проводок: одна — только по LOT-LATE.
			const shortageForEarly = shortageTxRows.filter(
				(t) => t.metadata !== null && (t.metadata as { transferItemId?: string }).transferItemId === earlyLine.id,
			);
			assert.equal(shortageForEarly.length, 0);

			const [sourceEarly] = await tx
				.select()
				.from(stockBatches)
				.where(eq(stockBatches.id, BATCH_EARLY_ID));
			assert.equal(sourceEarly?.status, "depleted");
			assert.equal(Number(sourceEarly?.remainingQty), 0);
		});

		// Second receive attempt with fresh Idempotency-Key MUST fail 409 InvalidTransferState
		const doubleReceive = await app.inject({
			method: "POST",
			url: `/api/network/stock-transfers/${draft.id}/receive`,
			headers: authHeaders(ownerToken, crypto.randomUUID()),
			payload: {
				items: [{ itemId: earlyLine.id, qtyReceived: 1 }],
			},
		});
		assert.equal(doubleReceive.statusCode, 409);
		assert.equal(doubleReceive.json().error, "InvalidTransferState");
	});

	test("5. Unified Call-Center role sees allowed branches' free slots with zero medical secrecy / PII leakage and is blocked from P&L", async () => {
		const slotsRes = await app.inject({
			method: "GET",
			url: `/api/network/schedule/available-slots?specialty=orthopedist&from=${slotDateIso}&to=${slotDateIso}&durationMinutes=30`,
			headers: authHeaders(callcenterToken),
		});
		assert.equal(slotsRes.statusCode, 200);
		const body = slotsRes.json();
		assert.deepEqual(
			new Set(body.checkedClinicIds),
			new Set([CLINIC_A_ID, CLINIC_B_ID]),
		);

		const clinicIdsInSlots = new Set(
			body.slots.map((s: { clinicId: string }) => s.clinicId),
		);
		assert.equal(clinicIdsInSlots.has(CLINIC_C_ID), false);
		assert.equal(clinicIdsInSlots.has(CLINIC_A_ID), true);
		assert.equal(clinicIdsInSlots.has(CLINIC_B_ID), true);

		// Busy 10:00..10:30 in Clinic A must NOT appear; 10:30..11:00 MUST appear
		const clinicATimes = body.slots
			.filter((s: { clinicId: string }) => s.clinicId === CLINIC_A_ID)
			.map((s: { localTime: string }) => s.localTime);
		assert.equal(clinicATimes.includes("10:00"), false);
		assert.equal(clinicATimes.includes("10:30"), true);

		// Medical Secrecy verification: zero clinical diagnosis or patient PII keys
		for (const slot of body.slots) {
			assert.equal("patientId" in slot, false);
			assert.equal("patientName" in slot, false);
			assert.equal("diagnosisMkb10" in slot, false);
		}

		// Callcenter & admin MUST NOT access consolidated P&L (403)
		const ccPnl = await app.inject({
			method: "GET",
			url: "/api/network/branches/pnl-consolidated?from=2026-12-01&to=2026-12-01",
			headers: authHeaders(callcenterToken),
		});
		assert.equal(ccPnl.statusCode, 403);

		const admPnl = await app.inject({
			method: "GET",
			url: "/api/network/branches/pnl-consolidated?from=2026-12-01&to=2026-12-01",
			headers: authHeaders(adminToken),
		});
		assert.equal(admPnl.statusCode, 403);

		const doctorToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				sessionId: fixtureUuid(NS, 34),
				user: { id: DOCTOR_ID, fullName: "Доктор Ортопедов", role: "doctor" },
			})
		).staffToken;
		const docPnl = await app.inject({
			method: "GET",
			url: "/api/network/branches/pnl-consolidated?from=2026-12-01&to=2026-12-01",
			headers: authHeaders(doctorToken),
		});
		assert.equal(docPnl.statusCode, 403);

		// Cross-clinic BOLA probe: passing foreign clinicId (CLINIC_SOLO_ID from ORG_SOLO_ID) -> 404
		const foreignPnl = await app.inject({
			method: "GET",
			url: `/api/network/branches/pnl-consolidated?from=2026-12-01&to=2026-12-01&clinicIds=${CLINIC_SOLO_ID}`,
			headers: authHeaders(ownerToken),
		});
		assert.equal(foreignPnl.statusCode, 404);
	});

	test("6. Consolidated P&L enforces clinic.timezone, excludes isTrainingSandbox = true, and aggregates clearing & utilization in kopecks/bps", async () => {
		const pnlRes = await app.inject({
			method: "GET",
			url: "/api/network/branches/pnl-consolidated?from=2026-12-01&to=2026-12-01",
			headers: authHeaders(ownerToken),
		});
		assert.equal(pnlRes.statusCode, 200);
		const pnl = pnlRes.json();

		assert.equal(pnl.totals.branchCount, 3);
		// Sandbox 99,000,000 in Clinic A MUST be excluded; Clinic C's 2026-12-01T15:00Z is 2026-12-02 in Vladivostok so excluded on 2026-12-01!
		assert.equal(pnl.totals.netRevenueKopecks, 4000000);

		const branchA = pnl.branches.find(
			(b: { clinicId: string }) => b.clinicId === CLINIC_A_ID,
		);
		const branchB = pnl.branches.find(
			(b: { clinicId: string }) => b.clinicId === CLINIC_B_ID,
		);
		const branchC = pnl.branches.find(
			(b: { clinicId: string }) => b.clinicId === CLINIC_C_ID,
		);

		assert.equal(branchA.netRevenueKopecks, 1500000);
		assert.equal(branchA.revenueShareBps, 3750);
		assert.equal(branchA.occupiedMinutes, 60);
		assert.ok(branchA.utilizationBps > 0);

		assert.equal(branchB.netRevenueKopecks, 2500000);
		assert.equal(branchB.revenueShareBps, 6250);

		assert.equal(branchC.timezone, "Asia/Vladivostok");
		assert.equal(branchC.netRevenueKopecks, 0);

		// When expanding range to 2026-12-02, Vladivostok payment appears cleanly
		const pnl2Res = await app.inject({
			method: "GET",
			url: "/api/network/branches/pnl-consolidated?from=2026-12-01&to=2026-12-02",
			headers: authHeaders(ownerToken),
		});
		assert.equal(pnl2Res.statusCode, 200);
		const branchC2 = pnl2Res.json().branches.find(
			(b: { clinicId: string }) => b.clinicId === CLINIC_C_ID,
		);
		assert.equal(branchC2.netRevenueKopecks, 1000000);
	});

	test("7. Franchise links & 152-FZ cross-org EMR consents lifecycle + FORCE RLS cross-tenant isolation", async () => {
		const linkRes = await app.inject({
			method: "PUT",
			url: "/api/network/franchise/links",
			headers: authHeaders(ownerToken, crypto.randomUUID()),
			payload: {
				franchiseeOrganizationId: ORG_SOLO_ID,
				royaltyRateBps: 500,
				allowCrossOrgEmrWithConsent: true,
				status: "active",
			},
		});
		assert.equal(linkRes.statusCode, 200);
		assert.equal(linkRes.json().royaltyRateBps, 500);

		const consentRes = await app.inject({
			method: "POST",
			url: "/api/network/franchise/emr-consents",
			headers: authHeaders(ownerToken, crypto.randomUUID()),
			payload: {
				targetOrganizationId: ORG_SOLO_ID,
				patientId: PATIENT_ID,
				scope: "allergies_and_formula",
			},
		});
		assert.equal(consentRes.statusCode, 201);
		const consentId = consentRes.json().id;

		const revokeRes = await app.inject({
			method: "POST",
			url: `/api/network/franchise/emr-consents/${consentId}/revoke`,
			headers: authHeaders(ownerToken, crypto.randomUUID()),
		});
		assert.equal(revokeRes.statusCode, 200);
		assert.equal(revokeRes.json().status, "revoked");

		const v3b1Tables = [
			"clinic_service_price_overrides",
			"inter_branch_clearing_entries",
			"branch_stock_transfers",
			"branch_stock_transfer_items",
			"franchise_network_links",
			"cross_org_emr_consents",
		] as const;

		// Positive control: ORG_ID sees its own rows under tx-local unprivileged role
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: v3b1Tables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				assert.ok((await tx.select().from(clinicServicePriceOverrides)).length >= 1);
				assert.ok((await tx.select().from(interBranchClearingEntries)).length >= 1);
				assert.ok((await tx.select().from(branchStockTransfers)).length >= 1);
				assert.ok((await tx.select().from(branchStockTransferItems)).length >= 1);
				assert.ok((await tx.select().from(crossOrgEmrConsents)).length >= 1);
			},
		);

		// FORCE RLS isolation under tx-local non-superuser role: ORG_SOLO_ID must see ZERO rows of ORG_ID
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_SOLO_ID, selectTables: v3b1Tables },
			async (tx) => {
				assert.equal((await tx.select().from(clinicServicePriceOverrides)).length, 0);
				assert.equal((await tx.select().from(interBranchClearingEntries)).length, 0);
				assert.equal((await tx.select().from(branchStockTransfers)).length, 0);
				assert.equal((await tx.select().from(branchStockTransferItems)).length, 0);
				assert.equal((await tx.select().from(crossOrgEmrConsents)).length, 0);
			},
		);

		// Unscoped query without tenant context must fail closed (0 rows)
		await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: v3b1Tables },
			async (tx) => {
				const unscopedOverrides = await tx
					.select({ id: clinicServicePriceOverrides.id })
					.from(clinicServicePriceOverrides)
					.where(eq(clinicServicePriceOverrides.organizationId, ORG_ID));
				assert.equal(unscopedOverrides.length, 0);
			},
		);

		// Cross-tenant HTTP probe: ORG_SOLO_ID token querying ORG_ID clinic overrides gets 404
		const crossHttpRes = await app.inject({
			method: "GET",
			url: `/api/network/pricelist/overrides/${CLINIC_B_ID}`,
			headers: authHeaders(soloOwnerToken),
		});
		assert.equal(crossHttpRes.statusCode, 404);
	});
});
