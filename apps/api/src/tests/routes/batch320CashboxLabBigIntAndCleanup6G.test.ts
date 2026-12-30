import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	generateLuhn16Certificate,
	kopecksToNumericString,
} from "@dental/shared";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	advanceDepositTaggings,
	cashBoxes,
	cashOperations,
	familyGroups,
	giftCertificates,
	labOrders,
	organizations,
	patientInvoices,
	patients,
	users,
} from "../../db/schema.js";
import { processCashboxPayment } from "../../routes/cashbox/cashboxPaymentProcessor.js";
import { acquireLockAndResolvePatient } from "../../routes/cashbox/paymentStages/acquireLockAndReplayStage.js";
import { processDepositAndFamilyStage } from "../../routes/cashbox/paymentStages/depositAndFamilyStage.js";
import {
	finalizeGiftCertificateDeduction,
	validateAndLockGiftCertificate,
} from "../../routes/cashbox/paymentStages/giftCertificateStage.js";
import type { PaymentProcessingContext } from "../../routes/cashbox/paymentStages/types.js";
import { registerCashLabPaymentRoutes, registerLabRoutes } from "../../routes/lab/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "batch320BigInt";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 2);
const PATIENT_ID = fixtureUuid(NAMESPACE, 3);
const FAMILY_PATIENT_ID = fixtureUuid(NAMESPACE, 4);
const FAMILY_ID = fixtureUuid(NAMESPACE, 5);
const INVOICE_ID = fixtureUuid(NAMESPACE, 6);
const CASHBOX_ID = fixtureUuid(NAMESPACE, 7);
const LAB_ORDER_NORMAL_ID = fixtureUuid(NAMESPACE, 8);
const LAB_ORDER_BIGINT_ID = fixtureUuid(NAMESPACE, 9);

const OVER_SAFE_A = 9007199254740993n; // 2^53 + 1 -> Number() corrupts to 9007199254740992 (.92)
const OVER_SAFE_B = 9007199254740995n; // 2^53 + 3 -> Number() corrupts to 9007199254740996 (.96)

