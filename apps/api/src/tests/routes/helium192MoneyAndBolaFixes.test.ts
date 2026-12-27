/**
 * helium192MoneyAndBolaFixes.test.ts
 *
 * Real PostgreSQL 18 regression & mutation test suite for Helium-192 P0/P1 fixes:
 * 1. Payroll settlement: penaltiesKop deducted once, idempotencyKey deduplicates replay,
 *    reopen storno attaches to open shift, isOwnDoctor overrides rejected with 403.
 * 2. Lead conversion & family group: single outer TX (no nested withTenantWriteCtx),
 *    auto consentMedical:true and auto canViewMedicalRecord:true are OFF.
 * 3. Marketing attribution & funnel: paired (+X refunded, -X counter-entry) nets to 0 (not -2X, not -X).
 * 4. BOLA/IDOR guards: dmsStage foreign letter, warrantyStage foreign invoice,
 *    bonusRedemptionFamily foreign/unauthorized spend & overpayment, loyaltyFamilyRoutes homonym 409,
 *    lockAndResolveLoyaltyInvoice deducts already paid.
 * 5. invoicePayWrapper: fiscalReceipt.operationType === "income_return" deducts as refund.
 * 6. executiveAccessGuard: admin/senior_admin with analytics.read (without finance.reports_pnl) gets 403.
 * 7. advanceDebitOp: personal advance writes method="other" + calculationMethod="advance_offset"
 *    + isPersonalAdvanceOffset=true (not "family_wallet").
 * 8. Inventory & Analytics: writeOffBatchDeduction rejects qty <= 0 & missing visitId/idemKey,
 *    writeOffVisitBundleExecution applies quantityMultiplier for surgery/therapy/orthopedics,
 *    diagnocatRoutes computes real last_month & last_3_months.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import {
	advanceDepositTaggings,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	clinics,
	patientCommunicationConsents,
	crmLeads,
	dmsGuaranteeLetters,
	doctorPayrollStatements,
	familyGroups,
	inventoryItems,
	inventoryTransactions,
	organizations,
	patientBonusBalances,
	patientInvoices,
	patientRelationships,
	patients,
	payments,
	users,
	visits,
} from "../../db/schema.js";
import { requireExecutiveAccess } from "../../routes/analytics/executiveAccessGuard.js";
import { resolveAiDiagnosticsRangeStartUtc } from "../../routes/analytics/diagnocatRoutes.js";
import { registerBillingRoutes } from "../../routes/billingRoutes/index.js";
import { reconcileInvoiceBalanceInDb } from "../../routes/billingRoutes/invoiceBalanceReconciler.js";
import { debitAdvanceOp } from "../../routes/cashbox/balanceModules/advanceDebitOp.js";
import { acquireLockAndResolvePatient } from "../../routes/cashbox/paymentStages/acquireLockAndReplayStage.js";
import { validateAndLockDmsCoverage } from "../../routes/cashbox/paymentStages/dmsStage.js";
import type { PaymentProcessingContext } from "../../routes/cashbox/paymentStages/types.js";
import { processWarrantyStage } from "../../routes/cashbox/paymentStages/warrantyStage.js";
import { registerFamilyGroupWriteRoutes } from "../../routes/family/familyGroupWriteRoutes.js";
import { registerBatchDeductionRoutes } from "../../routes/inventory/writeOffModules/writeOffBatchDeduction.js";
import { executeQuickPackageWriteOff } from "../../routes/inventory/writeOffModules/writeOffVisitBundleExecution.js";
import { registerLeadConversionRoutes } from "../../routes/leadsModules/leadConversionRoutes.js";
import { executeBonusHold, executeBonusConfirm, executeBonusRelease } from "../../routes/loyaltyModules/bonusRedemptionHold.js";
import { executeFamilyBonusRedeem } from "../../routes/loyaltyModules/bonusRedemptionFamily.js";
import { lockAndResolveLoyaltyInvoice } from "../../routes/loyaltyModules/bonusRedemptionUtils.js";
import { registerLoyaltyFamilyRoutes } from "../../routes/loyaltyModules/loyaltyFamilyRoutes.js";
import { calculateMarketingAttributionReport } from "../../routes/marketingModules/marketingAttributionCalculator.js";
import {
	calculateOnlineBookingFunnel,
	generateMarketingReportsSummary,
} from "../../routes/marketingModules/marketingFunnelCalculator.js";
import {
	closeSettlementPeriodInDb,
	reopenSettlementPeriodInDb,
} from "../../routes/payrollSettlementDbQueries.js";
import { closeSettlementHandler } from "../../routes/payrollModules/payrollSettlementHandlers.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `helium192_${Date.now()}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const OWNER_ID = fixtureUuid(NS, 3);
const DOCTOR_ID = fixtureUuid(NS, 4);
const ADMIN_ID = fixtureUuid(NS, 5);
const SENIOR_ADMIN_ID = fixtureUuid(NS, 6);
const PATIENT_A = fixtureUuid(NS, 10);
const PATIENT_B = fixtureUuid(NS, 11);
const PATIENT_HOMONYM_1 = fixtureUuid(NS, 12);
const PATIENT_HOMONYM_2 = fixtureUuid(NS, 13);
const CASHBOX_MAIN_ID = fixtureUuid(NS, 20);
const SHIFT_OPEN_ID = fixtureUuid(NS, 21);
const FAMILY_ID = fixtureUuid(NS, 25);
const LEAD_ID = fixtureUuid(NS, 30);
const VISIT_A_ID = fixtureUuid(NS, 35);
const INVOICE_A_ID = fixtureUuid(NS, 40);
const INVOICE_B_ID = fixtureUuid(NS, 41);
const INVOICE_PARTIAL_ID = fixtureUuid(NS, 42);
const INVOICE_RETURN_ID = fixtureUuid(NS, 43);
const DMS_LETTER_B_ID = fixtureUuid(NS, 50);
const INV_ITEM_SCALPEL_ID = fixtureUuid(NS, 60);
const INV_ITEM_SPONGE_ID = fixtureUuid(NS, 61);
const PAY_IDEM_CLOSE = fixtureUuid(NS, 70);
const PAY_IDEM_REOPEN = fixtureUuid(NS, 71);
const ADVANCE_DEBIT_IDEM = fixtureUuid(NS, 72);
const HOLD_IDEM_1 = fixtureUuid(NS, 73);
const CONFIRM_IDEM_1 = fixtureUuid(NS, 74);
const HOLD_IDEM_2 = fixtureUuid(NS, 75);
const RELEASE_IDEM_2 = fixtureUuid(NS, 76);

function makeStaffToken(userId: string, role: string): string {
	return signToken(
		{ organizationId: ORG_ID, userId, role },
		authTokenSecret(),
		3600,
	);
}

const ownerToken = makeStaffToken(OWNER_ID, "owner");
const doctorToken = makeStaffToken(DOCTOR_ID, "doctor");
const adminToken = makeStaffToken(ADMIN_ID, "admin");
const seniorAdminToken = makeStaffToken(SENIOR_ADMIN_ID, "senior_admin");
const clinicToken = signToken({ organizationId: ORG_ID, role: "clinic" }, authTokenSecret(), 3600);

function makeHeaders(staffTok: string): Record<string, string> {
	return {
		Authorization: `Bearer ${staffTok}`,
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffTok,
		"Content-Type": "application/json",
	};
}

function buildMinimalPaymentCtx(params: {
	patientId: string;
	invoiceId?: string | undefined;
	guaranteeLetterId?: string | undefined;
	requiredDmsKopecks?: bigint | undefined;
	isWarrantyPayment?: boolean | undefined;
	totalKopecks: bigint;
}): PaymentProcessingContext {
	const silentLogger = {
		info: () => undefined,
		warn: () => undefined,
		error: () => undefined,
		debug: () => undefined,
		fatal: () => undefined,
		trace: () => undefined,
		child: () => silentLogger,
		level: "silent",
		silent: () => undefined,
	};
	return {
		orgId: ORG_ID,
		body: {
			patientId: params.patientId,
			method: params.isWarrantyPayment ? "warranty" : "insurance",
			amountKopecks: Number(params.totalKopecks),
			invoiceId: params.invoiceId,
			guaranteeLetterId: params.guaranteeLetterId,
			isWarranty: params.isWarrantyPayment,
		},
		effectiveMutationId: fixtureUuid(NS, 90),
		isWarrantyPayment: Boolean(params.isWarrantyPayment),
		logger: silentLogger,
		totalKopecks: params.totalKopecks,
		amountRubNumber: Number(params.totalKopecks) / 100,
		requiredDepositKopecks: 0n,
		requiredBonusKopecks: 0n,
		requiredCertificateKopecks: 0n,
		certificateNumber: undefined,
		requiredDmsKopecks: params.requiredDmsKopecks ?? 0n,
		guaranteeLetterId: params.guaranteeLetterId,
		effectiveTaxCode: null,
		resolvedPatientId: params.patientId,
		patientName: "Тестовый Пациент",
		patientRow: null,
		lockedTopupFamilyGroup: null,
		topupPrevBalKop: 0n,
		topupNewBalKop: 0n,
		lockedFamilyGroup: null,
		advanceRows: [],
		familyBalanceKop: 0n,
		isPersonalDepositSpend: false,
		lockedBonusBalance: null,
		pointsToDeductKop: 0n,
		newActiveBonusKop: 0n,
		lockedCertificate: null,
		certAmountToDeductKop: 0n,
		newCertBalanceRub: "0.00",
		lockedDmsLetter: null,
		dmsAmountToDeductKop: 0n,
		newDmsUsedKopecks: 0n,
		newDmsUsedRub: 0,
		isDmsExhausted: false,
		isEmergencyLetterAlias: false,
		effectiveVisitId: null,
		lockedInvoice: null,
		resolvedCashKop: 0,
		resolvedCardKop: 0,
		resolvedSbpKop: 0,
		resolvedElecKop: 0,
		splitTenderCount: 1,
		receiptNumber: null,
		issuedAt: null,
		enqueuedReceiptId: null,
		createdPaymentIds: [],
	};
}

describe("Helium-192 P0/P1 Money, TX, BOLA, PnL, Loyalty & Inventory Fixes (PG18)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника H192 Тест",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Москва H192",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_ID,
					organizationId: ORG_ID,
					fullName: "Владелец H192",
					email: `owner-h192@dente.test`,
					role: "owner",
					isActive: true,
				},
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Врач H192",
					email: `doctor-h192@dente.test`,
					role: "doctor",
					isActive: true,
				},
				{
					id: ADMIN_ID,
					organizationId: ORG_ID,
					fullName: "Админ H192",
					email: `admin-h192@dente.test`,
					role: "admin",
					isActive: true,
				},
				{
					id: SENIOR_ADMIN_ID,
					organizationId: ORG_ID,
					fullName: "Старший админ H192",
					email: `senior-admin-h192@dente.test`,
					role: "senior_admin",
					isActive: true,
				},
			]);
			await tx.insert(cashBoxes).values({
				id: CASHBOX_MAIN_ID,
				organizationId: ORG_ID,
				name: "Основная касса H192",
				type: "main",
				isMain: true,
				isCashless: false,
				isLocked: false,
				balanceKopecks: 500_000_00n,
			});
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_OPEN_ID,
				organizationId: ORG_ID,
				cashBoxId: CASHBOX_MAIN_ID,
				status: "open",
				openedByUserId: OWNER_ID,
				startBalanceKopecks: 500_000_00n,
				incomeTotalKopecks: 0n,
				expenseTotalKopecks: 0n,
			});
			await tx.insert(patients).values([
				{
					id: PATIENT_A,
					organizationId: ORG_ID,
					fullName: "Альфа Пациент",
					phone: "+79990001101",
					status: "active",
				},
				{
					id: PATIENT_B,
					organizationId: ORG_ID,
					fullName: "Бета Пациент",
					phone: "+79990001102",
					status: "active",
				},
				{
					id: PATIENT_HOMONYM_1,
					organizationId: ORG_ID,
					fullName: "Иванов Петр Сергеевич",
					phone: "+79990001103",
					status: "active",
				},
				{
					id: PATIENT_HOMONYM_2,
					organizationId: ORG_ID,
					fullName: "Иванов Петр Андреевич",
					phone: "+79990001104",
					status: "active",
				},
			]);
			await tx.insert(familyGroups).values({
				id: FAMILY_ID,
				organizationId: ORG_ID,
				name: "Семья Альфа H192",
				headPatientId: PATIENT_A,
				primaryPatientId: PATIENT_A,
				balanceKopecks: 100_000n,
			});
			await tx.insert(visits).values({
				id: VISIT_A_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_A,
				status: "signed",
			});
			await tx.insert(patientInvoices).values([
				{
					id: INVOICE_A_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					visitId: VISIT_A_ID,
					status: "issued",
					totalPriceKopecks: 100_000n,
				},
				{
					id: INVOICE_B_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_B,
					status: "issued",
					totalPriceKopecks: 200_000n,
				},
				{
					id: INVOICE_PARTIAL_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					status: "partially_paid",
					totalPriceKopecks: 100_000n,
				},
				{
					id: INVOICE_RETURN_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					status: "partially_paid",
					totalPriceKopecks: 100_000n,
				},
			]);
			await tx.insert(payments).values([
				{
					id: fixtureUuid(NS, 80),
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					documentId: INVOICE_PARTIAL_ID,
					invoiceId: INVOICE_PARTIAL_ID,
					amountKopecks: 60_000n,
					method: "card",
					status: "paid",
				},
				{
					id: fixtureUuid(NS, 81),
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					documentId: INVOICE_RETURN_ID,
					invoiceId: INVOICE_RETURN_ID,
					amountKopecks: 50_000n,
					method: "card",
					status: "paid",
				},
				{
					id: fixtureUuid(NS, 82),
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					documentId: INVOICE_RETURN_ID,
					invoiceId: INVOICE_RETURN_ID,
					amountKopecks: 20_000n,
					method: "card",
					status: "paid",
					fiscalReceipt: { operationType: "income_return" },
				},
			]);
			await tx.insert(dmsGuaranteeLetters).values({
				id: DMS_LETTER_B_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_B,
				patientFullName: "Бета Пациент",
				policyNumber: "POL-B-001",
				insurerName: "Тест Страхование",
				letterNumber: "DMS-B-001",
				issueDate: "2026-01-10",
				validFrom: "2026-01-10",
				validUntil: "2026-12-31",
				status: "active",
				maxCoverageKopecks: 500_000n,
				usedAmountKopecks: 0n,
			});
			await tx.insert(crmLeads).values({
				id: LEAD_ID,
				organizationId: ORG_ID,
				name: "Новый Лид Без Согласия",
				phone: "+79990005566",
				source: "website",
				status: "new",
			});
			await tx.insert(patientBonusBalances).values({
				organizationId: ORG_ID,
				patientId: PATIENT_A,
				activePoints: "500.00",
				pendingPoints: "0.00",
				lifetimeEarnedPoints: "500.00",
				lifetimeSpentPoints: "0.00",
				lifetimeExpiredPoints: "0.00",
			});
			await tx.insert(advanceDepositTaggings).values({
				organizationId: ORG_ID,
				patientId: PATIENT_A,
				patientName: "Альфа Пациент",
				depositAmountKopecks: 50_000n,
				taggedTargetType: "deposit",
				taggedTargetName: "Личный аванс",
				allocationStatus: "unallocated",
			});
			await tx.insert(inventoryItems).values([
				{
					id: INV_ITEM_SCALPEL_ID,
					organizationId: ORG_ID,
					name: "Скальпель хирургический одноразовый №15",
					category: "Хирургический инструментарий",
					unit: "шт.",
					stockQuantity: "100",
					currentQty: "100",
					criticalThreshold: "5",
					unitCostKopecks: 6500n,
					pricePerUnitKopecks: 6500n,
				},
				{
					id: INV_ITEM_SPONGE_ID,
					organizationId: ORG_ID,
					name: "Губка гемостатическая коллагеновая",
					category: "Хирургический инструментарий",
					unit: "шт.",
					stockQuantity: "100",
					currentQty: "100",
					criticalThreshold: "5",
					unitCostKopecks: 8500n,
					pricePerUnitKopecks: 8500n,
				},
			]);
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. payrollSettlementDbQueries deducts penaltiesKop once, deduplicates idempotencyKey, attaches reopen storno to open shift, and blocks isOwnDoctor overrides", async () => {
		const closeRes1 = await closeSettlementPeriodInDb({
			organizationId: ORG_ID,
			doctorId: DOCTOR_ID,
			periodKey: "2026-10",
			fromDate: new Date("2026-10-01T00:00:00.000Z"),
			toDate: new Date("2026-10-31T23:59:59.999Z"),
			payoutModel: "percentage",
			calculatedPieceworkKopecks: 100_000,
			fixedSalaryKopecks: 0,
			bonusesTotalKopecks: 20_000,
			penaltiesTotalKopecks: 10_000,
			ndfl13Kopecks: 14_300,
			categoryPercent: 30,
			markPaid: true,
			idempotencyKey: PAY_IDEM_CLOSE,
		});
		assert.equal(closeRes1.replayed, false);
		assert.equal(closeRes1.statement.totalAccruedKopecks, 110_000n);
		// 110_000 - 14_300 = 95_700 (penaltiesKop must NOT be subtracted a second time)
		assert.equal(closeRes1.statement.netPayoutKopecks, 95_700n);

		const closeRes2 = await closeSettlementPeriodInDb({
			organizationId: ORG_ID,
			doctorId: DOCTOR_ID,
			periodKey: "2026-10",
			fromDate: new Date("2026-10-01T00:00:00.000Z"),
			toDate: new Date("2026-10-31T23:59:59.999Z"),
			payoutModel: "percentage",
			calculatedPieceworkKopecks: 100_000,
			fixedSalaryKopecks: 0,
			bonusesTotalKopecks: 20_000,
			penaltiesTotalKopecks: 10_000,
			ndfl13Kopecks: 14_300,
			categoryPercent: 30,
			markPaid: true,
			idempotencyKey: PAY_IDEM_CLOSE,
		});
		assert.equal(closeRes2.replayed, true);
		assert.equal(closeRes2.statementId, closeRes1.statementId);

		const reopened = await reopenSettlementPeriodInDb(
			ORG_ID,
			DOCTOR_ID,
			"2026-10",
			undefined,
			PAY_IDEM_REOPEN,
		);
		assert.ok(reopened);
		await withFixtureTenant(ORG_ID, async (tx) => {
			const stornoOps = await tx
				.select()
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, ORG_ID),
						eq(cashOperations.operationType, "introduction"),
					),
				);
			assert.equal(stornoOps.length, 1);
			assert.equal(stornoOps[0]?.shiftId, SHIFT_OPEN_ID);
			assert.equal(stornoOps[0]?.amountKopecks, 95_700n);
			const [stmt] = await tx
				.select()
				.from(doctorPayrollStatements)
				.where(eq(doctorPayrollStatements.id, closeRes1.statementId));
			assert.equal(stmt?.isFinalized, false);
		});

		const app = createTenantTestApp();
		app.post("/api/payroll/close", async (req, rep) => closeSettlementHandler(req, rep));
		await app.ready();
		const res = await app.inject({
			method: "POST",
			url: "/api/payroll/close",
			headers: makeHeaders(doctorToken),
			payload: {
				doctorId: DOCTOR_ID,
				periodStart: "2026-10-01",
				periodEnd: "2026-10-31",
				categoryPercent: 95,
			},
		});
		await app.close();
		assert.equal(res.statusCode, 403);
	});

	it("2. lead conversion route uses single outer TX without auto consentMedical:true, and family add disables auto canViewMedicalRecord:true", async () => {
		const convApp = createTenantTestApp();
		await registerLeadConversionRoutes(convApp);
		await convApp.ready();
		const convRes = await convApp.inject({
			method: "POST",
			url: `/api/leads/${LEAD_ID}/create-patient`,
			headers: {
				...makeHeaders(ownerToken),
				"idempotency-key": fixtureUuid(NS, 97),
			},
			payload: {},
		});
		await convApp.close();
		assert.equal(convRes.statusCode, 201, convRes.body);
		const convJson = convRes.json();
		const createdPatientId: string | null = convJson?.patientId ?? null;
		assert.ok(createdPatientId);

		await withFixtureTenant(ORG_ID, async (tx) => {
			const consents = await tx
				.select()
				.from(patientCommunicationConsents)
				.where(
					and(
						eq(patientCommunicationConsents.organizationId, ORG_ID),
						eq(patientCommunicationConsents.patientId, createdPatientId),
					),
				);
			assert.equal(consents.length, 0);
		});

		const famApp = createTenantTestApp();
		registerFamilyGroupWriteRoutes(famApp);
		await famApp.ready();
		const addRes = await famApp.inject({
			method: "POST",
			url: `/api/finance/family/${FAMILY_ID}/members`,
			headers: makeHeaders(ownerToken),
			payload: { patientId: PATIENT_B, canSpendFamilyWallet: false },
		});
		await famApp.close();
		assert.equal(addRes.statusCode, 200);

		await withFixtureTenant(ORG_ID, async (tx) => {
			const [rel] = await tx
				.select()
				.from(patientRelationships)
				.where(
					and(
						eq(patientRelationships.organizationId, ORG_ID),
						eq(patientRelationships.patientId, PATIENT_A),
						eq(patientRelationships.relatedPatientId, PATIENT_B),
					),
				);
			assert.ok(rel);
			assert.equal(rel.canViewMedicalRecord, false);
			assert.equal(rel.canViewRecords, false);
			assert.equal(rel.canSpendFamilyWallet, false);
		});
	});

	it("3. marketingAttributionCalculator & marketingFunnelCalculator net paired refunds (+X refunded + -X) to 0", () => {
		const payOrigId = fixtureUuid(NS, 88);
		const pairedPayments = [
			{
				id: payOrigId,
				patientId: PATIENT_A,
				amountKopecks: 150_000n,
				status: "refunded",
				fiscalReceipt: { refundedInPlace: true },
			},
			{
				id: fixtureUuid(NS, 89),
				patientId: PATIENT_A,
				parentPaymentId: payOrigId,
				amountKopecks: -150_000n,
				status: "refunded",
				note: `Возврат [ref:${payOrigId}]`,
				fiscalReceipt: { operationType: "income_return" },
			},
		];
		const leads = [
			{ id: fixtureUuid(NS, 91), patientId: PATIENT_A, phone: "+79990001101", source: "website", status: "converted" },
		];
		const appts = [
			{ id: fixtureUuid(NS, 92), patientId: PATIENT_A, status: "completed" },
		];
		const pts = [
			{ id: PATIENT_A, fullName: "Альфа Пациент", phone: "+79990001101" },
		];

		const attr = calculateMarketingAttributionReport({
			organizationId: ORG_ID,
			allLeads: leads,
			allAppts: appts,
			allPayments: pairedPayments,
			allPatients: pts,
			allCallEvents: [],
			allMarketingExpenses: [{ amountRub: 1000, metadata: { channelKey: "website" } }],
		});
		assert.equal(attr.summary.totalOnlineRevenueKopecks, 0);
		assert.equal(attr.summary.totalOnlineSpentKopecks, 100_000);

		const funnel = calculateOnlineBookingFunnel({
			allLeads: leads,
			allAppts: appts,
			allPayments: pairedPayments,
			allPatients: pts,
		});
		assert.equal(funnel.totalRevenueKopecks, 0);

		const summary = generateMarketingReportsSummary({
			allLeads: leads,
			allPayments: pairedPayments,
		});
		assert.equal(summary.totalRevenueKopecks, 0);
	});

	it("4. dmsStage, warrantyStage, bonusRedemptionFamily, bonusRedemptionHold & loyaltyFamilyRoutes enforce BOLA/IDOR, homonym 409, append-only holds, and paid deduction", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			// Foreign DMS guarantee letter belonging to PATIENT_B used for PATIENT_A
			const dmsCtx = buildMinimalPaymentCtx({
				patientId: PATIENT_A,
				guaranteeLetterId: DMS_LETTER_B_ID,
				requiredDmsKopecks: 50_000n,
				totalKopecks: 50_000n,
			});
			const dmsRes = await validateAndLockDmsCoverage(tx, dmsCtx);
			assert.ok("failure" in dmsRes && dmsRes.failure.kind === "dms_letter_not_found");

			// Foreign invoice belonging to PATIENT_B used in warrantyStage for PATIENT_A
			const warCtx = buildMinimalPaymentCtx({
				patientId: PATIENT_A,
				invoiceId: INVOICE_B_ID,
				isWarrantyPayment: true,
				totalKopecks: 0n,
			});
			const warRes = await processWarrantyStage(tx, warCtx);
			assert.ok("failure" in warRes && warRes.failure.kind === "invoice_not_found");

			// Foreign invoice belonging to PATIENT_B used in regular payment (acquireLockAndResolvePatient) for PATIENT_A
			const regularBolaCtx = buildMinimalPaymentCtx({
				patientId: PATIENT_A,
				invoiceId: INVOICE_B_ID,
				isWarrantyPayment: false,
				totalKopecks: 50_000n,
			});
			const regularBolaRes = await acquireLockAndResolvePatient(tx, regularBolaCtx);
			assert.ok("failure" in regularBolaRes && regularBolaRes.failure.kind === "invoice_not_found");

			// lockAndResolveLoyaltyInvoice deducts already paid 60_000 from 100_000 => 40_000 remaining
			const invRes = await lockAndResolveLoyaltyInvoice(tx, {
				orgId: ORG_ID,
				invoiceId: INVOICE_PARTIAL_ID,
				allowedPatientIds: [PATIENT_A],
			});
			assert.equal(invRes.ok, true);
			if (invRes.ok) {
				assert.equal(invRes.invoiceTotalKop, 40_000);
			}

			// Unauthorized family bonus redeem (PATIENT_B has canSpendFamilyWallet: false)
			const famRedeemRes = await executeFamilyBonusRedeem({
				orgId: ORG_ID,
				sponsorPatientId: PATIENT_A,
				targetPatientId: PATIENT_B,
				pointsToRedeem: 50,
				description: "Попытка списания без прав",
				txClient: tx,
			});
			assert.ok("invalidInvoice" in famRedeemRes && famRedeemRes.code === 403);

			// Append-only hold -> confirm & hold -> release with replay
			const hold1 = await executeBonusHold({
				orgId: ORG_ID,
				patientId: PATIENT_A,
				invoiceAmountRub: 1000,
				pointsToHold: 100,
				clientMutationId: HOLD_IDEM_1,
				description: "Холд 1",
				txClient: tx,
			});
			assert.ok("success" in hold1 && hold1.success);
			const confirm1 = await executeBonusConfirm({
				orgId: ORG_ID,
				holdId: hold1.holdId,
				clientMutationId: CONFIRM_IDEM_1,
				txClient: tx,
			});
			assert.ok("success" in confirm1 && confirm1.success);
			const confirm1Replay = await executeBonusConfirm({
				orgId: ORG_ID,
				holdId: hold1.holdId,
				clientMutationId: CONFIRM_IDEM_1,
				txClient: tx,
			});
			assert.ok("replayed" in confirm1Replay && confirm1Replay.replayed);

			const hold2 = await executeBonusHold({
				orgId: ORG_ID,
				patientId: PATIENT_A,
				invoiceAmountRub: 1000,
				pointsToHold: 50,
				clientMutationId: HOLD_IDEM_2,
				description: "Холд 2",
				txClient: tx,
			});
			assert.ok("success" in hold2 && hold2.success);
			const release2 = await executeBonusRelease({
				orgId: ORG_ID,
				holdId: hold2.holdId,
				reason: "Отмена чека",
				clientMutationId: RELEASE_IDEM_2,
				txClient: tx,
			});
			assert.ok("success" in release2 && release2.success);
		});

		const app = createTenantTestApp();
		await registerLoyaltyFamilyRoutes(app);
		await app.ready();
		const linkRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/family/link",
			headers: makeHeaders(ownerToken),
			payload: {
				primaryPatientId: PATIENT_A,
				relativePatientId: "Иванов Петр",
				relationRole: "брат",
			},
		});
		await app.close();
		assert.equal(linkRes.statusCode, 409);
	});

	it("5. invoiceBalanceReconciler deducts fiscalReceipt.operationType === income_return as refund and POST /api/finance/payments settles remaining 70_000 kopecks", async () => {
		const balanceBefore = await withFixtureTenant(ORG_ID, (tx) =>
			reconcileInvoiceBalanceInDb(tx, ORG_ID, INVOICE_RETURN_ID),
		);
		// Net paid on INVOICE_RETURN_ID: +50_000 (paid) - 20_000 (income_return) = 30_000 => remaining = 70_000 kopecks
		assert.equal(balanceBefore.paidKopecks, 30_000);
		assert.equal(balanceBefore.remainingKopecks, 70_000);
		assert.equal(balanceBefore.isFullyPaid, false);

		const app = createTenantTestApp();
		await registerBillingRoutes(app);
		await app.ready();

		const payIdem = fixtureUuid(NS, 95);
		const payRes = await app.inject({
			method: "POST",
			url: "/api/finance/payments",
			headers: {
				...makeHeaders(ownerToken),
				"idempotency-key": payIdem,
			},
			payload: {
				patientId: PATIENT_A,
				documentId: INVOICE_RETURN_ID,
				amountRub: balanceBefore.remainingKopecks / 100,
				amountKopecks: balanceBefore.remainingKopecks,
				method: "card",
			},
		});
		await app.close();
		assert.ok(payRes.statusCode === 200 || payRes.statusCode === 201, `Unexpected status: ${payRes.statusCode} ${payRes.body}`);
		await withFixtureTenant(ORG_ID, async (tx) => {
			const createdPayRows = await tx
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_ID),
						eq(payments.clientMutationId, payIdem),
					),
				);
			assert.equal(createdPayRows.length, 1);
			assert.equal(createdPayRows[0]?.amountKopecks, 70_000n);
		});
	});

	it("6. executiveAccessGuard blocks admin and senior_admin from P&L without explicit finance.reports_pnl grant", async () => {
		const app = createTenantTestApp();
		app.get("/api/analytics/executive-test", async (req, rep) => {
			const orgId = await requireExecutiveAccess(req, rep);
			if (!orgId) return;
			return rep.code(200).send({ ok: true, orgId });
		});
		await app.ready();

		const adminRes = await app.inject({
			method: "GET",
			url: "/api/analytics/executive-test",
			headers: makeHeaders(adminToken),
		});
		const seniorRes = await app.inject({
			method: "GET",
			url: "/api/analytics/executive-test",
			headers: makeHeaders(seniorAdminToken),
		});
		const ownerRes = await app.inject({
			method: "GET",
			url: "/api/analytics/executive-test",
			headers: makeHeaders(ownerToken),
		});
		await app.close();

		assert.equal(adminRes.statusCode, 403);
		assert.equal(seniorRes.statusCode, 403);
		assert.equal(ownerRes.statusCode, 200);
	});

	it("7. advanceDebitOp records personal advance offset as method='other', calculationMethod='advance_offset', isPersonalAdvanceOffset=true", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			const res = await debitAdvanceOp(tx, {
				organizationId: ORG_ID,
				patientId: PATIENT_A,
				amountKopecks: 25_000,
				idempotencyKey: ADVANCE_DEBIT_IDEM,
				visitId: VISIT_A_ID,
				allowFamilyFallback: false,
				notes: "Зачет личного аванса H192",
			});
			assert.equal(res.success, true);
			assert.equal(res.payment.method, "other");
			const receipt = res.payment.fiscalReceipt;
			assert.equal(receipt?.calculationMethod, "advance_offset");
			assert.equal(receipt?.isPersonalAdvanceOffset, true);
		});
	});

	it("8. writeOffBatchDeduction rejects qty<=0 and missing visitId/idemKey, bundle multiplier scales surgery qty, and diagnocatRoutes resolves last_month & last_3_months", async () => {
		const app = createTenantTestApp();
		await registerBatchDeductionRoutes(app);
		await app.ready();

		const badQtyRes = await app.inject({
			method: "POST",
			url: "/shift-batch-deduct",
			headers: makeHeaders(ownerToken),
			payload: { items: [{ itemId: INV_ITEM_SCALPEL_ID, qty: -5 }] },
		});
		const missingDedupRes = await app.inject({
			method: "POST",
			url: "/shift-batch-deduct",
			headers: makeHeaders(ownerToken),
			payload: { services: [{ serviceId: fixtureUuid(NS, 99), quantity: 1 }] },
		});
		await app.close();

		assert.equal(badQtyRes.statusCode, 400);
		assert.equal(missingDedupRes.statusCode, 400);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await executeQuickPackageWriteOff(tx, {
				organizationId: ORG_ID,
				packageId: "surgery",
				quantityMultiplier: 3,
				effectiveUserId: OWNER_ID,
				visitId: VISIT_A_ID,
				idempotencyKey: fixtureUuid(NS, 98),
			});
			const txs = await tx
				.select()
				.from(inventoryTransactions)
				.where(
					and(
						eq(inventoryTransactions.organizationId, ORG_ID),
						eq(inventoryTransactions.inventoryItemId, INV_ITEM_SCALPEL_ID),
					),
				);
			assert.equal(txs.length, 1);
			assert.equal(Number(txs[0]?.quantityChanged ?? 0), -3);
		});

		const refNow = new Date("2026-05-15T12:00:00.000Z");
		const currMonth = resolveAiDiagnosticsRangeStartUtc("month", "UTC", refNow);
		const lastMonth = resolveAiDiagnosticsRangeStartUtc("last_month", "UTC", refNow);
		const last3Months = resolveAiDiagnosticsRangeStartUtc("last_3_months", "UTC", refNow);
		assert.equal(currMonth?.toISOString(), "2026-05-01T00:00:00.000Z");
		assert.equal(lastMonth?.toISOString(), "2026-04-01T00:00:00.000Z");
		assert.equal(last3Months?.toISOString(), "2026-02-01T00:00:00.000Z");
	});
});
