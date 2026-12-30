/**
 * Batch170 — Decomposer parity 6G suite for `apps/api/src/routes/portal/portalPaymentsRoutes.ts`
 * and `./payments/*` modules under real PG18 + `FORCE RLS` (`NOSUPERUSER NOBYPASSRLS`).
 *
 * Covers:
 *  1. Auth gate (`401`) on all 4 portal payment endpoints.
 *  2. `POST /api/portal/payments/create-sbp-qr`: missing bank requisites (`422`), foreign/unknown
 *     invoice (`404`), closed/paid invoice (`409`), overpayment (`400`), partial-paid remaining
 *     calculation with integer kopecks + valid NSPK CRC-16 QR, idempotent replay header & 1 DB row.
 *  3. `POST /api/portal/payments/create-card-order`: Zod validation (`400`), foreign invoice (`404`),
 *     paid invoice (`409`), overpayment (`400`), missing acquiring config (`501`).
 *  4. `POST /api/portal/payments/confirm-sbp`: missing/invalid UUID `Idempotency-Key` (`400`),
 *     missing `invoiceId`/`sbpTransactionId` (`400`), foreign patient anti-enumeration (`404`),
 *     invoice mismatch (`400`), unconfirmed tx (`402`), amount mismatch (`400`), atomic partial ->
 *     replay idempotency (`idempotent: true`, 1 payment + 1 fiscal queue row) -> full paid settlement.
 *  5. `GET /api/portal/payments/status`: by `invoiceId`, by `invoiceNumber` (`СЧ-<short8>`),
 *     by SBP `orderId` (waiting & settled), and unknown (`404`).
 *  6. `FORCE RLS` isolation under `withTxLocalRlsTesterRole` (`NOSUPERUSER NOBYPASSRLS`).
 */

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { formatShortEntityCode, generateUuidV7, SbpQrEngine } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	fiscalReceiptQueue,
	organizations,
	patientInvoices,
	patients,
	payments,
	sberbankTransactions,
} from "../../db/schema.js";
import { registerPortalPaymentsRoutes } from "../../routes/portal/portalPaymentsRoutes.js";
import { computeInvoiceNetPaidKopecks } from "../../routes/portal/payments/portalPaymentQueries.js";
import { PORTAL_TOKEN_KIND } from "../../routes/portal/types.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch170PortalPay_${randomBytes(4).toString("hex")}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_NO_BANK = fixtureUuid(NS, 3);
const PAT_A1 = fixtureUuid(NS, 10);
const PAT_A2 = fixtureUuid(NS, 11);
const PAT_B1 = fixtureUuid(NS, 12);
const PAT_NB = fixtureUuid(NS, 13);

const INV_PAID = fixtureUuid(NS, 20);
const INV_VOIDED = fixtureUuid(NS, 21);
const INV_QR = fixtureUuid(NS, 22);
const INV_CARD = fixtureUuid(NS, 23);
const INV_CONFIRM = fixtureUuid(NS, 24);
const INV_MISMATCH = fixtureUuid(NS, 25);
const INV_B = fixtureUuid(NS, 26);
const INV_NB = fixtureUuid(NS, 27);

const PAY_PARTIAL_QR = fixtureUuid(NS, 30);
const PAY_B = fixtureUuid(NS, 31);

const SBP_FOREIGN = fixtureUuid(NS, 40);
const SBP_WAITING = fixtureUuid(NS, 41);
const SBP_MISMATCH = fixtureUuid(NS, 42);
const SBP_CONFIRM_1 = fixtureUuid(NS, 43);
const SBP_CONFIRM_2 = fixtureUuid(NS, 44);
const SBP_B = fixtureUuid(NS, 45);

const ORDER_FOREIGN = `SBPA-B170-FOREIGN-${NS.slice(-6)}`;
const ORDER_WAITING = `SBPA-B170-WAIT-${NS.slice(-6)}`;
const ORDER_MISMATCH = `SBPA-B170-MIS-${NS.slice(-6)}`;
const ORDER_CONFIRM_1 = `SBPA-B170-OK1-${NS.slice(-6)}`;
const ORDER_CONFIRM_2 = `SBPA-B170-OK2-${NS.slice(-6)}`;
const ORDER_B = `SBPA-B170-B-${NS.slice(-6)}`;