function makePaymentContext(
	overrides: Partial<PaymentProcessingContext> = {},
): PaymentProcessingContext {
	return {
		orgId: ORG_ID,
		body: {
			patientId: PATIENT_ID,
			amountRub: 100,
			method: "card",
			clientMutationId: `mut-b320-${randomUUID()}`,
		},
		effectiveMutationId: `mut-b320-${randomUUID()}`,
		actorUserId: DOCTOR_ID,
		isWarrantyPayment: false,
		totalKopecks: 10000n,
		amountRubNumber: 100,
		requiredDepositKopecks: 0n,
		requiredBonusKopecks: 0n,
		requiredCertificateKopecks: 0n,
		requiredDmsKopecks: 0n,
		effectiveTaxCode: null,
		resolvedPatientId: PATIENT_ID,
		patientName: "Тестовый Пациент БигИнт",
		patientRow: {
			id: PATIENT_ID,
			fullName: "Тестовый Пациент БигИнт",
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
		splitTenderCount: 0,
		receiptNumber: null,
		issuedAt: null,
		createdPaymentIds: [],
		enqueuedReceiptId: null,
		...overrides,
	};
}

describe("Batch320: Cashbox & Lab BigInt kopecksToNumericString precision", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let staffToken = "";
	const certShortageSerial = generateLuhn16Certificate(3201);
	const certSuccessSerial = generateLuhn16Certificate(3202);
	const replayIdempKey = randomUUID();

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника проверки BigInt кассы и ЗТЛ",
			});

			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				fullName: "Д-р Проверов П. П.",
				role: "admin",
			});

			await tx.insert(familyGroups).values({
				id: FAMILY_ID,
				organizationId: ORG_ID,
				name: "Семья БигИнт Тест",
				balance: "10000.00",
				balanceKopecks: 1000000n,
				headPatientId: FAMILY_PATIENT_ID,
			});

			await tx.insert(patients).values([
				{
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Тестовый Пациент БигИнт",
					status: "active",
				},
				{
					id: FAMILY_PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Глава Семейного Кошелька",
					status: "active",
					familyGroupId: FAMILY_ID,
				},
			]);

			await tx.insert(patientInvoices).values({
				id: INVOICE_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				totalPriceKopecks: 500000n,
				status: "issued",
			});

			await tx.insert(advanceDepositTaggings).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				patientName: "Тестовый Пациент БигИнт",
				depositAmountKopecks: OVER_SAFE_A,
				taggedTargetType: "patient_deposit",
				taggedTargetName: "Крупный аванс для проверки BigInt",
				allocationStatus: "unallocated",
			});

			await tx.insert(giftCertificates).values([
				{
					organizationId: ORG_ID,
					serialNumber: certShortageSerial,
					nominalKopecks: OVER_SAFE_A,
					initialBalanceKopecks: OVER_SAFE_A,
					currentBalanceKopecks: OVER_SAFE_A,
					status: "active",
					expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
				},
				{
					organizationId: ORG_ID,
					serialNumber: certSuccessSerial,
					nominalKopecks: OVER_SAFE_B,
					initialBalanceKopecks: OVER_SAFE_B,
					currentBalanceKopecks: OVER_SAFE_B,
					status: "active",
					expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
				},
			]);

			await tx.insert(cashBoxes).values({
				id: CASHBOX_ID,
				organizationId: ORG_ID,
				name: "Касса ЗТЛ BigInt",
				type: "account",
				balanceKopecks: 5000000n,
			});

			await tx.insert(labOrders).values([
				{
					id: LAB_ORDER_NORMAL_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					doctorName: "Д-р Проверов П. П.",
					secureToken: "sec-b320-normal-001",
					toothFdi: "16",
					material: "Диоксид циркония",
					priceKopecks: 2000000n,
					labCostKopecks: 750000n,
					status: "received",
				},
				{
					id: LAB_ORDER_BIGINT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					doctorName: "Д-р Проверов П. П.",
					secureToken: "sec-b320-bigint-002",
					toothFdi: "26",
					material: "Керамическая реставрация",
					priceKopecks: 2500000n,
					labCostKopecks: 900000n,
					status: "received",
				},
			]);

			await tx.insert(cashOperations).values({
				organizationId: ORG_ID,
				cashBoxId: CASHBOX_ID,
				operationType: "expense",
				amountKopecks: OVER_SAFE_A,
				balanceBeforeKopecks: OVER_SAFE_B,
				balanceAfterKopecks: 2n,
				reasonCode: 11,
				reasonText: "Проверка точного форматирования BigInt при повторе оплаты ЗТЛ",
				labOrderId: LAB_ORDER_BIGINT_ID,
				patientId: PATIENT_ID,
				metadata: { idempotencyKey: replayIdempKey },
			});
		});

		staffToken = signToken(
			{ organizationId: ORG_ID, userId: DOCTOR_ID, role: "admin" },
			authTokenSecret(),
		);

		app = createTenantTestApp();
		await registerLabRoutes(app);
		await registerCashLabPaymentRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. kopecksToNumericString preserves exact digits for > MAX_SAFE_INTEGER, 0n, and negatives", () => {
		assert.equal(kopecksToNumericString(OVER_SAFE_A), "90071992547409.93");
		assert.equal(kopecksToNumericString(OVER_SAFE_B), "90071992547409.95");
		assert.equal(kopecksToNumericString(0n), "0.00");
		assert.equal(kopecksToNumericString(5n), "0.05");
		assert.equal(kopecksToNumericString(-5n), "-0.05");
		assert.equal(kopecksToNumericString(-OVER_SAFE_A), "-90071992547409.93");
	});

	it("2. acquireLockAndResolvePatient reports exact BigInt requestedRub on invoice overpayment", async () => {
		const ctx = makePaymentContext({
			totalKopecks: OVER_SAFE_A,
			body: {
				patientId: PATIENT_ID,
				invoiceId: INVOICE_ID,
				amountRub: 5000,
				method: "card",
				clientMutationId: `mut-b320-inv-${randomUUID()}`,
			},
		});

		const result = await withFixtureTenant(ORG_ID, async (tx) =>
			acquireLockAndResolvePatient(tx, ctx),
		);

		assert.ok("failure" in result, "Expected invoice_overpayment failure");
		assert.equal(result.failure.kind, "invoice_overpayment");
		if (result.failure.kind === "invoice_overpayment") {
			assert.equal(result.failure.remainingRub, "5000.00");
			assert.equal(result.failure.requestedRub, "90071992547409.93");
		}
	});

	it("3. processDepositAndFamilyStage reports exact BigInt availableRub/requiredRub on personal deposit shortage", async () => {
		const ctx = makePaymentContext({
			requiredDepositKopecks: OVER_SAFE_B,
			totalKopecks: OVER_SAFE_B,
			body: {
				patientId: PATIENT_ID,
				amountRub: 1000,
				method: "deposit",
				clientMutationId: `mut-b320-dep-${randomUUID()}`,
			},
		});

		const result = await withFixtureTenant(ORG_ID, async (tx) =>
			processDepositAndFamilyStage(tx, ctx),
		);

		assert.ok("failure" in result, "Expected insufficient_deposit failure");
		assert.equal(result.failure.kind, "insufficient_deposit");
		if (result.failure.kind === "insufficient_deposit") {
			assert.equal(result.failure.isFamilyWallet, false);
			assert.equal(result.failure.availableRub, "90071992547409.93");
			assert.equal(result.failure.requiredRub, "90071992547409.95");
		}
	});

	it("4. family wallet shortage returns 402 and topup keeps balance & balanceKopecks in exact sync", async () => {
		const shortageOutcome = await processCashboxPayment(ORG_ID, {
			patientId: FAMILY_PATIENT_ID,
			familyGroupId: FAMILY_ID,
			amountRub: 25000,
			method: "family_wallet",
			clientMutationId: `mut-b320-fam-short-${randomUUID()}`,
		});

		assert.equal(shortageOutcome.statusCode, 402);
		assert.equal(shortageOutcome.body.error, "InsufficientFamilyBalance");
		assert.ok(shortageOutcome.body.message.includes("Доступно: 10000.00 ₽"));
		assert.ok(shortageOutcome.body.message.includes("требуется: 25000.00 ₽"));

		const topupOutcome = await processCashboxPayment(ORG_ID, {
			patientId: FAMILY_PATIENT_ID,
			familyGroupId: FAMILY_ID,
			amountKopecks: 500050,
			method: "card",
			isAdvanceDeposit: true,
			clientMutationId: `mut-b320-fam-topup-${randomUUID()}`,
		});
		assert.equal(topupOutcome.statusCode, 200);

		const [updatedFamily] = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({
					balanceText: sql<string>`${familyGroups.balance}::text`,
					balanceKopecks: familyGroups.balanceKopecks,
				})
				.from(familyGroups)
				.where(and(eq(familyGroups.organizationId, ORG_ID), eq(familyGroups.id, FAMILY_ID))),
		);
		assert.equal(updatedFamily?.balanceText, "15000.50");
		assert.equal(updatedFamily?.balanceKopecks, 1500050n);
	});

	it("5. giftCertificateStage preserves exact BigInt digits on shortage, lock preview, and atomic finalize", async () => {
		const shortageCtx = makePaymentContext({
			certificateNumber: certShortageSerial,
			requiredCertificateKopecks: OVER_SAFE_B,
			totalKopecks: OVER_SAFE_B,
		});

		const shortageResult = await withFixtureTenant(ORG_ID, async (tx) =>
			validateAndLockGiftCertificate(tx, shortageCtx),
		);
		assert.ok("failure" in shortageResult, "Expected insufficient_certificate failure");
		assert.equal(shortageResult.failure.kind, "insufficient_certificate");
		if (shortageResult.failure.kind === "insufficient_certificate") {
			assert.equal(shortageResult.failure.availableRub, "90071992547409.93");
			assert.equal(shortageResult.failure.requiredRub, "90071992547409.95");
		}

		const deductCtx = makePaymentContext({
			certificateNumber: certSuccessSerial,
			requiredCertificateKopecks: 2n,
			totalKopecks: 2n,
		});

		await withFixtureTenant(ORG_ID, async (tx) => {
			const lockRes = await validateAndLockGiftCertificate(tx, deductCtx);
			assert.deepEqual(lockRes, { success: true });
			assert.equal(deductCtx.newCertBalanceKopecks, OVER_SAFE_A);
			assert.equal(deductCtx.newCertBalanceRub, "90071992547409.93");

			deductCtx.newCertBalanceRub = "SENTINEL_BEFORE_FINALIZE";
			await finalizeGiftCertificateDeduction(tx, deductCtx);
			assert.equal(deductCtx.newCertBalanceKopecks, OVER_SAFE_A);
			assert.equal(deductCtx.newCertBalanceRub, "90071992547409.93");
		});

		const [updatedCert] = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({ currentBalanceKopecks: giftCertificates.currentBalanceKopecks })
				.from(giftCertificates)
				.where(
					and(
						eq(giftCertificates.organizationId, ORG_ID),
						eq(giftCertificates.serialNumber, certSuccessSerial),
					),
				),
		);
		assert.equal(updatedCert?.currentBalanceKopecks, OVER_SAFE_A);
	});

	it("6. labOrderPayHandler formats exact BigInt amountKopecks on replay and normal lab payment", async () => {
		const replayRes = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_BIGINT_ID}/pay`,
			headers: {
				"x-dente-clinic-token": staffToken,
				"x-dente-staff-token": staffToken,
				"idempotency-key": replayIdempKey,
			},
			payload: {},
		});
		assert.equal(replayRes.statusCode, 200, replayRes.body);
		assert.equal(replayRes.headers["idempotency-replayed"], "true");
		const replayJson = JSON.parse(replayRes.body);
		assert.equal(
			replayJson.message,
			"Оплата наряда ЗТЛ на сумму 90071992547409.93 ₽ проведена по статье 11.",
		);

		const normalRes = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_NORMAL_ID}/pay`,
			headers: {
				"x-dente-clinic-token": staffToken,
				"x-dente-staff-token": staffToken,
			},
			payload: {
				cashBoxId: CASHBOX_ID,
				amountKopecks: 750000,
				notes: "Нормальная оплата наряда ЗТЛ",
			},
		});
		assert.equal(normalRes.statusCode, 200, normalRes.body);
		const normalJson = JSON.parse(normalRes.body);
		assert.equal(
			normalJson.message,
			"Оплата наряда ЗТЛ на сумму 7500.00 ₽ проведена по статье 11.",
		);
	});
});
