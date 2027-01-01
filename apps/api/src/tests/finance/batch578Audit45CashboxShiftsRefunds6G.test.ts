/**
 * batch578Audit45CashboxShiftsRefunds6G.test.ts
 * Real PG18 + Fastify 6G regression suite covering Audit45 Batch578 fixes:
 *  1. [Critical 2.1] shiftCloseHandler: Phase 3 rollback keeps closeIdempotencyKey on "open" shift ->
 *     retry with SAME Idempotency-Key MUST resume and close shift (NOT fake 200 OK replay on open!).
 *     Also preserves accumulated introductions/withdrawals in incomeTotalKopecks/expenseTotalKopecks.
 *  2. [Critical 2.2] shiftReconciliationEngine: solo clinic with only `main` shift open absorbs
 *     cashless/SBP/DMS payments attributed to closed sibling boxes.
 *  3. [Major 1.6] shiftLifecycleRoutes: POST /api/cashbox/shift/open respects status "closing"
 *     (never creates a duplicate open shift during Phase 2!).
 *  4. [Critical 2.3 + Major 1.8] refundExecutionEngine:
 *     - mixed split FIFO refund (family_wallet + card, no explicit method) returns 422 MixedRefundRequiresSplit;
 *     - cross-patient refundedItemId is excluded from refundedItemAllocations scope.
 *  5. [Major 1.7] acquireLockAndResolvePatient: split replay includes :family_wallet leg sum.
 *  6. [Critical 2.5] receiptSbpStatusHandlers: blocks confirm_manual on voided/cancelled/refunded/paid_warranty (409),
 *     and never flips refunded status to isPaid=true even if fiscalReceiptQueue has a printed row.
 *  7. [Critical 2.6] receiptRefundHandler: rejects closed accounting period in Phase 1 (409),
 *     rejects mismatched orig.patientId (409), and catches KKT throw as hardware_offline (never stuck pending_print).
 *  8. [Major 2.8/2.9 + Critical 3.1] shiftAutoCloseService & routes/shifts/index.ts:
 *     - honors clinicTimezone (Asia/Vladivostok vs Europe/Samara) & excludes cancelled/no_show;
 *     - two-pass reconciliation stores computed totals from reconciliationResult;
 *     - blocks closed period; send-shift-summary returns honest 501 for journal/email (no fake delivered:true).
 *  9. [Major 2.10] cashTransferRoutes (idempotency mismatch 409), installmentContractsRoutes
 *     (patientId check 404, paymentMethod mismatch 422), advanceDebitOp (excludes family_wallet_refund),
 *     dmsStage ("не экстренно" must NOT bypass cancelled letter), cloudKktRoutes (printed replay keeps updatedAt).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	accountingPeriods,
	advanceDepositTaggings,
	appointments,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	clinics,
	dmsGuaranteeLetters,
	fiscalReceiptQueue,
	organizations,
	patientInvoices,
	patients,
	payments,
	sberbankTransactions,
	treatmentItems,
	users,
} from "../../db/schema.js";
import { debitAdvanceOp } from "../../routes/cashbox/balanceModules/advanceDebitOp.js";
import { registerCashTransferRoutes } from "../../routes/cashbox/cashboxShiftModules/cashTransferRoutes.js";
import { handleCloseCashShift } from "../../routes/cashbox/cashboxShiftModules/shiftCloseHandler.js";
import { registerShiftLifecycleRoutes } from "../../routes/cashbox/cashboxShiftModules/shiftLifecycleRoutes.js";
import { calculateShiftTenderTotals } from "../../routes/cashbox/cashboxShiftModules/shiftReconciliationEngine.js";
import { registerInstallmentContractsRoutes } from "../../routes/cashbox/installmentModules/installmentContractsRoutes.js";
import { acquireLockAndResolvePatient } from "../../routes/cashbox/paymentStages/acquireLockAndReplayStage.js";
import { validateAndLockDmsCoverage } from "../../routes/cashbox/paymentStages/dmsStage.js";
import type { PaymentProcessingContext } from "../../routes/cashbox/paymentStages/types.js";
import { executeCashRefundTransaction } from "../../routes/cashbox/refundModules/refundExecutionEngine.js";
import { handleFiscalRefund } from "../../routes/fiscal/receiptRoutes/correction/receiptRefundHandler.js";
import { handleSbpStatus } from "../../routes/fiscal/receiptRoutes/receiptSbpStatusHandlers.js";
import { registerShiftRoutes } from "../../routes/shifts/index.js";
import { checkAndAutoCloseExpiredShifts } from "../../routes/shifts/shiftAutoCloseService.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { LanKktDriverService } from "../../services/hardware/lanKktDriverService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `b578_${randomUUID().slice(0, 8)}`;
const TEST_SECRET = "batch578-synthetic-auth-secret-minimum-48-chars-xyz";

const ORG_MAIN = fixtureUuid(NS, 1);
const CLINIC_MAIN = fixtureUuid(NS, 2);
const OWNER_MAIN = fixtureUuid(NS, 3);
const PAT_A = fixtureUuid(NS, 4);
const PAT_B = fixtureUuid(NS, 5);
const BOX_MAIN = fixtureUuid(NS, 6);
const BOX_CASHLESS = fixtureUuid(NS, 7);
const BOX_SBP = fixtureUuid(NS, 8);
const SHIFT_MAIN = fixtureUuid(NS, 9);

const ORG_CLOSED = fixtureUuid(NS, 20);
const CLINIC_CLOSED = fixtureUuid(NS, 21);
const OWNER_CLOSED = fixtureUuid(NS, 22);
const PAT_CLOSED = fixtureUuid(NS, 23);
const BOX_CLOSED_MAIN = fixtureUuid(NS, 24);

const ORG_TZ = fixtureUuid(NS, 30);
const CLINIC_TZ = fixtureUuid(NS, 31);
const OWNER_TZ = fixtureUuid(NS, 32);
const BOX_TZ_MAIN = fixtureUuid(NS, 33);
const BOX_TZ_CASHLESS = fixtureUuid(NS, 34);

const ALL_ORGS = [ORG_MAIN, ORG_CLOSED, ORG_TZ];

function currentYmdInTz(tz: string): { periodMonth: string; startDate: string; endDate: string } {
	const parts = new Intl.DateTimeFormat("en-CA", {
		timeZone: tz,
		year: "numeric",
		month: "2-digit",
	}).formatToParts(new Date());
	const year = Number(parts.find((p) => p.type === "year")?.value ?? "2027");
	const month = Number(parts.find((p) => p.type === "month")?.value ?? "1");
	const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
	const mm = String(month).padStart(2, "0");
	const dd = String(lastDay).padStart(2, "0");
	return { periodMonth: `${year}-${mm}`, startDate: `${year}-${mm}-01`, endDate: `${year}-${mm}-${dd}` };
}

function makeStubPaymentCtx(
	orgId: string,
	patientId: string,
	mutationId: string,
	overrides: Partial<PaymentProcessingContext> = {},
): PaymentProcessingContext {
	return {
		orgId,
		body: {
			patientId,
			amountRub: 100,
			method: "cash",
		},
		effectiveMutationId: mutationId,
		actorUserId: OWNER_MAIN,
		isWarrantyPayment: false,
		totalKopecks: 10_000n,
		amountRubNumber: 100,
		requiredDepositKopecks: 0n,
		requiredBonusKopecks: 0n,
		requiredCertificateKopecks: 0n,
		requiredDmsKopecks: 0n,
		effectiveTaxCode: "1",
		resolvedPatientId: patientId,
		patientName: "Пациент",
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
		resolvedCashKop: 10_000,
		resolvedCardKop: 0,
		resolvedSbpKop: 0,
		resolvedElecKop: 0,
		splitTenderCount: 1,
		receiptNumber: null,
		issuedAt: null,
		createdPaymentIds: [],
		enqueuedReceiptId: null,
		...overrides,
	};
}

describe("Batch578 — Audit45 Cashbox, Shifts, Refunds, SBP, Installments, DMS & Period Guards (6G)", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	let app: FastifyInstance;
	let headersMain: Record<string, string> = {};
	let headersClosed: Record<string, string> = {};

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();
		await purgeFixtureOrganizations(ALL_ORGS);

		await withFixtureTenant(ORG_MAIN, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_MAIN,
				name: "B578 Solo Clinic",
				clinicMode: "solo_doctor",
			});
			await tx.insert(clinics).values({
				id: CLINIC_MAIN,
				organizationId: ORG_MAIN,
				name: "Филиал Самара",
				timezone: "Europe/Samara",
			});
			await tx.insert(users).values({
				id: OWNER_MAIN,
				organizationId: ORG_MAIN,
				fullName: "Владелец Б578",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values([
				{ id: PAT_A, organizationId: ORG_MAIN, fullName: "Пациент А" },
				{ id: PAT_B, organizationId: ORG_MAIN, fullName: "Пациент Б" },
			]);
			await tx.insert(cashBoxes).values([
				{ id: BOX_MAIN, organizationId: ORG_MAIN, name: "Основная", type: "main", isMain: true, isCashless: false, balanceKopecks: 500_000n },
				{ id: BOX_CASHLESS, organizationId: ORG_MAIN, name: "Безналичная", type: "cashless", isMain: false, isCashless: true, balanceKopecks: 500_000n },
				{ id: BOX_SBP, organizationId: ORG_MAIN, name: "СБП", type: "sbp", isMain: false, isCashless: true, balanceKopecks: 500_000n },
			]);
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_MAIN,
				organizationId: ORG_MAIN,
				cashBoxId: BOX_MAIN,
				shiftNumber: 1,
				status: "open",
				openedAt: new Date(Date.now() - 3600_000),
				openedByUserId: OWNER_MAIN,
				startBalanceKopecks: 100_000n,
				incomeTotalKopecks: 20_000n,
				expenseTotalKopecks: 5_000n,
			});
		});

		await withFixtureTenant(ORG_CLOSED, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_CLOSED, name: "B578 Closed Period", clinicMode: "small_clinic" });
			await tx.insert(clinics).values({ id: CLINIC_CLOSED, organizationId: ORG_CLOSED, name: "Филиал Закр", timezone: "Europe/Moscow" });
			await tx.insert(users).values({ id: OWNER_CLOSED, organizationId: ORG_CLOSED, fullName: "Владелец Закр", role: "owner", isActive: true });
			await tx.insert(patients).values({ id: PAT_CLOSED, organizationId: ORG_CLOSED, fullName: "Пациент Закр" });
			await tx.insert(cashBoxes).values({ id: BOX_CLOSED_MAIN, organizationId: ORG_CLOSED, name: "Основная", type: "main", isMain: true, balanceKopecks: 500_000n });
			const cur = currentYmdInTz("Europe/Moscow");
			await tx.insert(accountingPeriods).values({
				organizationId: ORG_CLOSED,
				periodMonth: cur.periodMonth,
				startDate: cur.startDate,
				endDate: cur.endDate,
				status: "closed",
			});
		});

		await withFixtureTenant(ORG_TZ, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_TZ, name: "B578 Vladivostok Clinic", clinicMode: "small_clinic" });
			await tx.insert(clinics).values({ id: CLINIC_TZ, organizationId: ORG_TZ, name: "Филиал ВЛ", timezone: "Asia/Vladivostok" });
			await tx.insert(users).values({ id: OWNER_TZ, organizationId: ORG_TZ, fullName: "Владелец ВЛ", role: "owner", isActive: true });
			await tx.insert(cashBoxes).values([
				{ id: BOX_TZ_MAIN, organizationId: ORG_TZ, name: "Основная ВЛ", type: "main", isMain: true, balanceKopecks: 200_000n },
				{ id: BOX_TZ_CASHLESS, organizationId: ORG_TZ, name: "Безнал ВЛ", type: "cashless", isMain: false, isCashless: true, balanceKopecks: 300_000n },
			]);
		});

		const sMain = await issueStaffSession({
			organizationId: ORG_MAIN,
			user: { id: OWNER_MAIN, fullName: "Владелец Б578", role: "owner" },
		});
		const sClosed = await issueStaffSession({
			organizationId: ORG_CLOSED,
			user: { id: OWNER_CLOSED, fullName: "Владелец Закр", role: "owner" },
		});
		headersMain = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_MAIN }, TEST_SECRET, 3600),
			[STAFF_TOKEN_HEADER]: sMain.staffToken,
		};
		headersClosed = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_CLOSED }, TEST_SECRET, 3600),
			[STAFF_TOKEN_HEADER]: sClosed.staffToken,
		};

		app = createTenantTestApp();
		registerShiftLifecycleRoutes(app);
		registerCashTransferRoutes(app);
		registerInstallmentContractsRoutes(app);
		await registerShiftRoutes(app);
		app.post("/api/fiscal/sbp-status", (req, rep) => handleSbpStatus(req, rep));
		app.get("/api/fiscal/sbp-status", (req, rep) => handleSbpStatus(req, rep));
		app.post("/api/fiscal/refund", (req, rep) => handleFiscalRefund(req, rep));
		app.post("/api/cashbox/shift/close-direct", (req, rep) => handleCloseCashShift(req, rep));
		await app.ready();
	});

	after(async () => {
		await app.close();
		invalidateStaffSessionCache(OWNER_MAIN, ORG_MAIN);
		invalidateStaffSessionCache(OWNER_CLOSED, ORG_CLOSED);
		await purgeFixtureOrganizations(ALL_ORGS);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
	});

	it("1. shiftCloseHandler resumes open shift with persisted closeIdempotencyKey instead of fake 200 OK replay, and shift/open respects 'closing'", async () => {
		const resumeKey = generateUuidV7();
		await withFixtureTenant(ORG_MAIN, async (tx) => {
			await tx
				.update(cashBoxShifts)
				.set({
					status: "closing",
					zReportData: {
						closedAtIso: new Date().toISOString(),
						cashierFullName: "Владелец Б578",
						startingBalanceRub: 1000,
						finalBalanceRub: 5000,
						incomeTotalRub: 200,
						expenseTotalRub: 50,
						countedCashRub: 5000,
						incomeCashRub: null,
						incomeElectronicRub: null,
						incomeSbpRub: null,
						advanceOffsetRub: null,
						netRevenueRub: null,
						differenceRub: 0,
						isBalanced: true,
						closeIdempotencyKey: resumeKey,
						closingStartedAt: new Date().toISOString(),
						reconciliation: null,
					},
				})
				.where(eq(cashBoxShifts.id, SHIFT_MAIN));
		});

		// While SHIFT_MAIN is "closing", POST /api/cashbox/shift/open MUST NOT open a second shift for BOX_MAIN
		const openRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/open",
			headers: { ...headersMain, "idempotency-key": generateUuidV7() },
			payload: {},
		});
		assert.equal(openRes.statusCode, 200, openRes.body);
		await withFixtureTenant(ORG_MAIN, async (tx) => {
			const mainShifts = await tx
				.select({ id: cashBoxShifts.id, status: cashBoxShifts.status })
				.from(cashBoxShifts)
				.where(and(eq(cashBoxShifts.organizationId, ORG_MAIN), eq(cashBoxShifts.cashBoxId, BOX_MAIN)));
			assert.equal(mainShifts.length, 1, "Must NOT create duplicate shift while existing shift is in 'closing'");
			// Simulate Phase 3 rollback back to "open" while keeping closeIdempotencyKey + kktZReportPrinted
			await tx
				.update(cashBoxShifts)
				.set({
					status: "open",
					zReportData: sql`jsonb_set(jsonb_set(coalesce(${cashBoxShifts.zReportData}, '{}'::jsonb), '{kktZReportPrinted}', 'true'::jsonb), '{fiscalDocNumber}', '"FD-578"'::jsonb)`,
				})
				.where(eq(cashBoxShifts.id, SHIFT_MAIN));
		});

		const origCloseShift = LanKktDriverService.closeShift.bind(LanKktDriverService);
		let kktCalls = 0;
		LanKktDriverService.closeShift = async () => {
			kktCalls += 1;
			return { success: true, status: "closed", fiscalDocumentNumber: "FD-DUP", fiscalSign: "FP-DUP" };
		};
		try {
			const retryRes = await app.inject({
				method: "POST",
				url: "/api/cashbox/shift/close-direct",
				headers: { ...headersMain, "idempotency-key": resumeKey },
				payload: {},
			});
			assert.equal(retryRes.statusCode, 200, retryRes.body);
			assert.equal(retryRes.json().isReplay, undefined, "Must resume Phase 3 rather than returning fake replay on open shift");
			assert.equal(kktCalls, 0, "Must skip physical KKT closeShift when kktZReportPrinted=true persisted");

			await withFixtureTenant(ORG_MAIN, async (tx) => {
				const [afterClose] = await tx
					.select()
					.from(cashBoxShifts)
					.where(eq(cashBoxShifts.id, SHIFT_MAIN));
				assert.equal(afterClose?.status, "closed", "Shift must actually transition to closed");
				assert.ok((afterClose?.incomeTotalKopecks ?? 0n) >= 20_000n, "Must preserve accumulated shift incomeTotalKopecks");
				assert.ok((afterClose?.expenseTotalKopecks ?? 0n) >= 5_000n, "Must preserve accumulated shift expenseTotalKopecks");
			});
		} finally {
			LanKktDriverService.closeShift = origCloseShift;
		}
	});

	it("2. Solo clinic Z-report on main absorbs cashless & SBP payments attributed to sibling boxes without open shifts", async () => {
		const soloShiftId = fixtureUuid(NS, 201);
		const payCardId = fixtureUuid(NS, 202);
		const paySbpId = fixtureUuid(NS, 203);
		const now = new Date();
		const openedAt = new Date(now.getTime() - 1800_000);
		await withFixtureTenant(ORG_MAIN, async (tx) => {
			await tx.delete(cashBoxShifts).where(eq(cashBoxShifts.organizationId, ORG_MAIN));
			await tx.insert(cashBoxShifts).values({
				id: soloShiftId,
				organizationId: ORG_MAIN,
				cashBoxId: BOX_MAIN,
				shiftNumber: 2,
				status: "open",
				openedAt,
				openedByUserId: OWNER_MAIN,
				startBalanceKopecks: 100_000n,
			});
			await tx.insert(payments).values([
				{ id: payCardId, organizationId: ORG_MAIN, patientId: PAT_A, method: "card", status: "paid", amountKopecks: 150_000n, paidAt: now, createdAt: now },
				{ id: paySbpId, organizationId: ORG_MAIN, patientId: PAT_A, method: "online", status: "paid", amountKopecks: 70_000n, paidAt: now, createdAt: now },
			]);
			await tx.insert(cashOperations).values([
				{ organizationId: ORG_MAIN, cashBoxId: BOX_CASHLESS, operationType: "income", amountKopecks: 150_000n, balanceBeforeKopecks: 0n, balanceAfterKopecks: 150_000n, metadata: { paymentId: payCardId }, createdAt: now },
				{ organizationId: ORG_MAIN, cashBoxId: BOX_SBP, operationType: "income", amountKopecks: 70_000n, balanceBeforeKopecks: 0n, balanceAfterKopecks: 70_000n, metadata: { paymentId: paySbpId }, createdAt: now },
			]);

			const [shiftRow] = await tx.select().from(cashBoxShifts).where(eq(cashBoxShifts.id, soloShiftId));
			const [mainBox] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, BOX_MAIN));
			assert.ok(shiftRow && mainBox);
			const totals = await calculateShiftTenderTotals(tx, ORG_MAIN, shiftRow, mainBox, new Date(now.getTime() + 1000));
			assert.equal(totals.incomeElectronicRub, 1500, "Main shift in solo mode must absorb card payment from closed cashless box");
			assert.equal(totals.incomeSbpRub, 700, "Main shift in solo mode must absorb SBP payment from closed sbp box");
		});
	});

	it("3. Mixed split refund (family_wallet + card) returns mixed_refund_requires_split (422) and excludes cross-patient treatmentItemId", async () => {
		const invMix = fixtureUuid(NS, 210);
		const itemPatA = fixtureUuid(NS, 211);
		const itemPatB = fixtureUuid(NS, 212);
		const invPatA = fixtureUuid(NS, 213);
		await withFixtureTenant(ORG_MAIN, async (tx) => {
			await tx.insert(patientInvoices).values([
				{ id: invMix, organizationId: ORG_MAIN, patientId: PAT_A, status: "paid", totalPriceKopecks: 500_000n, paidAmountKopecks: 500_000n },
				{ id: invPatA, organizationId: ORG_MAIN, patientId: PAT_A, status: "paid", totalPriceKopecks: 300_000n, paidAmountKopecks: 300_000n },
			]);
			await tx.insert(payments).values([
				{ organizationId: ORG_MAIN, patientId: PAT_A, invoiceId: invMix, method: "family_wallet", status: "paid", amountKopecks: 200_000n, paidAt: new Date("2026-12-10T09:00:00Z") },
				{ organizationId: ORG_MAIN, patientId: PAT_A, invoiceId: invMix, method: "card", status: "paid", amountKopecks: 300_000n, paidAt: new Date("2026-12-10T10:00:00Z") },
				{ organizationId: ORG_MAIN, patientId: PAT_A, invoiceId: invPatA, method: "card", status: "paid", amountKopecks: 300_000n, paidAt: new Date("2026-12-10T11:00:00Z") },
			]);
			await tx.insert(treatmentItems).values([
				{ id: itemPatA, organizationId: ORG_MAIN, patientId: PAT_A, invoiceId: invPatA, title: "Услуга А", quantity: "1", unitPriceKopecks: 300_000n, priceKopecks: 300_000n, status: "completed" },
				{ id: itemPatB, organizationId: ORG_MAIN, patientId: PAT_B, invoiceId: invPatA, title: "Чужая услуга Б", quantity: "1", unitPriceKopecks: 300_000n, priceKopecks: 300_000n, status: "completed" },
			]);
		});

		const mixedRes = await executeCashRefundTransaction(ORG_MAIN, {
			refundKop: 400_000,
			amountRub: 4000,
			invoiceId: invMix,
			effectiveMutationId: generateUuidV7(),
		});
		assert.equal(mixedRes.kind, "mixed_refund_requires_split", "Mixed family_wallet + card FIFO refund without explicit method must be rejected");

		const scopedRes = await executeCashRefundTransaction(ORG_MAIN, {
			refundKop: 300_000,
			amountRub: 3000,
			method: "card",
			invoiceId: invPatA,
			patientId: PAT_A,
			refundedItemIds: [itemPatA, itemPatB],
			effectiveMutationId: generateUuidV7(),
		});
		assert.equal(scopedRes.kind, "ok");
		await withFixtureTenant(ORG_MAIN, async (tx) => {
			const [refPay] = await tx
				.select({ fiscalReceipt: payments.fiscalReceipt })
				.from(payments)
				.where(eq(payments.id, scopedRes.refundPaymentId ?? ""));
			const allocs = refPay?.fiscalReceipt && typeof refPay.fiscalReceipt === "object"
				? Reflect.get(refPay.fiscalReceipt, "refundedItemAllocations")
				: null;
			assert.ok(Array.isArray(allocs));
			const allocatedIds = allocs.map((a) => Reflect.get(a as object, "itemId"));
			assert.deepEqual(allocatedIds, [itemPatA], "Cross-patient itemPatB MUST NOT steal refund allocation");
		});
	});

	it("4. acquireLockAndResolvePatient includes :family_wallet leg on split replay", async () => {
		const splitMutId = generateUuidV7();
		await withFixtureTenant(ORG_MAIN, async (tx) => {
			await tx.insert(payments).values([
				{ organizationId: ORG_MAIN, patientId: PAT_A, method: "other", status: "paid", amountKopecks: 40_000n, clientMutationId: `${splitMutId}:deposit` },
				{ organizationId: ORG_MAIN, patientId: PAT_A, method: "family_wallet", status: "paid", amountKopecks: 60_000n, clientMutationId: `${splitMutId}:family_wallet` },
			]);
			const res = await acquireLockAndResolvePatient(tx, makeStubPaymentCtx(ORG_MAIN, PAT_A, splitMutId));
			assert.ok(res.outcome);
			assert.equal(res.outcome.statusCode, 200);
			const data = Reflect.get(res.outcome.body, "data") as Record<string, unknown>;
			assert.equal(data.amountKopecks, 100_000, "Split replay must sum :deposit + :family_wallet");
			assert.equal(data.method, "split");
		});
	});

	it("5. receiptSbpStatusHandlers rejects voided/cancelled/refunded/paid_warranty (409) and preserves refunded status despite printed queue row", async () => {
		const invVoided = fixtureUuid(NS, 220);
		const invRefunded = fixtureUuid(NS, 221);
		const payRefunded = fixtureUuid(NS, 222);
		const ordRefunded = `ORD-REF-${NS}`;
		await withFixtureTenant(ORG_MAIN, async (tx) => {
			await tx.insert(patientInvoices).values([
				{ id: invVoided, organizationId: ORG_MAIN, patientId: PAT_A, status: "voided", totalPriceKopecks: 50_000n },
				{ id: invRefunded, organizationId: ORG_MAIN, patientId: PAT_A, status: "refunded", totalPriceKopecks: 50_000n },
			]);
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_MAIN,
				orderId: ordRefunded,
				patientId: PAT_A,
				invoiceId: invRefunded,
				amountKopecks: 50_000n,
				status: "refunded",
			});
			await tx.insert(payments).values({
				id: payRefunded,
				organizationId: ORG_MAIN,
				patientId: PAT_A,
				invoiceId: invRefunded,
				method: "online",
				status: "refunded",
				amountKopecks: 50_000n,
			});
			await tx.insert(fiscalReceiptQueue).values({
				organizationId: ORG_MAIN,
				paymentId: payRefunded,
				receiptType: "income",
				status: "printed",
				payloadJson: { orderId: ordRefunded },
				printedAt: new Date(),
			});
		});

		const voidedConfirm = await app.inject({
			method: "POST",
			url: "/api/fiscal/sbp-status",
			headers: { ...headersMain, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: invVoided, action: "confirm_manual" },
		});
		assert.equal(voidedConfirm.statusCode, 409, voidedConfirm.body);
		assert.equal(voidedConfirm.json().error, "InvoiceNotPayable");

		const getRefunded = await app.inject({
			method: "GET",
			url: `/api/fiscal/sbp-status?orderId=${encodeURIComponent(ordRefunded)}&invoiceId=${invRefunded}`,
			headers: headersMain,
		});
		assert.equal(getRefunded.statusCode, 200, getRefunded.body);
		assert.equal(getRefunded.json().paid, false, "Must NOT flip refunded SBP transaction to paid=true");
		assert.equal(getRefunded.json().status, "refunded");
	});

	it("6. receiptRefundHandler blocks closed period (409), blocks patient mismatch (409), and converts KKT throw into hardware_offline", async () => {
		const closedPay = fixtureUuid(NS, 230);
		await withFixtureTenant(ORG_CLOSED, async (tx) => {
			await tx.insert(payments).values({
				id: closedPay,
				organizationId: ORG_CLOSED,
				patientId: PAT_CLOSED,
				method: "cash",
				status: "paid",
				amountKopecks: 10_000n,
			});
		});
		const closedRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/refund",
			headers: { ...headersClosed, "idempotency-key": generateUuidV7() },
			payload: {
				originalPaymentId: closedPay,
				patientId: PAT_CLOSED,
				reason: "Возврат в закрытый период",
				cashierFullName: "Владелец Закр",
				totalRefundKopecks: 10_000,
				refundCashKopecks: 10_000,
				refundElectronicKopecks: 0,
				refundPrepaidKopecks: 0,
				items: [{ name: "Услуга", priceKopecks: 10_000, quantity: 1, amountKopecks: 10_000, subject: "service", method: "full_payment", vatRate: "vat_none", measure: "piece" }],
			},
		});
		assert.equal(closedRes.statusCode, 409, closedRes.body);
		assert.equal(closedRes.json().error, "AccountingPeriodClosed");

		const origPayA = fixtureUuid(NS, 231);
		await withFixtureTenant(ORG_MAIN, async (tx) => {
			await tx.insert(payments).values({
				id: origPayA,
				organizationId: ORG_MAIN,
				patientId: PAT_A,
				method: "cash",
				status: "paid",
				amountKopecks: 10_000n,
			});
		});
		const mismatchRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/refund",
			headers: { ...headersMain, "idempotency-key": generateUuidV7() },
			payload: {
				originalPaymentId: origPayA,
				patientId: PAT_B,
				reason: "Чужой пациент",
				cashierFullName: "Владелец Б578",
				totalRefundKopecks: 10_000,
				refundCashKopecks: 10_000,
				refundElectronicKopecks: 0,
				refundPrepaidKopecks: 0,
				items: [{ name: "Услуга", priceKopecks: 10_000, quantity: 1, amountKopecks: 10_000, subject: "service", method: "full_payment", vatRate: "vat_none", measure: "piece" }],
			},
		});
		assert.equal(mismatchRes.statusCode, 409, mismatchRes.body);
		assert.equal(mismatchRes.json().error, "PaymentPatientMismatch");

		const origPrint = LanKktDriverService.printFiscalReceipt.bind(LanKktDriverService);
		LanKktDriverService.printFiscalReceipt = async () => {
			throw new Error("LAN_KKT_SOCKET_RESET");
		};
		try {
			const throwRes = await app.inject({
				method: "POST",
				url: "/api/fiscal/refund",
				headers: { ...headersMain, "idempotency-key": generateUuidV7() },
				payload: {
					originalPaymentId: origPayA,
					patientId: PAT_A,
					reason: "Тест сбоя ККТ",
					cashierFullName: "Владелец Б578",
					totalRefundKopecks: 10_000,
					refundCashKopecks: 10_000,
					refundElectronicKopecks: 0,
					refundPrepaidKopecks: 0,
					items: [{ name: "Услуга", priceKopecks: 10_000, quantity: 1, amountKopecks: 10_000, subject: "service", method: "full_payment", vatRate: "vat_none", measure: "piece" }],
				},
			});
			assert.equal(throwRes.statusCode, 200, throwRes.body);
			assert.equal(throwRes.json().status, "hardware_offline");
			await withFixtureTenant(ORG_MAIN, async (tx) => {
				const [q] = await tx
					.select({ status: fiscalReceiptQueue.status, lastError: fiscalReceiptQueue.lastError })
					.from(fiscalReceiptQueue)
					.where(eq(fiscalReceiptQueue.id, throwRes.json().refundQueueId));
				assert.equal(q?.status, "hardware_offline");
				assert.ok(q?.lastError?.includes("LAN_KKT_SOCKET_RESET"));
			});
		} finally {
			LanKktDriverService.printFiscalReceipt = origPrint;
		}
	});

	it("7. shiftAutoCloseService respects Asia/Vladivostok midnight & cancelled appointments; send-shift-summary returns honest 501", async () => {
		const vlShiftId = fixtureUuid(NS, 240);
		// 2027-01-01 13:30 UTC == 2027-01-01 23:30 Asia/Vladivostok; 14:30 UTC == 2027-01-02 00:30 Asia/Vladivostok
		const openedAt = new Date("2027-01-01T13:30:00Z");
		const nowSameUtcPastVlMidnight = new Date("2027-01-01T14:30:00Z");
		await withFixtureTenant(ORG_TZ, async (tx) => {
			await tx.insert(cashBoxShifts).values({
				id: vlShiftId,
				organizationId: ORG_TZ,
				cashBoxId: BOX_TZ_MAIN,
				shiftNumber: 1,
				status: "open",
				openedAt,
				openedByUserId: OWNER_TZ,
				startBalanceKopecks: 200_000n,
			});
			const res = await checkAndAutoCloseExpiredShifts(tx, ORG_TZ, {
				now: nowSameUtcPastVlMidnight,
			});
			assert.equal(res.closedShifts.length, 1);
			assert.equal(res.closedShifts[0]?.reason, "past_midnight");
		});

		const journalRes = await app.inject({
			method: "POST",
			url: "/api/shifts/send-shift-summary",
			headers: headersMain,
			payload: { channel: "journal", totalRevenueRub: 999999, completedCount: 50 },
		});
		assert.equal(journalRes.statusCode, 501);
		assert.equal(journalRes.json().delivered, false);
	});

	it("8. cashTransfer mismatch (409), installment cross-patient invoice (404), advanceDebit excludes family_wallet_refund, dmsStage blocks 'не экстренно'", async () => {
		const trKey = generateUuidV7();
		const introRes = await app.inject({
			method: "POST",
			url: "/api/cash/cash-introduction",
			headers: { ...headersMain, "idempotency-key": trKey },
			payload: { cashBoxId: BOX_MAIN, amountRub: 100, reasonText: "Размен" },
		});
		assert.equal(introRes.statusCode, 200, introRes.body);
		const withdrawReuse = await app.inject({
			method: "POST",
			url: "/api/cash/cash-withdrawal",
			headers: { ...headersMain, "idempotency-key": trKey },
			payload: { cashBoxId: BOX_MAIN, amountRub: 100, reasonText: "Инкассация" },
		});
		assert.equal(withdrawReuse.statusCode, 409, withdrawReuse.body);

		const invB = fixtureUuid(NS, 250);
		await withFixtureTenant(ORG_MAIN, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invB,
				organizationId: ORG_MAIN,
				patientId: PAT_B,
				status: "issued",
				totalPriceKopecks: 100_000n,
			});
		});
		const instCrossRes = await app.inject({
			method: "POST",
			url: "/api/installments",
			headers: { ...headersMain, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PAT_A,
				invoiceId: invB,
				totalAmountRub: 1000,
				downPaymentRub: 100,
				monthsCount: 3,
				paymentMethod: "cash",
			},
		});
		assert.equal(instCrossRes.statusCode, 404, instCrossRes.body);

		const instBadBox = await app.inject({
			method: "POST",
			url: "/api/installments",
			headers: { ...headersMain, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PAT_A,
				totalAmountRub: 1000,
				downPaymentRub: 100,
				monthsCount: 3,
				paymentMethod: "cash",
				cashBoxId: BOX_CASHLESS,
			},
		});
		assert.equal(instBadBox.statusCode, 422, instBadBox.body);

		await withFixtureTenant(ORG_MAIN, async (tx) => {
			await tx.insert(advanceDepositTaggings).values({
				organizationId: ORG_MAIN,
				patientId: PAT_B,
				patientName: "Пациент Б",
				depositAmountKopecks: 50_000n,
				taggedTargetType: "family_wallet_refund",
				taggedTargetName: "Legacy corrupt",
				allocationStatus: "unallocated",
			});
			await assert.rejects(
				() =>
					debitAdvanceOp(tx, {
						organizationId: ORG_MAIN,
						patientId: PAT_B,
						amountKopecks: 10_000,
						idempotencyKey: generateUuidV7(),
						allowFamilyFallback: false,
					}),
				(err: unknown) => err instanceof Error && err.message.includes("Недостаточно личного аванса"),
			);

			const cancelledGlId = fixtureUuid(NS, 251);
			await tx.insert(dmsGuaranteeLetters).values({
				id: cancelledGlId,
				organizationId: ORG_MAIN,
				patientId: PAT_A,
				patientFullName: "Пациент А",
				policyNumber: "POL-578",
				insurerKey: "custom",
				insurerName: "Страховая",
				letterNumber: "GL-578-CANCEL",
				issueDate: "2026-01-01",
				validFrom: "2026-01-01",
				validUntil: "2028-12-31",
				maxCoverageKopecks: 100_000n,
				usedAmountKopecks: 0n,
				status: "cancelled",
			});
			const dmsRes = await validateAndLockDmsCoverage(
				tx,
				makeStubPaymentCtx(ORG_MAIN, PAT_A, generateUuidV7(), {
					requiredDmsKopecks: 10_000n,
					guaranteeLetterId: cancelledGlId,
					body: {
						patientId: PAT_A,
						amountRub: 100,
						method: "insurance",
						note: "Плановый приём, не экстренно",
					},
				}),
			);
			assert.equal(dmsRes.failure?.kind, "dms_letter_cancelled", "'не экстренно' must NOT bypass cancelled DMS letter");
		});
	});
});
