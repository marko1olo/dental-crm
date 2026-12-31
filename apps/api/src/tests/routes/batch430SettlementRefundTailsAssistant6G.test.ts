/**
 * batch430SettlementRefundTailsAssistant6G.test.ts
 * Real PG18 + FORCE RLS integration suite for Batch430:
 *  1. settlementAndBomStage: partial/paired refunds via paymentRefundSql, sandbox/voided exclusion,
 *     no double deposit on isAdvanceDeposit / invoice-bound cash payments, cash clamp in split,
 *     strict RangeError on corrupt treatment_item quantity.
 *  2. refundExecutionEngine + cashboxRefundRoutes + balanceQueryService:
 *     - family_wallet refund without familyGroups fails closed (409 FamilyGroupNotFound, 0 writes)
 *     - balanceQueryService ignores legacy corrupt family_wallet_refund rows
 *     - refundedItemIds only reverts completed items when cumulative item-scoped refunds >= item net price
 *     - audit_events insert failure propagates & rolls back entire PG18 refund transaction
 *  3. assistantPayrollReports:
 *     - unconfigured assistant gets 0 kopecks & rateConfigured: false (no hardcoded 3500/150/200 ₽)
 *     - configured assistant uses uiPreferences.payroll, excludes no_show/cancelled appts & cancelled items,
 *       skips malformed roster times, handles overnight shifts & clinicTimezone boundaries
 *  4. FORCE RLS isolation via withTxLocalRlsTesterRole (NOSUPERUSER NOBYPASSRLS).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import {
	advanceDepositTaggings,
	appointments,
	auditEvents,
	cashBoxes,
	cashOperations,
	clinics,
	doctorShiftRosters,
	organizations,
	patientInvoices,
	patients,
	payments,
	serviceCatalogItems,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import { getDetailedPatientBalance } from "../../routes/cashbox/balanceModules/balanceQueryService.js";
import { handleCashRefund } from "../../routes/cashbox/cashboxRefundRoutes.js";
import { processSettlementAndBomStage } from "../../routes/cashbox/paymentStages/settlementAndBomStage.js";
import type { PaymentProcessingContext } from "../../routes/cashbox/paymentStages/types.js";
import { executeCashRefundTransaction } from "../../routes/cashbox/refundModules/refundExecutionEngine.js";
import { assistantPayrollReport } from "../../services/reports/managerReports/assistantPayrollReports.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = "b430CashAst";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 10);
const OWNER_A = fixtureUuid(NS, 11);
const DOC_A = fixtureUuid(NS, 12);
const AST_UNCONF = fixtureUuid(NS, 13);
const AST_CONF = fixtureUuid(NS, 14);
const PAT_A = fixtureUuid(NS, 20);
const PAT_SB = fixtureUuid(NS, 21);
const PAT_B = fixtureUuid(NS, 22);
const PAT_FAM_ORPHAN = fixtureUuid(NS, 23);
const BOX_MAIN_A = fixtureUuid(NS, 30);
const BOX_CASHLESS_A = fixtureUuid(NS, 31);
const SVC_XRAY = fixtureUuid(NS, 40);
const SVC_SURG = fixtureUuid(NS, 41);

function makeMockReply<T = Record<string, unknown>>() {
	let statusCode = 200;
	let body: unknown = null;
	const headers: Record<string, string> = {};
	const reply = {
		sent: false,
		code(c: number) {
			statusCode = c;
			return reply;
		},
		status(c: number) {
			statusCode = c;
			return reply;
		},
		header(name: string, value: string | number | boolean) {
			headers[name] = String(value);
			return reply;
		},
		send(data: unknown) {
			body = data;
			reply.sent = true;
			return reply;
		},
		get statusCode() {
			return statusCode;
		},
		get headers() {
			return headers;
		},
		get body() {
			return body as T;
		},
	};
	return reply;
}

function makeSettlementCtx(
	overrides: Partial<PaymentProcessingContext> & {
		effectiveVisitId: string;
		totalKopecks: bigint;
		body: PaymentProcessingContext["body"];
	},
): PaymentProcessingContext {
	return {
		orgId: ORG_A,
		effectiveMutationId: generateUuidV7(),
		isWarrantyPayment: false,
		amountRubNumber: Number(overrides.totalKopecks) / 100,
		requiredDepositKopecks: 0n,
		requiredBonusKopecks: 0n,
		requiredCertificateKopecks: 0n,
		requiredDmsKopecks: 0n,
		effectiveTaxCode: null,
		resolvedPatientId: PAT_A,
		patientName: "Пациент B430",
		patientRow: { id: PAT_A, fullName: "Пациент B430", familyGroupId: null },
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
		lockedInvoice: null,
		resolvedCashKop: Number(overrides.totalKopecks),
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

describe("Batch430: Settlement Refunds, Family Wallet Fail-Closed, Partial Item Revert, Audit Atomicity & Assistant Payroll", { concurrency: 1 }, () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_A, name: "B430 Clinic A" })
				.onConflictDoUpdate({
					target: organizations.id,
					set: { name: "B430 Clinic A" },
				});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Vladivostok Branch",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(users).values([
				{ id: OWNER_A, organizationId: ORG_A, fullName: "Владелец B430", role: "owner", isActive: true },
				{ id: DOC_A, organizationId: ORG_A, fullName: "Врач B430", role: "doctor", isActive: true },
				{
					id: AST_UNCONF,
					organizationId: ORG_A,
					fullName: "",
					role: "assistant",
					isActive: true,
				},
				{
					id: AST_CONF,
					organizationId: ORG_A,
					fullName: "Ассистентова Ольга",
					role: "nurse",
					isActive: true,
					uiPreferences: {
						payroll: {
							baseShiftRateKop: 400_000,
							radiographBonusKop: 10_000,
							surgeryAssistanceBonusKop: 30_000,
							overtimeHourlyRateKop: 60_000,
						},
					},
				},
			]);
			await tx.insert(cashBoxes).values([
				{ id: BOX_MAIN_A, organizationId: ORG_A, name: "Главная", type: "main", isMain: true, isCashless: false, balanceKopecks: 5_000_000n },
				{ id: BOX_CASHLESS_A, organizationId: ORG_A, name: "Безнал", type: "cashless", isMain: false, isCashless: true, balanceKopecks: 5_000_000n },
			]);
			await tx.insert(patients).values([
				{ id: PAT_A, organizationId: ORG_A, fullName: "Пациент B430" },
				{ id: PAT_SB, organizationId: ORG_A, fullName: "Учебный B430", isTrainingSandbox: true },
				{ id: PAT_FAM_ORPHAN, organizationId: ORG_A, fullName: "Сирота Семейный" },
			]);
			await tx.insert(serviceCatalogItems).values([
				{
					id: SVC_XRAY,
					organizationId: ORG_A,
					code: "A06.07.003",
					order804nCode: "A06.07.003",
					title: "Прицельный снимок",
					category: "imaging",
					basePriceKopecks: 50_000n,
					priceKopecks: 50_000n,
				},
				{
					id: SVC_SURG,
					organizationId: ORG_A,
					code: "A16.07.001",
					order804nCode: "A16.07.001",
					title: "Удаление зуба",
					category: "surgery",
					basePriceKopecks: 300_000n,
					priceKopecks: 300_000n,
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_B, name: "B430 Clinic B" })
				.onConflictDoUpdate({
					target: organizations.id,
					set: { name: "B430 Clinic B" },
				});
			await tx.insert(patients).values({ id: PAT_B, organizationId: ORG_B, fullName: "Чужой Пациент B" });
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. settlementAndBomStage accounts for partial & paired refunds, skips phantom deposits on advance/invoice/split, and rejects corrupt quantity", async () => {
		const visitPartialRef = fixtureUuid(NS, 100);
		const visitOverpayRef = fixtureUuid(NS, 101);
		const visitAdvance = fixtureUuid(NS, 102);
		const visitInvBound = fixtureUuid(NS, 103);
		const invBound = fixtureUuid(NS, 104);
		const visitBadQty = fixtureUuid(NS, 105);
		const visitRepay = fixtureUuid(NS, 106);
		const visitZeroQty = fixtureUuid(NS, 107);
		const origPayId = fixtureUuid(NS, 110);
		const origPay2Id = fixtureUuid(NS, 111);
		const origPayRepayId = fixtureUuid(NS, 115);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(visits).values([
				{ id: visitPartialRef, organizationId: ORG_A, patientId: PAT_A, status: "draft" },
				{ id: visitOverpayRef, organizationId: ORG_A, patientId: PAT_A, status: "draft" },
				{ id: visitAdvance, organizationId: ORG_A, patientId: PAT_A, status: "draft" },
				{ id: visitInvBound, organizationId: ORG_A, patientId: PAT_A, status: "draft" },
				{ id: visitBadQty, organizationId: ORG_A, patientId: PAT_A, status: "draft" },
				{ id: visitRepay, organizationId: ORG_A, patientId: PAT_A, status: "draft" },
				{ id: visitZeroQty, organizationId: ORG_A, patientId: PAT_A, status: "draft" },
			]);
			await tx.insert(patientInvoices).values({
				id: invBound,
				organizationId: ORG_A,
				patientId: PAT_A,
				visitId: visitInvBound,
				totalPriceKopecks: 500_000n,
				status: "issued",
			});
			await tx.insert(treatmentItems).values([
				{ organizationId: ORG_A, patientId: PAT_A, visitId: visitPartialRef, title: "Услуга 5000", quantity: "1", unitPriceKopecks: 500_000n, priceKopecks: 500_000n, status: "approved" },
				{ organizationId: ORG_A, patientId: PAT_A, visitId: visitOverpayRef, title: "Услуга 5000B", quantity: "1", unitPriceKopecks: 500_000n, priceKopecks: 500_000n, status: "approved" },
				{ organizationId: ORG_A, patientId: PAT_A, visitId: visitAdvance, title: "Услуга 1000", quantity: "1", unitPriceKopecks: 100_000n, priceKopecks: 100_000n, status: "approved" },
				{ organizationId: ORG_A, patientId: PAT_A, visitId: visitInvBound, invoiceId: invBound, title: "Услуга 3000", quantity: "1", unitPriceKopecks: 300_000n, priceKopecks: 300_000n, status: "approved" },
				{ organizationId: ORG_A, patientId: PAT_A, visitId: visitBadQty, title: "Битая строка", quantity: "1", unitPriceKopecks: 100_000n, priceKopecks: 0n, status: "approved" },
				{ organizationId: ORG_A, patientId: PAT_A, visitId: visitRepay, title: "Услуга 10000", quantity: "1", unitPriceKopecks: 1_000_000n, priceKopecks: 1_000_000n, status: "approved" },
				{ organizationId: ORG_A, patientId: PAT_A, visitId: visitZeroQty, title: "Нулевое кол-во", quantity: "1", unitPriceKopecks: 400_000n, priceKopecks: 0n, status: "approved" },
			]);
			// Partial refund: +5000 paid, -3000 refunded => net prior paid = 2000, remaining = 3000
			await tx.insert(payments).values([
				{ id: origPayId, organizationId: ORG_A, patientId: PAT_A, visitId: visitPartialRef, amountKopecks: 500_000n, method: "cash", status: "paid" },
				{ id: fixtureUuid(NS, 112), organizationId: ORG_A, patientId: PAT_A, visitId: visitPartialRef, parentPaymentId: origPayId, amountKopecks: -300_000n, method: "cash", status: "refunded" },
				// Sandbox payment must NOT reduce remaining balance
				{ id: fixtureUuid(NS, 113), organizationId: ORG_A, patientId: PAT_SB, visitId: visitPartialRef, amountKopecks: 900_000n, method: "cash", status: "paid" },
				// Paired full refund on visitOverpayRef: +5000 refundedInPlace + -5000 => net 0, remaining 5000
				{ id: origPay2Id, organizationId: ORG_A, patientId: PAT_A, visitId: visitOverpayRef, amountKopecks: 500_000n, method: "cash", status: "refunded", fiscalReceipt: { refundedInPlace: true } },
				{ id: fixtureUuid(NS, 114), organizationId: ORG_A, patientId: PAT_A, visitId: visitOverpayRef, parentPaymentId: origPay2Id, amountKopecks: -500_000n, method: "cash", status: "refunded" },
				// Re-pay after partial refund: 10 000 paid, -3 000 refunded => net 7 000, remaining 3 000
				{ id: origPayRepayId, organizationId: ORG_A, patientId: PAT_A, visitId: visitRepay, amountKopecks: 1_000_000n, method: "cash", status: "paid" },
				{ id: fixtureUuid(NS, 116), organizationId: ORG_A, patientId: PAT_A, visitId: visitRepay, parentPaymentId: origPayRepayId, amountKopecks: -300_000n, method: "cash", status: "refunded" },
			]);

			// 1a. Pay 1000 RUB cash on visitPartialRef (remaining 3000): must stay draft, 0 deposit!
			await processSettlementAndBomStage(
				tx,
				makeSettlementCtx({
					effectiveVisitId: visitPartialRef,
					totalKopecks: 100_000n,
					body: { method: "cash", isAdvanceDeposit: false },
				}),
			);
			const [v1Mid] = await tx.select().from(visits).where(eq(visits.id, visitPartialRef));
			assert.equal(v1Mid?.status, "draft", "Visit with 2000 net paid + 1000 new < 5000 must remain draft");
			const depositsMid = await tx.select().from(advanceDepositTaggings).where(eq(advanceDepositTaggings.organizationId, ORG_A));
			assert.equal(depositsMid.length, 0, "Partial payment after refund must NOT mint phantom advance deposit");

			// 1b. Pay 5500 RUB cash on visitOverpayRef (paired refund => net 0, remaining 5000): deposit MUST be 500 RUB, visit signed
			await processSettlementAndBomStage(
				tx,
				makeSettlementCtx({
					effectiveVisitId: visitOverpayRef,
					totalKopecks: 550_000n,
					body: { method: "cash", isAdvanceDeposit: false },
				}),
			);
			const [v2After] = await tx.select().from(visits).where(eq(visits.id, visitOverpayRef));
			assert.equal(v2After?.status, "signed");
			const depositsAfterOver = await tx.select().from(advanceDepositTaggings).where(eq(advanceDepositTaggings.organizationId, ORG_A));
			assert.equal(depositsAfterOver.length, 1);
			assert.equal(depositsAfterOver[0]?.depositAmountKopecks, 50_000n);

			// 1c. isAdvanceDeposit: true with visitId must NOT insert a duplicate change-to-deposit row
			await processSettlementAndBomStage(
				tx,
				makeSettlementCtx({
					effectiveVisitId: visitAdvance,
					totalKopecks: 500_000n,
					body: { method: "cash", isAdvanceDeposit: true },
				}),
			);
			const depositsAfterAdv = await tx.select().from(advanceDepositTaggings).where(eq(advanceDepositTaggings.organizationId, ORG_A));
			assert.equal(depositsAfterAdv.length, 1, "isAdvanceDeposit must NOT double-credit deposit in settlement stage");

			// 1d. Invoice-bound payment (5000 RUB invoice, 3000 RUB treatment item) must NOT credit phantom 2000 RUB deposit
			const [invRow] = await tx.select().from(patientInvoices).where(eq(patientInvoices.id, invBound));
			assert.ok(invRow);
			await processSettlementAndBomStage(
				tx,
				makeSettlementCtx({
					effectiveVisitId: visitInvBound,
					totalKopecks: 500_000n,
					lockedInvoice: invRow,
					body: { method: "cash", invoiceId: invBound, isAdvanceDeposit: false },
				}),
			);
			const depositsAfterInv = await tx.select().from(advanceDepositTaggings).where(eq(advanceDepositTaggings.organizationId, ORG_A));
			assert.equal(depositsAfterInv.length, 1, "Invoice-bound payment must NOT create phantom deposit when invoice total > visit items");

			// 1d2. Exact re-pay after partial refund: 10 000 paid - 3 000 refunded + 3 000 re-paid => signed, ZERO phantom deposit
			await processSettlementAndBomStage(
				tx,
				makeSettlementCtx({
					effectiveVisitId: visitRepay,
					totalKopecks: 300_000n,
					body: { method: "cash", isAdvanceDeposit: false },
				}),
			);
			const [vRepay] = await tx.select().from(visits).where(eq(visits.id, visitRepay));
			assert.equal(vRepay?.status, "signed", "Re-paying exact 3 000 RUB balance must settle the visit");
			const depositsAfterRepay = await tx.select().from(advanceDepositTaggings).where(eq(advanceDepositTaggings.organizationId, ORG_A));
			assert.equal(depositsAfterRepay.length, 1, "10 000 - 3 000 + 3 000 must NOT mint phantom 3 000 RUB change deposit");

			// 1d3. Defense-in-depth quantity="0" adds 0n (NOT 1 * unitPriceKopecks): paying 1 000 RUB cash credits full 1 000 RUB deposit
			// (PG18 enforces CHECK treatment_items_quantity_positive, so simulate legacy/malformed row via select proxy)
			const zeroQtyTx = new Proxy(tx, {
				get(target, prop, receiver) {
					if (prop === "select") {
						return (fields: unknown) => {
							const builder = Reflect.apply(target.select, target, [fields]);
							if (fields && typeof fields === "object" && "quantity" in fields) {
								return {
									from: () => ({
										where: async () => [
											{
												priceKopecks: 0n,
												unitPriceKopecks: 400_000n,
												discountKopecks: 0n,
												quantity: "0",
											},
										],
									}),
								};
							}
							return builder;
						};
					}
					return Reflect.get(target, prop, receiver);
				},
			});
			await processSettlementAndBomStage(
				zeroQtyTx,
				makeSettlementCtx({
					effectiveVisitId: visitZeroQty,
					totalKopecks: 100_000n,
					body: { method: "cash", isAdvanceDeposit: false },
				}),
			);
			const depositsAfterZero = await tx.select().from(advanceDepositTaggings).where(eq(advanceDepositTaggings.organizationId, ORG_A));
			assert.equal(depositsAfterZero.length, 2);
			assert.equal(depositsAfterZero[1]?.depositAmountKopecks, 100_000n, "quantity=0 must charge 0n, not 1 * unitPriceKopecks");

			// 1e. Corrupt, empty, or null quantity triggers explicit RangeError instead of NaN or silent || 1
			for (const badQty of ["abc", "", null]) {
				const badQtyTx = new Proxy(tx, {
					get(target, prop, receiver) {
						if (prop === "select") {
							return (fields: unknown) => {
								const builder = Reflect.apply(target.select, target, [fields]);
								if (fields && typeof fields === "object" && "quantity" in fields) {
									return {
										from: () => ({
											where: async () => [
												{
													priceKopecks: 0n,
													unitPriceKopecks: 100_000n,
													discountKopecks: 0n,
													quantity: badQty,
												},
											],
										}),
									};
								}
								return builder;
							};
						}
						return Reflect.get(target, prop, receiver);
					},
				});
				await assert.rejects(
					() =>
						processSettlementAndBomStage(
							badQtyTx,
							makeSettlementCtx({
								effectiveVisitId: visitBadQty,
								totalKopecks: 100_000n,
								body: { method: "cash", isAdvanceDeposit: false },
							}),
						),
					(err: unknown) =>
						err instanceof RangeError &&
						err.message.includes("Некорректное количество услуги"),
				);
			}
		});
	});

	it("2. family_wallet refund without familyGroups returns 409 FamilyGroupNotFound with 0 DB writes, and balanceQueryService excludes legacy family_wallet_refund", async () => {
		const famPayId = fixtureUuid(NS, 200);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(payments).values({
				id: famPayId,
				organizationId: ORG_A,
				patientId: PAT_FAM_ORPHAN,
				amountKopecks: 200_000n,
				method: "family_wallet",
				status: "paid",
			});
			// Seed a legitimate personal deposit and a legacy corrupt family_wallet_refund row
			await tx.insert(advanceDepositTaggings).values([
				{
					organizationId: ORG_A,
					patientId: PAT_FAM_ORPHAN,
					patientName: "Сирота Семейный",
					depositAmountKopecks: 100_000n,
					taggedTargetType: "patient_deposit",
					taggedTargetName: "Личный аванс",
					allocationStatus: "unallocated",
				},
				{
					organizationId: ORG_A,
					patientId: PAT_FAM_ORPHAN,
					patientName: "Сирота Семейный",
					depositAmountKopecks: 250_000n,
					taggedTargetType: "family_wallet_refund",
					taggedTargetName: "Битый возврат семьи",
					allocationStatus: "unallocated",
				},
			]);
		});

		const reply = makeMockReply<{ error: string }>();
		await withFixtureTenant(ORG_A, async (tx) => {
			await handleCashRefund(
				{
					headers: { "idempotency-key": generateUuidV7() },
					body: {
						amountRub: 2000,
						method: "advance_deposit",
						paymentId: famPayId,
						patientId: PAT_FAM_ORPHAN,
					},
				} as Parameters<typeof handleCashRefund>[0],
				reply as Parameters<typeof handleCashRefund>[1],
				{ organizationId: ORG_A, tx },
			);
		});
		assert.equal(reply.statusCode, 409);
		assert.equal(reply.body.error, "FamilyGroupNotFound");

		await withFixtureTenant(ORG_A, async (tx) => {
			const ops = await tx
				.select()
				.from(cashOperations)
				.where(and(eq(cashOperations.organizationId, ORG_A), eq(cashOperations.operationType, "expense")));
			assert.equal(ops.length, 0, "Failed family_wallet refund must write 0 cashOperations");
			const taggings = await tx
				.select()
				.from(advanceDepositTaggings)
				.where(eq(advanceDepositTaggings.patientId, PAT_FAM_ORPHAN));
			assert.equal(taggings.length, 2, "Failed family_wallet refund must NOT insert a new tagging row");

			const bal = await getDetailedPatientBalance(tx, ORG_A, PAT_FAM_ORPHAN);
			assert.equal(
				bal?.personalAdvanceKopecks,
				100_000,
				"balanceQueryService must exclude legacy family_wallet_refund tags from personal advance",
			);
		});
	});

	it("3. refundedItemIds keeps items completed on partial refund and reverts only when cumulative item refunds >= item price", async () => {
		const invItems = fixtureUuid(NS, 300);
		const payItems = fixtureUuid(NS, 301);
		const itemSingle = fixtureUuid(NS, 302);
		const itemA = fixtureUuid(NS, 303);
		const itemB = fixtureUuid(NS, 304);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invItems,
				organizationId: ORG_A,
				patientId: PAT_A,
				totalPriceKopecks: 1_800_000n,
				status: "paid",
			});
			await tx.insert(treatmentItems).values([
				{ id: itemSingle, organizationId: ORG_A, patientId: PAT_A, invoiceId: invItems, title: "Коронка", quantity: "1", unitPriceKopecks: 1_000_000n, priceKopecks: 1_000_000n, status: "completed" },
				{ id: itemA, organizationId: ORG_A, patientId: PAT_A, invoiceId: invItems, title: "Пломба A", quantity: "1", unitPriceKopecks: 300_000n, priceKopecks: 300_000n, status: "completed" },
				{ id: itemB, organizationId: ORG_A, patientId: PAT_A, invoiceId: invItems, title: "Пломба B", quantity: "1", unitPriceKopecks: 500_000n, priceKopecks: 500_000n, status: "completed" },
			]);
			await tx.insert(payments).values({
				id: payItems,
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: invItems,
				amountKopecks: 1_800_000n,
				method: "card",
				status: "paid",
			});
		});

		// 3a. Partial refund 2000 RUB on 10 000 RUB itemSingle -> MUST stay completed
		const r1 = await executeCashRefundTransaction(ORG_A, {
			refundKop: 200_000,
			amountRub: 2000,
			method: "card",
			invoiceId: invItems,
			paymentId: payItems,
			patientId: PAT_A,
			refundedItemIds: [itemSingle],
			effectiveMutationId: generateUuidV7(),
		});
		assert.equal(r1.kind, "ok");
		await withFixtureTenant(ORG_A, async (tx) => {
			const [ti] = await tx.select().from(treatmentItems).where(eq(treatmentItems.id, itemSingle));
			assert.equal(ti?.status, "completed", "20% refund on itemSingle MUST NOT revert it to approved");
		});

		// 3b. Partial refund 4000 RUB covering [itemA (3000), itemB (5000)] = 8000 -> NEITHER reverts
		const rPair = await executeCashRefundTransaction(ORG_A, {
			refundKop: 400_000,
			amountRub: 4000,
			method: "card",
			invoiceId: invItems,
			paymentId: payItems,
			patientId: PAT_A,
			refundedItemIds: [itemA, itemB],
			effectiveMutationId: generateUuidV7(),
		});
		assert.equal(rPair.kind, "ok");
		await withFixtureTenant(ORG_A, async (tx) => {
			const [tiA] = await tx.select().from(treatmentItems).where(eq(treatmentItems.id, itemA));
			const [tiB] = await tx.select().from(treatmentItems).where(eq(treatmentItems.id, itemB));
			assert.equal(tiA?.status, "completed", "4000 < 8000 must leave itemA completed");
			assert.equal(tiB?.status, "completed", "4000 < 8000 must leave itemB completed");
		});

		// 3c. Second refund 8000 RUB on itemSingle (2000 + 8000 = 10 000 == itemSingle price) -> REVERTS itemSingle ONLY
		const r2 = await executeCashRefundTransaction(ORG_A, {
			refundKop: 800_000,
			amountRub: 8000,
			method: "card",
			invoiceId: invItems,
			paymentId: payItems,
			patientId: PAT_A,
			refundedItemIds: [itemSingle],
			effectiveMutationId: generateUuidV7(),
		});
		assert.equal(r2.kind, "ok");
		await withFixtureTenant(ORG_A, async (tx) => {
			const [tiSingle] = await tx.select().from(treatmentItems).where(eq(treatmentItems.id, itemSingle));
			const [tiA] = await tx.select().from(treatmentItems).where(eq(treatmentItems.id, itemA));
			const [tiB] = await tx.select().from(treatmentItems).where(eq(treatmentItems.id, itemB));
			assert.equal(tiSingle?.status, "approved", "Cumulative 100% refund MUST revert itemSingle to approved");
			assert.equal(tiA?.status, "completed");
			assert.equal(tiB?.status, "completed");
		});
	});

	it("4. audit_events write failure propagates and rolls back the entire PG18 refund transaction", async () => {
		const payAuditFail = fixtureUuid(NS, 400);
		let mainBefore = 0n;
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(payments).values({
				id: payAuditFail,
				organizationId: ORG_A,
				patientId: PAT_A,
				amountKopecks: 150_000n,
				method: "cash",
				status: "paid",
			});
			const [mb] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, BOX_MAIN_A));
			mainBefore = mb?.balanceKopecks ?? 0n;
		});

		const mutId = generateUuidV7();
		await assert.rejects(
			() =>
				withFixtureTenant(ORG_A, async (tx) => {
					const wrapAuditFail = (target: typeof tx): typeof tx =>
						new Proxy(target, {
							get(obj, prop, receiver) {
								if (prop === "transaction") {
									return async (cb: (sp: typeof tx) => Promise<unknown>) =>
										obj.transaction(async (spTx) => cb(wrapAuditFail(spTx)));
								}
								if (prop === "insert") {
									return (table: unknown) => {
										if (table === auditEvents) {
											return {
												values: () => ({
													returning: async () => {
														throw new Error("SIMULATED_AUDIT_EVENTS_FAILURE");
													},
												}),
											};
										}
										return Reflect.apply(obj.insert, obj, [table]);
									};
								}
								return Reflect.get(obj, prop, receiver);
							},
						});
					const failingAuditTx = wrapAuditFail(tx);
					return executeCashRefundTransaction(
						ORG_A,
						{
							cashBoxId: BOX_MAIN_A,
							refundKop: 150_000,
							amountRub: 1500,
							method: "cash",
							paymentId: payAuditFail,
							patientId: PAT_A,
							effectiveMutationId: mutId,
						},
						failingAuditTx,
					);
				}),
			/SIMULATED_AUDIT_EVENTS_FAILURE/,
		);

		await withFixtureTenant(ORG_A, async (tx) => {
			const [mb] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, BOX_MAIN_A));
			assert.equal(mb?.balanceKopecks, mainBefore, "Cashbox balance MUST roll back on audit failure");
			const refundRows = await tx
				.select()
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_A), eq(payments.clientMutationId, mutId)));
			assert.equal(refundRows.length, 0, "Refund payment row MUST roll back on audit failure");
		});
	});

	it("5. assistantPayrollReports uses per-staff rates (0 when unconfigured), filters no_show/cancelled items, skips bad roster times, honors clinicTimezone", async () => {
		const apptOk = fixtureUuid(NS, 500);
		const apptNoShow = fixtureUuid(NS, 501);
		const apptUnconf = fixtureUuid(NS, 502);
		const apptTzBoundary = fixtureUuid(NS, 503);
		const visitOk = fixtureUuid(NS, 510);

		await withFixtureTenant(ORG_A, async (tx) => {
			// Vladivostok (+10): 2026-12-10T22:00Z == 2026-12-11T08:00+10
			await tx.insert(appointments).values([
				{
					id: apptOk,
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					patientId: PAT_A,
					doctorUserId: DOC_A,
					assistantUserId: AST_CONF,
					startsAt: new Date("2026-12-10T01:00:00Z"),
					endsAt: new Date("2026-12-10T03:00:00Z"),
					status: "completed",
				},
				{
					id: apptNoShow,
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					patientId: PAT_A,
					doctorUserId: DOC_A,
					assistantUserId: AST_CONF,
					startsAt: new Date("2026-12-11T01:00:00Z"),
					endsAt: new Date("2026-12-11T03:00:00Z"),
					status: "no_show",
				},
				{
					id: apptTzBoundary,
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					patientId: PAT_A,
					doctorUserId: DOC_A,
					assistantUserId: AST_CONF,
					startsAt: new Date("2026-12-10T22:00:00Z"),
					endsAt: new Date("2026-12-10T23:00:00Z"),
					status: "completed",
				},
				{
					id: apptUnconf,
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					patientId: PAT_A,
					doctorUserId: DOC_A,
					assistantUserId: AST_UNCONF,
					startsAt: new Date("2026-12-10T05:00:00Z"),
					endsAt: new Date("2026-12-10T08:00:00Z"),
					status: "completed",
				},
			]);
			await tx.insert(visits).values({
				id: visitOk,
				organizationId: ORG_A,
				patientId: PAT_A,
				appointmentId: apptOk,
				status: "signed",
			});
			await tx.insert(treatmentItems).values([
				{ organizationId: ORG_A, patientId: PAT_A, visitId: visitOk, serviceId: SVC_XRAY, title: "Снимок", quantity: "1", unitPriceKopecks: 50_000n, priceKopecks: 50_000n, status: "completed" },
				{ organizationId: ORG_A, patientId: PAT_A, visitId: visitOk, serviceId: SVC_XRAY, title: "Отменённый снимок", quantity: "1", unitPriceKopecks: 50_000n, priceKopecks: 50_000n, status: "cancelled" },
				{ organizationId: ORG_A, patientId: PAT_A, visitId: visitOk, serviceId: SVC_SURG, title: "Хирургия", quantity: "1", unitPriceKopecks: 300_000n, priceKopecks: 300_000n, status: "completed" },
				{ organizationId: ORG_A, patientId: PAT_A, visitId: visitOk, serviceId: SVC_SURG, title: "Отменённая хирургия", quantity: "1", unitPriceKopecks: 300_000n, priceKopecks: 300_000n, status: "cancelled" },
			]);
			await tx.insert(doctorShiftRosters).values([
				{
					id: `b430-bad-${randomUUID()}`,
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					doctorId: AST_CONF,
					doctorName: "Ассистентова Ольга",
					dateIso: "2026-12-12",
					startTime: "bad:time",
					endTime: "15:00",
					role: "nurse",
				},
				{
					id: `b430-overnight-${randomUUID()}`,
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					doctorId: AST_CONF,
					doctorName: "Ассистентова Ольга",
					dateIso: "2026-12-13",
					startTime: "22:00",
					endTime: "02:00",
					role: "nurse",
				},
			]);
		});

		const report = await assistantPayrollReport({
			organizationId: ORG_A,
			from: new Date("2026-12-09T14:00:00Z"),
			to: new Date("2026-12-14T13:59:59Z"),
			timeZone: "Asia/Vladivostok",
		});
		const unconf = report.rows.find((r) => r.assistantId === AST_UNCONF);
		const conf = report.rows.find((r) => r.assistantId === AST_CONF);
		assert.ok(unconf);
		assert.ok(conf);

		// Unconfigured assistant: NO hardcoded 3500/150/200 ₽, NO phantom name
		assert.equal(unconf.rateConfigured, false);
		assert.equal(unconf.assistantName, "");
		assert.equal(unconf.shiftsCount, 1);
		assert.equal(unconf.baseShiftPayoutKopecks, 0);
		assert.equal(unconf.grossPayoutKopecks, 0);
		assert.equal(unconf.payoutKopecks, 0);

		// Configured assistant: 3 shifts (Dec 10 apptOk, Dec 11 apptTzBoundary in Vladivostok, Dec 13 overnight 4h; bad:time Dec 12 skipped, no_show excluded)
		assert.equal(conf.rateConfigured, true);
		assert.equal(conf.appointmentsAssisted, 2);
		assert.equal(conf.shiftsCount, 3);
		assert.equal(conf.hoursWorked, 7);
		assert.equal(conf.radiographCount, 1, "Cancelled radiograph must be excluded");
		assert.equal(conf.surgeryCount, 1, "Cancelled surgery must be excluded");
		assert.equal(conf.baseShiftPayoutKopecks, 1_200_000);
		assert.equal(conf.radiographPayoutKopecks, 10_000);
		assert.equal(conf.surgeryPayoutKopecks, 30_000);
		assert.equal(conf.grossPayoutKopecks, 1_240_000);
		assert.equal(conf.ndflTaxKopecks, 161_200);
		assert.equal(conf.payoutKopecks, 1_078_800);
	});

	it("6. FORCE RLS under NOSUPERUSER NOBYPASSRLS isolates ORG_B from assistantPayrollReport and balanceQueryService", async () => {
		const res = await withTxLocalRlsTesterRole({ tenantId: ORG_A }, async (tx) => {
			const roleRows = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
				sql`select rolsuper, rolbypassrls from pg_roles where rolname = current_user`,
			);
			const balB = await getDetailedPatientBalance(tx, ORG_B, PAT_B);
			const payB = await assistantPayrollReport(
				{
					organizationId: ORG_B,
					from: new Date("2026-12-01T00:00:00Z"),
					to: new Date("2026-12-31T23:59:59Z"),
					timeZone: "Asia/Vladivostok",
				},
				tx,
			);
			return { role: roleRows.rows[0], balB, payBCount: payB.rows.length };
		});
		assert.equal(res.role?.rolsuper, false);
		assert.equal(res.role?.rolbypassrls, false);
		assert.equal(res.balB, null);
		assert.equal(res.payBCount, 0);
	});
});
