import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import {
	kopecksToRubles,
} from "@dental/shared";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import {
	advanceDepositTaggings,
	dmsGuaranteeLetters,
	familyGroups,
	organizations,
	patients,
	payments,
	treatmentItems,
} from "../../db/schema.js";
import { debitAdvanceOp } from "../../routes/cashbox/balanceModules/advanceDebitOp.js";
import { acquireLockAndResolvePatient } from "../../routes/cashbox/paymentStages/acquireLockAndReplayStage.js";
import { processDepositAndFamilyStage } from "../../routes/cashbox/paymentStages/depositAndFamilyStage.js";
import { validateAndLockDmsCoverage } from "../../routes/cashbox/paymentStages/dmsStage.js";
import { processFiscalQueueStage } from "../../routes/cashbox/paymentStages/fiscalQueueStage.js";
import { processSplitAllocationStage } from "../../routes/cashbox/paymentStages/splitAllocationStage.js";
import type { PaymentProcessingContext } from "../../routes/cashbox/paymentStages/types.js";
import { validatePaymentInput } from "../../routes/cashbox/paymentStages/validatePaymentInputStage.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = "batch332BigInt";
const ORG_ID = fixtureUuid(NS, 1);
const FAMILY_ID = fixtureUuid(NS, 2);
const FAMILY_SAFE_ID = fixtureUuid(NS, 3);
const FAMILY_OVER_ID = fixtureUuid(NS, 4);
const PATIENT_FAMILY_ID = fixtureUuid(NS, 10);
const PATIENT_CHARGE_PRICE_OVER = fixtureUuid(NS, 11);
const PATIENT_CHARGE_DISC_OVER = fixtureUuid(NS, 12);
const PATIENT_PAY_OVER = fixtureUuid(NS, 13);
const PATIENT_MAX_SAFE = fixtureUuid(NS, 14);
const PATIENT_DMS_ID = fixtureUuid(NS, 15);
const PATIENT_ADV_OVER = fixtureUuid(NS, 16);
const PATIENT_FAM_DEBIT = fixtureUuid(NS, 17);
const PATIENT_REPLAY_SINGLE = fixtureUuid(NS, 18);
const PATIENT_REPLAY_SPLIT = fixtureUuid(NS, 19);
const PATIENT_REPLAY_FAM = fixtureUuid(NS, 20);
const PATIENT_SPLIT_OK = fixtureUuid(NS, 21);

const DMS_EXHAUSTED_ID = fixtureUuid(NS, 30);
const DMS_SHORT_ID = fixtureUuid(NS, 31);
const DMS_AVAIL_OVER_ID = fixtureUuid(NS, 32);
const DMS_OK_ID = fixtureUuid(NS, 33);

const PAYMENT_FISCAL_ID = fixtureUuid(NS, 40);
const PAYMENT_REPLAY_SINGLE_ID = fixtureUuid(NS, 41);
const PAYMENT_REPLAY_SPLIT_1 = fixtureUuid(NS, 42);
const PAYMENT_REPLAY_SPLIT_2 = fixtureUuid(NS, 43);
const PAYMENT_REPLAY_FAM_ID = fixtureUuid(NS, 44);

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER); // 9007199254740991n
const OVER_SAFE_A = 9007199254740993n; // 2^53 + 1 -> Number() silently rounds to 9007199254740992
const OVER_SAFE_B = 9007199254740995n; // 2^53 + 3 -> Number() rounds to 9007199254740996
const NEG_OVER_SAFE = -9007199254740993n;

const REPLAY_SINGLE_MUT = "mut-b332-replay-single";
const REPLAY_SPLIT_MUT = "mut-b332-replay-split";
const REPLAY_FAM_MUT = "mut-b332-replay-fam";

function makeCtx(
	overrides: Partial<PaymentProcessingContext> = {},
): PaymentProcessingContext {
	return {
		orgId: ORG_ID,
		body: {
			patientId: PATIENT_SPLIT_OK,
			amountRub: 100,
			method: "card",
			clientMutationId: `mut-b332-${randomUUID()}`,
		},
		effectiveMutationId: `mut-b332-${randomUUID()}`,
		actorUserId: null,
		isWarrantyPayment: false,
		totalKopecks: 10000n,
		amountRubNumber: 100,
		requiredDepositKopecks: 0n,
		requiredBonusKopecks: 0n,
		requiredCertificateKopecks: 0n,
		requiredDmsKopecks: 0n,
		effectiveTaxCode: null,
		resolvedPatientId: PATIENT_SPLIT_OK,
		patientName: "Тестовый Пациент B332",
		patientRow: {
			id: PATIENT_SPLIT_OK,
			fullName: "Тестовый Пациент B332",
			familyGroupId: null,
		},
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
		...overrides,
	};
}

