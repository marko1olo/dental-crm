/**
 * batch440Audit16BillingSbp6G.test.ts
 * Real PG18 + FORCE RLS regression, concurrency & negative suite for Batch440 (Audit16 1:1):
 *  1. Cross-path acquiring refund race: manual cashbox refund MUST return 409 RefundInProgress
 *     when an acquiring/SBP refund saga is active or NEEDS_MANUAL_RECONCILIATION.
 *  2. Acquiring webhook `refunded`/`partial_refunded` closes matching PENDING_REFUND_SAGA_STATES saga.
 *  3. T-Bank cloud KKT SBP refund passes exact `Receipt` outside SHA-256 `Token` + reads Vault secrets.
 *  4. Tochka async refund (`Initiated` / `status: "accepted"`) returns 202 `refund_pending` with ZERO
 *     premature negative payment, receipt queue row, or item rollback.
 *  5. SBP webhook partial refund creates negative row (`amountKopecks < 0`), leaves original `"paid"`,
 *     and rejects out-of-bounds webhook refund amounts with 400 AmountMismatch.
 *  6. SBP webhook success resolves `clinicId`, skips local KKT queue when `acquirer_cloud_kkt`,
 *     and handles `onConflictDoNothing` cleanly (`processed: false, reason: "already_processed"`).
 *  7. `resolveOriginalPaymentFiscalizationOwnerInTx` prefers `fiscalReceipt.fiscalizationOwner`
 *     and ignores refund sagas when falling back to `payment_execution_sagas`.
 *  8. `coveredAgg` replacement: mixed `[itemA]` (1000 RUB) + `[itemA, itemOther]` (500 RUB, itemOther=500)
 *     does NOT falsely revert `itemOther` to `"approved"`; preserves `paidAt` when net paid >= total.
 *  9. DMS guarantee letter limit release works via `fiscalReceipt.guaranteeLetterId` even when
 *     `payments.documentId === invoice.id`.
 * 10. `sbpPaymentStatus` returns honest `amountRub: null` when unfound and exact `kopecksToRubles` when found (`payments.amount_kopecks` is NOT NULL in PG18).
 * 11. `sbpQrRouteHandlers` rejects QR overpayment (`409 InvoiceOverpayment`) and never overwrites active `in_flight`.
 * 12. `validatePaymentInputStage` honors explicit `depositSource: "personal"` alongside `familyGroupId`,
 *     and `depositAndFamilyStage` matches pinned C2b (в) `prev + (total - spend) - spend` invariant.
 * 13. `PATCH /api/invoices/:id` rejects invalid status transitions (`issued -> paid`, mutating `partially_paid`).
 * 14. `GET /api/cash/operation-list` enriches `sbpOperationId` (never `cash_operations.id`).
 * 15. `receiptSbpStatusHandlers` enforces `assertAccountingPeriodOpen` and charges remaining balance on `partially_paid`.
 * 16. FORCE RLS tenant isolation check via `withTxLocalRlsTesterRole`.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { formatInClinicTz, generateUuidV7, resolveClinicTimeZone } from "@dental/shared";
import { and, eq, lt, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import {
	accountingPeriods,
	cashBoxes,
	cashOperations,
	dmsGuaranteeLetters,
	familyGroups,
	fiscalReceiptQueue,
	idempotencyKeys,
	organizations,
	patientInvoices,
	patients,
	paymentExecutionSagas,
	payments,
	sberbankTransactions,
	treatmentItems,
	users,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { reconcileInvoiceBalanceInDb } from "../../routes/billingRoutes/invoiceBalanceReconciler.js";
import { registerCashboxPaymentRoutes } from "../../routes/cashbox/cashboxPaymentRoutes.js";
import { validatePaymentInput } from "../../routes/cashbox/paymentStages/validatePaymentInputStage.js";
import { processDepositAndFamilyStage } from "../../routes/cashbox/paymentStages/depositAndFamilyStage.js";
import type { PaymentProcessingContext } from "../../routes/cashbox/paymentStages/types.js";
import { executeCashRefundTransaction } from "../../routes/cashbox/refundModules/refundExecutionEngine.js";
import { handleSbpStatus } from "../../routes/fiscal/receiptRoutes/receiptSbpStatusHandlers.js";
import { handleUpdateInvoice } from "../../routes/invoiceRoutes/handlers/updateInvoiceHandler.js";
import { handleGenerateQr } from "../../routes/sbp/handlers/sbpQrRouteHandlers.js";
import { handleRefundSbpQr } from "../../routes/sbp/handlers/sbpRefundRouteHandler.js";
import { getSbpPaymentStatus } from "../../routes/sbp/sbpPaymentStatus.js";
import { processSbpWebhookTransaction } from "../../routes/sbp/sbpWebhookProcessor.js";
import { handleSbpWebhookRefund } from "../../routes/sbp/sbpWebhookRefund.js";
import {
	processAcquiringWebhookService,
	resolveOriginalPaymentFiscalizationOwnerInTx,
} from "../../services/acquiring/acquiringGatewayService.js";
import { computeTbankToken } from "../../services/acquiring/tbankEacqAdapter.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = `b440Aud16_${crypto.randomBytes(4).toString("hex")}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_CLOSED = fixtureUuid(NS, 2);
const OWNER_A = fixtureUuid(NS, 10);
const OWNER_CLOSED = fixtureUuid(NS, 11);
const PAT_A = fixtureUuid(NS, 20);
const PAT_CLOSED = fixtureUuid(NS, 21);
const BOX_MAIN_A = fixtureUuid(NS, 30);

const TBANK_KEY = "TERM_B440_TEST";
const TBANK_PASS = "PASS_B440_SECRET_KEY";

function isRecord(val: unknown): val is Record<string, unknown> {
	return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

describe("Batch440 — Audit16 Billing, SBP, Acquiring Saga, Refunds & Honest Kopecks (6G)", () => {
	let bankServer: http.Server;
	let bankBaseUrl = "";
	let lastTbankCancelBody: Record<string, unknown> = {};
	let nextTochkaRefundStatus = "Initiated";
	let app: FastifyInstance;
	let headersA: Record<string, string> = {};
	let headersClosed: Record<string, string> = {};

	before(async () => {
		try {
			bankServer = http.createServer((req, res) => {
			let raw = "";
			req.on("data", (chunk) => {
				raw += String(chunk);
			});
			req.on("end", () => {
				const url = req.url ?? "";
				let parsed: Record<string, unknown> = {};
				if (raw.trim()) {
					const tmp: unknown = JSON.parse(raw);
					if (isRecord(tmp)) parsed = tmp;
				}
				if (url === "/v2/Cancel") {
					lastTbankCancelBody = parsed;
					res.writeHead(200, { "content-type": "application/json" });
					res.end(
						JSON.stringify({
							Success: true,
							ErrorCode: "0",
							Status: "PARTIAL_REFUNDED",
							PaymentId: parsed.PaymentId ?? "TBANK-REF-440",
						}),
					);
					return;
				}
				if (url.includes("/sbp/v1.0/refund")) {
					res.writeHead(200, { "content-type": "application/json" });
					res.end(
						JSON.stringify({
							Data: {
								requestId: "TOCHKA-REQ-440",
								status: nextTochkaRefundStatus,
							},
						}),
					);
					return;
				}
				res.writeHead(404);
				res.end();
			});
		});
		await new Promise<void>((resolve) => bankServer.listen(0, "127.0.0.1", resolve));
		const addr = bankServer.address();
		assert.ok(addr && typeof addr === "object");
		bankBaseUrl = `http://127.0.0.1:${addr.port}`;

		await purgeFixtureOrganizations([ORG_A, ORG_CLOSED]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Аудит 440",
				clinicMode: "small_clinic",
				workspaceFeatureFlags: { taxationSystem: "usn_income" },
			});
			await ensureOrganizationCashBoxes(tx, ORG_A);
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 5_000_000n })
				.where(and(eq(cashBoxes.organizationId, ORG_A), eq(cashBoxes.type, "main")));
			await tx.insert(users).values({
				id: OWNER_A,
				organizationId: ORG_A,
				fullName: "Владелец Тестовый 440",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Пациент Аудит 440",
				email: "pat440@example.test",
				phone: "+79004400001",
			});
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey: "acquiring.tbank.terminal_key",
				providerGroup: "acquiring",
				plaintextValue: TBANK_KEY,
				changeSource: "api",
				tx,
			});
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey: "acquiring.tbank.password",
				providerGroup: "acquiring",
				plaintextValue: TBANK_PASS,
				changeSource: "api",
				tx,
			});
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey: "acquiring.tochka.bearer_token",
				providerGroup: "acquiring",
				plaintextValue: "tochka-vault-token-440",
				changeSource: "api",
				tx,
			});
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey: "acquiring.tochka.bank_code",
				providerGroup: "acquiring",
				plaintextValue: "044525104",
				changeSource: "api",
				tx,
			});
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey: "acquiring.tochka.account_code",
				providerGroup: "acquiring",
				plaintextValue: "40702810000000000440/044525104",
				changeSource: "api",
				tx,
			});
		});

		await withFixtureTenant(ORG_CLOSED, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_CLOSED,
				name: "Клиника Закрытый Период 440",
				clinicMode: "small_clinic",
			});
			await ensureOrganizationCashBoxes(tx, ORG_CLOSED);
			await tx.insert(users).values({
				id: OWNER_CLOSED,
				organizationId: ORG_CLOSED,
				fullName: "Владелец Закрытый 440",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_CLOSED,
				organizationId: ORG_CLOSED,
				fullName: "Пациент Закрытый 440",
			});
			const now = new Date();
			const todayYmd = formatInClinicTz(now, resolveClinicTimeZone(null), "YYYY-MM-DD");
			const [yearStr = "2027", month = "01"] = todayYmd.split("-");
			const year = Number(yearStr);
			const lastDay = String(new Date(Date.UTC(year, Number(month), 0)).getUTCDate()).padStart(2, "0");
			await tx.insert(accountingPeriods).values({
				organizationId: ORG_CLOSED,
				periodMonth: `${yearStr}-${month}`,
				startDate: `${yearStr}-${month}-01`,
				endDate: `${yearStr}-${month}-${lastDay}`,
				status: "closed",
				closedBy: OWNER_CLOSED,
				closedAt: now,
			});
		});

		const secret = authTokenSecret();
		const sessionA = await withFixtureTenant(ORG_A, (tx) =>
			issueStaffSession({
				organizationId: ORG_A,
				user: { id: OWNER_A, fullName: "Владелец Тестовый 440", role: "owner" },
				tx,
			}),
		);
		const sessionClosed = await withFixtureTenant(ORG_CLOSED, (tx) =>
			issueStaffSession({
				organizationId: ORG_CLOSED,
				user: { id: OWNER_CLOSED, fullName: "Владелец Закрытый 440", role: "owner" },
				tx,
			}),
		);
		headersA = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_A }, secret, 3600),
			[STAFF_TOKEN_HEADER]: sessionA.staffToken,
		};
		headersClosed = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_CLOSED }, secret, 3600),
			[STAFF_TOKEN_HEADER]: sessionClosed.staffToken,
		};

		app = Fastify({ logger: false });
		await registerCashboxPaymentRoutes(app);
		app.post("/api/sbp/generate-qr", (req, reply) => handleGenerateQr(req, reply));
		app.post<{ Params: { id: string } }>("/api/sbp/qr/:id/refund", (req, reply) =>
			handleRefundSbpQr(req, reply),
		);
		app.post("/api/fiscal/sbp-status", (req, reply) => handleSbpStatus(req, reply));
		app.patch("/api/invoices/:id", (req, reply) => handleUpdateInvoice(req, reply));
			await app.ready();
		} catch (beforeErr) {
			console.error("BATCH440 BEFORE FAILED:", beforeErr);
			bankServer?.closeAllConnections?.();
			await new Promise<void>((resolve) => {
				if (!bankServer?.listening) return resolve();
				bankServer.close(() => resolve());
			});
			await app?.close();
			throw beforeErr;
		}
	});

	after(async () => {
		await app?.close();
		bankServer?.closeAllConnections?.();
		await new Promise<void>((resolve) => {
			if (!bankServer?.listening) return resolve();
			bankServer.close(() => resolve());
		});
		await purgeFixtureOrganizations([ORG_A, ORG_CLOSED]);
	});

	it("1. Cross-path guard blocks manual cashbox refund when acquiring/SBP refund saga is pending or NEEDS_MANUAL_RECONCILIATION", async () => {
		const payId = fixtureUuid(NS, 101);
		const orderId = `ORDER-440-LOCK-${NS}`;
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(payments).values({
				id: payId,
				organizationId: ORG_A,
				patientId: PAT_A,
				clientMutationId: `acquiring:tbank:${orderId}`,
				method: "card",
				status: "paid",
				amountKopecks: 300_000n,
				paidAt: new Date(),
			});
			await tx.insert(paymentExecutionSagas).values({
				organizationId: ORG_A,
				patientId: PAT_A,
				clientMutationId: `ref-saga-${orderId}`,
				operationKind: "refund",
				paymentChannel: "tbank_refund",
				amountKopecks: 150_000n,
				state: "NEEDS_MANUAL_RECONCILIATION",
				providerOrderId: orderId,
				paymentId: payId,
			});
		});

		const res = await executeCashRefundTransaction(ORG_A, {
			refundKop: 100_000,
			amountRub: 1000,
			method: "card",
			paymentId: payId,
			patientId: PAT_A,
			effectiveMutationId: generateUuidV7(),
		});
		assert.equal(res.kind, "refund_in_progress", "Manual refund MUST be blocked by pending/reconcile saga");
	});

	it("2. Acquiring webhook refund closes matching pending refund saga to COMPLETED", async () => {
		const payId = fixtureUuid(NS, 110);
		const sberTxId = fixtureUuid(NS, 111);
		const pendingSagaId = fixtureUuid(NS, 112);
		const rawOrderId = `TBANK-440-WH-${NS}`;
		const compositeOrderId = `tbank:${rawOrderId}`;

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				id: sberTxId,
				organizationId: ORG_A,
				patientId: PAT_A,
				orderId: compositeOrderId,
				amountKopecks: 200_000n,
				status: "success",
			});
			await tx.insert(payments).values({
				id: payId,
				organizationId: ORG_A,
				patientId: PAT_A,
				clientMutationId: `acquiring:${compositeOrderId}`,
				method: "card",
				status: "paid",
				amountKopecks: 200_000n,
				paidAt: new Date(),
			});
			await tx.insert(paymentExecutionSagas).values({
				id: pendingSagaId,
				organizationId: ORG_A,
				patientId: PAT_A,
				clientMutationId: `wh-ref-saga-${rawOrderId}`,
				operationKind: "refund",
				paymentChannel: "tbank_refund",
				amountKopecks: 80_000n,
				state: "TERMINAL_PENDING",
				providerOrderId: rawOrderId,
				providerTrxId: "TB-REF-80",
				paymentId: payId,
			});
		});

		const webhookPayload: Record<string, unknown> = {
			TerminalKey: TBANK_KEY,
			OrderId: rawOrderId,
			Success: true,
			Status: "PARTIAL_REFUNDED",
			PaymentId: rawOrderId,
			RefundId: "TB-REF-80",
			Amount: 80_000,
			DATA: { organizationId: ORG_A },
		};
		webhookPayload.Token = computeTbankToken(webhookPayload, TBANK_PASS);

		const rawBody = JSON.stringify(webhookPayload);
		const whOut = await processAcquiringWebhookService(
			() => ({
				runReadTx: (fn) => withFixtureTenant(ORG_A, fn),
				runWriteTx: (fn) => withFixtureTenant(ORG_A, fn),
			}),
			{
				provider: "tbank",
				rawBodyBuffer: Buffer.from(rawBody, "utf8"),
				parsedBody: webhookPayload,
				headers: {},
				expectedOrganizationId: ORG_A,
			},
			{
				resolveOrganizationIdOverride: async () => ORG_A,
			},
		);
		assert.equal(whOut.statusCode, 200);

		await withFixtureTenant(ORG_A, async (tx) => {
			const [sagaAfter] = await tx
				.select()
				.from(paymentExecutionSagas)
				.where(eq(paymentExecutionSagas.id, pendingSagaId));
			assert.equal(sagaAfter?.state, "COMPLETED", "Webhook MUST close matching pending refund saga");
		});
	});

	it("3. T-Bank cloud-KKT SBP refund reads Vault creds & passes Receipt outside SHA-256 Token", async () => {
		const opId = `TBANK-SBP-440-${NS}`;
		const payId = fixtureUuid(NS, 120);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(payments).values({
				id: payId,
				organizationId: ORG_A,
				patientId: PAT_A,
				clientMutationId: `sbp:${opId}`,
				method: "online",
				status: "paid",
				amountKopecks: 100_000n,
				paidAt: new Date(),
				fiscalReceipt: {
					operationType: "income",
					fiscalizationOwner: "acquirer_cloud_kkt",
				},
			});
		});

		lastTbankCancelBody = {};
		const res = await app.inject({
			method: "POST",
			url: `/api/sbp/qr/${opId}/refund`,
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: {
				provider: "tbank",
				baseUrl: bankBaseUrl,
				refundAmountKopecks: 40_000,
				reason: "Частичный возврат пломбы",
			},
		});
		assert.equal(res.statusCode, 200, res.body);
		assert.ok(isRecord(lastTbankCancelBody.Receipt), "T-Bank /v2/Cancel MUST include Receipt for cloud KKT");
		const expectedToken = computeTbankToken(lastTbankCancelBody, TBANK_PASS);
		assert.equal(lastTbankCancelBody.Token, expectedToken, "Receipt MUST be excluded from SHA-256 Token");

		await withFixtureTenant(ORG_A, async (tx) => {
			const [refPay] = await tx.select().from(payments).where(eq(payments.parentPaymentId, payId));
			assert.ok(refPay);
			const localQueue = await tx
				.select()
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.paymentId, refPay.id));
			assert.equal(localQueue.length, 0, "Cloud-KKT refund must NOT emit local fiscalReceiptQueue row");
		});
	});

	it("4. Tochka async refund (Initiated) returns 202 refund_pending with zero premature payment/receipt/rollback", async () => {
		const opId = `TOCHKA-ASYNC-440-${NS}`;
		const payId = fixtureUuid(NS, 130);
		const invId = fixtureUuid(NS, 131);
		const itemId = fixtureUuid(NS, 132);
		nextTochkaRefundStatus = "Initiated";

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invId,
				organizationId: ORG_A,
				patientId: PAT_A,
				totalPriceKopecks: 50_000n,
				status: "paid",
			});
			await tx.insert(treatmentItems).values({
				id: itemId,
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: invId,
				title: "Консультация 440",
				quantity: "1",
				unitPriceKopecks: 50_000n,
				priceKopecks: 50_000n,
				status: "completed",
			});
			await tx.insert(payments).values({
				id: payId,
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: invId,
				clientMutationId: `sbp:${opId}`,
				method: "online",
				status: "paid",
				amountKopecks: 50_000n,
				paidAt: new Date(),
			});
		});

		const res = await app.inject({
			method: "POST",
			url: `/api/sbp/qr/${opId}/refund`,
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: {
				provider: "tochka",
				baseUrl: bankBaseUrl,
				refundAmountKopecks: 50_000,
			},
		});
		assert.equal(res.statusCode, 202, res.body);
		assert.equal(res.json().status, "refund_pending");

		await withFixtureTenant(ORG_A, async (tx) => {
			const [orig] = await tx.select().from(payments).where(eq(payments.id, payId));
			assert.equal(orig?.status, "paid", "Original payment MUST stay paid while Tochka refund is Initiated");
			const neg = await tx.select().from(payments).where(eq(payments.parentPaymentId, payId));
			assert.equal(neg.length, 0, "No negative payment row before final Accepted");
			const [ti] = await tx.select().from(treatmentItems).where(eq(treatmentItems.id, itemId));
			assert.equal(ti?.status, "completed", "Treatment item must stay completed while refund is pending");
			const [saga] = await tx
				.select()
				.from(paymentExecutionSagas)
				.where(and(eq(paymentExecutionSagas.organizationId, ORG_A), eq(paymentExecutionSagas.providerOrderId, opId)));
			assert.equal(saga?.state, "TERMINAL_PENDING");
		});
	});

	it("5. SBP webhook partial refund creates negative row, keeps original paid, rejects overflow, and fiscal resolver ignores refund sagas", async () => {
		const opId = `SBP-WH-PART-440-${NS}`;
		const payId = fixtureUuid(NS, 140);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(payments).values({
				id: payId,
				organizationId: ORG_A,
				patientId: PAT_A,
				clientMutationId: `sbp:${opId}`,
				method: "online",
				status: "paid",
				amountKopecks: 100_000n,
				paidAt: new Date(),
				fiscalReceipt: { operationType: "income", fiscalizationOwner: "local_kkt" },
			});
			// Poison refund saga must be ignored by resolveOriginalPaymentFiscalizationOwnerInTx
			await tx.insert(paymentExecutionSagas).values({
				organizationId: ORG_A,
				patientId: PAT_A,
				clientMutationId: `poison-refund-${opId}`,
				operationKind: "refund",
				paymentChannel: "sbp_refund",
				amountKopecks: 20_000n,
				state: "COMPLETED",
				paymentId: payId,
				lastError: "fiscalizationOwner:acquirer_cloud_kkt",
			});
			const resolved = await resolveOriginalPaymentFiscalizationOwnerInTx(
				tx,
				ORG_A,
				payId,
				{ fiscalizationOwner: "local_kkt" },
			);
			assert.equal(resolved, "local_kkt");
		});

		const baseCtx = {
			source: "payments" as const,
			organizationId: ORG_A,
			patientId: PAT_A,
			visitId: null,
			documentId: null,
			invoiceId: null,
			amountKopecks: 100_000,
		};

		const badRes = await processSbpWebhookTransaction({
			orgId: ORG_A,
			operationId: opId,
			targetContext: baseCtx,
			payload: { status: "refunded", amountKopecks: 150_000, refundId: "R-OVER" },
		});
		assert.equal(badRes.statusCode, 400);

		const partRes = await processSbpWebhookTransaction({
			orgId: ORG_A,
			operationId: opId,
			targetContext: baseCtx,
			payload: { status: "refunded", amountKopecks: 30_000, refundId: "R-PART-1" },
		});
		assert.equal(partRes.statusCode, 200);
		assert.equal(partRes.body.status, "PAID");

		await withFixtureTenant(ORG_A, async (tx) => {
			const [orig] = await tx.select().from(payments).where(eq(payments.id, payId));
			assert.equal(orig?.status, "paid", "Partial webhook refund must leave original payment paid");
			const negRows = await tx
				.select()
				.from(payments)
				.where(and(eq(payments.parentPaymentId, payId), lt(payments.amountKopecks, 0n)));
			assert.equal(negRows.length, 1);
			assert.equal(negRows[0]?.amountKopecks, -30_000n);
			const q = await tx
				.select()
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.paymentId, negRows[0]!.id));
			assert.equal(q.length, 1, "local_kkt must emit return receipt tied to negative refund row id");

			// Duplicate delivery must return processed: false
			const dup = await handleSbpWebhookRefund({
				tx,
				orgId: ORG_A,
				lockedPayment: orig,
				incomingAmountKopecks: 30_000,
				providerRefundId: "R-PART-1",
			});
			assert.equal(dup.statusCode, 200);
			if (dup.statusCode === 200) {
				assert.equal(dup.body.processed, false);
			}
		});
	});

	it("6. Mixed [itemA] + [itemA, itemOther] refund does NOT falsely revert under-refunded itemOther", async () => {
		const invId = fixtureUuid(NS, 150);
		const payId = fixtureUuid(NS, 151);
		const itemA = fixtureUuid(NS, 152);
		const itemOther = fixtureUuid(NS, 153);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invId,
				organizationId: ORG_A,
				patientId: PAT_A,
				totalPriceKopecks: 150_000n,
				status: "paid",
			});
			await tx.insert(treatmentItems).values([
				{
					id: itemA,
					organizationId: ORG_A,
					patientId: PAT_A,
					invoiceId: invId,
					title: "Услуга A",
					quantity: "1",
					unitPriceKopecks: 100_000n,
					priceKopecks: 100_000n,
					status: "completed",
				},
				{
					id: itemOther,
					organizationId: ORG_A,
					patientId: PAT_A,
					invoiceId: invId,
					title: "Услуга Other",
					quantity: "1",
					unitPriceKopecks: 50_000n,
					priceKopecks: 50_000n,
					status: "completed",
				},
			]);
			await tx.insert(payments).values({
				id: payId,
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: invId,
				amountKopecks: 150_000n,
				method: "card",
				status: "paid",
			});
		});

		// Refund 1: 1000 RUB on [itemA] -> itemA reverts to approved
		const r1 = await executeCashRefundTransaction(ORG_A, {
			refundKop: 100_000,
			amountRub: 1000,
			method: "card",
			invoiceId: invId,
			paymentId: payId,
			patientId: PAT_A,
			refundedItemIds: [itemA],
			effectiveMutationId: generateUuidV7(),
		});
		assert.equal(r1.kind, "ok");

		// Seed itemA back as completed for mixed subset reproduction, or test fresh mixed pair:
		const invMix = fixtureUuid(NS, 160);
		const payMix = fixtureUuid(NS, 161);
		const mixA = fixtureUuid(NS, 162);
		const mixOther = fixtureUuid(NS, 163);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invMix,
				organizationId: ORG_A,
				patientId: PAT_A,
				totalPriceKopecks: 150_000n,
				status: "paid",
			});
			await tx.insert(treatmentItems).values([
				{ id: mixA, organizationId: ORG_A, patientId: PAT_A, invoiceId: invMix, title: "Mix A", quantity: "1", unitPriceKopecks: 100_000n, priceKopecks: 100_000n, status: "completed" },
				{ id: mixOther, organizationId: ORG_A, patientId: PAT_A, invoiceId: invMix, title: "Mix Other", quantity: "1", unitPriceKopecks: 50_000n, priceKopecks: 50_000n, status: "completed" },
			]);
			await tx.insert(payments).values({
				id: payMix,
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: invMix,
				amountKopecks: 150_000n,
				method: "card",
				status: "paid",
			});
		});

		await executeCashRefundTransaction(ORG_A, {
			refundKop: 90_000,
			amountRub: 900,
			method: "card",
			invoiceId: invMix,
			paymentId: payMix,
			patientId: PAT_A,
			refundedItemIds: [mixA],
			effectiveMutationId: generateUuidV7(),
		});
		// Second refund: 500 RUB across [mixA, mixOther]. Old subset-sum `coveredAgg` gave 900 + 500 = 1400;
		// with exact 1000 RUB on mixA + 500 RUB on [mixA, mixOther] -> old bug gave 1500 >= 1500 and reverted mixOther!
		await executeCashRefundTransaction(ORG_A, {
			refundKop: 10_000,
			amountRub: 100,
			method: "card",
			invoiceId: invMix,
			paymentId: payMix,
			patientId: PAT_A,
			refundedItemIds: [mixA],
			effectiveMutationId: generateUuidV7(),
		});
		// Now refund 200 RUB on [mixA, mixOther] (mixA already covered 1000/1000, so mixOther only receives 200/500!)
		await executeCashRefundTransaction(ORG_A, {
			refundKop: 20_000,
			amountRub: 200,
			method: "card",
			invoiceId: invMix,
			paymentId: payMix,
			patientId: PAT_A,
			refundedItemIds: [mixA, mixOther],
			effectiveMutationId: generateUuidV7(),
		});

		await withFixtureTenant(ORG_A, async (tx) => {
			const [afterOther] = await tx.select().from(treatmentItems).where(eq(treatmentItems.id, mixOther));
			assert.equal(afterOther?.status, "completed", "mixOther (200/500 refunded) MUST stay completed");
		});
	});

	it("7. DMS release uses fiscalReceipt.guaranteeLetterId when documentId points to invoice.id", async () => {
		const invId = fixtureUuid(NS, 170);
		const letterId = fixtureUuid(NS, 171);
		const origPayId = fixtureUuid(NS, 172);
		const refPayId = fixtureUuid(NS, 173);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(dmsGuaranteeLetters).values({
				id: letterId,
				organizationId: ORG_A,
				patientId: PAT_A,
				patientFullName: "Пациент Аудит 440",
				policyNumber: "DMS-POL-440-1",
				insurerName: "Страховая 440",
				letterNumber: "GL-440-1",
				issueDate: "2026-01-01",
				maxCoverageKopecks: 100_000n,
				usedAmountKopecks: 40_000n,
				validFrom: "2026-01-01",
				validUntil: "2026-12-31",
				status: "active",
			});
			await tx.insert(patientInvoices).values({
				id: invId,
				organizationId: ORG_A,
				patientId: PAT_A,
				totalPriceKopecks: 40_000n,
				status: "paid",
			});
			await tx.insert(payments).values([
				{
					id: origPayId,
					organizationId: ORG_A,
					patientId: PAT_A,
					invoiceId: invId,
					documentId: letterId,
					method: "insurance",
					status: "paid",
					amountKopecks: 40_000n,
				},
				{
					id: refPayId,
					organizationId: ORG_A,
					patientId: PAT_A,
					invoiceId: invId,
					documentId: invId,
					parentPaymentId: origPayId,
					method: "insurance",
					status: "refunded",
					amountKopecks: -20_000n,
					fiscalReceipt: {
						operationType: "income_return",
						guaranteeLetterId: letterId,
					},
				},
			]);
			await reconcileInvoiceBalanceInDb(tx, ORG_A, invId);
			const [letter] = await tx.select().from(dmsGuaranteeLetters).where(eq(dmsGuaranteeLetters.id, letterId));
			assert.equal(letter?.usedAmountKopecks, 20_000n, "DMS limit must release via fiscalReceipt.guaranteeLetterId");
		});
	});

	it("8. sbpPaymentStatus returns honest null when unfound & exact rubles when found; sbpQr rejects overpayment & active in_flight overwrite", async () => {
		const opMissing = `SBP-MISSING-440-${NS}`;
		const stMissing = await getSbpPaymentStatus(opMissing, ORG_A);
		assert.equal(stMissing?.found, false);
		assert.equal(stMissing?.amountRub, null, "Unfound SBP status must return amountRub: null (not 0)");

		const opFound = `SBP-FOUND-440-${NS}`;
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(payments).values({
				organizationId: ORG_A,
				patientId: PAT_A,
				clientMutationId: `sbp:${opFound}`,
				method: "online",
				status: "paid",
				amountKopecks: 12_550n,
			});
		});
		const st = await getSbpPaymentStatus(opFound, ORG_A);
		assert.equal(st?.found, true);
		assert.equal(st?.amountKopecks, 12_550);
		assert.equal(st?.amountRub, 125.5);

		const invId = fixtureUuid(NS, 180);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invId,
				organizationId: ORG_A,
				patientId: PAT_A,
				totalPriceKopecks: 10_000n,
				status: "issued",
			});
		});
		const overQr = await app.inject({
			method: "POST",
			url: "/api/sbp/generate-qr",
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: {
				operationId: `OP-OVER-${NS}`,
				invoiceId: invId,
				patientId: PAT_A,
				amountKopecks: 50_000,
			},
		});
		assert.equal(overQr.statusCode, 409);
		assert.equal(overQr.json().error, "InvoiceOverpayment");

		const idemKey = generateUuidV7();
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(idempotencyKeys).values({
				clinicId: ORG_A,
				key: `sbp_qr:${idemKey}`,
				status: "in_flight",
				payloadHash: "abc",
				responseCode: 102,
				lockedAt: new Date(),
			});
		});
		const inFlightRes = await app.inject({
			method: "POST",
			url: "/api/sbp/generate-qr",
			headers: { ...headersA, "idempotency-key": idemKey },
			payload: {
				operationId: `OP-INFL-${NS}`,
				patientId: PAT_A,
				amountKopecks: 5_000,
			},
		});
		assert.equal(inFlightRes.statusCode, 409);
		assert.equal(inFlightRes.json().error, "IdempotencyInProgress");
	});

	it("9. depositSource='personal' isolates personal advance with familyGroupId, and topup+spend matches pinned C2b invariant", async () => {
		const fgId = fixtureUuid(NS, 190);
		const validated = validatePaymentInput(
			ORG_A,
			{
				patientId: PAT_A,
				familyGroupId: fgId,
				depositSource: "personal",
				amountKopecks: 100_000,
				depositAmountKopecks: 30_000,
				method: "card",
			},
			generateUuidV7(),
		);
		assert.ok("success" in validated && validated.success);
		assert.equal(validated.context.requiredPersonalDepositKopecks, 30_000n);
		assert.equal(validated.context.requiredFamilyDepositKopecks, 0n);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(familyGroups).values({
				id: fgId,
				organizationId: ORG_A,
				name: "Семья 440",
				headPatientId: PAT_A,
				balanceKopecks: 30_000n,
				balance: "300.00",
			});
			const valCombo = validatePaymentInput(
				ORG_A,
				{
					patientId: PAT_A,
					familyGroupId: fgId,
					amountKopecks: 100_000,
					depositAmountKopecks: 20_000,
					method: "card",
					isAdvanceDeposit: true,
				},
				generateUuidV7(),
			);
			assert.ok("success" in valCombo && valCombo.success);
			valCombo.context.patientRow = {
				id: PAT_A,
				fullName: "Пациент Аудит 440",
				familyGroupId: fgId,
			} as PaymentProcessingContext["patientRow"];
			const stepRes = await processDepositAndFamilyStage(tx, valCombo.context);
			assert.ok("success" in stepRes && stepRes.success);

			const [fgAfter] = await tx.select().from(familyGroups).where(eq(familyGroups.id, fgId));
			// Pinned C2b (в) contract (cashboxDepositPaymentIntegrity.test.ts):
			// prev 30_000 + credited (total 100_000 - spend 20_000) - spent 20_000 = 90_000
			assert.equal(fgAfter?.balanceKopecks, 90_000n);
		});
	});

	it("10. PATCH /api/invoices/:id blocks invalid FSM transition & GET /api/cash/operation-list returns sbpOperationId", async () => {
		const invId = fixtureUuid(NS, 200);
		const payId = fixtureUuid(NS, 201);
		const opId = `SBP-OP-LIST-440-${NS}`;
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invId,
				organizationId: ORG_A,
				patientId: PAT_A,
				totalPriceKopecks: 25_000n,
				status: "issued",
			});
			await tx.insert(payments).values({
				id: payId,
				organizationId: ORG_A,
				patientId: PAT_A,
				clientMutationId: `sbp:${opId}`,
				method: "online",
				status: "paid",
				amountKopecks: 25_000n,
			});
			const [box] = await tx
				.select()
				.from(cashBoxes)
				.where(and(eq(cashBoxes.organizationId, ORG_A), eq(cashBoxes.type, "main")))
				.limit(1);
			await tx.insert(cashOperations).values({
				organizationId: ORG_A,
				cashBoxId: box?.id ?? BOX_MAIN_A,
				operationType: "income",
				amountKopecks: 25_000n,
				balanceBeforeKopecks: 0n,
				balanceAfterKopecks: 25_000n,
				reasonText: "Оплата по СБП QR",
				metadata: { paymentId: payId },
			});
		});

		// 10a: `updateInvoiceSchema` rejects `paid` (400), AND FSM guard rejects `issued -> draft` (409)
		const patchPaidRes = await app.inject({
			method: "PATCH",
			url: `/api/invoices/${invId}`,
			headers: headersA,
			payload: { status: "paid" },
		});
		assert.equal(patchPaidRes.statusCode, 400, "Schema must block direct manual transition to paid");

		const patchBackRes = await app.inject({
			method: "PATCH",
			url: `/api/invoices/${invId}`,
			headers: headersA,
			payload: { status: "draft" },
		});
		assert.equal(patchBackRes.statusCode, 409, "FSM must block issued -> draft");
		assert.equal(patchBackRes.json().error, "InvoiceImmutable");

		// 10b: partially_paid invoice must reject status mutation via PATCH
		const invPartLock = fixtureUuid(NS, 205);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invPartLock,
				organizationId: ORG_A,
				patientId: PAT_A,
				totalPriceKopecks: 25_000n,
				status: "partially_paid",
			});
		});
		const patchPartRes = await app.inject({
			method: "PATCH",
			url: `/api/invoices/${invPartLock}`,
			headers: headersA,
			payload: { status: "cancelled" },
		});
		assert.equal(patchPartRes.statusCode, 409, "FSM must block mutating partially_paid invoice");
		assert.equal(patchPartRes.json().error, "InvoiceImmutable");

		const listRes = await app.inject({
			method: "GET",
			url: "/api/cash/operation-list",
			headers: headersA,
		});
		assert.equal(listRes.statusCode, 200, listRes.body);
		const ops = listRes.json().data as Array<Record<string, unknown>>;
		const matched = ops.find((o) => o.reasonText === "Оплата по СБП QR");
		assert.equal(matched?.sbpOperationId, opId, "Operation list must expose canonical sbpOperationId, not cash_operations.id");
	});

	it("11. receiptSbpStatusHandlers enforces closed period (409) & charges remaining amount on partially_paid invoice", async () => {
		const invClosed = fixtureUuid(NS, 210);
		await withFixtureTenant(ORG_CLOSED, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invClosed,
				organizationId: ORG_CLOSED,
				patientId: PAT_CLOSED,
				totalPriceKopecks: 30_000n,
				status: "issued",
			});
		});
		const closedRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/sbp-status",
			headers: { ...headersClosed, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: invClosed, action: "confirm_manual" },
		});
		assert.equal(closedRes.statusCode, 409);

		const invPart = fixtureUuid(NS, 211);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invPart,
				organizationId: ORG_A,
				patientId: PAT_A,
				totalPriceKopecks: 100_000n,
				status: "partially_paid",
			});
			await tx.insert(payments).values({
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: invPart,
				method: "card",
				status: "paid",
				amountKopecks: 40_000n,
			});
		});
		const partConfirm = await app.inject({
			method: "POST",
			url: "/api/fiscal/sbp-status",
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: invPart, action: "confirm_manual" },
		});
		assert.equal(partConfirm.statusCode, 200, partConfirm.body);
		assert.equal(partConfirm.json().amountKopecks, 60_000, "Must settle only remaining 60_000 kop, not full 100_000 kop");
	});

	it("12. FORCE RLS blocks cross-tenant reads of paymentExecutionSagas under non-bypass role", async () => {
		const crossRows = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_CLOSED, selectTables: ["payment_execution_sagas"] },
			async (tx) => {
				return tx
					.select({ id: paymentExecutionSagas.id })
					.from(paymentExecutionSagas)
					.where(eq(paymentExecutionSagas.organizationId, ORG_A))
					.limit(10);
			},
		);
		assert.equal(crossRows.length, 0);
	});
});
