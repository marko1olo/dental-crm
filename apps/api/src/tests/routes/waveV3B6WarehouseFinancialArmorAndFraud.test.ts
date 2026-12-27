import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { pool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	accountingAdjustmentNotes,
	accountingPeriods,
	acquiringReconciliationItems,
	acquiringShiftReconciliations,
	analyticsDailyFacts,
	appointments,
	auditEvents,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	cashShiftHandoverDiscrepancies,
	clinicAnomalyAlerts,
	clinics,
	installmentContracts,
	installmentTranches,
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
import { registerV3B6Routes } from "../../routes/v3b6/index.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `waveV3B6WarehouseArmorFraud-${crypto.randomUUID()}`;
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);

const CLINIC_A_ID = fixtureUuid(NS, 11);
const CLINIC_B_ID = fixtureUuid(NS, 12);

const OWNER_A_ID = fixtureUuid(NS, 21);
const DIRECTOR_A_ID = fixtureUuid(NS, 22);
const ADMIN_A_ID = fixtureUuid(NS, 23);
const DOCTOR_A_ID = fixtureUuid(NS, 24);
const REGISTRAR_A_ID = fixtureUuid(NS, 25);
const OWNER_B_ID = fixtureUuid(NS, 26);

const SESSION_OWNER_A_ID = fixtureUuid(NS, 31);
const SESSION_DIRECTOR_A_ID = fixtureUuid(NS, 32);
const SESSION_ADMIN_A_ID = fixtureUuid(NS, 33);
const SESSION_DOCTOR_A_ID = fixtureUuid(NS, 34);
const SESSION_REGISTRAR_A_ID = fixtureUuid(NS, 35);
const SESSION_OWNER_B_ID = fixtureUuid(NS, 36);

const PATIENT_REAL_A_ID = fixtureUuid(NS, 41);
const PATIENT_SANDBOX_A_ID = fixtureUuid(NS, 42);
const PATIENT_GHOST_A_ID = fixtureUuid(NS, 43);

const VISIT_REAL_A_ID = fixtureUuid(NS, 51);
const VISIT_ZERO_BILL_A_ID = fixtureUuid(NS, 52);

const APPT_FUTURE_A_ID = fixtureUuid(NS, 61);
const APPT_GHOST_A_ID = fixtureUuid(NS, 62);

const CASH_BOX_A_ID = fixtureUuid(NS, 71);
const SHIFT_A_ID = fixtureUuid(NS, 72);
const SERVICE_IMPLANT_ID = fixtureUuid(NS, 81);
const INVENTORY_IMPLANT_ID = fixtureUuid(NS, 82);
const INVOICE_A_ID = fixtureUuid(NS, 83);

const cohortsResponseSchema = z.object({
	ok: z.literal(true),
	timezone: z.string(),
	cohorts: z.array(
		z.object({
			cohortYm: z.string(),
			patientsCount: z.number(),
			returnedPatientsCount: z.number(),
			retentionRateBps: z.number(),
			totalRevenueKopecks: z.number(),
			ltvM1Kopecks: z.number(),
			ltvM3Kopecks: z.number(),
			ltvM6Kopecks: z.number(),
			ltvM12Kopecks: z.number(),
		}),
	),
});

const cashflowResponseSchema = z.object({
	ok: z.literal(true),
	horizonDays: z.union([z.literal(30), z.literal(60)]),
	openingCashBalanceKopecks: z.number(),
	totalExpectedInflowKopecks: z.number(),
	totalExpectedOutflowKopecks: z.number(),
	projectedClosingBalanceKopecks: z.number(),
	cashGapDates: z.array(z.string()),
	dailyBuckets: z.array(
		z.object({
			date: z.string(),
			plannedInflowKopecks: z.number(),
			plannedOutflowKopecks: z.number(),
			netDeltaKopecks: z.number(),
			cumulativeBalanceKopecks: z.number(),
		}),
	),
});

const adjustmentNoteResponseSchema = z.object({
	ok: z.literal(true),
	note: z.object({
		id: z.string().uuid(),
		noteNumber: z.string(),
		noteKind: z.enum(["debit_note", "credit_note"]),
		signedDeltaKopecks: z.number(),
		resultingCashOperationId: z.string().uuid().nullable(),
	}),
	cashOperation: z
		.object({
			id: z.string().uuid(),
			operationType: z.string(),
			amountKopecks: z.number(),
		})
		.nullable(),
});

const handoverResponseSchema = z.object({
	ok: z.literal(true),
	discrepancy: z.object({
		id: z.string().uuid(),
		deltaKopecks: z.number(),
		adjustingCashOperationId: z.string().uuid(),
	}),
	adjustingOperation: z.object({
		id: z.string().uuid(),
		operationType: z.string(),
		amountKopecks: z.number(),
	}),
	alertCreated: z.boolean(),
});