describe("Batch332: Cashbox paymentStages & advanceDebitOp safe bigint conversions", { concurrency: 1 }, () => {
	let familySafeRow: typeof familyGroups.$inferSelect;
	let paymentFiscalRow: typeof payments.$inferSelect;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника проверки безопасных BigInt кассы",
			});

			const [safeFg] = await tx
				.insert(familyGroups)
				.values([
					{
						id: FAMILY_ID,
						organizationId: ORG_ID,
						name: "Семья Оверфлоу Тест",
						balance: "10000.00",
						balanceKopecks: 1000000n,
						headPatientId: PATIENT_FAMILY_ID,
					},
					{
						id: FAMILY_SAFE_ID,
						organizationId: ORG_ID,
						name: "Семья Обычная Тест",
						balance: "10000.00",
						balanceKopecks: 1000000n,
						headPatientId: PATIENT_FAM_DEBIT,
					},
					{
						id: FAMILY_OVER_ID,
						organizationId: ORG_ID,
						name: "Семья Большой Баланс",
						balance: "0.00",
						balanceKopecks: OVER_SAFE_A,
						headPatientId: PATIENT_REPLAY_FAM,
					},
				])
				.returning();
			assert.ok(safeFg);
			familySafeRow = safeFg;

			await tx.insert(patients).values([
				{ id: PATIENT_FAMILY_ID, organizationId: ORG_ID, fullName: "Пациент Семья", familyGroupId: FAMILY_ID },
				{ id: PATIENT_CHARGE_PRICE_OVER, organizationId: ORG_ID, fullName: "Пациент Цена Овер" },
				{ id: PATIENT_CHARGE_DISC_OVER, organizationId: ORG_ID, fullName: "Пациент Скидка Овер" },
				{ id: PATIENT_PAY_OVER, organizationId: ORG_ID, fullName: "Пациент Платёж Овер" },
				{ id: PATIENT_MAX_SAFE, organizationId: ORG_ID, fullName: "Пациент Макс Сейф" },
				{ id: PATIENT_DMS_ID, organizationId: ORG_ID, fullName: "Пациент ДМС" },
				{ id: PATIENT_ADV_OVER, organizationId: ORG_ID, fullName: "Пациент Аванс Овер" },
				{ id: PATIENT_FAM_DEBIT, organizationId: ORG_ID, fullName: "Пациент Дебит Семьи", familyGroupId: FAMILY_SAFE_ID },
				{ id: PATIENT_REPLAY_SINGLE, organizationId: ORG_ID, fullName: "Пациент Реплей 1" },
				{ id: PATIENT_REPLAY_SPLIT, organizationId: ORG_ID, fullName: "Пациент Реплей Сплит" },
				{ id: PATIENT_REPLAY_FAM, organizationId: ORG_ID, fullName: "Пациент Реплей Семья", familyGroupId: FAMILY_OVER_ID },
				{ id: PATIENT_SPLIT_OK, organizationId: ORG_ID, fullName: "Пациент Сплит Норма" },
			]);

			await tx.insert(treatmentItems).values([
				{
					organizationId: ORG_ID,
					patientId: PATIENT_CHARGE_PRICE_OVER,
					title: "Позиция со сверхбольшой ценой",
					quantity: "1",
					priceKopecks: 10000n,
					unitPriceKopecks: OVER_SAFE_A,
					discountKopecks: 0n,
					status: "completed",
				},
				{
					organizationId: ORG_ID,
					patientId: PATIENT_CHARGE_DISC_OVER,
					title: "Позиция со сверхбольшой скидкой",
					quantity: "1",
					priceKopecks: 10000n,
					unitPriceKopecks: 10000n,
					discountKopecks: OVER_SAFE_A,
					status: "completed",
				},
				{
					organizationId: ORG_ID,
					patientId: PATIENT_PAY_OVER,
					title: "Позиция с обычной ценой",
					quantity: "1",
					priceKopecks: 10000n,
					unitPriceKopecks: 10000n,
					discountKopecks: 0n,
					status: "completed",
				},
				{
					organizationId: ORG_ID,
					patientId: PATIENT_MAX_SAFE,
					title: "Позиция на границе MAX_SAFE_INTEGER",
					quantity: "1",
					priceKopecks: MAX_SAFE,
					unitPriceKopecks: MAX_SAFE,
					discountKopecks: 0n,
					status: "completed",
				},
			]);

			const [insertedFiscalPayment] = await tx
				.insert(payments)
				.values([
					{
						id: PAYMENT_FISCAL_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_SPLIT_OK,
						amountKopecks: 10000n,
						method: "card",
						status: "paid",
						clientMutationId: "mut-b332-fiscal-fixture",
					},
					{
						id: PATIENT_PAY_OVER,
						organizationId: ORG_ID,
						patientId: PATIENT_PAY_OVER,
						amountKopecks: OVER_SAFE_A,
						method: "card",
						status: "paid",
						clientMutationId: "mut-b332-pay-over",
					},
					{
						id: PATIENT_MAX_SAFE,
						organizationId: ORG_ID,
						patientId: PATIENT_MAX_SAFE,
						amountKopecks: MAX_SAFE,
						method: "card",
						status: "paid",
						clientMutationId: "mut-b332-max-safe",
					},
					{
						id: PAYMENT_REPLAY_SINGLE_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_REPLAY_SINGLE,
						amountKopecks: OVER_SAFE_A,
						method: "card",
						status: "paid",
						clientMutationId: REPLAY_SINGLE_MUT,
					},
					{
						id: PAYMENT_REPLAY_SPLIT_1,
						organizationId: ORG_ID,
						patientId: PATIENT_REPLAY_SPLIT,
						amountKopecks: MAX_SAFE,
						method: "card",
						status: "paid",
						clientMutationId: `${REPLAY_SPLIT_MUT}:card`,
					},
					{
						id: PAYMENT_REPLAY_SPLIT_2,
						organizationId: ORG_ID,
						patientId: PATIENT_REPLAY_SPLIT,
						amountKopecks: 2n,
						method: "cash",
						status: "paid",
						clientMutationId: `${REPLAY_SPLIT_MUT}:cash`,
					},
					{
						id: PAYMENT_REPLAY_FAM_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_REPLAY_FAM,
						documentId: FAMILY_OVER_ID,
						amountKopecks: 10000n,
						method: "card",
						status: "paid",
						clientMutationId: REPLAY_FAM_MUT,
					},
				])
				.returning();
			assert.ok(insertedFiscalPayment);
			paymentFiscalRow = insertedFiscalPayment;

			await tx.insert(advanceDepositTaggings).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ADV_OVER,
				patientName: "Пациент Аванс Овер",
				depositAmountKopecks: OVER_SAFE_A,
				taggedTargetType: "patient_deposit",
				taggedTargetName: "Крупный аванс",
				allocationStatus: "unallocated",
			});

			await tx.insert(dmsGuaranteeLetters).values([
				{
					id: DMS_EXHAUSTED_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_DMS_ID,
					patientFullName: "Пациент ДМС",
					policyNumber: "POL-B332-EXH",
					insurerName: "Страховая Тест",
					letterNumber: "ГП-EXH",
					issueDate: "2026-01-01",
					validFrom: "2026-01-01",
					validUntil: "2027-12-31",
					status: "active",
					maxCoverageKopecks: 1000000n,
					usedAmountKopecks: 1000000n,
				},
				{
					id: DMS_SHORT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_DMS_ID,
					patientFullName: "Пациент ДМС",
					policyNumber: "POL-B332-SHORT",
					insurerName: "Страховая Тест",
					letterNumber: "ГП-SHORT",
					issueDate: "2026-01-01",
					validFrom: "2026-01-01",
					validUntil: "2027-12-31",
					status: "active",
					maxCoverageKopecks: 1000000n,
					usedAmountKopecks: 0n,
				},
				{
					id: DMS_AVAIL_OVER_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_DMS_ID,
					patientFullName: "Пациент ДМС",
					policyNumber: "POL-B332-OVER",
					insurerName: "Страховая Тест",
					letterNumber: "ГП-OVER",
					issueDate: "2026-01-01",
					validFrom: "2026-01-01",
					validUntil: "2027-12-31",
					status: "active",
					maxCoverageKopecks: OVER_SAFE_A,
					usedAmountKopecks: 0n,
				},
				{
					id: DMS_OK_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_DMS_ID,
					patientFullName: "Пациент ДМС",
					policyNumber: "POL-B332-OK",
					insurerName: "Страховая Тест",
					letterNumber: "ГП-OK",
					issueDate: "2026-01-01",
					validFrom: "2026-01-01",
					validUntil: "2027-12-31",
					status: "active",
					maxCoverageKopecks: 500000n,
					usedAmountKopecks: 100000n,
				},
			]);
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. confirms kopecksToRubles(bigint) and requireSafeKopecksNumber both throw RangeError on unsafe BigInt", () => {
		// Batch343 fixed money.ts:364-379: unsafe bigint values now throw RangeError instead of silently rounding
		assert.throws(() => kopecksToRubles(OVER_SAFE_A), RangeError);
		assert.throws(() => kopecksToRubles(OVER_SAFE_B), RangeError);
		assert.throws(() => kopecksToRubles(NEG_OVER_SAFE), RangeError);
		assert.throws(() => kopecksToRubles(Number(OVER_SAFE_B)), RangeError);

		// Safe guard catches BOTH 2^53+1 (which Number() rounds into safe range) AND 2^53+3 AND negatives
		assert.throws(() => requireSafeKopecksNumber(OVER_SAFE_A, "testField"), RangeError);
		assert.throws(() => requireSafeKopecksNumber(OVER_SAFE_B, "testField"), RangeError);
		assert.throws(() => requireSafeKopecksNumber(NEG_OVER_SAFE, "testField"), RangeError);

		assert.equal(kopecksToRubles(requireSafeKopecksNumber(0n, "zero")), 0);
		assert.equal(kopecksToRubles(requireSafeKopecksNumber(-505n, "neg")), -5.05);
		assert.equal(kopecksToRubles(requireSafeKopecksNumber(12345n, "pos")), 123.45);
	});

	it("2. depositAndFamilyStage rejects unsafe debitKopecks, treatmentItems prices/discounts, payments.amountKopecks, and keeps MAX_SAFE_INTEGER ledger exact", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			await assert.rejects(
				() =>
					processDepositAndFamilyStage(
						tx,
						makeCtx({
							resolvedPatientId: PATIENT_FAMILY_ID,
							patientRow: {
								id: PATIENT_FAMILY_ID,
								fullName: "Пациент Семья",
								familyGroupId: FAMILY_ID,
							},
							totalKopecks: OVER_SAFE_A,
							requiredDepositKopecks: OVER_SAFE_A,
							body: {
								patientId: PATIENT_FAMILY_ID,
								familyGroupId: FAMILY_ID,
								amountRub: 100,
								method: "family_wallet",
								clientMutationId: `mut-b332-dep-fam-${randomUUID()}`,
							},
						}),
					),
				(err: unknown) => err instanceof RangeError && err.message.includes("out of safe integer range"),
			);

			await assert.rejects(
				() =>
					processDepositAndFamilyStage(
						tx,
						makeCtx({
							resolvedPatientId: PATIENT_CHARGE_PRICE_OVER,
							patientRow: {
								id: PATIENT_CHARGE_PRICE_OVER,
								fullName: "Пациент Цена Овер",
								familyGroupId: null,
							},
							totalKopecks: 100n,
							requiredDepositKopecks: 100n,
							body: {
								patientId: PATIENT_CHARGE_PRICE_OVER,
								amountRub: 1,
								method: "deposit",
								clientMutationId: `mut-b332-price-over-${randomUUID()}`,
							},
						}),
					),
				(err: unknown) => err instanceof RangeError && err.message.includes("out of safe integer range"),
			);

			await assert.rejects(
				() =>
					processDepositAndFamilyStage(
						tx,
						makeCtx({
							resolvedPatientId: PATIENT_CHARGE_DISC_OVER,
							patientRow: {
								id: PATIENT_CHARGE_DISC_OVER,
								fullName: "Пациент Скидка Овер",
								familyGroupId: null,
							},
							totalKopecks: 100n,
							requiredDepositKopecks: 100n,
							body: {
								patientId: PATIENT_CHARGE_DISC_OVER,
								amountRub: 1,
								method: "deposit",
								clientMutationId: `mut-b332-disc-over-${randomUUID()}`,
							},
						}),
					),
				(err: unknown) => err instanceof RangeError && err.message.includes("out of safe integer range"),
			);

			await assert.rejects(
				() =>
					processDepositAndFamilyStage(
						tx,
						makeCtx({
							resolvedPatientId: PATIENT_PAY_OVER,
							patientRow: {
								id: PATIENT_PAY_OVER,
								fullName: "Пациент Платёж Овер",
								familyGroupId: null,
							},
							totalKopecks: 100n,
							requiredDepositKopecks: 100n,
							body: {
								patientId: PATIENT_PAY_OVER,
								amountRub: 1,
								method: "deposit",
								clientMutationId: `mut-b332-pay-over-${randomUUID()}`,
							},
						}),
					),
				(err: unknown) => err instanceof RangeError && err.message.includes("out of safe integer range"),
			);

			// Exact MAX_SAFE_INTEGER charge vs exact MAX_SAFE_INTEGER payment: float `/ 100` would drift by 1 kopeck!
			const maxSafeRes = await processDepositAndFamilyStage(
				tx,
				makeCtx({
					resolvedPatientId: PATIENT_MAX_SAFE,
					patientRow: {
						id: PATIENT_MAX_SAFE,
						fullName: "Пациент Макс Сейф",
						familyGroupId: null,
					},
					totalKopecks: 1n,
					requiredDepositKopecks: 1n,
					body: {
						patientId: PATIENT_MAX_SAFE,
						amountKopecks: 1,
						method: "deposit",
						clientMutationId: `mut-b332-max-safe-${randomUUID()}`,
					},
				}),
			);
			assert.ok("failure" in maxSafeRes);
			assert.equal(maxSafeRes.failure.kind, "insufficient_deposit");
			if (maxSafeRes.failure.kind === "insufficient_deposit") {
				assert.equal(maxSafeRes.failure.availableRub, "0.00");
				assert.equal(maxSafeRes.failure.requiredRub, "0.01");
			}
		});
	});

	it("3. dmsStage rejects unsafe bigint across all 5 conversion branches and succeeds on safe values", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			// Exhausted letter branch
			await assert.rejects(
				() =>
					validateAndLockDmsCoverage(
						tx,
						makeCtx({
							resolvedPatientId: PATIENT_DMS_ID,
							guaranteeLetterId: DMS_EXHAUSTED_ID,
							requiredDmsKopecks: OVER_SAFE_A,
							totalKopecks: OVER_SAFE_A,
						}),
					),
				(err: unknown) => err instanceof RangeError && err.message.includes("out of safe integer range"),
			);

			// Urgent overdraft branch
			await assert.rejects(
				() =>
					validateAndLockDmsCoverage(
						tx,
						makeCtx({
							resolvedPatientId: PATIENT_DMS_ID,
							guaranteeLetterId: DMS_SHORT_ID,
							requiredDmsKopecks: OVER_SAFE_A,
							totalKopecks: OVER_SAFE_A,
							body: {
								patientId: PATIENT_DMS_ID,
								amountRub: 100,
								method: "insurance",
								allowOverdraft: true,
								clientMutationId: `mut-b332-dms-urg-${randomUUID()}`,
							},
						}),
					),
				(err: unknown) => err instanceof RangeError && err.message.includes("out of safe integer range"),
			);

			// Pure insufficient coverage branch (unsafe requiredDmsKopecks)
			await assert.rejects(
				() =>
					validateAndLockDmsCoverage(
						tx,
						makeCtx({
							resolvedPatientId: PATIENT_DMS_ID,
							guaranteeLetterId: DMS_SHORT_ID,
							requiredDmsKopecks: OVER_SAFE_A,
							totalKopecks: OVER_SAFE_A,
						}),
					),
				(err: unknown) => err instanceof RangeError && err.message.includes("out of safe integer range"),
			);

			// Pure insufficient coverage branch (unsafe availableDmsKop)
			await assert.rejects(
				() =>
					validateAndLockDmsCoverage(
						tx,
						makeCtx({
							resolvedPatientId: PATIENT_DMS_ID,
							guaranteeLetterId: DMS_AVAIL_OVER_ID,
							requiredDmsKopecks: OVER_SAFE_B,
							totalKopecks: OVER_SAFE_B,
						}),
					),
				(err: unknown) =>
					err instanceof RangeError &&
					err.message.includes("out of safe integer range") &&
					err.message.includes(String(OVER_SAFE_A)),
			);

			// Split partial DMS exhaustion branch
			await assert.rejects(
				() =>
					validateAndLockDmsCoverage(
						tx,
						makeCtx({
							resolvedPatientId: PATIENT_DMS_ID,
							guaranteeLetterId: DMS_AVAIL_OVER_ID,
							requiredDmsKopecks: OVER_SAFE_B,
							totalKopecks: OVER_SAFE_B + 100n,
						}),
					),
				(err: unknown) => err instanceof RangeError && err.message.includes("out of safe integer range"),
			);

			// Safe normal path
			const okCtx = makeCtx({
				resolvedPatientId: PATIENT_DMS_ID,
				guaranteeLetterId: DMS_OK_ID,
				requiredDmsKopecks: 200000n,
				totalKopecks: 200000n,
			});
			const okRes = await validateAndLockDmsCoverage(tx, okCtx);
			assert.deepEqual(okRes, { success: true });
			assert.equal(okCtx.newDmsUsedKopecks, 300000n);
			assert.equal(okCtx.newDmsUsedRub, 3000);
		});
	});

	it("4. fiscalQueueStage rejects unsafe effectiveTotalKopecks, requiredDepositKopecks, and topup family balances", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			await assert.rejects(
				() =>
					processFiscalQueueStage(
						tx,
						makeCtx({
							newPayment: paymentFiscalRow,
							totalKopecks: OVER_SAFE_A,
							effectiveMutationId: `mut-b332-fq-tot-${randomUUID()}`,
						}),
					),
				(err: unknown) => err instanceof RangeError && err.message.includes("out of safe integer range"),
			);

			await assert.rejects(
				() =>
					processFiscalQueueStage(
						tx,
						makeCtx({
							newPayment: paymentFiscalRow,
							totalKopecks: 10000n,
							requiredDepositKopecks: OVER_SAFE_A,
							effectiveMutationId: `mut-b332-fq-dep-${randomUUID()}`,
						}),
					),
				(err: unknown) => err instanceof RangeError && err.message.includes("out of safe integer range"),
			);

			await assert.rejects(
				() =>
					processFiscalQueueStage(
						tx,
						makeCtx({
							newPayment: paymentFiscalRow,
							totalKopecks: 10000n,
							lockedTopupFamilyGroup: familySafeRow,
							topupPrevBalKop: OVER_SAFE_A,
							topupNewBalKop: 10000n,
							resolvedCashierFullName: "Кассир Тестов",
							effectiveMutationId: `mut-b332-fq-prev-${randomUUID()}`,
						}),
					),
				(err: unknown) => err instanceof RangeError && err.message.includes("out of safe integer range"),
			);

			await assert.rejects(
				() =>
					processFiscalQueueStage(
						tx,
						makeCtx({
							newPayment: paymentFiscalRow,
							totalKopecks: 10000n,
							lockedTopupFamilyGroup: familySafeRow,
							topupPrevBalKop: 0n,
							topupNewBalKop: OVER_SAFE_A,
							resolvedCashierFullName: "Кассир Тестов",
							effectiveMutationId: `mut-b332-fq-new-${randomUUID()}`,
						}),
					),
				(err: unknown) => err instanceof RangeError && err.message.includes("out of safe integer range"),
			);

			// Happy path with family topup + deposit + bonus
			const okOutcome = await processFiscalQueueStage(
				tx,
				makeCtx({
					newPayment: paymentFiscalRow,
					totalKopecks: 10000n,
					amountRubNumber: 100,
					requiredDepositKopecks: 2000n,
					requiredBonusKopecks: 500n,
					resolvedCardKop: 7500,
					resolvedElecKop: 7500,
					lockedTopupFamilyGroup: familySafeRow,
					topupPrevBalKop: 100000n,
					topupNewBalKop: 110000n,
					resolvedCashierFullName: "Кассир Тестов",
					effectiveMutationId: `mut-b332-fq-ok-${randomUUID()}`,
				}),
			);
			assert.equal(okOutcome.statusCode, 200);
			if (okOutcome.statusCode === 200) {
				assert.equal(okOutcome.body.data.amountRub, 100);
				assert.equal(okOutcome.body.data.previousFamilyBalanceRub, 1000);
				assert.equal(okOutcome.body.data.newFamilyBalanceRub, 1100);
				assert.equal(okOutcome.body.data.creditedKopecks, 10000);
			}
		});
	});

	it("5. splitAllocationStage rejects unsafe bigint across split personal/family and single payment branches", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			// Split personal advance
			await assert.rejects(
				() =>
					processSplitAllocationStage(
						tx,
						makeCtx({
							totalKopecks: OVER_SAFE_A + 100n,
							requiredDepositKopecks: OVER_SAFE_A,
							isPersonalDepositSpend: true,
							body: {
								patientId: PATIENT_SPLIT_OK,
								method: "split",
								splitTenders: [{ method: "card", amountKopecks: 100 }],
								clientMutationId: `mut-b332-sp-p-${randomUUID()}`,
							},
							effectiveMutationId: `mut-b332-sp-p-${randomUUID()}`,
						}),
					),
				(err: unknown) => err instanceof RangeError && err.message.includes("out of safe integer range"),
			);

			// Split family wallet
			await assert.rejects(
				() =>
					processSplitAllocationStage(
						tx,
						makeCtx({
							totalKopecks: OVER_SAFE_A + 100n,
							requiredDepositKopecks: OVER_SAFE_A,
							lockedFamilyGroup: familySafeRow,
							isPersonalDepositSpend: false,
							body: {
								patientId: PATIENT_SPLIT_OK,
								method: "split",
								splitTenders: [{ method: "card", amountKopecks: 100 }],
								clientMutationId: `mut-b332-sp-f-${randomUUID()}`,
							},
							effectiveMutationId: `mut-b332-sp-f-${randomUUID()}`,
						}),
					),
				(err: unknown) => err instanceof RangeError && err.message.includes("out of safe integer range"),
			);

			// Single payment coPay branch (effectiveSingleAmountKop != totalKopecks)
			await assert.rejects(
				() =>
					processSplitAllocationStage(
						tx,
						makeCtx({
							totalKopecks: OVER_SAFE_A + 100n,
							patientCoPayKopecks: 100n,
							body: {
								patientId: PATIENT_SPLIT_OK,
								method: "card",
								splitTenders: [{ method: "card", amountKopecks: 100 }],
								clientMutationId: `mut-b332-sp-s-${randomUUID()}`,
							},
							effectiveMutationId: `mut-b332-sp-s-${randomUUID()}`,
						}),
					),
				(err: unknown) =>
					err instanceof RangeError &&
					err.message.includes("out of safe integer range") &&
					err.message.includes(String(OVER_SAFE_A)),
			);

			// Single family wallet branch
			await assert.rejects(
				() =>
					processSplitAllocationStage(
						tx,
						makeCtx({
							totalKopecks: 10000n,
							requiredDepositKopecks: OVER_SAFE_A,
							lockedFamilyGroup: familySafeRow,
							body: {
								patientId: PATIENT_SPLIT_OK,
								method: "family_wallet",
								clientMutationId: `mut-b332-sp-sf-${randomUUID()}`,
							},
							effectiveMutationId: `mut-b332-sp-sf-${randomUUID()}`,
						}),
					),
				(err: unknown) => err instanceof RangeError && err.message.includes("out of safe integer range"),
			);

			// Safe split happy path (card + personal deposit)
			const okMut = `mut-b332-sp-ok-${randomUUID()}`;
			const okCtx = makeCtx({
				totalKopecks: 15000n,
				amountRubNumber: 150,
				requiredDepositKopecks: 5050n,
				isPersonalDepositSpend: true,
				body: {
					patientId: PATIENT_SPLIT_OK,
					method: "split",
					splitTenders: [
						{ method: "card", amountKopecks: 9950 },
						{ method: "deposit", amountKopecks: 5050 },
					],
					clientMutationId: okMut,
				},
				effectiveMutationId: okMut,
			});
			const okRes = await processSplitAllocationStage(tx, okCtx);
			assert.deepEqual(okRes, { success: true });
			assert.equal(okCtx.createdPaymentIds.length, 2);

			const [depPayment] = await tx
				.select({ fiscalReceipt: payments.fiscalReceipt })
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_ID),
						eq(payments.clientMutationId, `${okMut}:deposit`),
					),
				);
			assert.equal(depPayment?.fiscalReceipt?.advancePaymentRub, 50.5);
			assert.equal(depPayment?.fiscalReceipt?.advanceOffsetKopecks, 5050);
		});
	});

	it("6. validatePaymentInput rejects unsafe bigint amountKopecks and accepts safe/zero warranty inputs", () => {
		assert.throws(
			() =>
				validatePaymentInput(ORG_ID, {
					patientId: PATIENT_SPLIT_OK,
					amountKopecks: OVER_SAFE_A,
					method: "card",
					clientMutationId: `mut-b332-val-over-${randomUUID()}`,
				}),
			(err: unknown) => err instanceof RangeError && err.message.includes("out of safe integer range"),
		);

		const ok = validatePaymentInput(ORG_ID, {
			patientId: PATIENT_SPLIT_OK,
			amountKopecks: 12345n,
			method: "card",
			clientMutationId: `mut-b332-val-ok-${randomUUID()}`,
		});
		assert.ok("success" in ok);
		assert.equal(ok.context.amountRubNumber, 123.45);
		assert.equal(ok.context.totalKopecks, 12345n);

		const warranty = validatePaymentInput(ORG_ID, {
			patientId: PATIENT_SPLIT_OK,
			amountKopecks: 0n,
			method: "warranty",
			isWarranty: true,
			clientMutationId: `mut-b332-val-warr-${randomUUID()}`,
		});
		assert.ok("success" in warranty);
		assert.equal(warranty.context.isWarrantyPayment, true);
		assert.equal(warranty.context.amountRubNumber, 0);
	});

	it("7. acquireLockAndResolvePatient rejects unsafe single replay, split sum overflow, and family replay balanceKopecks", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			await assert.rejects(
				() =>
					acquireLockAndResolvePatient(
						tx,
						makeCtx({
							effectiveMutationId: REPLAY_SINGLE_MUT,
							body: {
								patientId: PATIENT_REPLAY_SINGLE,
								amountRub: 100,
								method: "card",
								clientMutationId: REPLAY_SINGLE_MUT,
							},
						}),
					),
				(err: unknown) => err instanceof RangeError && err.message.includes("out of safe integer range"),
			);

			await assert.rejects(
				() =>
					acquireLockAndResolvePatient(
						tx,
						makeCtx({
							effectiveMutationId: REPLAY_SPLIT_MUT,
							body: {
								patientId: PATIENT_REPLAY_SPLIT,
								amountRub: 100,
								method: "split",
								clientMutationId: REPLAY_SPLIT_MUT,
							},
						}),
					),
				(err: unknown) => err instanceof RangeError && err.message.includes("Number.isSafeInteger"),
			);

			await assert.rejects(
				() =>
					acquireLockAndResolvePatient(
						tx,
						makeCtx({
							effectiveMutationId: REPLAY_FAM_MUT,
							body: {
								patientId: PATIENT_REPLAY_FAM,
								familyGroupId: FAMILY_OVER_ID,
								amountRub: 100,
								method: "card",
								clientMutationId: REPLAY_FAM_MUT,
							},
						}),
					),
				(err: unknown) => err instanceof RangeError && err.message.includes("out of safe integer range"),
			);
		});
	});

	it("8. advanceDebitOp rejects unsafe personal advance bigint and writes exact numeric string on family wallet debit", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			await assert.rejects(
				() =>
					debitAdvanceOp(tx, {
						organizationId: ORG_ID,
						patientId: PATIENT_ADV_OVER,
						amountKopecks: 100,
						idempotencyKey: `mut-b332-adv-over-${randomUUID()}`,
						allowFamilyFallback: false,
					}),
				(err: unknown) => err instanceof RangeError && err.message.includes("безопасного диапазона целых чисел"),
			);

			const res = await debitAdvanceOp(tx, {
				organizationId: ORG_ID,
				patientId: PATIENT_FAM_DEBIT,
				amountKopecks: 123457,
				idempotencyKey: `mut-b332-fam-debit-${randomUUID()}`,
				allowFamilyFallback: true,
			});
			assert.equal(res.success, true);

			const [updated] = await tx
				.select({
					balanceText: sql<string>`${familyGroups.balance}::text`,
					balanceKopecks: familyGroups.balanceKopecks,
				})
				.from(familyGroups)
				.where(and(eq(familyGroups.organizationId, ORG_ID), eq(familyGroups.id, FAMILY_SAFE_ID)));
			assert.equal(updated?.balanceText, "8765.43");
			assert.equal(updated?.balanceKopecks, 876543n);
		});
	});
});
