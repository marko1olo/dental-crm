import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	cashShiftHandoverDiscrepancies,
	clinicAnomalyAlerts,
	clinics,
	inventoryItems,
	inventoryTransactions,
	invoiceItems,
	organizations,
	patientInvoices,
	patients,
	payments,
	serviceCatalogItems,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { registerFraudAuditRoutes } from "../../routes/v3b6/fraudAuditRoutes.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { enrichFraudAuditAlertsInTx } from "../../services/v3b6/fraudAlertContextEnricher.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `role5ExecutiveFraudAudit6G-${crypto.randomUUID()}`;
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);
const CLINIC_A_ID = fixtureUuid(NS, 11);
const CLINIC_B_ID = fixtureUuid(NS, 12);

const OWNER_A_ID = fixtureUuid(NS, 21);
const HEAD_DOCTOR_A_ID = fixtureUuid(NS, 22);
const MANAGER_A_ID = fixtureUuid(NS, 23);
const ACCOUNTANT_A_ID = fixtureUuid(NS, 24);
const REGISTRAR_A_ID = fixtureUuid(NS, 25);
const SENIOR_ADMIN_A_ID = fixtureUuid(NS, 26);
const CURATOR_A_ID = fixtureUuid(NS, 27);
const DOCTOR_A_ID = fixtureUuid(NS, 28);
const ASSISTANT_A_ID = fixtureUuid(NS, 29);
const ADMIN_A_ID = fixtureUuid(NS, 30);
const ACCOUNTANT_B_ID = fixtureUuid(NS, 31);

const PATIENT_1_ID = fixtureUuid(NS, 41);
const PATIENT_2_ID = fixtureUuid(NS, 42);
const VISIT_ZERO_BILL_ID = fixtureUuid(NS, 51);
const VISIT_PAID_ID = fixtureUuid(NS, 52);
const APPT_GHOST_ID = fixtureUuid(NS, 61);
const CASH_BOX_ID = fixtureUuid(NS, 71);
const SHIFT_ID = fixtureUuid(NS, 72);
const CASH_OP_ID = fixtureUuid(NS, 73);
const SERVICE_ID = fixtureUuid(NS, 81);
const INV_ITEM_ID = fixtureUuid(NS, 82);
const INVOICE_ID = fixtureUuid(NS, 83);

const enrichedAlertSchema = z.object({
	id: z.string().uuid(),
	ruleCode: z.string(),
	severity: z.string(),
	entityType: z.string(),
	entityId: z.string().nullable(),
	estimatedExposureKopecks: z.union([z.number(), z.string()]),
	status: z.string(),
	patientId: z.string().uuid().nullable(),
	patientName: z.string().nullable(),
	doctorName: z.string().nullable(),
	occurredAt: z.string().nullable(),
	entityTitle: z.string().nullable(),
	visitId: z.string().uuid().nullable(),
	invoiceId: z.string().uuid().nullable(),
	shiftId: z.string().uuid().nullable(),
});

const listAlertsResponseSchema = z.object({
	ok: z.literal(true),
	alerts: z.array(enrichedAlertSchema),
});

const resolveAlertResponseSchema = z.object({
	ok: z.literal(true),
	alert: enrichedAlertSchema,
});

function authHeaders(
	token: string,
	extra?: Record<string, string>,
): Record<string, string> {
	return {
		"x-dente-clinic-token": token,
		"x-dente-staff-token": token,
		authorization: `Bearer ${token}`,
		...extra,
	};
}