const acquiringReconcileResponseSchema = z.object({
	ok: z.literal(true),
	reconciliation: z.object({
		id: z.string().uuid(),
		status: z.string(),
		matchedCount: z.number(),
		unmatchedTerminalCount: z.number(),
		unmatchedCrmCount: z.number(),
		deltaKopecks: z.number(),
	}),
	items: z.array(
		z.object({
			id: z.string().uuid(),
			matchStatus: z.string(),
			externalRrn: z.string().nullable(),
			paymentId: z.string().uuid().nullable(),
		}),
	),
	alertCreated: z.boolean(),
});

const fraudScanResponseSchema = z.object({
	ok: z.literal(true),
	scannedRules: z.number(),
	alertsDetected: z.number(),
	alertsInserted: z.number(),
	byRule: z.record(z.string(), z.number()),
});

const fraudAlertsResponseSchema = z.object({
	ok: z.literal(true),
	alerts: z.array(
		z.object({
			id: z.string().uuid(),
			ruleCode: z.string(),
			severity: z.string(),
			status: z.string(),
			estimatedExposureKopecks: z.number(),
		}),
	),
});

function authHeaders(
	clinicToken: string,
	staffToken: string,
	extra?: Record<string, string>,
): Record<string, string> {
	return {
		"x-dente-clinic-token": clinicToken,
		"x-dente-staff-token": staffToken,
		authorization: `Bearer ${staffToken}`,
		...extra,
	};
}

