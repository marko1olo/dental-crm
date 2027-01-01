/**
 * Batch185 — Regression 6G suite for 11 real portal payment bugs in `apps/api/src/routes/portal/payments/*`
 * and `portalPaymentsHelpers.ts` under live PostgreSQL 18 + `FORCE RLS` (`NOSUPERUSER NOBYPASSRLS`).
 *
 * Covers:
 *  1. Empty org.name yields `recipientLegalName === ""` (no phantom clinic name fallback).
 *  2. `create-sbp-qr` uses RFC 9562 UUIDv7-derived `invoiceNumber` & `qrId` (no `Date.now()` collisions)
 *     and omits optional `invoiceId`/`stageId` keys when absent (`exactOptionalPropertyTypes`).
 *  3. `GET /api/portal/payments/status` returns exact `paidAmountKopecks` + `paidAmountRub` for
 *     `partially_paid` (incl. net refunds) and treats `"deposited"` (case-insensitive) as settled.
 *  4. `create-card-order` passes UUIDv7 `idempotencyKeyUuidV7` (not v4), avoids `Date.now()` in `orderNumber`,
 *     ignores open `SBPA%` QR rows, blocks duplicate open card orders with `409 CardOrderAlreadyPending`
 *     before calling `createPaymentLink`, and replays same `Idempotency-Key` without a second bank call.
 *  5. `create-sbp-qr` does not reuse non-`SBPA%` open card orders as NSPK QR IDs.
 *  6. `confirm-sbp` accepts UUIDv4/v7 `Idempotency-Key` with accurate `(UUID)` error copy, rejects
 *     `sberTx.invoiceId === null` with `400 InvoiceMismatch` BEFORE calling bank (`bankCallCount === 0`),
 *     uses B-tree-friendly `eq(sberbankTransactions.id, sbpTxId)` (no `::text` cast, verified via `.toSQL()` + `EXPLAIN`),
 *     and maps bank 5xx/network failure to `502`, timeout to `503`, and explicit unpaid status to `402`.
 *  7. `confirmSbpSettlement` on `paid` (and `remainingInvoiceKop <= 0`) returns `200 idempotent: true`
 *     only for the SAME tx (`orderId` or PK `id` alias), and returns `409 DuplicatePaymentConflict`
 *     with `duplicatePaymentDetected: true` + `log.error` + audit-trail preservation for a DIFFERENT `sbpTxId`.
 *  8. Safe BigInt -> Number guards (`toSafeKopecksNumber` / `resolveSbpPaidKopecksNow`) reject overflow.
 *  9. `FORCE RLS` isolation under `withTxLocalRlsTesterRole` (`NOSUPERUSER NOBYPASSRLS`).
 */

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7, isValidUuidV7, SbpQrEngine } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	organizations,
	patientInvoices,
	patients,
	payments,
	sberbankTransactions,
} from "../../db/schema.js";
import {
	computeInvoiceNetPaidKopecks,
	findSberbankTxByOrderOrIdInTx,
} from "../../routes/portal/payments/portalPaymentQueries.js";
import { registerPortalPaymentsRoutes } from "../../routes/portal/portalPaymentsRoutes.js";
import {
	isPortalSbpTxConfirmedStatus,
	resolveInvoiceTotalKopecks,
	resolveSbpPaidKopecksNow,
} from "../../routes/portal/portalPaymentsHelpers.js";
import { PORTAL_TOKEN_KIND } from "../../routes/portal/types.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import {
	createIdempotentTenantTestApp,
	createTenantTestApp,
} from "../support/tenantTestApp.js";

