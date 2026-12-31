/**
 * apps/api/src/tests/routes/rt7BillingPayrollLab6G.test.ts
 *
 * RT-7 Red-Team PG18 Proof Suite (cashbox, fiscal refund, acquiring, payroll, lab):
 * 1. POST /api/fiscal/refund: over-refund after partial refund returns 400 OverRefundForbidden
 *    BEFORE calling KKT; zero-balance drawer returns 400 InsufficientCashBoxBalance BEFORE KKT;
 *    full refund without documentId reverts completed treatment_items on visitId.
 * 2. POST /api/lab/orders/:id/pay & /mark-installed: bare clinic token returns 401;
 *    non-finance role returns 403 on /pay; insufficient cashbox returns 400 InsufficientFunds;
 *    cross-order Idempotency-Key returns 409 IdempotencyKeyConflict; active shift expenseTotalKopecks updates.
 * 3. POST /api/cashbox/refund: cross-patient refundedItemIds BOLA blocked;
 *    acquirer_cloud_kkt payment skips local KKT income_return queue row (no double FNS receipt);
 *    multi-payment invoice refund (6000 of 5000+5000) does NOT mis-link parentPaymentId / refundedInPlace;
 *    concurrent double-refund race lets exactly 1 win and rejects the other with 400 OverRefundForbidden.
 * 4. GET /api/doctor/my-earnings: newest 25% global rate is NOT overwritten by older 40% rate;
 *    intentional 0% rate is preserved (never replaced by 25%).
 * 5. Advance credit & installment down payment resolve taxationSystem="osn" from clinic tax profile;
 *    cross-tranche Idempotency-Key reuse returns 409 IdempotencyKeyConflict.
 * 6. Acquiring refund enforces parentPaymentId (without [ref:] note) against over-refund;
 *    webhook refund uses clinic taxSystem ("osn") and writes fiscalReceiptQueue.clientMutationId.
 * 7. cashboxPaymentRequestSchema rejects negative BigInt amountKopecks.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { allocatePartialRefundBigInt } from "@dental/shared/finance";
import { and, asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	auditEvents,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	doctorCommissions,
	fiscalReceiptQueue,
	labOrders,
	organizations,
	patientInvoices,
	patients,
	paymentExecutionSagas,
	payments,
	sberbankTransactions,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import { registerBalanceModuleRoutes } from "../../routes/cashbox/balanceModules/balanceRoutes.js";
import { registerCashboxRefundRoutes } from "../../routes/cashbox/cashboxRefundRoutes.js";
import { cashboxPaymentRequestSchema } from "../../routes/cashbox/cashboxSchemas.js";
import { registerInstallmentContractsRoutes } from "../../routes/cashbox/installmentModules/installmentContractsRoutes.js";
import { registerInstallmentTranchePayRoutes } from "../../routes/cashbox/installmentModules/installmentTranchePayRoutes.js";
import { registerFiscalReceiptRoutes } from "../../routes/fiscal/fiscalReceiptRoutes.js";
import { registerCashLabPaymentRoutes } from "../../routes/lab/paymentModules/labOrderPaymentRoutes.js";
import { registerPayrollRoutes } from "../../routes/payroll.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import {
	type AcquiringTxRunner,
	processAcquiringWebhookService,
	refundAcquiringPaymentService,
} from "../../services/acquiring/acquiringGatewayService.js";
import type {
	AcquiringProviderAdapter,
	AcquiringRefundResult,
	AcquiringWebhookVerifiedEvent,
} from "../../services/acquiring/acquiringProviderAdapter.js";
import { LanKktDriverService } from "../../services/hardware/index.js";
import { TbankEacqAdapter } from "../../services/acquiring/tbankEacqAdapter.js";
import { YookassaV3Adapter } from "../../services/acquiring/yookassaV3Adapter.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `rt7-billing-lab-6g-${randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const ORG_EMPTY_BOX_ID = fixtureUuid(NS, 2);

const ADMIN_ID = fixtureUuid(NS, 10);
const ASSISTANT_ID = fixtureUuid(NS, 11);
const DOCTOR_25_ID = fixtureUuid(NS, 12);
const DOCTOR_0_ID = fixtureUuid(NS, 13);
const ADMIN_EMPTY_ID = fixtureUuid(NS, 14);

const SESS_ADMIN = fixtureUuid(NS, 20);
const SESS_ASSISTANT = fixtureUuid(NS, 21);
const SESS_DOCTOR_25 = fixtureUuid(NS, 22);
const SESS_DOCTOR_0 = fixtureUuid(NS, 23);
const SESS_ADMIN_EMPTY = fixtureUuid(NS, 24);

const PATIENT_A = fixtureUuid(NS, 30);
const PATIENT_B = fixtureUuid(NS, 31);
const PATIENT_EMPTY = fixtureUuid(NS, 32);

const MAIN_BOX_ID = fixtureUuid(NS, 40);
const CASHLESS_BOX_ID = fixtureUuid(NS, 41);
const ACCOUNT_BOX_ID = fixtureUuid(NS, 42);
const ACCOUNT_SHIFT_ID = fixtureUuid(NS, 43);

const LAB_ORDER_1 = fixtureUuid(NS, 50);
const LAB_ORDER_2 = fixtureUuid(NS, 51);
const LAB_ORDER_3 = fixtureUuid(NS, 52);

const APPT_FR = fixtureUuid(NS, 60);
const VISIT_FR = fixtureUuid(NS, 61);
const TI_FR = fixtureUuid(NS, 62);
const PAY_FR_FULL = fixtureUuid(NS, 63);
const PAY_FR_PARTIAL = fixtureUuid(NS, 64);

const TI_PAT_B = fixtureUuid(NS, 70);
const PAY_PAT_A_BOLA = fixtureUuid(NS, 71);
const PAY_ACQ_CLOUD = fixtureUuid(NS, 72);
const SAGA_ACQ_CLOUD = fixtureUuid(NS, 73);
const INV_MULTI = fixtureUuid(NS, 74);
const PAY_MULTI_1 = fixtureUuid(NS, 75);
const PAY_MULTI_2 = fixtureUuid(NS, 76);
const PAY_RACE = fixtureUuid(NS, 77);
const PAY_SAME_KEY_RACE = fixtureUuid(NS, 78);

const PAY_ACQ_PARENT = fixtureUuid(NS, 80);
const TX_ACQ_PARENT = fixtureUuid(NS, 81);
const PAY_ACQ_WEBHOOK = fixtureUuid(NS, 82);
const TX_ACQ_WEBHOOK = fixtureUuid(NS, 83);

const RUN_TAG = NS.slice(-8);
const ACQ_CLOUD_RAW = `rt7-cloud-${RUN_TAG}`;
const ACQ_PARENT_RAW = `rt7-parent-${RUN_TAG}`;
const ACQ_WEBHOOK_RAW = `rt7-wh-${RUN_TAG}`;
const PAY_EMPTY_BOX = fixtureUuid(NS, 85);

function makeHeaders(
	orgId: string,
	userId: string,
	role: string,
	sessionId: string,
): Record<string, string> {
	const secret = authTokenSecret();
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId, type: "clinic" }, secret, 3600),
		[STAFF_TOKEN_HEADER]: signToken(
			{ organizationId: orgId, userId, role, sessionId, fullName: `RT7 ${role}` },
			secret,
			3600,
		),
		"idempotency-key": generateUuidV7(),
	};
}

function makeClinicOnlyHeaders(orgId: string): Record<string, string> {
	const secret = authTokenSecret();
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId, type: "clinic" }, secret, 3600),
		"idempotency-key": generateUuidV7(),
	};
}

function readTag1055TaxationSystem(payload: unknown): number | undefined {
	if (payload !== null && typeof payload === "object" && "tag1055_taxationSystem" in payload) {
		const value = Reflect.get(payload, "tag1055_taxationSystem");
		return typeof value === "number" ? value : undefined;
	}
	return undefined;
}

function makeTxRunner(orgId: string): AcquiringTxRunner {
	return {
		runReadTx: (fn) => withTenantReadCtx(orgId, fn),
		runWriteTx: (fn) => withTenantWriteCtx(orgId, fn),
	};
}

describe("RT-7 Red-Team: billing, fiscal refund, acquiring, payroll & lab (6G)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let adminHeaders: Record<string, string>;
	let assistantHeaders: Record<string, string>;
	let adminEmptyHeaders: Record<string, string>;
	const origEnv = { ...process.env };

	before(async () => {
		process.env.AUTH_SECRET = "rt7-billing-lab-6g-secret-minimum-32-chars!";
		process.env.NODE_ENV = "test";
		process.env.KKT_MODEL = "emulator";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		await purgeFixtureOrganizations([ORG_ID, ORG_EMPTY_BOX_ID]);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "RT-7 Клиника ОСН",
				workspaceFeatureFlags: { taxationSystem: "osn" },
			});
			await tx.insert(users).values([
				{
					id: ADMIN_ID,
					organizationId: ORG_ID,
					fullName: "RT7 Администратор",
					role: "admin",
					currentSessionId: SESS_ADMIN,
					isActive: true,
				},
				{
					id: ASSISTANT_ID,
					organizationId: ORG_ID,
					fullName: "RT7 Ассистент",
					role: "assistant",
					currentSessionId: SESS_ASSISTANT,
					isActive: true,
				},
				{
					id: DOCTOR_25_ID,
					organizationId: ORG_ID,
					fullName: "RT7 Доктор 25",
					role: "doctor",
					specialties: ["therapy"],
					currentSessionId: SESS_DOCTOR_25,
					isActive: true,
				},
				{
					id: DOCTOR_0_ID,
					organizationId: ORG_ID,
					fullName: "RT7 Доктор 0",
					role: "doctor",
					specialties: ["therapy"],
					currentSessionId: SESS_DOCTOR_0,
					isActive: true,
				},
			]);
			await tx.insert(patients).values([
				{ id: PATIENT_A, organizationId: ORG_ID, fullName: "Пациент А" },
				{ id: PATIENT_B, organizationId: ORG_ID, fullName: "Пациент Б" },
			]);
			await tx.insert(cashBoxes).values([
				{
					id: MAIN_BOX_ID,
					organizationId: ORG_ID,
					name: "Основная касса",
					type: "main",
					isMain: true,
					isCashless: false,
					balanceKopecks: 5_000_000n,
				},
				{
					id: CASHLESS_BOX_ID,
					organizationId: ORG_ID,
					name: "Безнал / СБП",
					type: "cashless",
					isMain: false,
					isCashless: true,
					balanceKopecks: 5_000_000n,
				},
				{
					id: ACCOUNT_BOX_ID,
					organizationId: ORG_ID,
					name: "Расчётный счёт",
					type: "account",
					isMain: false,
					isCashless: true,
					balanceKopecks: 1_000_000n,
				},
			]);
			await tx.insert(cashBoxShifts).values({
				id: ACCOUNT_SHIFT_ID,
				organizationId: ORG_ID,
				cashBoxId: ACCOUNT_BOX_ID,
				openedByUserId: ADMIN_ID,
				status: "open",
				startBalanceKopecks: 1_000_000n,
				incomeTotalKopecks: 0n,
				expenseTotalKopecks: 0n,
			});

			await tx.insert(labOrders).values([
				{
					id: LAB_ORDER_1,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					doctorId: DOCTOR_25_ID,
					orderNumber: "ЗТЛ-RT7-1",
					secureToken: `rt7-tok-1-${randomUUID()}`,
					priceKopecks: 1_500_000n,
					labCostKopecks: 500_000n,
					status: "received",
				},
				{
					id: LAB_ORDER_2,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					doctorId: DOCTOR_25_ID,
					orderNumber: "ЗТЛ-RT7-2",
					secureToken: `rt7-tok-2-${randomUUID()}`,
					priceKopecks: 1_500_000n,
					labCostKopecks: 500_000n,
					status: "received",
				},
				{
					id: LAB_ORDER_3,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					doctorId: DOCTOR_25_ID,
					orderNumber: "ЗТЛ-RT7-3",
					secureToken: `rt7-tok-3-${randomUUID()}`,
					priceKopecks: 3_000_000n,
					labCostKopecks: 1_500_000n,
					status: "received",
				},
			]);

			await tx.insert(appointments).values({
				id: APPT_FR,
				organizationId: ORG_ID,
				patientId: PATIENT_A,
				doctorUserId: DOCTOR_25_ID,
				startsAt: new Date("2026-10-01T10:00:00Z"),
				endsAt: new Date("2026-10-01T11:00:00Z"),
				status: "completed",
			});
			await tx.insert(visits).values({
				id: VISIT_FR,
				organizationId: ORG_ID,
				appointmentId: APPT_FR,
				patientId: PATIENT_A,
				status: "signed",
			});
			await tx.insert(treatmentItems).values([
				{
					id: TI_FR,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					visitId: VISIT_FR,
					title: "Пломба RT7",
					priceKopecks: 200_000n,
					unitPriceKopecks: 200_000n,
					quantity: "1",
					status: "completed",
				},
				{
					id: TI_PAT_B,
					organizationId: ORG_ID,
					patientId: PATIENT_B,
					title: "Коронка чужого пациента Б",
					priceKopecks: 900_000n,
					unitPriceKopecks: 900_000n,
					quantity: "1",
					status: "completed",
				},
			]);

			await tx.insert(payments).values([
				{
					id: PAY_FR_PARTIAL,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					amountKopecks: 100_000n,
					method: "cash",
					status: "paid",
				},
				{
					id: PAY_FR_FULL,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					visitId: VISIT_FR,
					amountKopecks: 200_000n,
					method: "card",
					status: "paid",
				},
				{
					id: PAY_PAT_A_BOLA,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					amountKopecks: 100_000n,
					method: "cash",
					status: "paid",
				},
				{
					id: PAY_ACQ_CLOUD,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					amountKopecks: 150_000n,
					method: "card",
					status: "paid",
					clientMutationId: `acquiring:yookassa:${ACQ_CLOUD_RAW}`,
				},
				{
					id: PAY_RACE,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					amountKopecks: 100_000n,
					method: "cash",
					status: "paid",
				},
				{
					id: PAY_SAME_KEY_RACE,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					amountKopecks: 100_001n,
					method: "card",
					status: "paid",
				},
			]);

			await tx.insert(paymentExecutionSagas).values({
				id: SAGA_ACQ_CLOUD,
				organizationId: ORG_ID,
				patientId: PATIENT_A,
				clientMutationId: generateUuidV7(),
				operationKind: "sale",
				paymentChannel: "yookassa",
				amountKopecks: 150_000n,
				state: "COMPLETED",
				providerOrderId: ACQ_CLOUD_RAW,
				paymentId: PAY_ACQ_CLOUD,
				lastError: "fiscalizationOwner:acquirer_cloud_kkt",
			});

			await tx.insert(patientInvoices).values({
				id: INV_MULTI,
				organizationId: ORG_ID,
				patientId: PATIENT_A,
				totalPriceKopecks: 1_000_000n,
				status: "paid",
			});
			await tx.insert(payments).values([
				{
					id: PAY_MULTI_1,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					invoiceId: INV_MULTI,
					documentId: INV_MULTI,
					amountKopecks: 500_000n,
					method: "cash",
					status: "paid",
					paidAt: new Date("2026-10-01T10:00:00Z"),
				},
				{
					id: PAY_MULTI_2,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					invoiceId: INV_MULTI,
					documentId: INV_MULTI,
					amountKopecks: 500_000n,
					method: "cash",
					status: "paid",
					paidAt: new Date("2026-10-01T11:00:00Z"),
				},
			]);

			await tx.insert(doctorCommissions).values([
				{
					id: fixtureUuid(NS, 90),
					organizationId: ORG_ID,
					userId: DOCTOR_25_ID,
					doctorId: DOCTOR_25_ID,
					commissionPercent: "40.00",
					commissionPct: "40.00",
					effectiveFrom: new Date("2026-01-01T00:00:00Z"),
					isActive: true,
				},
				{
					id: fixtureUuid(NS, 91),
					organizationId: ORG_ID,
					userId: DOCTOR_25_ID,
					doctorId: DOCTOR_25_ID,
					commissionPercent: "25.00",
					commissionPct: "25.00",
					effectiveFrom: new Date("2026-06-01T00:00:00Z"),
					isActive: true,
				},
				{
					id: fixtureUuid(NS, 92),
					organizationId: ORG_ID,
					userId: DOCTOR_0_ID,
					doctorId: DOCTOR_0_ID,
					commissionPercent: "0.00",
					commissionPct: "0.00",
					effectiveFrom: new Date("2026-06-01T00:00:00Z"),
					isActive: true,
				},
			]);

			await tx.insert(sberbankTransactions).values([
				{
					id: TX_ACQ_PARENT,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					orderId: `yookassa:${ACQ_PARENT_RAW}`,
					amountKopecks: 200_000n,
					status: "success",
				},
				{
					id: TX_ACQ_WEBHOOK,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					orderId: `yookassa:${ACQ_WEBHOOK_RAW}`,
					amountKopecks: 200_000n,
					status: "success",
				},
			]);
			await tx.insert(payments).values([
				{
					id: PAY_ACQ_PARENT,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					amountKopecks: 200_000n,
					method: "card",
					status: "paid",
					clientMutationId: `acquiring:yookassa:${ACQ_PARENT_RAW}`,
				},
				{
					id: PAY_ACQ_WEBHOOK,
					organizationId: ORG_ID,
					patientId: PATIENT_A,
					amountKopecks: 200_000n,
					method: "card",
					status: "paid",
					clientMutationId: `acquiring:yookassa:${ACQ_WEBHOOK_RAW}`,
				},
			]);
		});

		await withTenantWriteCtx(ORG_EMPTY_BOX_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_EMPTY_BOX_ID,
				name: "RT-7 Пустая касса",
			});
			await tx.insert(users).values({
				id: ADMIN_EMPTY_ID,
				organizationId: ORG_EMPTY_BOX_ID,
				fullName: "RT7 Админ Пусто",
				role: "admin",
				currentSessionId: SESS_ADMIN_EMPTY,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_EMPTY,
				organizationId: ORG_EMPTY_BOX_ID,
				fullName: "Пациент Пустая Касса",
			});
			await tx.insert(cashBoxes).values({
				id: fixtureUuid(NS, 99),
				organizationId: ORG_EMPTY_BOX_ID,
				name: "Основная пустая",
				type: "main",
				isMain: true,
				isCashless: false,
				balanceKopecks: 0n,
			});
			await tx.insert(payments).values({
				id: PAY_EMPTY_BOX,
				organizationId: ORG_EMPTY_BOX_ID,
				patientId: PATIENT_EMPTY,
				amountKopecks: 100_000n,
				method: "cash",
				status: "paid",
			});
		});

		adminHeaders = makeHeaders(ORG_ID, ADMIN_ID, "admin", SESS_ADMIN);
		assistantHeaders = makeHeaders(ORG_ID, ASSISTANT_ID, "assistant", SESS_ASSISTANT);
		adminEmptyHeaders = makeHeaders(ORG_EMPTY_BOX_ID, ADMIN_EMPTY_ID, "admin", SESS_ADMIN_EMPTY);

		app = await createIdempotentTenantTestApp();
		await registerFiscalReceiptRoutes(app);
		await registerCashLabPaymentRoutes(app);
		await registerCashboxRefundRoutes(app);
		await registerPayrollRoutes(app);
		registerBalanceModuleRoutes(app);
		registerInstallmentContractsRoutes(app);
		registerInstallmentTranchePayRoutes(app);
		await app.ready();
	});

	after(async () => {
		process.env = origEnv;
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID, ORG_EMPTY_BOX_ID]);
	});

	test("1. POST /api/fiscal/refund blocks over-refund & empty drawer BEFORE KKT print, reverts visit items on full refund", async () => {
		let printCalls = 0;
		const origPrint = LanKktDriverService.printFiscalReceipt.bind(LanKktDriverService);
		LanKktDriverService.printFiscalReceipt = async (receipt) => {
			printCalls += 1;
			return origPrint(receipt);
		};

		try {
			// 1a. Partial refund 600 RUB of 1000 RUB succeeds
			const r1 = await app.inject({
				method: "POST",
				url: "/api/fiscal/refund",
				headers: { ...adminHeaders, "idempotency-key": generateUuidV7() },
				payload: {
					originalPaymentId: PAY_FR_PARTIAL,
					patientId: PATIENT_A,
					refundCashKopecks: 60_000,
					refundElectronicKopecks: 0,
					refundPrepaidKopecks: 0,
					totalRefundKopecks: 60_000,
					reason: "Частичный возврат 1",
					items: [{ name: "Услуга", priceKopecks: 60_000, quantity: 1, amountKopecks: 60_000, subject: "service", method: "full_payment", vatRate: "vat_none", measure: "piece" }],
				},
			});
			assert.equal(r1.statusCode, 200, r1.body);
			assert.equal(printCalls, 1);

			// 1b. Second refund 500 RUB > remaining 400 RUB MUST fail BEFORE KKT print
			const r2 = await app.inject({
				method: "POST",
				url: "/api/fiscal/refund",
				headers: { ...adminHeaders, "idempotency-key": generateUuidV7() },
				payload: {
					originalPaymentId: PAY_FR_PARTIAL,
					patientId: PATIENT_A,
					refundCashKopecks: 50_000,
					refundElectronicKopecks: 0,
					refundPrepaidKopecks: 0,
					totalRefundKopecks: 50_000,
					reason: "Попытка перевозврата",
					items: [{ name: "Услуга", priceKopecks: 50_000, quantity: 1, amountKopecks: 50_000, subject: "service", method: "full_payment", vatRate: "vat_none", measure: "piece" }],
				},
			});
			assert.equal(r2.statusCode, 400, r2.body);
			assert.equal(r2.json<{ error: string }>().error, "OverRefundForbidden");
			assert.equal(printCalls, 1, "KKT must NOT be invoked on over-refund");

			// 1c. Empty drawer rejects BEFORE KKT print
			const rEmpty = await app.inject({
				method: "POST",
				url: "/api/fiscal/refund",
				headers: { ...adminEmptyHeaders, "idempotency-key": generateUuidV7() },
				payload: {
					originalPaymentId: PAY_EMPTY_BOX,
					patientId: PATIENT_EMPTY,
					refundCashKopecks: 100_000,
					refundElectronicKopecks: 0,
					refundPrepaidKopecks: 0,
					totalRefundKopecks: 100_000,
					reason: "Возврат из пустой кассы",
					items: [{ name: "Услуга", priceKopecks: 100_000, quantity: 1, amountKopecks: 100_000, subject: "service", method: "full_payment", vatRate: "vat_none", measure: "piece" }],
				},
			});
			assert.equal(rEmpty.statusCode, 400, rEmpty.body);
			assert.equal(rEmpty.json<{ error: string }>().error, "InsufficientCashBoxBalance");
			assert.equal(printCalls, 1, "KKT must NOT be invoked when cashbox drawer lacks funds");

			// 1d. Full refund with visitId and null documentId reverts treatment item to approved
			const rFull = await app.inject({
				method: "POST",
				url: "/api/fiscal/refund",
				headers: { ...adminHeaders, "idempotency-key": generateUuidV7() },
				payload: {
					originalPaymentId: PAY_FR_FULL,
					patientId: PATIENT_A,
					refundCashKopecks: 0,
					refundElectronicKopecks: 200_000,
					refundPrepaidKopecks: 0,
					totalRefundKopecks: 200_000,
					reason: "Полный возврат визита",
					items: [{ name: "Пломба RT7", priceKopecks: 200_000, quantity: 1, amountKopecks: 200_000, subject: "service", method: "full_payment", vatRate: "vat_none", measure: "piece" }],
				},
			});
			assert.equal(rFull.statusCode, 200, rFull.body);
			const [tiAfter] = await withTenantReadCtx(ORG_ID, (tx) =>
				tx.select({ status: treatmentItems.status }).from(treatmentItems).where(eq(treatmentItems.id, TI_FR)),
			);
			assert.equal(tiAfter?.status, "approved", "Full refund without documentId must revert completed visit items");
		} finally {
			LanKktDriverService.printFiscalReceipt = origPrint;
		}
	});

	test("2. Lab /pay & /mark-installed enforce staff auth, finance.write RBAC, balance check, cross-order replay 409 & shift totals", async () => {
		// 2a. Bare clinic token blocked (401)
		const barePay = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_1}/pay`,
			headers: makeClinicOnlyHeaders(ORG_ID),
			payload: { cashBoxId: ACCOUNT_BOX_ID, amountKopecks: 100_000 },
		});
		assert.equal(barePay.statusCode, 401, barePay.body);

		const bareInstall = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_1}/mark-installed`,
			headers: makeClinicOnlyHeaders(ORG_ID),
			payload: {},
		});
		assert.equal(bareInstall.statusCode, 401, bareInstall.body);

		// 2b. Non-finance role blocked (403)
		const asstPay = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_1}/pay`,
			headers: { ...assistantHeaders, "idempotency-key": generateUuidV7() },
			payload: { cashBoxId: ACCOUNT_BOX_ID, amountKopecks: 100_000 },
		});
		assert.equal(asstPay.statusCode, 403, asstPay.body);

		// 2c. Insufficient funds returns 400 InsufficientFunds (not 500 CHECK violation)
		const lowBal = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_3}/pay`,
			headers: { ...adminHeaders, "idempotency-key": generateUuidV7() },
			payload: { cashBoxId: ACCOUNT_BOX_ID, amountKopecks: 1_500_000 },
		});
		assert.equal(lowBal.statusCode, 400, lowBal.body);
		assert.equal(lowBal.json<{ error: string }>().error, "InsufficientFunds");

		// 2d. Pay Order 1 links active shift and increments expenseTotalKopecks
		const sharedKey = generateUuidV7();
		const payOk = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_1}/pay`,
			headers: { ...adminHeaders, "idempotency-key": sharedKey },
			payload: { cashBoxId: ACCOUNT_BOX_ID, amountKopecks: 500_000 },
		});
		assert.equal(payOk.statusCode, 200, payOk.body);

		const [shiftAfter] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx.select().from(cashBoxShifts).where(eq(cashBoxShifts.id, ACCOUNT_SHIFT_ID)),
		);
		assert.equal(shiftAfter?.expenseTotalKopecks, 500_000n);

		const [opRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx.select().from(cashOperations).where(and(eq(cashOperations.organizationId, ORG_ID), eq(cashOperations.labOrderId, LAB_ORDER_1))),
		);
		assert.equal(opRow?.shiftId, ACCOUNT_SHIFT_ID);

		// 2e. Reusing Order 1's Idempotency-Key for Order 2 returns 409 IdempotencyKeyConflict
		const crossOrder = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_2}/pay`,
			headers: { ...adminHeaders, "idempotency-key": sharedKey },
			payload: { cashBoxId: ACCOUNT_BOX_ID, amountKopecks: 500_000 },
		});
		assert.equal(crossOrder.statusCode, 409, crossOrder.body);
		assert.equal(crossOrder.json<{ error: string }>().error, "IdempotencyKeyConflict");
	});

	test("3. Cashbox refund blocks cross-patient BOLA, skips local KKT on acquirer_cloud_kkt, avoids multi-payment mis-link & double-refund race", async () => {
		// 3a. Cross-patient refundedItemIds MUST leave Patient B's item completed
		const bolaRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/refund",
			headers: { ...adminHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				paymentId: PAY_PAT_A_BOLA,
				patientId: PATIENT_A,
				cashBoxId: MAIN_BOX_ID,
				amountRub: 500,
				method: "cash",
				refundedItemIds: [TI_PAT_B],
			},
		});
		assert.equal(bolaRes.statusCode, 200, bolaRes.body);
		const [itemB] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx.select({ status: treatmentItems.status }).from(treatmentItems).where(eq(treatmentItems.id, TI_PAT_B)),
		);
		assert.equal(itemB?.status, "completed", "Foreign patient treatment item MUST NOT be reverted");

		// 3b. acquirer_cloud_kkt refund MUST NOT enqueue local KKT return receipt
		const acqRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/refund",
			headers: { ...adminHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				paymentId: PAY_ACQ_CLOUD,
				patientId: PATIENT_A,
				cashBoxId: CASHLESS_BOX_ID,
				amountRub: 1500,
				method: "card",
			},
		});
		assert.equal(acqRes.statusCode, 200, acqRes.body);
		const acqBody = acqRes.json<{ refundPaymentId: string }>();
		const acqQueue = await withTenantReadCtx(ORG_ID, (tx) =>
			tx.select().from(fiscalReceiptQueue).where(and(eq(fiscalReceiptQueue.organizationId, ORG_ID), eq(fiscalReceiptQueue.paymentId, acqBody.refundPaymentId))),
		);
		assert.equal(acqQueue.length, 0, "acquirer_cloud_kkt refund must NOT create duplicate local KKT receipt");
		const [refundAudit] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select()
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.entityId, acqBody.refundPaymentId),
						eq(auditEvents.action, "payment_refund"),
					),
				),
		);
		assert.ok(refundAudit, "Cashbox refund must record payment_refund audit event in same TX");
		assert.ok(refundAudit.reason?.includes("amountKopecks=150000"), `Missing amountKopecks in audit reason: ${refundAudit.reason}`);
		assert.ok(refundAudit.reason?.includes(`paymentId=${PAY_ACQ_CLOUD}`), `Missing paymentId in audit reason: ${refundAudit.reason}`);

		// 3c. Multi-payment invoice refund (6000 of 5000+5000) distributes FIFO across P1 (5000) + P2 (1000);
		// MUST NOT mis-link the full 6000 refund to P2 or flip P2 refundedInPlace.
		const multiIdem = generateUuidV7();
		const multiRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/refund",
			headers: { ...adminHeaders, "idempotency-key": multiIdem },
			payload: {
				invoiceId: INV_MULTI,
				patientId: PATIENT_A,
				cashBoxId: MAIN_BOX_ID,
				amountRub: 6000,
				method: "cash",
			},
		});
		assert.equal(multiRes.statusCode, 200, multiRes.body);
		const multiBody = multiRes.json<{ refundPaymentId: string }>();
		const [multiRefRows, p1Row, p2Row] = await withTenantReadCtx(ORG_ID, async (tx) => {
			const refRows = await tx
				.select()
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_ID), eq(payments.invoiceId, INV_MULTI)))
				.orderBy(asc(payments.createdAt), asc(payments.id));
			const [p1R] = await tx.select().from(payments).where(eq(payments.id, PAY_MULTI_1));
			const [p2R] = await tx.select().from(payments).where(eq(payments.id, PAY_MULTI_2));
			return [refRows.filter((r) => (r.amountKopecks ?? 0n) < 0n), p1R, p2R];
		});
		assert.equal(multiRefRows.length, 2, "6000 refund across 5000+5000 must split into 2 FIFO rows (5000 on P1, 1000 on P2)");
		const primaryMultiRef = multiRefRows.find((r) => r.id === multiBody.refundPaymentId);
		const secondMultiRef = multiRefRows.find((r) => r.clientMutationId === `${multiIdem}:fifo:1`);
		assert.equal(primaryMultiRef?.parentPaymentId, PAY_MULTI_1, "First FIFO slice (5000) must link to P1, never P2");
		assert.equal(primaryMultiRef?.amountKopecks, -500_000n);
		assert.equal(secondMultiRef?.parentPaymentId, PAY_MULTI_2, "Second FIFO slice (1000) must link to P2");
		assert.equal(secondMultiRef?.amountKopecks, -100_000n);
		assert.equal(p1Row?.status, "refunded", "P1 must flip refunded when fully consumed by FIFO 5000 slice");
		assert.equal(p2Row?.status, "paid", "P2 must remain paid with 4000 remaining after 1000 FIFO slice");

		// 3d. Concurrent double-refund race (2 x 1000 RUB on 1000 RUB payment) -> 1 succeeds, 1 rejected 400 OverRefundForbidden
		const [race1, race2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/cashbox/refund",
				headers: { ...adminHeaders, "idempotency-key": generateUuidV7() },
				payload: { paymentId: PAY_RACE, patientId: PATIENT_A, cashBoxId: MAIN_BOX_ID, amountRub: 1000, method: "cash" },
			}),
			app.inject({
				method: "POST",
				url: "/api/cashbox/refund",
				headers: { ...adminHeaders, "idempotency-key": generateUuidV7() },
				payload: { paymentId: PAY_RACE, patientId: PATIENT_A, cashBoxId: MAIN_BOX_ID, amountRub: 1000, method: "cash" },
			}),
		]);
		const statuses = [race1.statusCode, race2.statusCode].sort((a, b) => a - b);
		assert.deepEqual(statuses, [200, 400], `Expected [200, 400], got ${statuses.join(", ")}`);
		const loser = race1.statusCode === 400 ? race1 : race2;
		assert.equal(loser.json<{ error: string }>().error, "OverRefundForbidden");
	});

	test("4. GET /api/doctor/my-earnings honors newest 25% rate and intentional 0% rate via SSOT", async () => {
		const res25 = await app.inject({
			method: "GET",
			url: `/api/doctor/my-earnings?doctorId=${DOCTOR_25_ID}&date=2026-10-01`,
			headers: adminHeaders,
		});
		assert.equal(res25.statusCode, 200, res25.body);
		assert.equal(res25.json<{ summary: { averageCommissionPercent: number } }>().summary.averageCommissionPercent, 25);

		const res0 = await app.inject({
			method: "GET",
			url: `/api/doctor/my-earnings?doctorId=${DOCTOR_0_ID}&date=2026-10-01`,
			headers: adminHeaders,
		});
		assert.equal(res0.statusCode, 200, res0.body);
		assert.equal(res0.json<{ summary: { averageCommissionPercent: number } }>().summary.averageCommissionPercent, 0);
	});

	test("5. Advance credit & installment down payment use clinic taxationSystem='osn'; cross-tranche replay returns 409", async () => {
		const advKey = generateUuidV7();
		const advRes = await app.inject({
			method: "POST",
			url: `/api/cashbox/patients/${PATIENT_A}/advance/credit`,
			headers: { ...adminHeaders, "idempotency-key": advKey },
			payload: { amountKopecks: 100_000, method: "cash", cashBoxId: MAIN_BOX_ID },
		});
		assert.equal(advRes.statusCode, 201, advRes.body);

		const [advQueue] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx.select().from(fiscalReceiptQueue).where(and(eq(fiscalReceiptQueue.organizationId, ORG_ID), eq(fiscalReceiptQueue.clientMutationId, advKey))),
		);
		assert.equal(readTag1055TaxationSystem(advQueue?.payloadJson), 1, "OSN must map to FFD 1.2 tag 1055 = 1");

		const instRes = await app.inject({
			method: "POST",
			url: "/api/installments",
			headers: { ...adminHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PATIENT_A,
				totalAmountRub: 9000,
				downPaymentRub: 3000,
				monthsCount: 3,
				cashBoxId: MAIN_BOX_ID,
			},
		});
		assert.equal(instRes.statusCode, 201, instRes.body);
		const instBody = instRes.json<{
			contract: { id: string };
			tranches: Array<{ id: string; isPaid?: boolean }>;
		}>();
		const [downpayQueue] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx.select().from(fiscalReceiptQueue).where(and(eq(fiscalReceiptQueue.organizationId, ORG_ID), eq(fiscalReceiptQueue.clientMutationId, `downpay-${instBody.contract.id}`))),
		);
		assert.equal(readTag1055TaxationSystem(downpayQueue?.payloadJson), 1, "OSN must map to FFD 1.2 tag 1055 = 1");

		const unpaidTranches = instBody.tranches.filter((t) => !t.isPaid);
		const tr1 = unpaidTranches[0];
		const tr2 = unpaidTranches[1];
		assert.ok(tr1 && tr2, "Expected at least 2 unpaid installment tranches");

		const trKey = generateUuidV7();
		const payTr1 = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${tr1.id}/pay`,
			headers: { ...adminHeaders, "idempotency-key": trKey },
			payload: { cashBoxId: MAIN_BOX_ID, amountPaidKopecks: 200_000 },
		});
		assert.equal(payTr1.statusCode, 200, payTr1.body);

		const crossTr = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${tr2.id}/pay`,
			headers: { ...adminHeaders, "idempotency-key": trKey },
			payload: { cashBoxId: MAIN_BOX_ID, amountPaidKopecks: 200_000 },
		});
		assert.equal(crossTr.statusCode, 409, crossTr.body);
		assert.equal(crossTr.json<{ error: string }>().error, "IdempotencyKeyConflict");
	});

	test("6. Acquiring refund enforces parentPaymentId without [ref:] note; webhook refund writes clientMutationId and osn taxSystem", async () => {
		// Insert a prior refund linked ONLY via parentPaymentId (no [ref:...] tag in note)
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(payments).values({
				organizationId: ORG_ID,
				patientId: PATIENT_A,
				parentPaymentId: PAY_ACQ_PARENT,
				amountKopecks: -150_000n,
				method: "card",
				status: "refunded",
				note: "Возврат без legacy-метки",
			});
		});

		const dummyAdapter: AcquiringProviderAdapter = {
			providerCode: "yookassa",
			createPaymentLink: async () => {
				throw new Error("unused");
			},
			checkPaymentStatus: async () => {
				throw new Error("unused");
			},
			refundPayment: async (): Promise<AcquiringRefundResult> => ({
				providerCode: "yookassa",
				providerRefundId: "ref-dummy",
				status: "succeeded",
				refundKopecks: 100_000n,
				fiscalReceiptTransmittedToProvider: false,
				message: "ok",
			}),
			verifyAndParseWebhook: async (): Promise<AcquiringWebhookVerifiedEvent> => ({
				providerCode: "yookassa",
				providerPaymentId: ACQ_WEBHOOK_RAW,
				eventType: "partial_refunded",
				amountKopecks: 200_000n,
				refundedKopecks: 50_000n,
				organizationId: ORG_ID,
				occurredAtIso: new Date().toISOString(),
				rawStatus: "refund.succeeded",
			}),
			healthProbe: async () => ({ ok: true, latencyMs: 1, humanMessageRu: "ok" }),
		};

		const deps = {
			resolveClinicContext: async () => ({
				providerCode: "yookassa" as const,
				fiscalizationOwner: "local_kkt" as const,
				providerConfig: {
					providerCode: "yookassa" as const,
					shopId: "test-shop",
					secretKey: "test-secret",
					baseUrl: "https://api.yookassa.ru/v3",
				},
			}),
			createAdapter: () => dummyAdapter,
		};

		// Trying to refund 1000 RUB when only 500 RUB remains MUST throw 409 ACQUIRING_AMOUNT_MISMATCH
		await assert.rejects(
			() =>
				refundAcquiringPaymentService(
					makeTxRunner(ORG_ID),
					{
						organizationId: ORG_ID,
						provider: "yookassa",
						providerPaymentId: ACQ_PARENT_RAW,
						refundKopecks: 100_000n,
						reason: "Попытка перевозврата без ref-тега",
						idempotencyKeyUuidV7: generateUuidV7(),
					},
					deps,
				),
			(err: unknown) =>
				err instanceof Error &&
				"statusCode" in err &&
				err.statusCode === 409,
		);

		// Webhook partial refund writes clientMutationId AND resolves taxationSystem='osn' (tag 1055 = 1)
		const whRes = await processAcquiringWebhookService(
			makeTxRunner,
			{
				provider: "yookassa",
				rawBodyBuffer: Buffer.from(JSON.stringify({ object: { id: ACQ_WEBHOOK_RAW } })),
				parsedBody: { object: { id: ACQ_WEBHOOK_RAW } },
				headers: {},
			},
			deps,
		);
		assert.equal(whRes.statusCode, 200, JSON.stringify(whRes.body));
		const expectedMutPrefix = `acquiring:yookassa:${ACQ_WEBHOOK_RAW}:webhook_refund:`;
		const [whQueue] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select()
				.from(fiscalReceiptQueue)
				.where(and(eq(fiscalReceiptQueue.organizationId, ORG_ID), eq(fiscalReceiptQueue.status, "pending_print"), sql`${fiscalReceiptQueue.clientMutationId} like ${`${expectedMutPrefix}%`}`)),
		);
		assert.ok(whQueue, "Webhook refund must populate fiscalReceiptQueue.clientMutationId");
		assert.match(
			whQueue.clientMutationId ?? "",
			new RegExp(`^${expectedMutPrefix}(?:rid|ev):[0-9a-f]{24}$`),
			"Webhook refund must use collision-free rid/ev hash key instead of bare amount",
		);
		assert.equal(readTag1055TaxationSystem(whQueue.payloadJson), 1, "OSN must map to FFD 1.2 tag 1055 = 1");
	});

	test("7. cashboxPaymentRequestSchema rejects negative BigInt amountKopecks", () => {
		const neg = cashboxPaymentRequestSchema.safeParse({
			amountKopecks: -1n,
			method: "cash",
		});
		assert.equal(neg.success, false);
		const zero = cashboxPaymentRequestSchema.safeParse({
			amountKopecks: 0n,
			method: "cash",
		});
		assert.equal(zero.success, true);
	});

	test("8. local_kkt omits Receipt/receipt in T-Bank & YooKassa payloads, same-key refund race yields 1 row & cashless skips main box, 1-kopeck split conserves", async () => {
		const capturedPayloads: Array<{ url: string; body: Record<string, unknown> }> = [];
		const captureFetch: typeof fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const raw = typeof init?.body === "string" ? init.body : "{}";
			const parsed: unknown = JSON.parse(raw);
			const bodyObj = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
				? Object.fromEntries(Object.entries(parsed))
				: {};
			capturedPayloads.push({ url, body: bodyObj });
			if (url.includes("yookassa")) {
				return new Response(
					JSON.stringify({ id: "yk-test-1", status: "pending", confirmation: { confirmation_url: "https://yookassa.ru/pay/1" } }),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({ Success: true, PaymentId: "tb-test-1", PaymentURL: "https://securepay.tinkoff.ru/1", Status: "NEW" }),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		};
		const transport = { fetchFn: captureFetch, allowTestLoopback: true };
		const tbank = new TbankEacqAdapter({
			terminalKey: "TINKOFF_TEST",
			password: "secret",
			baseUrl: "https://securepay.tinkoff.ru/v2",
			transport,
		});
		await tbank.createPaymentLink({
			organizationId: ORG_ID,
			patientId: PATIENT_A,
			orderNumber: "ORD-RT7-1",
			amountKopecks: 100_001n,
			currencyCode: "RUB",
			description: "Тест local_kkt",
			returnUrl: "https://clinic.example.ru/ok",
			idempotencyKeyUuidV7: generateUuidV7(),
			fiscalizationOwner: "local_kkt",
			taxSystem: "osn",
			receiptLines: [{ lineId: "l1", name: "Услуга", quantity: 1n, unitPriceKopecks: 100_001n, netKopecks: 100_001n, vatRate: "vat_none", paymentSubject: "service", paymentMethod: "full_payment" }],
		});
		const yookassa = new YookassaV3Adapter({
			shopId: "123456",
			secretKey: "test_secret",
			baseUrl: "https://api.yookassa.ru/v3",
			transport,
		});
		await yookassa.createPaymentLink({
			organizationId: ORG_ID,
			patientId: PATIENT_A,
			orderNumber: "ORD-RT7-2",
			amountKopecks: 100_001n,
			currencyCode: "RUB",
			description: "Тест local_kkt YK",
			returnUrl: "https://clinic.example.ru/ok",
			idempotencyKeyUuidV7: generateUuidV7(),
			fiscalizationOwner: "local_kkt",
			taxSystem: "osn",
			receiptLines: [{ lineId: "l1", name: "Услуга", quantity: 1n, unitPriceKopecks: 100_001n, netKopecks: 100_001n, vatRate: "vat_none", paymentSubject: "service", paymentMethod: "full_payment" }],
		});
		assert.equal(capturedPayloads.length, 2);
		assert.equal("Receipt" in (capturedPayloads[0]?.body ?? {}), false, "T-Bank MUST omit Receipt on local_kkt");
		assert.equal("receipt" in (capturedPayloads[1]?.body ?? {}), false, "YooKassa MUST omit receipt on local_kkt");

		// Same Idempotency-Key concurrent race on card refund: exactly 1 counter-entry row, main cashbox untouched
		const [mainBefore] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx.select({ bal: cashBoxes.balanceKopecks }).from(cashBoxes).where(eq(cashBoxes.id, MAIN_BOX_ID)),
		);
		const sameKey = generateUuidV7();
		const [sr1, sr2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/cashbox/refund",
				headers: { ...adminHeaders, "idempotency-key": sameKey },
				payload: { paymentId: PAY_SAME_KEY_RACE, patientId: PATIENT_A, amountRub: 1000.01, method: "card" },
			}),
			app.inject({
				method: "POST",
				url: "/api/cashbox/refund",
				headers: { ...adminHeaders, "idempotency-key": sameKey },
				payload: { paymentId: PAY_SAME_KEY_RACE, patientId: PATIENT_A, amountRub: 1000.01, method: "card" },
			}),
		]);
		const sameStatuses = [sr1.statusCode, sr2.statusCode].sort((a, b) => a - b);
		assert.ok(
			(sameStatuses[0] === 200 && sameStatuses[1] === 200) ||
				(sameStatuses[0] === 200 && sameStatuses[1] === 409),
			`Expected [200,200] or [200,409 in-flight], got ${sameStatuses.join(",")} (${sr1.body} | ${sr2.body})`,
		);

		const [mainAfter, refundRows, origRow] = await withTenantReadCtx(ORG_ID, async (tx) => {
			const [mAfter] = await tx.select({ bal: cashBoxes.balanceKopecks }).from(cashBoxes).where(eq(cashBoxes.id, MAIN_BOX_ID));
			const rRows = await tx.select().from(payments).where(and(eq(payments.organizationId, ORG_ID), eq(payments.parentPaymentId, PAY_SAME_KEY_RACE)));
			const [oRow] = await tx.select().from(payments).where(eq(payments.id, PAY_SAME_KEY_RACE));
			return [mAfter, rRows, oRow];
		});
		assert.equal(mainAfter?.bal, mainBefore?.bal, "Card refund must NOT touch physical 'main' cashbox");
		assert.equal(refundRows.length, 1, "Same-key concurrent refund must insert exactly 1 counter-entry row");
		assert.equal(refundRows[0]?.status, "refunded");
		assert.equal(refundRows[0]?.amountKopecks, -100_001n);
		assert.equal(origRow?.status, "refunded");

		// 1-kopeck exact partial refund allocation across 3 uneven lines
		const zeroTenders = { cashKopecks: 0n, cardKopecks: 0n, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n };
		const partialPlan = allocatePartialRefundBigInt(
			[
				{ lineId: "a", vatRate: "vat_none", paidTenders: { ...zeroTenders, cardKopecks: 33_334n }, alreadyRefundedTenders: zeroTenders },
				{ lineId: "b", vatRate: "vat_none", paidTenders: { ...zeroTenders, cardKopecks: 33_334n }, alreadyRefundedTenders: zeroTenders },
				{ lineId: "c", vatRate: "vat_none", paidTenders: { ...zeroTenders, cardKopecks: 33_333n }, alreadyRefundedTenders: zeroTenders },
			],
			10_001n,
		);
		const sumLines = partialPlan.lines.reduce((acc, l) => acc + l.refundTotalKopecks, 0n);
		assert.equal(sumLines, 10_001n, "Partial refund split must conserve every single kopeck");
	});
});