describe("Wave V3-B6 (DDL 0323): PG18 Analytics Warehouse, Financial Armor & Clinic Fraud Audit", () => {
	let app: FastifyInstance;
	let ownerAToken = "";
	let directorAToken = "";
	let adminAToken = "";
	let doctorAToken = "";
	let registrarAToken = "";
	let ownerBToken = "";

	before(async () => {
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		app = await createIdempotentTenantTestApp();
		await registerV3B6Routes(app);
		await app.ready();

		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A_ID,
				name: "V3-B6 Стоматология Броня",
				clinicMode: "network_clinic",
				currencyCode: "RUB",
				minorUnitDigits: 2,
				displayFractionDigits: 2,
				regulatoryProfile: "rf_323fz",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A_ID,
				organizationId: ORG_A_ID,
				name: "Клиника Центр",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Владелец Альфа",
					role: "owner",
					email: "v3b6-owner-a@dente.local",
					isActive: true,
				},
				{
					id: DIRECTOR_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Директор Альфа",
					role: "director",
					email: "v3b6-director-a@dente.local",
					isActive: true,
				},
				{
					id: ADMIN_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Админ Альфа",
					role: "admin",
					email: "v3b6-admin-a@dente.local",
					isActive: true,
				},
				{
					id: DOCTOR_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Врач Альфа",
					role: "doctor",
					email: "v3b6-doctor-a@dente.local",
					isActive: true,
				},
				{
					id: REGISTRAR_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Регистратор Альфа",
					role: "registrar",
					email: "v3b6-registrar-a@dente.local",
					isActive: true,
				},
			]);

			const now = new Date();
			const twoDaysAgo = new Date(now.getTime() - 2 * 86_400_000);
			const threeHoursAgo = new Date(now.getTime() - 3 * 3600_000);
			const futureTwoDays = new Date(now.getTime() + 2 * 86_400_000);

			await tx.insert(patients).values([
				{
					id: PATIENT_REAL_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Пациент Настоящий",
					phone: "+79991112233",
					isTrainingSandbox: false,
				},
				{
					id: PATIENT_SANDBOX_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Учебный Пациент Песочница",
					phone: "+79991112244",
					isTrainingSandbox: true,
				},
				{
					id: PATIENT_GHOST_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Пациент Призрак",
					phone: "+79991112255",
					isTrainingSandbox: false,
				},
			]);

			await tx.insert(cashBoxes).values({
				id: CASH_BOX_A_ID,
				organizationId: ORG_A_ID,
				name: "Основная касса",
				type: "main",
				balanceKopecks: 500_000n, // 5 000 ₽
				isMain: true,
				isCashless: false,
			});

			await tx.insert(cashBoxShifts).values({
				id: SHIFT_A_ID,
				organizationId: ORG_A_ID,
				cashBoxId: CASH_BOX_A_ID,
				shiftNumber: 42,
				status: "closed",
				openedAt: twoDaysAgo,
				closedAt: now,
				openedByUserId: ADMIN_A_ID,
				closedByUserId: ADMIN_A_ID,
				startBalanceKopecks: 200_000n,
				closingBalanceKopecks: 500_000n,
				incomeTotalKopecks: 300_000n,
				expenseTotalKopecks: 0n,
				zReportNumber: "Z-042",
				zReportData: { fiscalTotalKopecks: 300_000 },
			});

			await tx.insert(accountingPeriods).values([
				{
					organizationId: ORG_A_ID,
					periodMonth: "2026-09",
					startDate: "2026-09-01",
					endDate: "2026-09-30",
					status: "closed",
					closedBy: OWNER_A_ID,
					closedAt: twoDaysAgo,
				},
				{
					organizationId: ORG_A_ID,
					periodMonth: "2026-10",
					startDate: "2026-10-01",
					endDate: "2026-10-31",
					status: "open",
				},
			]);

			await tx.insert(serviceCatalogItems).values({
				id: SERVICE_IMPLANT_ID,
				organizationId: ORG_A_ID,
				code: "IMP-01",
				title: "Установка дентального имплантата",
				category: "surgery",
				priceKopecks: 3_500_000n, // 35 000 ₽
				basePriceKopecks: 3_500_000n,
			});

			await tx.insert(inventoryItems).values({
				id: INVENTORY_IMPLANT_ID,
				organizationId: ORG_A_ID,
				name: "Имплант титановый 4.0x10",
				category: "implant",
				unit: "шт",
				currentQty: "10",
				unitCostKopecks: 800_000n,
			});

			// Completed visit with real payment + sandbox patient visit
			await tx.insert(visits).values([
				{
					id: VISIT_REAL_A_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_REAL_A_ID,
					status: "signed",
					signedAt: twoDaysAgo,
					isTrainingSandbox: false,
				},
				{
					id: VISIT_ZERO_BILL_A_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_REAL_A_ID,
					status: "signed",
					signedAt: threeHoursAgo,
					isTrainingSandbox: false,
				},
			]);

			await tx.insert(visitDiaries).values([
				{
					organizationId: ORG_A_ID,
					visitId: VISIT_ZERO_BILL_A_ID,
					patientId: PATIENT_REAL_A_ID,
					doctorId: DOCTOR_A_ID,
					content: "Проведена санация полости рта",
					createdAt: threeHoursAgo,
				},
				{
					organizationId: ORG_A_ID,
					visitId: VISIT_REAL_A_ID,
					patientId: PATIENT_GHOST_A_ID,
					doctorId: DOCTOR_A_ID,
					content: "Дневник при отменённом приёме (ghost visit)",
					createdAt: twoDaysAgo,
				},
			]);

			// Future appointment + Ghost cancelled appointment
			await tx.insert(appointments).values([
				{
					id: APPT_FUTURE_A_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_REAL_A_ID,
					doctorUserId: DOCTOR_A_ID,
					status: "confirmed",
					startsAt: futureTwoDays,
					endsAt: new Date(futureTwoDays.getTime() + 3_600_000),
					isTrainingSandbox: false,
				},
				{
					id: APPT_GHOST_A_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_GHOST_A_ID,
					doctorUserId: DOCTOR_A_ID,
					status: "cancelled",
					startsAt: twoDaysAgo,
					endsAt: new Date(twoDaysAgo.getTime() + 3_600_000),
					isTrainingSandbox: false,
				},
			]);

			// Real payment (120 000 kop = 1 200 RUB) + Sandbox payment (99 999 000 kop)
			// Plus off-hours payment at 03:15 UTC+3 (~00:15 UTC)
			const offHoursPaidAt = new Date(Date.UTC(2026, 11, 4, 0, 15, 0));
			await tx.insert(payments).values([
				{
					organizationId: ORG_A_ID,
					clinicId: CLINIC_A_ID,
					patientId: PATIENT_REAL_A_ID,
					visitId: VISIT_REAL_A_ID,
					method: "cash",
					status: "paid",
					amountKopecks: 120_000n,
					paidAt: twoDaysAgo,
				},
				{
					organizationId: ORG_A_ID,
					clinicId: CLINIC_A_ID,
					patientId: PATIENT_SANDBOX_A_ID,
					method: "cash",
					status: "paid",
					amountKopecks: 99_999_000n,
					paidAt: twoDaysAgo,
				},
				{
					organizationId: ORG_A_ID,
					clinicId: CLINIC_A_ID,
					patientId: PATIENT_REAL_A_ID,
					method: "card",
					status: "paid",
					amountKopecks: 250_000n,
					paidAt: offHoursPaidAt,
					note: "Оплата картой RRN 998877665544",
				},
			]);

			// Installment tranche in future + recurring monthly expense
			const contractId = fixtureUuid(NS, 91);
			await tx.insert(installmentContracts).values({
				id: contractId,
				organizationId: ORG_A_ID,
				patientId: PATIENT_REAL_A_ID,
				contractNumber: "INST-001",
				totalAmountKopecks: 300_000n,
				downPaymentKopecks: 100_000n,
				monthsCount: 2,
				paidAmountKopecks: 100_000n,
				remainingAmountKopecks: 200_000n,
				status: "active",
			});
			await tx.insert(installmentTranches).values({
				organizationId: ORG_A_ID,
				contractId,
				trancheNumber: 1,
				amountKopecks: 200_000n,
				paidAmountKopecks: 0n,
				dueDate: futureTwoDays,
				isPaid: false,
				status: "pending",
			});

			// Unattributed implant writeoff + price override invoice item
			await tx.insert(inventoryTransactions).values({
				organizationId: ORG_A_ID,
				inventoryItemId: INVENTORY_IMPLANT_ID,
				transactionType: "writeoff",
				quantityChanged: "1",
				unitCostKopecks: 800_000n,
				userId: DOCTOR_A_ID,
				createdAt: twoDaysAgo,
			});

			await tx.insert(patientInvoices).values({
				id: INVOICE_A_ID,
				organizationId: ORG_A_ID,
				clinicId: CLINIC_A_ID,
				patientId: PATIENT_REAL_A_ID,
				visitId: VISIT_REAL_A_ID,
				totalPriceKopecks: 1_000_000n,
				status: "issued",
				isTrainingSandbox: false,
			});
			await tx.insert(invoiceItems).values({
				organizationId: ORG_A_ID,
				invoiceId: INVOICE_A_ID,
				priceListItemId: SERVICE_IMPLANT_ID,
				name: "Установка дентального имплантата",
				quantity: "1",
				unitPriceKopecks: 1_000_000n,
				discountPercent: "60.00",
				totalPriceKopecks: 1_000_000n,
			});
		});

		await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B_ID,
				name: "V3-B6 Клиника Бета",
				clinicMode: "solo_doctor",
				currencyCode: "RUB",
				minorUnitDigits: 2,
				displayFractionDigits: 2,
				regulatoryProfile: "rf_323fz",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B_ID,
				organizationId: ORG_B_ID,
				name: "Филиал Бета",
				timezone: "Europe/Samara",
			});
			await tx.insert(users).values({
				id: OWNER_B_ID,
				organizationId: ORG_B_ID,
				fullName: "Владелец Бета",
				role: "owner",
				email: "v3b6-owner-b@dente.local",
				isActive: true,
			});
		});

		const sOwnerA = await issueStaffSession({
			organizationId: ORG_A_ID,
			sessionId: SESSION_OWNER_A_ID,
			user: {
				id: OWNER_A_ID,
				role: "owner",
				fullName: "Владелец Альфа",
			},
		});
		const sDirectorA = await issueStaffSession({
			organizationId: ORG_A_ID,
			sessionId: SESSION_DIRECTOR_A_ID,
			user: {
				id: DIRECTOR_A_ID,
				role: "director",
				fullName: "Директор Альфа",
			},
		});
		const sAdminA = await issueStaffSession({
			organizationId: ORG_A_ID,
			sessionId: SESSION_ADMIN_A_ID,
			user: {
				id: ADMIN_A_ID,
				role: "admin",
				fullName: "Админ Альфа",
			},
		});
		const sDoctorA = await issueStaffSession({
			organizationId: ORG_A_ID,
			sessionId: SESSION_DOCTOR_A_ID,
			user: {
				id: DOCTOR_A_ID,
				role: "doctor",
				fullName: "Врач Альфа",
			},
		});
		const sRegistrarA = await issueStaffSession({
			organizationId: ORG_A_ID,
			sessionId: SESSION_REGISTRAR_A_ID,
			user: {
				id: REGISTRAR_A_ID,
				role: "registrar",
				fullName: "Регистратор Альфа",
			},
		});
		const sOwnerB = await issueStaffSession({
			organizationId: ORG_B_ID,
			sessionId: SESSION_OWNER_B_ID,
			user: {
				id: OWNER_B_ID,
				role: "owner",
				fullName: "Владелец Бета",
			},
		});

		ownerAToken = sOwnerA.staffToken;
		directorAToken = sDirectorA.staffToken;
		adminAToken = sAdminA.staffToken;
		doctorAToken = sDoctorA.staffToken;
		registrarAToken = sRegistrarA.staffToken;
		ownerBToken = sOwnerB.staffToken;
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
	});

	test("1. PG18 Analytics Warehouse, Cohort LTV & Cashflow 30/60d: fast, integer kopecks, ignores sandbox & enforces RBAC", async () => {
		// Recompute daily facts twice -> NULL doctor_user_id must stay deduplicated via UNIQUE NULLS NOT DISTINCT
		const recomp1 = await app.inject({
			method: "POST",
			url: "/api/analytics/warehouse/recompute",
			headers: authHeaders(ownerAToken, ownerAToken, {
				"idempotency-key": crypto.randomUUID(),
			}),
			payload: {},
		});
		assert.equal(recomp1.statusCode, 200, recomp1.body);

		const recomp2 = await app.inject({
			method: "POST",
			url: "/api/analytics/warehouse/recompute",
			headers: authHeaders(ownerAToken, ownerAToken, {
				"idempotency-key": crypto.randomUUID(),
			}),
			payload: {},
		});
		assert.equal(recomp2.statusCode, 200, recomp2.body);

		// Verify sandbox payment (99_999_000 kop) was completely ignored in analytics_daily_facts
		await withTenantReadCtx(ORG_A_ID, async (tx) => {
			const facts = await tx
				.select()
				.from(analyticsDailyFacts)
				.where(eq(analyticsDailyFacts.organizationId, ORG_A_ID));
			assert.ok(facts.length >= 1);
			const totalNetKop = facts.reduce(
				(acc, f) => acc + Number(f.netRevenueKopecks),
				0,
			);
			assert.equal(
				totalNetKop,
				370_000,
				"Daily facts must sum real payments only (120_000 + 250_000) and exclude sandbox 99_999_000",
			);
		});

		// Cohort LTV query speed + accuracy
		const startedNs = process.hrtime.bigint();
		const ltvRes = await app.inject({
			method: "GET",
			url: "/api/analytics/cohorts/ltv",
			headers: authHeaders(ownerAToken, ownerAToken),
		});
		const elapsedMs = Number(process.hrtime.bigint() - startedNs) / 1_000_000;
		assert.equal(ltvRes.statusCode, 200, ltvRes.body);
		assert.ok(elapsedMs < 500, `Cohort LTV took unexpectedly long: ${elapsedMs}ms`);
		const ltvParsed = cohortsResponseSchema.parse(ltvRes.json());
		const sumLtvRevenue = ltvParsed.cohorts.reduce(
			(acc, c) => acc + c.totalRevenueKopecks,
			0,
		);
		assert.equal(sumLtvRevenue, 370_000);

		// Cashflow 30d & 60d forecast
		const cf30 = await app.inject({
			method: "GET",
			url: "/api/analytics/cashflow/forecast?horizonDays=30",
			headers: authHeaders(directorAToken, directorAToken),
		});
		assert.equal(cf30.statusCode, 200, cf30.body);
		const cf30Parsed = cashflowResponseSchema.parse(cf30.json());
		assert.equal(cf30Parsed.horizonDays, 30);
		assert.equal(cf30Parsed.dailyBuckets.length, 30);
		assert.equal(cf30Parsed.openingCashBalanceKopecks, 500_000);
		assert.ok(cf30Parsed.totalExpectedInflowKopecks >= 200_000);

		const cf60 = await app.inject({
			method: "GET",
			url: "/api/analytics/cashflow/forecast?horizonDays=60",
			headers: authHeaders(ownerAToken, ownerAToken),
		});
		assert.equal(cf60.statusCode, 200, cf60.body);
		assert.equal(cashflowResponseSchema.parse(cf60.json()).dailyBuckets.length, 60);

		// RBAC: admin / registrar / doctor must receive 403 on analytics.pnl
		for (const deniedToken of [adminAToken, registrarAToken, doctorAToken]) {
			const denied = await app.inject({
				method: "GET",
				url: "/api/analytics/cohorts/ltv",
				headers: authHeaders(deniedToken, deniedToken),
			});
			assert.equal(denied.statusCode, 403);
		}
	});

	test("2. Accounting Adjustment Notes: closed->open period guard, WORM audit & cash operation, strict owner/director RBAC", async () => {
		// Admin, doctor, registrar must be rejected 403
		for (const deniedToken of [adminAToken, doctorAToken, registrarAToken]) {
			const denied = await app.inject({
				method: "POST",
				url: "/api/accounting/adjustment-notes",
				headers: authHeaders(deniedToken, deniedToken, {
					"idempotency-key": crypto.randomUUID(),
				}),
				payload: {
					noteKind: "debit_note",
					targetClosedPeriodYm: "2026-09",
					postingOpenPeriodYm: "2026-10",
					referenceEntityType: "invoice",
					referenceEntityId: INVOICE_A_ID,
					signedDeltaKopecks: 50_000,
					reason: "Попытка корректировки без прав",
				},
			});
			assert.equal(denied.statusCode, 403);
		}

		// Targeting open period must fail 409 TargetPeriodNotClosed
		const openTargetFail = await app.inject({
			method: "POST",
			url: "/api/accounting/adjustment-notes",
			headers: authHeaders(ownerAToken, ownerAToken, {
				"idempotency-key": crypto.randomUUID(),
			}),
			payload: {
				noteKind: "credit_note",
				targetClosedPeriodYm: "2026-10",
				postingOpenPeriodYm: "2026-11",
				referenceEntityType: "invoice",
				referenceEntityId: INVOICE_A_ID,
				signedDeltaKopecks: -25_000,
				reason: "Ошибочная попытка на открытый период",
			},
		});
		assert.equal(openTargetFail.statusCode, 409, openTargetFail.body);

		// Director creates valid credit note on closed 2026-09 posted into open 2026-10
		const okRes = await app.inject({
			method: "POST",
			url: "/api/accounting/adjustment-notes",
			headers: authHeaders(directorAToken, directorAToken, {
				"idempotency-key": crypto.randomUUID(),
			}),
			payload: {
				noteKind: "credit_note",
				targetClosedPeriodYm: "2026-09",
				postingOpenPeriodYm: "2026-10",
				referenceEntityType: "invoice",
				referenceEntityId: INVOICE_A_ID,
				signedDeltaKopecks: -30_000,
				reason: "Сторно переплаты по закрытому сентябрю в октябрь",
				cashBoxId: CASH_BOX_A_ID,
			},
		});
		assert.equal(okRes.statusCode, 201, okRes.body);
		const parsed = adjustmentNoteResponseSchema.parse(okRes.json());
		assert.equal(parsed.note.signedDeltaKopecks, -30_000);
		assert.ok(parsed.note.resultingCashOperationId);
		assert.equal(parsed.cashOperation?.operationType, "expense");
		assert.equal(parsed.cashOperation?.amountKopecks, 30_000);

		// WORM audit_events row must exist
		await withTenantReadCtx(ORG_A_ID, async (tx) => {
			const logs = await tx
				.select()
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_A_ID),
						eq(auditEvents.entityType, "accounting_adjustment_note"),
						eq(auditEvents.entityId, parsed.note.id),
					),
				);
			assert.equal(logs.length, 1);
		});
	});

	test("3. Shift Handover Discrepancy: non-blocking, preserves Z-report, appends cash_operation & emits fraud alert", async () => {
		const res = await app.inject({
			method: "POST",
			url: `/api/cashbox/shifts/${SHIFT_A_ID}/handover-discrepancy`,
			headers: authHeaders(adminAToken, adminAToken, {
				"idempotency-key": crypto.randomUUID(),
			}),
			payload: {
				countedCashKopecks: 450_000,
				expectedCashKopecks: 470_000,
				resolutionMode: "pending_review",
				incomingCashierUserId: REGISTRAR_A_ID,
				comment: "Недостача 200 руб при пересчёте купюр",
			},
		});
		assert.equal(res.statusCode, 201, res.body);
		const parsed = handoverResponseSchema.parse(res.json());
		assert.equal(parsed.discrepancy.deltaKopecks, -20_000);
		assert.equal(parsed.adjustingOperation.operationType, "withdrawal");
		assert.equal(parsed.adjustingOperation.amountKopecks, 20_000);
		assert.equal(parsed.alertCreated, true);

		// Verify Z-report untouched on cash_box_shifts & alert created
		await withTenantReadCtx(ORG_A_ID, async (tx) => {
			const [shift] = await tx
				.select()
				.from(cashBoxShifts)
				.where(eq(cashBoxShifts.id, SHIFT_A_ID));
			assert.equal(shift?.zReportNumber, "Z-042");

			const alerts = await tx
				.select()
				.from(clinicAnomalyAlerts)
				.where(
					and(
						eq(clinicAnomalyAlerts.organizationId, ORG_A_ID),
						eq(clinicAnomalyAlerts.ruleCode, "shift_cash_discrepancy"),
					),
				);
			assert.equal(alerts.length, 1);
			assert.equal(alerts[0]?.estimatedExposureKopecks, 20_000n);
		});
	});

	test("4. 3-Level Acquiring Reconciliation: RRN, 180s window, amount_mismatch, terminal_only, crm_only & alert", async () => {
		const reconDate = "2026-12-03"; // > 24h old relative to 2026-12-06 -> triggers alert
		const tBase = new Date(Date.UTC(2026, 11, 3, 10, 0, 0));
		const pRrnMismatchId = fixtureUuid(NS, 101);
		const pWindowMatchId = fixtureUuid(NS, 102);
		const pCrmOnlyId = fixtureUuid(NS, 103);

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx.insert(payments).values([
				{
					id: pRrnMismatchId,
					organizationId: ORG_A_ID,
					clinicId: CLINIC_A_ID,
					patientId: PATIENT_REAL_A_ID,
					method: "card",
					status: "paid",
					amountKopecks: 150_000n,
					paidAt: tBase,
					note: "POS оплата RRN 111222333444",
				},
				{
					id: pWindowMatchId,
					organizationId: ORG_A_ID,
					clinicId: CLINIC_A_ID,
					patientId: PATIENT_REAL_A_ID,
					method: "card",
					status: "paid",
					amountKopecks: 220_000n,
					paidAt: new Date(tBase.getTime() + 120_000),
					note: "POS оплата без RRN",
				},
				{
					id: pCrmOnlyId,
					organizationId: ORG_A_ID,
					clinicId: CLINIC_A_ID,
					patientId: PATIENT_REAL_A_ID,
					method: "card",
					status: "paid",
					amountKopecks: 90_000n,
					paidAt: new Date(tBase.getTime() + 600_000),
					note: "Запись только в CRM",
				},
			]);
		});

		const recRes = await app.inject({
			method: "POST",
			url: `/api/cashbox/shifts/${SHIFT_A_ID}/acquiring-reconcile`,
			headers: authHeaders(adminAToken, adminAToken, {
				"idempotency-key": crypto.randomUUID(),
			}),
			payload: {
				provider: "sberbank",
				reconciliationDate: reconDate,
				terminalItems: [
					{
						// Level 1 match by RRN but amount mismatch (155_000 vs 150_000)
						rrn: "111222333444",
						grossAmountKopecks: 155_000,
						transactedAt: tBase.toISOString(),
					},
					{
						// Level 2 match by exact grossAmountKopecks + <=180s window (diff = 60s)
						grossAmountKopecks: 220_000,
						transactedAt: new Date(tBase.getTime() + 60_000).toISOString(),
					},
					{
						// Level 3 terminal-only unrecorded in CRM
						rrn: "777888999000",
						grossAmountKopecks: 330_000,
						transactedAt: new Date(tBase.getTime() + 900_000).toISOString(),
					},
				],
			},
		});
		assert.equal(recRes.statusCode, 201, recRes.body);
		const parsed = acquiringReconcileResponseSchema.parse(recRes.json());
		assert.equal(parsed.reconciliation.status, "discrepancy_detected");
		assert.equal(parsed.reconciliation.matchedCount, 1);
		assert.equal(parsed.reconciliation.unmatchedTerminalCount, 1);
		assert.equal(parsed.reconciliation.unmatchedCrmCount, 1);
		assert.equal(parsed.alertCreated, true);

		const statuses = parsed.items.map((i) => i.matchStatus).sort();
		assert.deepEqual(statuses, [
			"amount_mismatch",
			"crm_only_missing_on_terminal",
			"matched",
			"terminal_only_unrecorded_in_crm",
		]);

		const itemToResolve = parsed.items.find(
			(i) => i.matchStatus === "terminal_only_unrecorded_in_crm",
		);
		assert.ok(itemToResolve);
		const resolveAcqRes = await app.inject({
			method: "PATCH",
			url: `/api/cashbox/acquiring-reconciliations/${parsed.reconciliation.id}/items/${itemToResolve.id}/resolve`,
			headers: authHeaders(adminAToken, adminAToken, {
				"idempotency-key": crypto.randomUUID(),
			}),
			payload: {
				resolutionNote: "Сверка подтверждена банковской выпиской",
				resolvedStatus: "resolved",
			},
		});
		assert.equal(resolveAcqRes.statusCode, 200, resolveAcqRes.body);
	});

	test("5. Clinic Fraud Audit Engine: detects ghost visit & multi-rule anomalies, zero audit_events leak, 403 for non-owner/director", async () => {
		const scanRes = await app.inject({
			method: "POST",
			url: "/api/analytics/fraud-audit/scan",
			headers: authHeaders(ownerAToken, ownerAToken, {
				"idempotency-key": crypto.randomUUID(),
			}),
			payload: { lookbackDays: 30 },
		});
		assert.equal(scanRes.statusCode, 200, scanRes.body);
		const scanParsed = fraudScanResponseSchema.parse(scanRes.json());
		assert.equal(scanParsed.scannedRules, 9);
		assert.ok((scanParsed.byRule.ghost_visit_with_clinical_trace ?? 0) >= 1);
		assert.ok((scanParsed.byRule.completed_visit_zero_billing ?? 0) >= 1);
		assert.ok((scanParsed.byRule.unattributed_implant_writeoff ?? 0) >= 1);
		assert.ok((scanParsed.byRule.off_hours_financial_mutation ?? 0) >= 1);
		assert.ok((scanParsed.byRule.price_override_abuse ?? 0) >= 1);

		// Strict 403 for doctor / admin / registrar on analytics.fraud_audit
		for (const deniedToken of [doctorAToken, adminAToken, registrarAToken]) {
			const deniedList = await app.inject({
				method: "GET",
				url: "/api/analytics/fraud-audit/alerts",
				headers: authHeaders(deniedToken, deniedToken),
			});
			assert.equal(deniedList.statusCode, 403);
		}

		// Owner & Director get 200
		const alertsRes = await app.inject({
			method: "GET",
			url: "/api/analytics/fraud-audit/alerts",
			headers: authHeaders(directorAToken, directorAToken),
		});
		assert.equal(alertsRes.statusCode, 200, alertsRes.body);
		const alertsParsed = fraudAlertsResponseSchema.parse(alertsRes.json());
		const ghostAlert = alertsParsed.alerts.find(
			(a) => a.ruleCode === "ghost_visit_with_clinical_trace",
		);
		assert.ok(ghostAlert, "Expected ghost_visit_with_clinical_trace alert");

		// Resolve alert
		const resolveRes = await app.inject({
			method: "PATCH",
			url: `/api/analytics/fraud-audit/alerts/${ghostAlert.id}/resolve`,
			headers: authHeaders(ownerAToken, ownerAToken, {
				"idempotency-key": crypto.randomUUID(),
			}),
			payload: {
				status: "resolved",
				resolutionNote: "Проверено владельцем: визит закрыт и оплачен отдельно",
			},
		});
		assert.equal(resolveRes.statusCode, 200, resolveRes.body);

		// Zero leak into audit_events (no clinic_anomaly_alert entries in WORM audit_events)
		await withTenantReadCtx(ORG_A_ID, async (tx) => {
			const leaked = await tx
				.select()
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_A_ID),
						eq(auditEvents.entityType, "clinic_anomaly_alert"),
					),
				);
			assert.equal(leaked.length, 0);
		});
	});

	test("6. FORCE RLS isolation verification under tx-local non-superuser role on all 6 DDL 0323 tables", async () => {
		const v3b6Tables = [
			"analytics_daily_facts",
			"accounting_adjustment_notes",
			"cash_shift_handover_discrepancies",
			"acquiring_shift_reconciliations",
			"acquiring_reconciliation_items",
			"clinic_anomaly_alerts",
		] as const;

		// Cross-tenant read as ORG_B under tx-local non-superuser role returns 0 rows on all 6 tables
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B_ID, selectTables: v3b6Tables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				assert.equal((await tx.select().from(analyticsDailyFacts)).length, 0);
				assert.equal((await tx.select().from(accountingAdjustmentNotes)).length, 0);
				assert.equal(
					(await tx.select().from(cashShiftHandoverDiscrepancies)).length,
					0,
				);
				assert.equal(
					(await tx.select().from(acquiringShiftReconciliations)).length,
					0,
				);
				assert.equal(
					(await tx.select().from(acquiringReconciliationItems)).length,
					0,
				);
				assert.equal((await tx.select().from(clinicAnomalyAlerts)).length, 0);
			},
		);

		// Empty tenant context fails closed (0 rows)
		await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: v3b6Tables },
			async (tx) => {
				assert.equal((await tx.select().from(clinicAnomalyAlerts)).length, 0);
			},
		);

		// ORG_A sees its own rows under tx-local non-superuser role
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A_ID, selectTables: v3b6Tables },
			async (tx) => {
				assert.ok((await tx.select().from(analyticsDailyFacts)).length >= 1);
				assert.ok(
					(await tx.select().from(accountingAdjustmentNotes)).length >= 1,
				);
				assert.ok(
					(await tx.select().from(cashShiftHandoverDiscrepancies)).length >= 1,
				);
				assert.ok(
					(await tx.select().from(acquiringShiftReconciliations)).length >= 1,
				);
				assert.ok(
					(await tx.select().from(acquiringReconciliationItems)).length >= 1,
				);
				assert.ok((await tx.select().from(clinicAnomalyAlerts)).length >= 1);
			},
		);

		// Cross-tenant write attempt (ORG_B context trying to write ORG_A row) blocked by RLS WITH CHECK
		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_B_ID,
				selectTables: ["clinic_anomaly_alerts"],
				insertTables: ["clinic_anomaly_alerts"],
			},
			async (tx) => {
				await tx.execute(sql`SAVEPOINT sp_v3b6_cross_insert`);
				await assert.rejects(
					async () =>
						tx.execute(
							sql`INSERT INTO clinic_anomaly_alerts (organization_id, rule_code, severity, entity_type, dedupe_key) VALUES (${ORG_A_ID}::uuid, 'ledger_drift_detected', 'high', 'test', 'cross-tenant-rls-probe')`,
						),
					(err: unknown) => {
						const direct = typeof err === "object" && err !== null ? Reflect.get(err, "code") : undefined;
						const cause = typeof err === "object" && err !== null ? Reflect.get(err, "cause") : undefined;
						const causeCode = typeof cause === "object" && cause !== null ? Reflect.get(cause, "code") : undefined;
						return direct === "42501" || causeCode === "42501";
					},
				);
				await tx.execute(sql`ROLLBACK TO SAVEPOINT sp_v3b6_cross_insert`);
			},
		);

		// Cross-tenant HTTP check: Owner B cannot view Org A fraud alerts
		const orgBAlerts = await app.inject({
			method: "GET",
			url: "/api/analytics/fraud-audit/alerts",
			headers: authHeaders(ownerBToken, ownerBToken),
		});
		assert.equal(orgBAlerts.statusCode, 200);
		assert.equal(
			fraudAlertsResponseSchema.parse(orgBAlerts.json()).alerts.length,
			0,
		);
	});
});