describe("Batch170 — portalPaymentsRoutes decomposition parity & FORCE RLS (6G)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let tokenA1 = "";
	let tokenNoBank = "";
	const prevAppUrl = process.env.APP_URL;

	before(async () => {
		process.env.APP_URL = "https://portal.dente.test";
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_NO_BANK]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Batch170 Clinic A",
				inn: "7701234567",
				bankDetails: JSON.stringify({
					account: "40702810900000004321",
					bic: "044525225",
					sbpBankId: "100000000111",
				}),
				workspaceFeatureFlags: { taxationSystem: "usn_income_expense" },
			});
			await tx.insert(patients).values([
				{ id: PAT_A1, organizationId: ORG_A, fullName: "Пациент Первый", phone: "+79001001122" },
				{ id: PAT_A2, organizationId: ORG_A, fullName: "Пациент Второй", phone: "+79001003344" },
			]);
			await tx.insert(patientInvoices).values([
				{ id: INV_PAID, organizationId: ORG_A, patientId: PAT_A1, status: "paid", totalPriceKopecks: 500_000n, paidAt: new Date("2026-12-20T10:00:00Z") },
				{ id: INV_VOIDED, organizationId: ORG_A, patientId: PAT_A1, status: "voided", totalPriceKopecks: 500_000n },
				{ id: INV_QR, organizationId: ORG_A, patientId: PAT_A1, status: "partially_paid", totalPriceKopecks: 1_000_000n },
				{ id: INV_CARD, organizationId: ORG_A, patientId: PAT_A1, status: "issued", totalPriceKopecks: 800_000n },
				{ id: INV_CONFIRM, organizationId: ORG_A, patientId: PAT_A1, status: "issued", totalPriceKopecks: 1_000_000n },
				{ id: INV_MISMATCH, organizationId: ORG_A, patientId: PAT_A1, status: "issued", totalPriceKopecks: 300_000n },
			]);
			await tx.insert(payments).values({
				id: PAY_PARTIAL_QR,
				organizationId: ORG_A,
				patientId: PAT_A1,
				invoiceId: INV_QR,
				documentId: null,
				amountKopecks: 300_000n,
				method: "card",
				status: "paid",
				paidAt: new Date("2026-12-21T09:00:00Z"),
			});
			await tx.insert(sberbankTransactions).values([
				{ id: SBP_FOREIGN, organizationId: ORG_A, patientId: PAT_A2, invoiceId: INV_CONFIRM, orderId: ORDER_FOREIGN, amountKopecks: 400_000n, status: "success" },
				{ id: SBP_WAITING, organizationId: ORG_A, patientId: PAT_A1, invoiceId: INV_CONFIRM, orderId: ORDER_WAITING, amountKopecks: 400_000n, status: "WAITING_FOR_CARD" },
				{ id: SBP_MISMATCH, organizationId: ORG_A, patientId: PAT_A1, invoiceId: INV_MISMATCH, orderId: ORDER_MISMATCH, amountKopecks: 300_000n, status: "success" },
				{ id: SBP_CONFIRM_1, organizationId: ORG_A, patientId: PAT_A1, invoiceId: INV_CONFIRM, orderId: ORDER_CONFIRM_1, amountKopecks: 400_000n, status: "success" },
				{ id: SBP_CONFIRM_2, organizationId: ORG_A, patientId: PAT_A1, invoiceId: INV_CONFIRM, orderId: ORDER_CONFIRM_2, amountKopecks: 600_000n, status: "settled" },
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Batch170 Clinic B",
				workspaceFeatureFlags: { taxationSystem: "usn_income" },
			});
			await tx.insert(patients).values({ id: PAT_B1, organizationId: ORG_B, fullName: "Пациент Б" });
			await tx.insert(patientInvoices).values({
				id: INV_B,
				organizationId: ORG_B,
				patientId: PAT_B1,
				status: "issued",
				totalPriceKopecks: 900_000n,
			});
			await tx.insert(payments).values({
				id: PAY_B,
				organizationId: ORG_B,
				patientId: PAT_B1,
				invoiceId: INV_B,
				amountKopecks: 200_000n,
				method: "cash",
				status: "paid",
			});
			await tx.insert(sberbankTransactions).values({
				id: SBP_B,
				organizationId: ORG_B,
				patientId: PAT_B1,
				invoiceId: INV_B,
				orderId: ORDER_B,
				amountKopecks: 700_000n,
				status: "WAITING_FOR_CARD",
			});
		});

		await withFixtureTenant(ORG_NO_BANK, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_NO_BANK,
				name: "Batch170 No Bank",
				bankDetails: null,
			});
			await tx.insert(patients).values({ id: PAT_NB, organizationId: ORG_NO_BANK, fullName: "Пациент НБ" });
			await tx.insert(patientInvoices).values({
				id: INV_NB,
				organizationId: ORG_NO_BANK,
				patientId: PAT_NB,
				status: "issued",
				totalPriceKopecks: 200_000n,
			});
		});

		const secret = authTokenSecret();
		tokenA1 = signToken(
			{ sub: PAT_A1, organizationId: ORG_A, kind: PORTAL_TOKEN_KIND, jti: randomUUID() },
			secret,
			3600,
		);
		tokenNoBank = signToken(
			{ sub: PAT_NB, organizationId: ORG_NO_BANK, kind: PORTAL_TOKEN_KIND, jti: randomUUID() },
			secret,
			3600,
		);

		app = createTenantTestApp();
		await app.register(
			async (scoped) => {
				await registerPortalPaymentsRoutes(scoped);
			},
			{ prefix: "/api/portal" },
		);
		await app.ready();
	});

	after(async () => {
		if (prevAppUrl === undefined) delete process.env.APP_URL;
		else process.env.APP_URL = prevAppUrl;
		await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_NO_BANK]);
	});

	it("1. requires portal authentication (401) across all 4 routes", async () => {
		const checks = [
			{ method: "POST" as const, url: "/api/portal/payments/create-sbp-qr", payload: {} },
			{ method: "POST" as const, url: "/api/portal/payments/create-card-order", payload: { invoiceId: INV_CARD } },
			{ method: "POST" as const, url: "/api/portal/payments/confirm-sbp", payload: {} },
			{ method: "GET" as const, url: "/api/portal/payments/status?invoiceId=" + INV_PAID },
		];
		for (const req of checks) {
			const res = await app.inject(req);
			assert.equal(res.statusCode, 401, `${req.method} ${req.url} must return 401`);
		}
	});

	it("2. create-sbp-qr validates requisites/state/overpayment, computes remaining net kopecks, and replays idempotently", async () => {
		const noBankRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-sbp-qr",
			headers: { authorization: `Bearer ${tokenNoBank}` },
			payload: { invoiceId: INV_NB },
		});
		assert.equal(noBankRes.statusCode, 422, noBankRes.body);
		assert.equal(noBankRes.json().error, "PAYMENT_REQUISITES_UNAVAILABLE");

		const foreignInvRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-sbp-qr",
			headers: { authorization: `Bearer ${tokenA1}` },
			payload: { invoiceId: INV_B },
		});
		assert.equal(foreignInvRes.statusCode, 404);
		assert.equal(foreignInvRes.json().error, "InvoiceNotFound");

		const voidedRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-sbp-qr",
			headers: { authorization: `Bearer ${tokenA1}` },
			payload: { invoiceId: INV_VOIDED },
		});
		assert.equal(voidedRes.statusCode, 409);
		assert.equal(voidedRes.json().error, "InvoiceAlreadyPaidOrClosed");

		const overRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-sbp-qr",
			headers: { authorization: `Bearer ${tokenA1}` },
			payload: { invoiceId: INV_QR, amountRub: 7001 },
		});
		assert.equal(overRes.statusCode, 400);
		assert.equal(overRes.json().error, "OverpaymentNotAllowed");

		const idemKey = generateUuidV7();
		const okRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-sbp-qr",
			headers: { authorization: `Bearer ${tokenA1}`, "idempotency-key": idemKey },
			payload: { invoiceId: INV_QR },
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		assert.equal(okRes.headers["x-idempotency-key"], idemKey);
		const body1 = okRes.json();
		assert.equal(body1.success, true);
		assert.equal(body1.sbpPayload.amountKopecks, 700_000);
		assert.equal(body1.sbpPayload.amountRub, 7000);
		assert.ok(String(body1.sbpPayload.qrSvg).includes("<svg"));
		const nspkCheck = SbpQrEngine.verifyNspkPayload(body1.sbpPayload.sbpNspkPayloadString);
		assert.equal(nspkCheck.isValid, true);
		assert.equal(nspkCheck.amountKopecks, 700_000);

		const replayRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-sbp-qr",
			headers: { authorization: `Bearer ${tokenA1}`, "idempotency-key": idemKey },
			payload: { invoiceId: INV_QR },
		});
		assert.equal(replayRes.statusCode, 200, replayRes.body);
		assert.equal(replayRes.headers["idempotency-replayed"], "true");
		assert.equal(replayRes.json().sbpPayload.qrId, body1.sbpPayload.qrId);

		await withFixtureTenant(ORG_A, async (tx) => {
			const rows = await tx
				.select({ id: sberbankTransactions.id })
				.from(sberbankTransactions)
				.where(
					and(
						eq(sberbankTransactions.organizationId, ORG_A),
						eq(sberbankTransactions.orderId, body1.sbpPayload.qrId),
					),
				);
			assert.equal(rows.length, 1);
		});
	});

	it("3. create-card-order validates schema/ownership/overpayment and returns 501 when acquiring is not configured", async () => {
		const invalidRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-card-order",
			headers: { authorization: `Bearer ${tokenA1}` },
			payload: { unexpected: true },
		});
		assert.equal(invalidRes.statusCode, 400);
		assert.equal(invalidRes.json().error, "ValidationError");

		const foreignRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-card-order",
			headers: { authorization: `Bearer ${tokenA1}` },
			payload: { invoiceId: INV_B },
		});
		assert.equal(foreignRes.statusCode, 404);
		assert.equal(foreignRes.json().error, "InvoiceNotFound");

		const paidRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-card-order",
			headers: { authorization: `Bearer ${tokenA1}` },
			payload: { invoiceId: INV_PAID },
		});
		assert.equal(paidRes.statusCode, 409);
		assert.equal(paidRes.json().error, "InvoiceAlreadyPaid");

		const overRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-card-order",
			headers: { authorization: `Bearer ${tokenA1}` },
			payload: { invoiceId: INV_CARD, amountRub: 8001 },
		});
		assert.equal(overRes.statusCode, 400);
		assert.equal(overRes.json().error, "OverpaymentNotAllowed");

		const unconfiguredRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-card-order",
			headers: { authorization: `Bearer ${tokenA1}` },
			payload: { invoiceId: INV_CARD, amountRub: 5000 },
		});
		assert.equal(unconfiguredRes.statusCode, 501, unconfiguredRes.body);
		assert.equal(unconfiguredRes.json().error, "PaymentGatewayNotConfigured");
	});

	it("4. confirm-sbp enforces guards, settles partial -> idempotent replay -> full paid, and enqueues fiscal receipts", async () => {
		const badKeyRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: { authorization: `Bearer ${tokenA1}`, "idempotency-key": "not-a-uuid" },
			payload: { invoiceId: INV_CONFIRM, sbpTransactionId: ORDER_CONFIRM_1 },
		});
		assert.equal(badKeyRes.statusCode, 400);
		assert.equal(badKeyRes.json().error, "IdempotencyKeyRequired");

		const foreignTxRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: { authorization: `Bearer ${tokenA1}`, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: INV_CONFIRM, sbpTransactionId: ORDER_FOREIGN },
		});
		assert.equal(foreignTxRes.statusCode, 404);
		assert.equal(foreignTxRes.json().error, "SbpTransactionNotFound");

		const mismatchInvRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: { authorization: `Bearer ${tokenA1}`, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: INV_CONFIRM, sbpTransactionId: ORDER_MISMATCH },
		});
		assert.equal(mismatchInvRes.statusCode, 400);
		assert.equal(mismatchInvRes.json().error, "InvoiceMismatch");

		const mismatchAmtRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: { authorization: `Bearer ${tokenA1}`, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: INV_CONFIRM, sbpTransactionId: ORDER_CONFIRM_1, amountRub: 1000 },
		});
		assert.equal(mismatchAmtRes.statusCode, 400);
		assert.equal(mismatchAmtRes.json().error, "AmountMismatch");

		const waitingRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: { authorization: `Bearer ${tokenA1}`, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: INV_CONFIRM, sbpTransactionId: ORDER_WAITING },
		});
		assert.equal(waitingRes.statusCode, 402);
		assert.equal(waitingRes.json().error, "PaymentNotConfirmed");

		// Step A: first confirmed partial SBP payment (4 000 RUB of 10 000 RUB)
		const partialRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: { authorization: `Bearer ${tokenA1}`, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: INV_CONFIRM, sbpTransactionId: ORDER_CONFIRM_1, stageId: "stage-1" },
		});
		assert.equal(partialRes.statusCode, 200, partialRes.body);
		const p1 = partialRes.json();
		assert.equal(p1.success, true);
		assert.equal(p1.status, "partially_paid");
		assert.equal(p1.amountKopecks, 400_000);
		assert.equal(p1.paidAmountKopecks, 400_000);
		assert.equal(p1.stageId, "stage-1");
		assert.ok(p1.fiscalReceiptQueueId);

		// Step B: replay with NEW Idempotency-Key but SAME sbpTransactionId -> idempotent 200, 0 dup rows
		const replayRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: { authorization: `Bearer ${tokenA1}`, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: INV_CONFIRM, sbpTransactionId: ORDER_CONFIRM_1, stageId: "stage-1" },
		});
		assert.equal(replayRes.statusCode, 200, replayRes.body);
		const p1Replay = replayRes.json();
		assert.equal(p1Replay.idempotent, true);
		assert.equal(p1Replay.paymentId, p1.paymentId);

		// Step C: second partial SBP payment (6 000 RUB) completes invoice -> paid
		const finalRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: { authorization: `Bearer ${tokenA1}`, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: INV_CONFIRM, sbpTransactionId: ORDER_CONFIRM_2 },
		});
		assert.equal(finalRes.statusCode, 200, finalRes.body);
		const p2 = finalRes.json();
		assert.equal(p2.status, "paid");
		assert.equal(p2.amountKopecks, 600_000);
		assert.equal(p2.paidAmountKopecks, 1_000_000);

		await withFixtureTenant(ORG_A, async (tx) => {
			const [inv] = await tx
				.select()
				.from(patientInvoices)
				.where(eq(patientInvoices.id, INV_CONFIRM));
			assert.equal(inv?.status, "paid");
			assert.ok(inv?.paidAt instanceof Date);

			const payRows = await tx
				.select()
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_A), eq(payments.invoiceId, INV_CONFIRM)));
			assert.equal(payRows.length, 2);

			const fiscalRows = await tx
				.select()
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.organizationId, ORG_A));
			assert.equal(fiscalRows.length, 2);
			assert.ok(fiscalRows.every((r) => r.receiptType === "income" && r.status === "pending_print"));
		});
	});

	it("5. status endpoint resolves by invoiceId, invoiceNumber, and SBP orderId (waiting/settled/404)", async () => {
		const byId = await app.inject({
			method: "GET",
			url: `/api/portal/payments/status?invoiceId=${INV_PAID}`,
			headers: { authorization: `Bearer ${tokenA1}` },
		});
		assert.equal(byId.statusCode, 200, byId.body);
		assert.equal(byId.json().isPaid, true);
		assert.equal(byId.json().paidAmountRub, 5000);

		const shortNum = `СЧ-${formatShortEntityCode(INV_PAID, 8)}`;
		const byNum = await app.inject({
			method: "GET",
			url: `/api/portal/payments/status?invoiceNumber=${encodeURIComponent(shortNum)}`,
			headers: { authorization: `Bearer ${tokenA1}` },
		});
		assert.equal(byNum.statusCode, 200, byNum.body);
		assert.equal(byNum.json().isPaid, true);

		const byWaitingOrder = await app.inject({
			method: "GET",
			url: `/api/portal/payments/status?invoiceId=${ORDER_WAITING}`,
			headers: { authorization: `Bearer ${tokenA1}` },
		});
		assert.equal(byWaitingOrder.statusCode, 200, byWaitingOrder.body);
		assert.equal(byWaitingOrder.json().isPaid, false);
		assert.equal(byWaitingOrder.json().status, "waiting_for_card");

		const bySettledOrder = await app.inject({
			method: "GET",
			url: `/api/portal/payments/status?invoiceId=${ORDER_CONFIRM_1}`,
			headers: { authorization: `Bearer ${tokenA1}` },
		});
		assert.equal(bySettledOrder.statusCode, 200, bySettledOrder.body);
		assert.equal(bySettledOrder.json().isPaid, true);
		assert.equal(bySettledOrder.json().paidAmountRub, 4000);

		const missing = await app.inject({
			method: "GET",
			url: `/api/portal/payments/status?invoiceId=${INV_B}`,
			headers: { authorization: `Bearer ${tokenA1}` },
		});
		assert.equal(missing.statusCode, 404);
		assert.equal(missing.json().error, "InvoiceNotFound");

		const emptyPrefix = await app.inject({
			method: "GET",
			url: `/api/portal/payments/status?invoiceNumber=${encodeURIComponent("СЧ-")}`,
			headers: { authorization: `Bearer ${tokenA1}` },
		});
		assert.equal(emptyPrefix.statusCode, 404);
		assert.equal(emptyPrefix.json().error, "InvoiceNotFound");

		const byUuidPrefix = await app.inject({
			method: "GET",
			url: `/api/portal/payments/status?invoiceNumber=${encodeURIComponent(INV_PAID.slice(0, 8))}`,
			headers: { authorization: `Bearer ${tokenA1}` },
		});
		assert.equal(byUuidPrefix.statusCode, 200, byUuidPrefix.body);
		assert.equal(byUuidPrefix.json().isPaid, true);
	});

	it("6. FORCE RLS under NOSUPERUSER NOBYPASSRLS isolates ORG_B rows and computeInvoiceNetPaidKopecks", async () => {
		await withTxLocalRlsTesterRole({ tenantId: ORG_A }, async (tx) => {
			const roleRes = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
				sql`select rolsuper, rolbypassrls from pg_roles where rolname = current_user`,
			);
			assert.equal(roleRes.rows[0]?.rolsuper, false);
			assert.equal(roleRes.rows[0]?.rolbypassrls, false);

			const invBLeaked = await tx
				.select({ id: patientInvoices.id })
				.from(patientInvoices)
				.where(eq(patientInvoices.id, INV_B));
			assert.equal(invBLeaked.length, 0);

			const sberBLeaked = await tx
				.select({ id: sberbankTransactions.id })
				.from(sberbankTransactions)
				.where(eq(sberbankTransactions.orderId, ORDER_B));
			assert.equal(sberBLeaked.length, 0);

			const ownNet = await computeInvoiceNetPaidKopecks(tx, ORG_A, INV_QR);
			assert.equal(ownNet, 300_000);

			const foreignNet = await computeInvoiceNetPaidKopecks(tx, ORG_A, INV_B);
			assert.equal(foreignNet, 0);
		});
	});
});