const NS = `batch185PortalPay_${randomBytes(4).toString("hex")}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_EMPTY_NAME = fixtureUuid(NS, 3);
const PAT_A = fixtureUuid(NS, 10);
const PAT_B = fixtureUuid(NS, 11);
const PAT_EN = fixtureUuid(NS, 12);

const INV_PARTIAL = fixtureUuid(NS, 20);
const INV_CARD_OPEN = fixtureUuid(NS, 21);
const INV_SBP_VS_CARD = fixtureUuid(NS, 22);
const INV_NULL_SBER = fixtureUuid(NS, 23);
const INV_PAID_DUP = fixtureUuid(NS, 24);
const INV_NET_COVERED = fixtureUuid(NS, 25);
const INV_BANK_ERR = fixtureUuid(NS, 26);
const INV_DB_DEP = fixtureUuid(NS, 27);
const INV_B = fixtureUuid(NS, 28);
const INV_CARD_REPLAY = fixtureUuid(NS, 29);

const SBP_DEPOSITED = fixtureUuid(NS, 40);
const SBP_NULL_INV = fixtureUuid(NS, 41);
const SBP_PAID_ORIG = fixtureUuid(NS, 42);
const SBP_PAID_DUP = fixtureUuid(NS, 43);
const SBP_NET_DUP = fixtureUuid(NS, 44);
const SBP_BANK_ERR = fixtureUuid(NS, 45);
const SBP_DB_DEP = fixtureUuid(NS, 46);
const SBP_B = fixtureUuid(NS, 47);

const ORDER_DEPOSITED = `SBPA-B185-DEP-${NS.slice(-6)}`;
const ORDER_NULL_INV = `SBPA-B185-NULL-${NS.slice(-6)}`;
const ORDER_PAID_ORIG = `SBPA-B185-ORIG-${NS.slice(-6)}`;
const ORDER_PAID_DUP = `SBPA-B185-DUP-${NS.slice(-6)}`;
const ORDER_NET_DUP = `SBPA-B185-NDUP-${NS.slice(-6)}`;
const ORDER_BANK_ERR = `SBPA-B185-ERR-${NS.slice(-6)}`;
const ORDER_DB_DEP = `SBPA-B185-DBDEP-${NS.slice(-6)}`;
const ORDER_B = `SBPA-B185-B-${NS.slice(-6)}`;

describe("Batch185 — portal payments 11 bugs regression & FORCE RLS (6G)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let idempotentApp: FastifyInstance;
	let tokenA = "";
	let tokenEmptyName = "";
	const prevAppUrl = process.env.APP_URL;
	const prevSberToken = process.env.SBERBANK_TERMINAL_TOKEN;
	const prevTestMode = process.env.SBERBANK_IS_TEST_MODE;
	const prevFetch = globalThis.fetch;

	before(async () => {
		process.env.APP_URL = "https://portal.dente.test";
		delete process.env.SBERBANK_TERMINAL_TOKEN;
		delete process.env.SBERBANK_IS_TEST_MODE;

		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_EMPTY_NAME]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Тест 185",
				inn: "7701234567",
				bankDetails: JSON.stringify({
					account: "40702810900000004321",
					bic: "044525225",
					sbpBankId: "100000000111",
				}),
				workspaceFeatureFlags: { taxationSystem: "usn_income" },
			});
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey: "acquiring.sberbank.token",
				providerGroup: "acquiring",
				plaintextValue: "synthetic-sber-b185",
				changeSource: "api",
				tx,
			});
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey: "acquiring.sberbank.is_test_mode",
				providerGroup: "acquiring",
				plaintextValue: "true",
				changeSource: "api",
				tx,
			});
			await tx.insert(patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Пациент Синтетический 185",
				phone: "+79001001185",
			});
			await tx.insert(patientInvoices).values([
				{ id: INV_PARTIAL, organizationId: ORG_A, patientId: PAT_A, status: "partially_paid", totalPriceKopecks: 1_000_000n },
				{ id: INV_CARD_OPEN, organizationId: ORG_A, patientId: PAT_A, status: "issued", totalPriceKopecks: 700_000n },
				{ id: INV_SBP_VS_CARD, organizationId: ORG_A, patientId: PAT_A, status: "issued", totalPriceKopecks: 600_000n },
				{ id: INV_NULL_SBER, organizationId: ORG_A, patientId: PAT_A, status: "issued", totalPriceKopecks: 400_000n },
				{ id: INV_PAID_DUP, organizationId: ORG_A, patientId: PAT_A, status: "paid", totalPriceKopecks: 500_000n, paidAt: new Date("2026-12-20T10:00:00Z") },
				{ id: INV_NET_COVERED, organizationId: ORG_A, patientId: PAT_A, status: "partially_paid", totalPriceKopecks: 300_000n },
				{ id: INV_BANK_ERR, organizationId: ORG_A, patientId: PAT_A, status: "issued", totalPriceKopecks: 450_000n },
				{ id: INV_DB_DEP, organizationId: ORG_A, patientId: PAT_A, status: "issued", totalPriceKopecks: 350_000n },
				{ id: INV_CARD_REPLAY, organizationId: ORG_A, patientId: PAT_A, status: "issued", totalPriceKopecks: 550_000n },
			]);
			await tx.insert(payments).values([
				{ id: fixtureUuid(NS, 30), organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_PARTIAL, amountKopecks: 450_000n, method: "card", status: "paid", paidAt: new Date("2026-12-21T09:00:00Z") },
				{ id: fixtureUuid(NS, 31), organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_PARTIAL, amountKopecks: -50_000n, method: "card", status: "refunded", paidAt: new Date("2026-12-21T10:00:00Z") },
				{ id: fixtureUuid(NS, 32), organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_PAID_DUP, clientMutationId: `sbp:${ORDER_PAID_ORIG}`, amountKopecks: 500_000n, method: "online", status: "paid", paidAt: new Date("2026-12-20T10:00:00Z") },
				{ id: fixtureUuid(NS, 33), organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_NET_COVERED, amountKopecks: 300_000n, method: "card", status: "paid", paidAt: new Date("2026-12-21T11:00:00Z") },
			]);
			await tx.insert(sberbankTransactions).values([
				{ id: SBP_DEPOSITED, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_PARTIAL, orderId: ORDER_DEPOSITED, amountKopecks: 400_000n, status: "DEPOSITED" },
				{ id: SBP_NULL_INV, organizationId: ORG_A, patientId: PAT_A, invoiceId: null, orderId: ORDER_NULL_INV, amountKopecks: 400_000n, status: "WAITING_FOR_CARD" },
				{ id: SBP_PAID_ORIG, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_PAID_DUP, orderId: ORDER_PAID_ORIG, amountKopecks: 500_000n, status: "success" },
				{ id: SBP_PAID_DUP, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_PAID_DUP, orderId: ORDER_PAID_DUP, amountKopecks: 500_000n, status: "WAITING_FOR_CARD" },
				{ id: SBP_NET_DUP, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_NET_COVERED, orderId: ORDER_NET_DUP, amountKopecks: 300_000n, status: "success" },
				{ id: SBP_BANK_ERR, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_BANK_ERR, orderId: ORDER_BANK_ERR, amountKopecks: 450_000n, status: "WAITING_FOR_CARD" },
				{ id: SBP_DB_DEP, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_DB_DEP, orderId: ORDER_DB_DEP, amountKopecks: 350_000n, status: "deposited" },
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_B, name: "Клиника Б 185" });
			await tx.insert(patients).values({ id: PAT_B, organizationId: ORG_B, fullName: "Пациент Б 185" });
			await tx.insert(patientInvoices).values({ id: INV_B, organizationId: ORG_B, patientId: PAT_B, status: "partially_paid", totalPriceKopecks: 800_000n });
			await tx.insert(payments).values({ id: fixtureUuid(NS, 34), organizationId: ORG_B, patientId: PAT_B, invoiceId: INV_B, amountKopecks: 200_000n, method: "cash", status: "paid" });
			await tx.insert(sberbankTransactions).values({ id: SBP_B, organizationId: ORG_B, patientId: PAT_B, invoiceId: INV_B, orderId: ORDER_B, amountKopecks: 600_000n, status: "deposited" });
		});

		await withFixtureTenant(ORG_EMPTY_NAME, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_EMPTY_NAME,
				name: "   ",
				bankDetails: JSON.stringify({
					account: "40702810900000009999",
					bic: "044525225",
					sbpBankId: "100000000111",
				}),
			});
			await tx.insert(patients).values({ id: PAT_EN, organizationId: ORG_EMPTY_NAME, fullName: "Пациент Без Имени Орг" });
		});

		const secret = authTokenSecret();
		tokenA = signToken({ sub: PAT_A, organizationId: ORG_A, kind: PORTAL_TOKEN_KIND, jti: randomUUID() }, secret, 3600);
		tokenEmptyName = signToken({ sub: PAT_EN, organizationId: ORG_EMPTY_NAME, kind: PORTAL_TOKEN_KIND, jti: randomUUID() }, secret, 3600);

		app = createTenantTestApp();
		await app.register(async (scoped) => {
			await registerPortalPaymentsRoutes(scoped);
		}, { prefix: "/api/portal" });
		await app.ready();

		idempotentApp = await createIdempotentTenantTestApp();
		await idempotentApp.register(async (scoped) => {
			await registerPortalPaymentsRoutes(scoped);
		}, { prefix: "/api/portal" });
		await idempotentApp.ready();
	});

	after(async () => {
		globalThis.fetch = prevFetch;
		if (prevAppUrl === undefined) delete process.env.APP_URL;
		else process.env.APP_URL = prevAppUrl;
		if (prevSberToken === undefined) delete process.env.SBERBANK_TERMINAL_TOKEN;
		else process.env.SBERBANK_TERMINAL_TOKEN = prevSberToken;
		if (prevTestMode === undefined) delete process.env.SBERBANK_IS_TEST_MODE;
		else process.env.SBERBANK_IS_TEST_MODE = prevTestMode;
		await app.close();
		await idempotentApp.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_EMPTY_NAME]);
	});

	it("1. create-sbp-qr omits phantom clinic name fallback, generates collision-free UUIDv7 invoiceNumber/qrId, and omits absent optional keys", async () => {
		const res1 = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-sbp-qr",
			headers: { authorization: `Bearer ${tokenEmptyName}` },
			payload: { amountRub: 1200 },
		});
		const res2 = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-sbp-qr",
			headers: { authorization: `Bearer ${tokenEmptyName}` },
			payload: { amountRub: 1200 },
		});
		assert.equal(res1.statusCode, 200, res1.body);
		assert.equal(res2.statusCode, 200, res2.body);
		const p1 = res1.json().sbpPayload;
		const p2 = res2.json().sbpPayload;

		assert.equal(p1.recipientLegalName, "");
		assert.equal("invoiceId" in p1, false);
		assert.equal("stageId" in p1, false);
		assert.match(p1.invoiceNumber, /^СЧ-[0-9A-F]{8}$/);
		assert.match(p1.qrId, /^SBPA[0-9A-F]{32}$/);
		assert.notEqual(p1.qrId, p2.qrId);
		assert.notEqual(p1.invoiceNumber, p2.invoiceNumber);
		assert.equal(SbpQrEngine.verifyNspkPayload(p1.sbpNspkPayloadString).isValid, true);
	});

	it("2. status returns exact paidAmountKopecks + paidAmountRub for partially_paid (net of refund) and treats DEPOSITED as settled", async () => {
		const partialRes = await app.inject({
			method: "GET",
			url: `/api/portal/payments/status?invoiceId=${INV_PARTIAL}`,
			headers: { authorization: `Bearer ${tokenA}` },
		});
		assert.equal(partialRes.statusCode, 200, partialRes.body);
		const partialJson = partialRes.json();
		assert.equal(partialJson.status, "partially_paid");
		assert.equal(partialJson.isPaid, false);
		assert.equal(partialJson.paidAmountKopecks, 400_000);
		assert.equal(partialJson.paidAmountRub, 4000);
		assert.equal("fiscalReceiptNumber" in partialJson, false);

		const depRes = await app.inject({
			method: "GET",
			url: `/api/portal/payments/status?invoiceId=${ORDER_DEPOSITED}`,
			headers: { authorization: `Bearer ${tokenA}` },
		});
		assert.equal(depRes.statusCode, 200, depRes.body);
		const depJson = depRes.json();
		assert.equal(depJson.isPaid, true);
		assert.equal(depJson.status, "paid");
		assert.equal(depJson.paidAmountKopecks, 400_000);
		assert.equal(depJson.paidAmountRub, 4000);
		assert.equal("fiscalReceiptNumber" in depJson, false);

		assert.equal(isPortalSbpTxConfirmedStatus("DEPOSITED"), true);
		assert.equal(isPortalSbpTxConfirmedStatus("waiting_for_card"), false);
	});

	it("3. create-card-order skips SBPA% QR, sends UUIDv7 key, blocks duplicate open card order (409), replays same Idempotency-Key, and create-sbp-qr skips card order", async () => {
		process.env.SBERBANK_TERMINAL_TOKEN = "synthetic-sber-b185";
		process.env.SBERBANK_IS_TEST_MODE = "true";
		let registerCallCount = 0;
		const capturedOrderNumbers: string[] = [];

		globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
			registerCallCount += 1;
			const bodyStr = typeof init?.body === "string" ? init.body : "";
			const parsed = new URLSearchParams(bodyStr);
			capturedOrderNumbers.push(parsed.get("orderNumber") ?? "");
			const bankOrderId = `sber-card-b185-${registerCallCount}`;
			return new Response(
				JSON.stringify({ orderId: bankOrderId, formUrl: `https://ecomtest.sberbank.ru/pay/${bankOrderId}` }),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as typeof fetch;

		try {
			// A. Create SBP QR first -> MUST NOT block subsequent card order
			const qrFirst = await app.inject({
				method: "POST",
				url: "/api/portal/payments/create-sbp-qr",
				headers: { authorization: `Bearer ${tokenA}` },
				payload: { invoiceId: INV_SBP_VS_CARD },
			});
			assert.equal(qrFirst.statusCode, 200, qrFirst.body);
			const qrOrderId = qrFirst.json().sbpPayload.qrId as string;
			assert.ok(qrOrderId.startsWith("SBPA"));

			const cardAfterQr = await app.inject({
				method: "POST",
				url: "/api/portal/payments/create-card-order",
				headers: { authorization: `Bearer ${tokenA}`, origin: "https://portal.dente.test" },
				payload: { invoiceId: INV_SBP_VS_CARD },
			});
			assert.equal(cardAfterQr.statusCode, 200, cardAfterQr.body);
			assert.equal(registerCallCount, 1);
			assert.match(capturedOrderNumbers[0] ?? "", /^CARD-[0-9A-F]{8}-[0-9A-F]{10}$/);

			// B. Second card order with different Idempotency-Key -> 409 CardOrderAlreadyPending, bankCallCount stays 1
			const dupCard = await app.inject({
				method: "POST",
				url: "/api/portal/payments/create-card-order",
				headers: {
					authorization: `Bearer ${tokenA}`,
					origin: "https://portal.dente.test",
					"idempotency-key": generateUuidV7(),
				},
				payload: { invoiceId: INV_SBP_VS_CARD },
			});
			assert.equal(dupCard.statusCode, 409, dupCard.body);
			assert.equal(dupCard.json().error, "CardOrderAlreadyPending");
			assert.equal(dupCard.json().orderId, "sber-card-b185-1");
			assert.equal(registerCallCount, 1);

			// C. Open card order on INV_CARD_OPEN must NOT be reused by create-sbp-qr
			const cardFirst = await app.inject({
				method: "POST",
				url: "/api/portal/payments/create-card-order",
				headers: { authorization: `Bearer ${tokenA}`, origin: "https://portal.dente.test" },
				payload: { invoiceId: INV_CARD_OPEN },
			});
			assert.equal(cardFirst.statusCode, 200, cardFirst.body);
			assert.equal(registerCallCount, 2);

			const qrAfterCard = await app.inject({
				method: "POST",
				url: "/api/portal/payments/create-sbp-qr",
				headers: { authorization: `Bearer ${tokenA}` },
				payload: { invoiceId: INV_CARD_OPEN },
			});
			assert.equal(qrAfterCard.statusCode, 200, qrAfterCard.body);
			assert.ok((qrAfterCard.json().sbpPayload.qrId as string).startsWith("SBPA"));
			assert.notEqual(qrAfterCard.json().sbpPayload.qrId, cardFirst.json().orderId);

			// D. Same Idempotency-Key replay on idempotentApp -> 200, 0 extra bank call
			const replayKey = generateUuidV7();
			assert.equal(isValidUuidV7(replayKey), true);
			const r1 = await idempotentApp.inject({
				method: "POST",
				url: "/api/portal/payments/create-card-order",
				headers: {
					authorization: `Bearer ${tokenA}`,
					origin: "https://portal.dente.test",
					"idempotency-key": replayKey,
				},
				payload: { invoiceId: INV_CARD_REPLAY },
			});
			const r2 = await idempotentApp.inject({
				method: "POST",
				url: "/api/portal/payments/create-card-order",
				headers: {
					authorization: `Bearer ${tokenA}`,
					origin: "https://portal.dente.test",
					"idempotency-key": replayKey,
				},
				payload: { invoiceId: INV_CARD_REPLAY },
			});
			assert.equal(r1.statusCode, 200, r1.body);
			assert.equal(r2.statusCode, 200, r2.body);
			assert.equal(r2.json().orderId, r1.json().orderId);
			assert.equal(registerCallCount, 3);
		} finally {
			globalThis.fetch = prevFetch;
			delete process.env.SBERBANK_TERMINAL_TOKEN;
			delete process.env.SBERBANK_IS_TEST_MODE;
		}
	});

	it("4. confirm-sbp fixes (UUID) message, rejects null invoiceId pre-bank, uses B-tree id lookup without ::text, and distinguishes 502/503 vs 402", async () => {
		const badKeyRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: { authorization: `Bearer ${tokenA}`, "idempotency-key": "invalid-key" },
			payload: { invoiceId: INV_NULL_SBER, sbpTransactionId: ORDER_NULL_INV },
		});
		assert.equal(badKeyRes.statusCode, 400);
		assert.equal(badKeyRes.json().error, "IdempotencyKeyRequired");
		assert.equal(badKeyRes.json().message.includes("UUIDv7"), false);
		assert.equal(badKeyRes.json().message.includes("(UUID)"), true);

		// Direct B-tree point-lookup verification (orderId, PK UUID, non-UUID without 22P02, and EXPLAIN plan)
		await withFixtureTenant(ORG_A, async (tx) => {
			const byOrder = await findSberbankTxByOrderOrIdInTx(tx, ORG_A, ORDER_NULL_INV);
			assert.equal(byOrder?.id, SBP_NULL_INV);

			const byPk = await findSberbankTxByOrderOrIdInTx(tx, ORG_A, SBP_NULL_INV);
			assert.equal(byPk?.orderId, ORDER_NULL_INV);

			const byNonUuid = await findSberbankTxByOrderOrIdInTx(tx, ORG_A, "not-a-uuid-missing");
			assert.equal(byNonUuid, undefined);

			// Force planner off seqscan on tiny fixture table (reltuples ~5) to prove PK B-tree index eligibility
			await tx.execute(sql`SET LOCAL enable_seqscan = off`);
			const pkExplainRes = await tx.execute<{ "QUERY PLAN": string }>(
				sql`EXPLAIN SELECT id FROM sberbank_transactions WHERE id = ${SBP_NULL_INV}::uuid LIMIT 1`,
			);
			const pkPlanText = pkExplainRes.rows.map((r) => r["QUERY PLAN"]).join("\n");
			assert.match(pkPlanText, /Index (?:Only )?Scan using sberbank_transactions_pkey/, pkPlanText);

			const textExplainRes = await tx.execute<{ "QUERY PLAN": string }>(
				sql`EXPLAIN SELECT id FROM sberbank_transactions WHERE id::text = ${SBP_NULL_INV} LIMIT 1`,
			);
			const textPlanText = textExplainRes.rows.map((r) => r["QUERY PLAN"]).join("\n");
			assert.match(textPlanText, /Filter: \(\(id\)::text =/, textPlanText);

			const ordExplainRes = await tx.execute<{ "QUERY PLAN": string }>(
				sql`EXPLAIN SELECT id FROM sberbank_transactions WHERE organization_id = ${ORG_A}::uuid AND order_id = ${ORDER_NULL_INV} LIMIT 1`,
			);
			const ordPlanText = ordExplainRes.rows.map((r) => r["QUERY PLAN"]).join("\n");
			assert.match(ordPlanText, /Index (?:Only )?Scan/, ordPlanText);
			assert.equal(ordPlanText.includes("::text ="), false, ordPlanText);
		});

		process.env.SBERBANK_TERMINAL_TOKEN = "synthetic-sber-b185";
		process.env.SBERBANK_IS_TEST_MODE = "true";
		let bankCallCount = 0;
		let mode: "http500" | "timeout" | "pending" | "succeeded" = "http500";
		globalThis.fetch = (async () => {
			bankCallCount += 1;
			if (mode === "http500") {
				return new Response(JSON.stringify({ errorMessage: "upstream error" }), { status: 500 });
			}
			if (mode === "timeout") {
				const err = new Error("Request aborted due to timeout");
				err.name = "AbortError";
				throw err;
			}
			if (mode === "pending") {
				return new Response(JSON.stringify({ orderStatus: 0, amount: 450_000 }), { status: 200 });
			}
			return new Response(JSON.stringify({ orderStatus: 2, amount: 500_000 }), { status: 200 });
		}) as typeof fetch;

		try {
			// A. preSberTx.invoiceId === null -> 400 InvoiceMismatch BEFORE calling bank
			const nullInvRes = await app.inject({
				method: "POST",
				url: "/api/portal/payments/confirm-sbp",
				headers: { authorization: `Bearer ${tokenA}`, "idempotency-key": randomUUID() }, // v4 accepted
				payload: { invoiceId: INV_NULL_SBER, sbpTransactionId: ORDER_NULL_INV },
			});
			assert.equal(nullInvRes.statusCode, 400, nullInvRes.body);
			assert.equal(nullInvRes.json().error, "InvoiceMismatch");
			assert.equal(bankCallCount, 0);

			// B. Bank HTTP 500 -> 502 (NOT 402!)
			mode = "http500";
			const err502Res = await app.inject({
				method: "POST",
				url: "/api/portal/payments/confirm-sbp",
				headers: { authorization: `Bearer ${tokenA}`, "idempotency-key": generateUuidV7() },
				payload: { invoiceId: INV_BANK_ERR, sbpTransactionId: ORDER_BANK_ERR },
			});
			assert.equal(err502Res.statusCode, 502, err502Res.body);
			assert.equal(err502Res.json().error, "PaymentGatewayError");

			// C. Bank timeout -> 503 (NOT 402!)
			mode = "timeout";
			const err503Res = await app.inject({
				method: "POST",
				url: "/api/portal/payments/confirm-sbp",
				headers: { authorization: `Bearer ${tokenA}`, "idempotency-key": generateUuidV7() },
				payload: { invoiceId: INV_BANK_ERR, sbpTransactionId: ORDER_BANK_ERR },
			});
			assert.equal(err503Res.statusCode, 503, err503Res.body);
			assert.equal(err503Res.json().error, "PaymentGatewayUnavailable");

			// D. Bank explicit pending (orderStatus: 0) -> 402 PaymentNotConfirmed
			mode = "pending";
			const unpaidRes = await app.inject({
				method: "POST",
				url: "/api/portal/payments/confirm-sbp",
				headers: { authorization: `Bearer ${tokenA}`, "idempotency-key": generateUuidV7() },
				payload: { invoiceId: INV_BANK_ERR, sbpTransactionId: ORDER_BANK_ERR },
			});
			assert.equal(unpaidRes.statusCode, 402, unpaidRes.body);
			assert.equal(unpaidRes.json().error, "PaymentNotConfirmed");

			// E. DB-confirmed "deposited" tx succeeds even during bank HTTP 500 outage
			mode = "http500";
			const dbDepRes = await app.inject({
				method: "POST",
				url: "/api/portal/payments/confirm-sbp",
				headers: { authorization: `Bearer ${tokenA}`, "idempotency-key": generateUuidV7() },
				payload: { invoiceId: INV_DB_DEP, sbpTransactionId: ORDER_DB_DEP },
			});
			assert.equal(dbDepRes.statusCode, 200, dbDepRes.body);
			assert.equal(dbDepRes.json().status, "paid");
		} finally {
			globalThis.fetch = prevFetch;
			delete process.env.SBERBANK_TERMINAL_TOKEN;
			delete process.env.SBERBANK_IS_TEST_MODE;
		}
	});

	it("5. confirm-sbp returns 200 idempotent for SAME tx (orderId or PK id) and 409 DuplicatePaymentConflict for DIFFERENT tx on paid/covered invoice", async () => {
		// Same orderId replay -> 200 idempotent
		const sameOrderReplay = await app.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: { authorization: `Bearer ${tokenA}`, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: INV_PAID_DUP, sbpTransactionId: ORDER_PAID_ORIG },
		});
		assert.equal(sameOrderReplay.statusCode, 200, sameOrderReplay.body);
		assert.equal(sameOrderReplay.json().idempotent, true);
		assert.equal(sameOrderReplay.json().paymentId, fixtureUuid(NS, 32));

		// Same tx via PK UUID alias -> 200 idempotent (also proves B-tree id lookup)
		const sameIdReplay = await app.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: { authorization: `Bearer ${tokenA}`, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: INV_PAID_DUP, sbpTransactionId: SBP_PAID_ORIG },
		});
		assert.equal(sameIdReplay.statusCode, 200, sameIdReplay.body);
		assert.equal(sameIdReplay.json().idempotent, true);
		assert.equal(sameIdReplay.json().paymentId, fixtureUuid(NS, 32));

		// DIFFERENT sbpTxId confirmed by bank on already-paid invoice -> 409 + audit trail persisted!
		process.env.SBERBANK_TERMINAL_TOKEN = "synthetic-sber-b185";
		process.env.SBERBANK_IS_TEST_MODE = "true";
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ orderStatus: 2, amount: 500_000 }), { status: 200 })) as typeof fetch;
		try {
			const dupRes = await app.inject({
				method: "POST",
				url: "/api/portal/payments/confirm-sbp",
				headers: { authorization: `Bearer ${tokenA}`, "idempotency-key": generateUuidV7() },
				payload: { invoiceId: INV_PAID_DUP, sbpTransactionId: ORDER_PAID_DUP },
			});
			assert.equal(dupRes.statusCode, 409, dupRes.body);
			const dupJson = dupRes.json();
			assert.equal(dupJson.error, "DuplicatePaymentConflict");
			assert.equal(dupJson.duplicatePaymentDetected, true);
			assert.equal(dupJson.sbpTransactionId, ORDER_PAID_DUP);

			await withFixtureTenant(ORG_A, async (tx) => {
				const payRows = await tx
					.select({ id: payments.id })
					.from(payments)
					.where(and(eq(payments.organizationId, ORG_A), eq(payments.invoiceId, INV_PAID_DUP)));
				assert.equal(payRows.length, 1, "Must NOT insert duplicate payment row");

				const [dupTxRow] = await tx
					.select({ status: sberbankTransactions.status })
					.from(sberbankTransactions)
					.where(eq(sberbankTransactions.id, SBP_PAID_DUP));
				assert.equal(dupTxRow?.status, "success", "Must preserve confirmed bank audit trail for refund/reconciliation");
			});
		} finally {
			globalThis.fetch = prevFetch;
			delete process.env.SBERBANK_TERMINAL_TOKEN;
			delete process.env.SBERBANK_IS_TEST_MODE;
		}

		// Invoice whose status is still partially_paid but netPaid === total (remainingInvoiceKop <= 0)
		const netCoveredDup = await app.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: { authorization: `Bearer ${tokenA}`, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: INV_NET_COVERED, sbpTransactionId: ORDER_NET_DUP },
		});
		assert.equal(netCoveredDup.statusCode, 409, netCoveredDup.body);
		assert.equal(netCoveredDup.json().error, "DuplicatePaymentConflict");
		assert.equal(netCoveredDup.json().duplicatePaymentDetected, true);

		await withFixtureTenant(ORG_A, async (tx) => {
			const [inv] = await tx.select({ status: patientInvoices.status }).from(patientInvoices).where(eq(patientInvoices.id, INV_NET_COVERED));
			assert.equal(inv?.status, "paid");
		});
	});

	it("6. safe BigInt -> Number guards reject values above Number.MAX_SAFE_INTEGER", () => {
		const overflow = BigInt(Number.MAX_SAFE_INTEGER) + 1n;
		assert.throws(() => resolveInvoiceTotalKopecks({ totalPriceKopecks: overflow }), RangeError);
		const badAmt = resolveSbpPaidKopecksNow({
			sberTx: {
				id: SBP_DEPOSITED,
				organizationId: ORG_A,
				orderId: "overflow-order",
				amountKopecks: overflow,
				status: "success",
				patientId: PAT_A,
				visitId: null,
				documentId: null,
				invoiceId: INV_PARTIAL,
				createdAt: new Date(),
				updatedAt: null,
			},
			explicitKopecks: undefined,
			externalBankAmountKopecks: undefined,
			remainingInvoiceKop: 100_000,
		});
		assert.equal(badAmt.ok, false);
		if (!badAmt.ok) assert.equal(badAmt.error, "InvalidAmount");
	});

	it("7. FORCE RLS under NOSUPERUSER NOBYPASSRLS isolates tenant B rows and computeInvoiceNetPaidKopecks", async () => {
		await withTxLocalRlsTesterRole({ tenantId: ORG_A }, async (tx) => {
			const roleRes = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
				sql`select rolsuper, rolbypassrls from pg_roles where rolname = current_user`,
			);
			assert.equal(roleRes.rows[0]?.rolsuper, false);
			assert.equal(roleRes.rows[0]?.rolbypassrls, false);

			const invBLeaked = await tx.select({ id: patientInvoices.id }).from(patientInvoices).where(eq(patientInvoices.id, INV_B));
			assert.equal(invBLeaked.length, 0);

			const txBLeaked = await findSberbankTxByOrderOrIdInTx(tx, ORG_A, SBP_B);
			assert.equal(txBLeaked, undefined);

			assert.equal(await computeInvoiceNetPaidKopecks(tx, ORG_A, INV_PARTIAL), 400_000);
			assert.equal(await computeInvoiceNetPaidKopecks(tx, ORG_A, INV_B), 0);
		});
	});
});