describe("Role 5 (P0-5): Executive Fraud Audit RBAC & Batch Context Enrichment (6Г)", () => {
	let app: FastifyInstance;
	const tokens: Record<string, string> = {};

	before(async () => {
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		app = await createIdempotentTenantTestApp();
		await registerFraudAuditRoutes(app);
		await app.ready();

		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		const now = new Date();
		const threeHoursAgo = new Date(now.getTime() - 3 * 3600_000);
		const twoDaysAgo = new Date(now.getTime() - 2 * 86_400_000);
		const offHoursTime = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1, 0, 15, 0));

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A_ID,
				name: "Клиника Контроля Рисков Альфа",
				clinicMode: "network_clinic",
				currencyCode: "RUB",
				minorUnitDigits: 2,
				displayFractionDigits: 2,
				regulatoryProfile: "rf_323fz",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A_ID,
				organizationId: ORG_A_ID,
				name: "Главный филиал",
				timezone: "Europe/Moscow",
			});

			const staffRows = [
				{ id: OWNER_A_ID, fullName: "Соколов Игорь Директорович", role: "owner", email: "r5-owner@dente.local" },
				{ id: HEAD_DOCTOR_A_ID, fullName: "Волкова Анна Главврачова", role: "head_doctor", email: "r5-head@dente.local" },
				{ id: MANAGER_A_ID, fullName: "Морозов Олег Управляющий", role: "manager", email: "r5-mgr@dente.local" },
				{ id: ACCOUNTANT_A_ID, fullName: "Белова Ирина Бухгалтер", role: "accountant", email: "r5-acc@dente.local" },
				{ id: REGISTRAR_A_ID, fullName: "Лебедева Дарья Регистратор", role: "registrar", email: "r5-reg@dente.local" },
				{ id: SENIOR_ADMIN_A_ID, fullName: "Козлова Нина СтАдмин", role: "senior_admin", email: "r5-sadm@dente.local" },
				{ id: CURATOR_A_ID, fullName: "Павлова Ольга Куратор", role: "curator", email: "r5-cur@dente.local" },
				{ id: DOCTOR_A_ID, fullName: "Орлов Алексей Викторович", role: "doctor", email: "r5-doc@dente.local" },
				{ id: ASSISTANT_A_ID, fullName: "Новикова Марина Ассистент", role: "assistant", email: "r5-asst@dente.local" },
				{ id: ADMIN_A_ID, fullName: "Громов Денис ЛегасиАдмин", role: "admin", email: "r5-adm@dente.local" },
			] as const;

			await tx.insert(users).values(
				staffRows.map((s) => ({
					id: s.id,
					organizationId: ORG_A_ID,
					fullName: s.fullName,
					role: s.role,
					email: s.email,
					isActive: true,
				})),
			);

			await tx.insert(patients).values([
				{
					id: PATIENT_1_ID,
					organizationId: ORG_A_ID,
					fullName: "Смирнова Елена Петровна",
					phone: "+79992003040",
					isTrainingSandbox: false,
				},
				{
					id: PATIENT_2_ID,
					organizationId: ORG_A_ID,
					fullName: "Кузнецов Дмитрий Сергеевич",
					phone: "+79992003041",
					isTrainingSandbox: false,
				},
			]);

			await tx.insert(cashBoxes).values({
				id: CASH_BOX_ID,
				organizationId: ORG_A_ID,
				name: "Основная касса",
				type: "main",
				balanceKopecks: 400_000n,
				isMain: true,
				isCashless: false,
			});

			await tx.insert(cashBoxShifts).values({
				id: SHIFT_ID,
				organizationId: ORG_A_ID,
				cashBoxId: CASH_BOX_ID,
				shiftNumber: 17,
				status: "closed",
				openedAt: twoDaysAgo,
				closedAt: threeHoursAgo,
				openedByUserId: SENIOR_ADMIN_A_ID,
				closedByUserId: SENIOR_ADMIN_A_ID,
				startBalanceKopecks: 100_000n,
				closingBalanceKopecks: 400_000n,
				incomeTotalKopecks: 300_000n,
				expenseTotalKopecks: 0n,
			});

			await tx.insert(cashOperations).values({
				id: CASH_OP_ID,
				organizationId: ORG_A_ID,
				cashBoxId: CASH_BOX_ID,
				shiftId: SHIFT_ID,
				operationType: "withdrawal",
				amountKopecks: 25_000n,
				balanceAfterKopecks: 375_000n,
				description: "Корректировка недостачи смены №17",
				performedByUserId: SENIOR_ADMIN_A_ID,
			});

			await tx.insert(cashShiftHandoverDiscrepancies).values({
				organizationId: ORG_A_ID,
				cashShiftId: SHIFT_ID,
				cashBoxId: CASH_BOX_ID,
				expectedCashKopecks: 400_000n,
				countedCashKopecks: 375_000n,
				deltaKopecks: -25_000n,
				adjustingCashOperationId: CASH_OP_ID,
				resolutionMode: "pending_review",
				outgoingCashierUserId: SENIOR_ADMIN_A_ID,
				incomingCashierUserId: REGISTRAR_A_ID,
				comment: "Недостача 250 руб при пересчёте",
				createdAt: threeHoursAgo,
			});

			await tx.insert(serviceCatalogItems).values({
				id: SERVICE_ID,
				organizationId: ORG_A_ID,
				code: "TER-401",
				title: "Лечение пульпита 3-канального зуба",
				category: "therapy",
				priceKopecks: 1_800_000n,
				basePriceKopecks: 1_800_000n,
			});

			await tx.insert(inventoryItems).values({
				id: INV_ITEM_ID,
				organizationId: ORG_A_ID,
				name: "Имплант Osstem TS III 4.0x10",
				category: "implant",
				unit: "шт",
				currentQty: "5",
				unitCostKopecks: 750_000n,
			});

			await tx.insert(visits).values([
				{
					id: VISIT_ZERO_BILL_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_1_ID,
					status: "signed",
					diagnosis: "Пульпит 36 зуба",
					signedAt: threeHoursAgo,
					isTrainingSandbox: false,
				},
				{
					id: VISIT_PAID_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_2_ID,
					status: "signed",
					diagnosis: "Кариес 16 зуба",
					signedAt: twoDaysAgo,
					isTrainingSandbox: false,
				},
			]);

			await tx.insert(visitDiaries).values([
				{
					organizationId: ORG_A_ID,
					visitId: VISIT_ZERO_BILL_ID,
					patientId: PATIENT_1_ID,
					doctorId: DOCTOR_A_ID,
					content: "Инструментальная обработка каналов 36 зуба",
					createdAt: threeHoursAgo,
				},
				{
					organizationId: ORG_A_ID,
					visitId: VISIT_PAID_ID,
					patientId: PATIENT_2_ID,
					doctorId: DOCTOR_A_ID,
					content: "Запись при отменённом приёме пациента Кузнецова",
					createdAt: twoDaysAgo,
				},
			]);

			await tx.insert(appointments).values({
				id: APPT_GHOST_ID,
				organizationId: ORG_A_ID,
				patientId: PATIENT_2_ID,
				doctorUserId: DOCTOR_A_ID,
				status: "cancelled",
				reason: "Повторная консультация ортопеда",
				startsAt: twoDaysAgo,
				endsAt: new Date(twoDaysAgo.getTime() + 3_600_000),
				isTrainingSandbox: false,
			});

			await tx.insert(patientInvoices).values({
				id: INVOICE_ID,
				organizationId: ORG_A_ID,
				clinicId: CLINIC_A_ID,
				patientId: PATIENT_2_ID,
				visitId: VISIT_PAID_ID,
				totalPriceKopecks: 700_000n,
				status: "issued",
				isTrainingSandbox: false,
			});

			await tx.insert(invoiceItems).values({
				organizationId: ORG_A_ID,
				invoiceId: INVOICE_ID,
				priceListItemId: SERVICE_ID,
				name: "Лечение пульпита 3-канального зуба",
				quantity: "1",
				unitPriceKopecks: 700_000n,
				discountPercent: "61.00",
				totalPriceKopecks: 700_000n,
				createdAt: twoDaysAgo,
			});

			await tx.insert(payments).values({
				organizationId: ORG_A_ID,
				clinicId: CLINIC_A_ID,
				patientId: PATIENT_1_ID,
				visitId: VISIT_PAID_ID,
				invoiceId: INVOICE_ID,
				method: "card",
				status: "paid",
				amountKopecks: 350_000n,
				paidAt: offHoursTime,
			});

			await tx.insert(inventoryTransactions).values({
				organizationId: ORG_A_ID,
				inventoryItemId: INV_ITEM_ID,
				transactionType: "writeoff",
				quantityChanged: "1",
				unitCostKopecks: 750_000n,
				userId: DOCTOR_A_ID,
				createdAt: twoDaysAgo,
			});
		});

		await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B_ID,
				name: "Клиника Бета",
				clinicMode: "network_clinic",
				currencyCode: "RUB",
				minorUnitDigits: 2,
				displayFractionDigits: 2,
				regulatoryProfile: "rf_323fz",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B_ID,
				organizationId: ORG_B_ID,
				name: "Филиал Бета",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(users).values({
				id: ACCOUNTANT_B_ID,
				organizationId: ORG_B_ID,
				fullName: "Бухгалтер Бета",
				role: "accountant",
				email: "r5-acc-b@dente.local",
				isActive: true,
			});
		});

		const sessionSpecs = [
			["owner", ORG_A_ID, OWNER_A_ID, "owner", "Соколов Игорь Директорович", 101],
			["head_doctor", ORG_A_ID, HEAD_DOCTOR_A_ID, "head_doctor", "Волкова Анна Главврачова", 102],
			["manager", ORG_A_ID, MANAGER_A_ID, "manager", "Морозов Олег Управляющий", 103],
			["accountant", ORG_A_ID, ACCOUNTANT_A_ID, "accountant", "Белова Ирина Бухгалтер", 104],
			["registrar", ORG_A_ID, REGISTRAR_A_ID, "registrar", "Лебедева Дарья Регистратор", 105],
			["senior_admin", ORG_A_ID, SENIOR_ADMIN_A_ID, "senior_admin", "Козлова Нина СтАдмин", 106],
			["curator", ORG_A_ID, CURATOR_A_ID, "curator", "Павлова Ольга Куратор", 107],
			["doctor", ORG_A_ID, DOCTOR_A_ID, "doctor", "Орлов Алексей Викторович", 108],
			["assistant", ORG_A_ID, ASSISTANT_A_ID, "assistant", "Новикова Марина Ассистент", 109],
			["admin", ORG_A_ID, ADMIN_A_ID, "admin", "Громов Денис ЛегасиАдмин", 110],
			["accountant_b", ORG_B_ID, ACCOUNTANT_B_ID, "accountant", "Бухгалтер Бета", 111],
		] as const;

		for (const [key, orgId, userId, role, fullName, idx] of sessionSpecs) {
			const issued = await issueStaffSession({
				organizationId: orgId,
				sessionId: fixtureUuid(NS, idx),
				user: { id: userId, role, fullName },
			});
			tokens[key] = issued.staffToken;
		}
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
	});

	test("1. RBAC matrix: owner, head_doctor, manager, accountant get 200; registrar, senior_admin, curator, doctor, assistant, admin get 403", async () => {
		// Trigger scan as head_doctor (was 403 before fix!)
		const scanRes = await app.inject({
			method: "POST",
			url: "/api/analytics/fraud-audit/scan",
			headers: authHeaders(tokens.head_doctor ?? "", {
				"idempotency-key": crypto.randomUUID(),
			}),
			payload: { lookbackDays: 30 },
		});
		assert.equal(scanRes.statusCode, 200, scanRes.body);

		// All 4 control roles must get 200 on GET /api/analytics/fraud-audit/alerts
		for (const role of ["owner", "head_doctor", "manager", "accountant"] as const) {
			const res = await app.inject({
				method: "GET",
				url: "/api/analytics/fraud-audit/alerts?status=open",
				headers: authHeaders(tokens[role] ?? ""),
			});
			assert.equal(
				res.statusCode,
				200,
				`Expected 200 for ${role}, got ${res.statusCode}: ${res.body}`,
			);
			const parsed = listAlertsResponseSchema.parse(res.json());
			assert.ok(parsed.alerts.length >= 5, `Expected enriched alerts for ${role}`);
		}

		// Non-control roles MUST strictly get 403 on GET and POST
		for (const deniedRole of [
			"registrar",
			"senior_admin",
			"curator",
			"doctor",
			"assistant",
			"admin",
		] as const) {
			const getRes = await app.inject({
				method: "GET",
				url: "/api/analytics/fraud-audit/alerts",
				headers: authHeaders(tokens[deniedRole] ?? ""),
			});
			assert.equal(
				getRes.statusCode,
				403,
				`Expected 403 GET for ${deniedRole}, got ${getRes.statusCode}`,
			);

			const postRes = await app.inject({
				method: "POST",
				url: "/api/analytics/fraud-audit/scan",
				headers: authHeaders(tokens[deniedRole] ?? "", {
					"idempotency-key": crypto.randomUUID(),
				}),
				payload: { lookbackDays: 7 },
			});
			assert.equal(
				postRes.statusCode,
				403,
				`Expected 403 POST for ${deniedRole}, got ${postRes.statusCode}`,
			);
		}
	});

	test("2. Batch enrichment attaches real patientName, doctorName, occurredAt, entityTitle & navigation IDs without fake fallbacks", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/analytics/fraud-audit/alerts?status=open",
			headers: authHeaders(tokens.accountant ?? ""),
		});
		assert.equal(res.statusCode, 200, res.body);
		const { alerts } = listAlertsResponseSchema.parse(res.json());

		const zeroBill = alerts.find(
			(a) => a.ruleCode === "completed_visit_zero_billing",
		);
		assert.ok(zeroBill, "Expected completed_visit_zero_billing alert");
		assert.equal(zeroBill.patientId, PATIENT_1_ID);
		assert.equal(zeroBill.patientName, "Смирнова Елена Петровна");
		assert.equal(zeroBill.doctorName, "Орлов Алексей Викторович");
		assert.equal(zeroBill.visitId, VISIT_ZERO_BILL_ID);
		assert.equal(zeroBill.entityTitle, "Приём: Пульпит 36 зуба");
		assert.ok(zeroBill.occurredAt, "occurredAt must be populated");

		const ghost = alerts.find(
			(a) => a.ruleCode === "ghost_visit_with_clinical_trace",
		);
		assert.ok(ghost, "Expected ghost_visit_with_clinical_trace alert");
		assert.equal(ghost.patientId, PATIENT_2_ID);
		assert.equal(ghost.patientName, "Кузнецов Дмитрий Сергеевич");
		assert.equal(ghost.doctorName, "Орлов Алексей Викторович");
		assert.equal(ghost.entityTitle, "Повторная консультация ортопеда");

		const priceOverride = alerts.find(
			(a) => a.ruleCode === "price_override_abuse",
		);
		assert.ok(priceOverride, "Expected price_override_abuse alert");
		assert.equal(priceOverride.patientId, PATIENT_2_ID);
		assert.equal(priceOverride.patientName, "Кузнецов Дмитрий Сергеевич");
		assert.equal(priceOverride.invoiceId, INVOICE_ID);
		assert.ok(
			priceOverride.entityTitle?.includes("Лечение пульпита 3-канального зуба"),
		);
		assert.ok(priceOverride.entityTitle?.includes("61%"));

		const shiftAlert = alerts.find(
			(a) => a.ruleCode === "shift_cash_discrepancy",
		);
		assert.ok(shiftAlert, "Expected shift_cash_discrepancy alert");
		assert.equal(shiftAlert.patientId, null);
		assert.equal(shiftAlert.patientName, null, "Shift alert must NOT fabricate fake patient name");
		assert.equal(shiftAlert.doctorName, "Козлова Нина СтАдмин");
		assert.equal(shiftAlert.shiftId, SHIFT_ID);
		assert.equal(shiftAlert.entityTitle, "Кассовая смена №17");

		const implantAlert = alerts.find(
			(a) => a.ruleCode === "unattributed_implant_writeoff",
		);
		assert.ok(implantAlert, "Expected unattributed_implant_writeoff alert");
		assert.equal(implantAlert.doctorName, "Орлов Алексей Викторович");
		assert.equal(implantAlert.entityTitle, "Имплант Osstem TS III 4.0x10");

		// Accountant can resolve an alert and receives enriched alert back
		const resolveRes = await app.inject({
			method: "PATCH",
			url: `/api/analytics/fraud-audit/alerts/${shiftAlert.id}/resolve`,
			headers: authHeaders(tokens.accountant ?? "", {
				"idempotency-key": crypto.randomUUID(),
			}),
			payload: {
				status: "resolved",
				resolutionNote: "Сверено с кассиром, недостача внесена в кассу",
			},
		});
		assert.equal(resolveRes.statusCode, 200, resolveRes.body);
		const resolved = resolveAlertResponseSchema.parse(resolveRes.json());
		assert.equal(resolved.alert.status, "resolved");
		assert.equal(resolved.alert.entityTitle, "Кассовая смена №17");
		assert.equal(resolved.alert.doctorName, "Козлова Нина СтАдмин");

		// Cross-tenant BOLA guard: ORG_B accountant sees 0 ORG_A alerts & gets 404 on resolve
		const orgBList = await app.inject({
			method: "GET",
			url: "/api/analytics/fraud-audit/alerts",
			headers: authHeaders(tokens.accountant_b ?? ""),
		});
		assert.equal(orgBList.statusCode, 200);
		assert.equal(listAlertsResponseSchema.parse(orgBList.json()).alerts.length, 0);

		const orgBResolve = await app.inject({
			method: "PATCH",
			url: `/api/analytics/fraud-audit/alerts/${zeroBill.id}/resolve`,
			headers: authHeaders(tokens.accountant_b ?? "", {
				"idempotency-key": crypto.randomUUID(),
			}),
			payload: {
				status: "resolved",
				resolutionNote: "Кросс-тенантная попытка закрыть чужой алерт",
			},
		});
		assert.equal(orgBResolve.statusCode, 404);
	});

	test("3. Batch enrichment executes O(1) SQL queries for 15 alerts (strictly zero N+1)", async () => {
		const bulkVisitIds: string[] = [];
		const bulkAlertIds: string[] = [];
		const now = new Date();

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			for (let i = 0; i < 15; i++) {
				const vId = fixtureUuid(NS, 500 + i);
				const aId = fixtureUuid(NS, 600 + i);
				bulkVisitIds.push(vId);
				bulkAlertIds.push(aId);
				await tx.insert(visits).values({
					id: vId,
					organizationId: ORG_A_ID,
					patientId: i % 2 === 0 ? PATIENT_1_ID : PATIENT_2_ID,
					status: "signed",
					diagnosis: `Тестовый визит #${i + 1}`,
					signedAt: now,
					isTrainingSandbox: false,
				});
				await tx.insert(clinicAnomalyAlerts).values({
					id: aId,
					organizationId: ORG_A_ID,
					ruleCode: "completed_visit_zero_billing",
					severity: "high",
					entityType: "visit",
					entityId: vId,
					actorUserId: DOCTOR_A_ID,
					estimatedExposureKopecks: 150_000n,
					evidence: { visitId: vId },
					status: "open",
					dedupeKey: `n-plus-1-probe-${vId}`,
				});
			}
		});

		await withTenantReadCtx(ORG_A_ID, async (tx) => {
			const rawRows = await tx
				.select()
				.from(clinicAnomalyAlerts)
				.where(eq(clinicAnomalyAlerts.organizationId, ORG_A_ID));
			const probeRows = rawRows.filter((r) => bulkAlertIds.includes(r.id));
			assert.equal(probeRows.length, 15);

			let selectQueryCount = 0;
			const countingTx = new Proxy(tx, {
				get(target, prop, receiver) {
					if (prop === "select") {
						return (...args: Parameters<typeof target.select>) => {
							selectQueryCount++;
							return target.select(...args);
						};
					}
					return Reflect.get(target, prop, receiver);
				},
			});

			const enriched = await enrichFraudAuditAlertsInTx(
				countingTx,
				ORG_A_ID,
				probeRows,
			);
			assert.equal(enriched.length, 15);
			for (const item of enriched) {
				assert.ok(
					item.patientName === "Смирнова Елена Петровна" ||
						item.patientName === "Кузнецов Дмитрий Сергеевич",
				);
				assert.equal(item.doctorName, "Орлов Алексей Викторович");
				assert.ok(item.entityTitle?.startsWith("Приём: Тестовый визит #"));
			}
			// O(1) batching: visits + visitDiaries + patients + users = 4 queries (vs >=30 on N+1)
			assert.ok(
				selectQueryCount <= 6,
				`Expected O(1) batched select queries (<=6) for 15 alerts, got ${selectQueryCount}`,
			);
		});
	});
});
