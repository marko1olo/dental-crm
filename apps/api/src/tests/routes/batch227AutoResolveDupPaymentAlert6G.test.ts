/**
 * Batch227 — 6G PG18 integration, edge-case & FORCE RLS tests for auto-resolving
 * `duplicate_payment_conflict` alerts across all 4 acquiring/SBP refund points:
 *  1. `sberbankWebhookHandlers.ts` (`POST /api/sberbank/webhook` refunded/reversed)
 *  2. `sberbankCancelReconcileRoute.ts` (`POST /api/sberbank/cancel-or-reconcile` reverse & code === 4)
 *  3. `sbpWebhookRefund.ts` (`POST /api/sbp/webhook` REFUNDED — sberTx-only & payment-only)
 *  4. `sbpRefundRouteHandler.ts` (`POST /api/sbp/qr/:id/refund` partial vs full & sberTx-only)
 *
 * Also verifies:
 *  - Refunding a DIFFERENT orderId on the SAME invoiceId leaves the conflict alert active.
 *  - Cross-tenant FORCE RLS (`rolsuper = false`, `rolbypassrls = false`): refund in Clinic B
 *    never closes Clinic A's alert even with an identical `orderId`.
 *  - Idempotency: repeat refund/reversal does not overwrite `resolvedAt`/`resolutionNote`.
 *  - `payloadJson` preservation (`taskCode`, `targetRoles`, `amountKopecks`, `actionKind`,
 *    `canCloseShiftWithoutBlocking`) + safe `resolvedReason`/`resolvedAt`/`resolutionNote` merge.
 *  - Non-target domains (`unmatched_imaging`) and non-active statuses (`acknowledged`/`dismissed`)
 *    are never overwritten.
 *  - `invoiceId: null` exact JSONB lookup without `LIKE '%...%'` + B-tree index eligibility.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	clinics,
	organizations,
	patientInvoices,
	patients,
	payments,
	proactiveClinicalAlerts,
	sberbankTransactions,
	users,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { registerSberbankRoutes } from "../../routes/sberbankRoutes/index.js";
import { registerSbpRoutes } from "../../routes/sbp/sbpRouteHandlers.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	resolveDuplicatePaymentAlertInTx,
	upsertProactiveClinicalAlertInTx,
} from "../../services/daemons/proactiveAlertsRepository.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch227AutoResolveDup_${crypto.randomBytes(4).toString("hex")}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 5);
const OWNER_A = fixtureUuid(NS, 10);
const OWNER_B = fixtureUuid(NS, 11);
const PAT_A = fixtureUuid(NS, 20);
const PAT_B = fixtureUuid(NS, 21);

const INV_SBER_WH = fixtureUuid(NS, 30);
const INV_SBER_RECON = fixtureUuid(NS, 31);
const INV_SBP_WH = fixtureUuid(NS, 32);
const INV_SBP_MANUAL = fixtureUuid(NS, 33);
const INV_HELPER = fixtureUuid(NS, 34);
const INV_B_RLS = fixtureUuid(NS, 35);
const INV_SBP_MANUAL_SBERTX_ONLY = fixtureUuid(NS, 36);

const SBER_WEBHOOK_SECRET = "synthetic-b227-sber-wh-secret";
const SBP_WEBHOOK_SECRET = "synthetic-b227-sbp-wh-secret";

function signSberParams(params: Record<string, string>, secret: string): string {
	const keys = Object.keys(params).sort();
	const raw = `${keys.map((k) => `${k};${params[k]}`).join(";")};`;
	return crypto.createHmac("sha256", secret).update(raw).digest("hex").toUpperCase();
}

function signSbpParams(params: Record<string, string>, secret: string): string {
	const keys = Object.keys(params).sort();
	const raw = keys.map((k) => `${k}=${params[k]}`).join(";");
	return crypto.createHmac("sha256", secret).update(raw).digest("hex").toUpperCase();
}

function buildDupPayload(params: {
	readonly invoiceId: string;
	readonly sbpTransactionId: string;
	readonly sberTxId: string | null;
	readonly sberTxOrderId: string | null;
	readonly amountKopecks: string;
}): Record<string, unknown> {
	return {
		taskCode: "DUPLICATE_PAYMENT_CONFLICT",
		targetRoles: ["senior_admin", "registrar", "owner"],
		invoiceId: params.invoiceId,
		sbpTransactionId: params.sbpTransactionId,
		sberTxId: params.sberTxId,
		sberTxOrderId: params.sberTxOrderId,
		amountKopecks: params.amountKopecks,
		reason: "invoice_status_already_paid",
		actionKind: "open_invoice_refund",
		actionLabel: "Проверить и вернуть",
		canCloseShiftWithoutBlocking: true,
	};
}

async function seedDupAlert(params: {
	readonly orgId: string;
	readonly patientId: string;
	readonly invoiceId: string;
	readonly dedupeOrderId: string;
	readonly sbpTransactionId?: string;
	readonly sberTxId?: string | null;
	readonly sberTxOrderId?: string | null;
	readonly amountKopecks: string;
	readonly alertDomain?: "duplicate_payment_conflict" | "unmatched_imaging";
}): Promise<string> {
	const dedupeKey = `dup_sbp:${params.invoiceId}:${params.dedupeOrderId}`;
	await withFixtureTenant(params.orgId, async (tx) => {
		await upsertProactiveClinicalAlertInTx(tx, {
			organizationId: params.orgId,
			alertDomain: params.alertDomain ?? "duplicate_payment_conflict",
			dedupeKey,
			patientId: params.patientId,
			severity: "critical",
			title: `Повторная оплата ${params.dedupeOrderId}`,
			message: "Тестовый конфликт повторной оплаты.",
			payloadJson: buildDupPayload({
				invoiceId: params.invoiceId,
				sbpTransactionId: params.sbpTransactionId ?? params.dedupeOrderId,
				sberTxId: params.sberTxId ?? null,
				sberTxOrderId: params.sberTxOrderId ?? params.dedupeOrderId,
				amountKopecks: params.amountKopecks,
			}),
		});
	});
	return dedupeKey;
}

async function readAlert(
	orgId: string,
	dedupeKey: string,
	alertDomain: "duplicate_payment_conflict" | "unmatched_imaging" = "duplicate_payment_conflict",
) {
	const [row] = await withFixtureTenant(orgId, (tx) =>
		tx
			.select()
			.from(proactiveClinicalAlerts)
			.where(
				and(
					eq(proactiveClinicalAlerts.organizationId, orgId),
					eq(proactiveClinicalAlerts.alertDomain, alertDomain),
					eq(proactiveClinicalAlerts.dedupeKey, dedupeKey),
				),
			),
	);
	return row;
}

function assertPayloadMetadataPreserved(
	payload: Record<string, unknown>,
	expectedAmount: string,
	expectedNoteSubstring: string,
): void {
	assert.equal(payload.taskCode, "DUPLICATE_PAYMENT_CONFLICT");
	assert.deepEqual(payload.targetRoles, ["senior_admin", "registrar", "owner"]);
	assert.equal(payload.amountKopecks, expectedAmount);
	assert.equal(payload.actionKind, "open_invoice_refund");
	assert.equal(payload.canCloseShiftWithoutBlocking, true);
	assert.equal(payload.resolvedReason, "duplicate_payment_refunded");
	assert.equal(typeof payload.resolvedAt, "string");
	assert.ok(String(payload.resolvedAt).length >= 20);
	assert.equal(typeof payload.resolutionNote, "string");
	assert.ok(
		String(payload.resolutionNote).includes(expectedNoteSubstring),
		`Expected note containing '${expectedNoteSubstring}', got: ${String(payload.resolutionNote)}`,
	);
}

describe("Batch227 — auto-resolve duplicate_payment_conflict across 4 refund points (6G)", { concurrency: 1 }, () => {
	let app: FastifyInstance | undefined;
	function getApp(): FastifyInstance {
		assert.ok(app, "Fastify test app must be initialized");
		return app;
	}
	let staffHeadersA: Record<string, string> = {};
	let staffHeadersB: Record<string, string> = {};

	const savedEnv = {
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		SBERBANK_WEBHOOK_SECRET: process.env.SBERBANK_WEBHOOK_SECRET,
		SBP_WEBHOOK_SECRET: process.env.SBP_WEBHOOK_SECRET,
		SBERBANK_TERMINAL_TOKEN: process.env.SBERBANK_TERMINAL_TOKEN,
		SBERBANK_IS_TEST_MODE: process.env.SBERBANK_IS_TEST_MODE,
		SBERBANK_API_BASE_URL: process.env.SBERBANK_API_BASE_URL,
		APP_URL: process.env.APP_URL,
	};
	const prevFetch = globalThis.fetch;

	before(async () => {
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.SBERBANK_WEBHOOK_SECRET = SBER_WEBHOOK_SECRET;
		process.env.SBP_WEBHOOK_SECRET = SBP_WEBHOOK_SECRET;
		process.env.APP_URL = "https://clinic-b227.example.test";
		delete process.env.SBERBANK_TERMINAL_TOKEN;
		delete process.env.SBERBANK_IS_TEST_MODE;
		delete process.env.SBERBANK_API_BASE_URL;

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника А 227",
				clinicMode: "small_clinic",
				sberbankWebhookSecret: null,
				sbpWebhookSecret: null,
				workspaceFeatureFlags: { taxationSystem: "usn_income" },
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал А 227",
			});
			await ensureOrganizationCashBoxes(tx, ORG_A);
			await tx.insert(users).values({
				id: OWNER_A,
				organizationId: ORG_A,
				fullName: "Руководитель А 227",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Пациент А 227",
				phone: "+79002270001",
			});
			await tx.insert(patientInvoices).values([
				{ id: INV_SBER_WH, organizationId: ORG_A, patientId: PAT_A, clinicId: CLINIC_A, status: "paid", totalPriceKopecks: 250_000n },
				{ id: INV_SBER_RECON, organizationId: ORG_A, patientId: PAT_A, clinicId: CLINIC_A, status: "paid", totalPriceKopecks: 300_000n },
				{ id: INV_SBP_WH, organizationId: ORG_A, patientId: PAT_A, clinicId: CLINIC_A, status: "paid", totalPriceKopecks: 180_000n },
				{ id: INV_SBP_MANUAL, organizationId: ORG_A, patientId: PAT_A, clinicId: CLINIC_A, status: "paid", totalPriceKopecks: 200_000n },
				{ id: INV_SBP_MANUAL_SBERTX_ONLY, organizationId: ORG_A, patientId: PAT_A, clinicId: CLINIC_A, status: "paid", totalPriceKopecks: 140_000n },
				{ id: INV_HELPER, organizationId: ORG_A, patientId: PAT_A, clinicId: CLINIC_A, status: "paid", totalPriceKopecks: 120_000n },
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Б 227",
				clinicMode: "small_clinic",
				sberbankWebhookSecret: null,
				sbpWebhookSecret: null,
				workspaceFeatureFlags: { taxationSystem: "usn_income" },
			});
			await ensureOrganizationCashBoxes(tx, ORG_B);
			await tx.insert(users).values({
				id: OWNER_B,
				organizationId: ORG_B,
				fullName: "Руководитель Б 227",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_B,
				organizationId: ORG_B,
				fullName: "Пациент Б 227",
				phone: "+79002270002",
			});
			await tx.insert(patientInvoices).values({
				id: INV_B_RLS,
				organizationId: ORG_B,
				patientId: PAT_B,
				status: "paid",
				totalPriceKopecks: 220_000n,
			});
		});

		const secret = authTokenSecret();
		const sessionA = await withFixtureTenant(ORG_A, (tx) =>
			issueStaffSession({
				organizationId: ORG_A,
				user: { id: OWNER_A, fullName: "Руководитель А 227", role: "owner" },
				tx,
			}),
		);
		const sessionB = await withFixtureTenant(ORG_B, (tx) =>
			issueStaffSession({
				organizationId: ORG_B,
				user: { id: OWNER_B, fullName: "Руководитель Б 227", role: "owner" },
				tx,
			}),
		);
		staffHeadersA = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_A }, secret, 3600),
			[STAFF_TOKEN_HEADER]: sessionA.staffToken,
		};
		staffHeadersB = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_B }, secret, 3600),
			[STAFF_TOKEN_HEADER]: sessionB.staffToken,
		};

		app = createTenantTestApp();
		await registerSberbankRoutes(app);
		registerSbpRoutes(app);
		await app.ready();
	});

	after(async () => {
		globalThis.fetch = prevFetch;
		for (const [key, value] of Object.entries(savedEnv)) {
			if (value === undefined) {
				delete process.env[key];
			} else {
				process.env[key] = value;
			}
		}
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. sberbank webhook refunded/reversed closes exact duplicate alert (sberTx-only), ignores different order on same invoice, and is idempotent", async () => {
		const orderPrimary = `SBER-PRIM-${NS.slice(-6)}`;
		const orderDupRefund = `SBER-DUP-REF-${NS.slice(-6)}`;
		const orderDupRev = `SBER-DUP-REV-${NS.slice(-6)}`;
		const txPrimaryId = fixtureUuid(NS, 100);
		const txDupRefundId = fixtureUuid(NS, 101);
		const txDupRevId = fixtureUuid(NS, 102);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(sberbankTransactions).values([
				{ id: txPrimaryId, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_SBER_WH, orderId: orderPrimary, amountKopecks: 250_000n, status: "success" },
				{ id: txDupRefundId, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_SBER_WH, orderId: orderDupRefund, amountKopecks: 250_000n, status: "success" },
				{ id: txDupRevId, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_SBER_WH, orderId: orderDupRev, amountKopecks: 250_000n, status: "approved" },
			]);
		});

		const keyRefund = await seedDupAlert({
			orgId: ORG_A,
			patientId: PAT_A,
			invoiceId: INV_SBER_WH,
			dedupeOrderId: orderDupRefund,
			sberTxId: txDupRefundId,
			amountKopecks: "250000",
		});
		const keyRev = await seedDupAlert({
			orgId: ORG_A,
			patientId: PAT_A,
			invoiceId: INV_SBER_WH,
			dedupeOrderId: orderDupRev,
			sberTxId: txDupRevId,
			amountKopecks: "250000",
		});

		// Negative edge: refunding PRIMARY order on same invoice MUST NOT close DUP alerts!
		const primParams = { orderId: orderPrimary, status: "refunded", amount: "250000" };
		const primRes = await getApp().inject({
			method: "POST",
			url: "/api/sberbank/webhook",
			payload: { ...primParams, checksum: signSberParams(primParams, SBER_WEBHOOK_SECRET) },
		});
		assert.equal(primRes.statusCode, 200, primRes.body);
		assert.equal((await readAlert(ORG_A, keyRefund))?.status, "active");
		assert.equal((await readAlert(ORG_A, keyRev))?.status, "active");

		// Refund exact duplicate order -> resolves keyRefund, leaves keyRev active!
		const refParams = { orderId: orderDupRefund, status: "refunded", amount: "250000" };
		const refSig = signSberParams(refParams, SBER_WEBHOOK_SECRET);
		const refRes1 = await getApp().inject({
			method: "POST",
			url: "/api/sberbank/webhook",
			payload: { ...refParams, checksum: refSig },
		});
		assert.equal(refRes1.statusCode, 200, refRes1.body);
		assert.equal(refRes1.json().processed, true);

		const alertRefund1 = await readAlert(ORG_A, keyRefund);
		assert.equal(alertRefund1?.status, "resolved");
		assert.ok(alertRefund1);
		assertPayloadMetadataPreserved(alertRefund1.payloadJson, "250000", orderDupRefund);
		assert.equal((await readAlert(ORG_A, keyRev))?.status, "active");

		const firstResolvedAt = alertRefund1.payloadJson.resolvedAt;
		// Repeat refunded webhook -> idempotent, resolvedAt untouched
		const refRes2 = await getApp().inject({
			method: "POST",
			url: "/api/sberbank/webhook",
			payload: { ...refParams, checksum: refSig },
		});
		assert.equal(refRes2.statusCode, 200, refRes2.body);
		assert.equal(refRes2.json().processed, false);
		assert.equal(refRes2.json().reason, "already_refunded");
		const alertRefund2 = await readAlert(ORG_A, keyRefund);
		assert.equal(alertRefund2?.status, "resolved");
		assert.equal(alertRefund2?.payloadJson.resolvedAt, firstResolvedAt);

		// Reversed webhook closes keyRev
		const revParams = { orderId: orderDupRev, status: "reversed", amount: "250000" };
		const revRes = await getApp().inject({
			method: "POST",
			url: "/api/sberbank/webhook",
			payload: { ...revParams, checksum: signSberParams(revParams, SBER_WEBHOOK_SECRET) },
		});
		assert.equal(revRes.statusCode, 200, revRes.body);
		const alertRev = await readAlert(ORG_A, keyRev);
		assert.equal(alertRev?.status, "resolved");
		assert.ok(alertRev);
		assertPayloadMetadataPreserved(alertRev.payloadJson, "250000", orderDupRev);
	});

	it("2. sberbank cancel-or-reconcile keeps alert active on failed reverse/paid/declined, and closes it on confirmed reverse and code === 4", async () => {
		process.env.SBERBANK_TERMINAL_TOKEN = "synthetic-sber-b227-ecom";
		process.env.SBERBANK_IS_TEST_MODE = "true";

		const orderRev = `SBER-RECON-REV-${NS.slice(-6)}`;
		const orderCode4 = `SBER-RECON-C4-${NS.slice(-6)}`;
		const orderDeclined = `SBER-RECON-DEC-${NS.slice(-6)}`;
		const txRevId = fixtureUuid(NS, 110);
		const txCode4Id = fixtureUuid(NS, 111);
		const txDeclinedId = fixtureUuid(NS, 112);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(sberbankTransactions).values([
				{ id: txRevId, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_SBER_RECON, orderId: orderRev, amountKopecks: 300_000n, status: "approved" },
				{ id: txCode4Id, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_SBER_RECON, orderId: orderCode4, amountKopecks: 300_000n, status: "success" },
				{ id: txDeclinedId, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_SBER_RECON, orderId: orderDeclined, amountKopecks: 300_000n, status: "pending" },
			]);
		});

		const keyRev = await seedDupAlert({
			orgId: ORG_A,
			patientId: PAT_A,
			invoiceId: INV_SBER_RECON,
			dedupeOrderId: orderRev,
			sberTxId: txRevId,
			amountKopecks: "300000",
		});
		const keyCode4 = await seedDupAlert({
			orgId: ORG_A,
			patientId: PAT_A,
			invoiceId: INV_SBER_RECON,
			dedupeOrderId: orderCode4,
			sberTxId: txCode4Id,
			amountKopecks: "300000",
		});
		const keyDeclined = await seedDupAlert({
			orgId: ORG_A,
			patientId: PAT_A,
			invoiceId: INV_SBER_RECON,
			dedupeOrderId: orderDeclined,
			sberTxId: txDeclinedId,
			amountKopecks: "300000",
		});

		// WebTruth mock aligned with https://ecomtest.sberbank.ru/doc (`getOrderStatusExtended.do`, `reverse.do`)
		let bankOrderStatus = 1;
		let bankRefundedAmount: number | undefined;
		let reverseHttpStatus = 500;
		globalThis.fetch = (async (input: string | URL | Request) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.endsWith("/getOrderStatusExtended.do")) {
				return new Response(
					JSON.stringify({
						errorCode: "0",
						orderStatus: bankOrderStatus,
						amount: 300_000,
						...(bankRefundedAmount !== undefined
							? { paymentAmountInfo: { refundedAmount: bankRefundedAmount } }
							: {}),
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url.endsWith("/reverse.do")) {
				if (reverseHttpStatus !== 200) {
					return new Response(JSON.stringify({ errorCode: "5", errorMessage: "bank error" }), { status: reverseHttpStatus });
				}
				return new Response(JSON.stringify({ errorCode: "0" }), { status: 200, headers: { "content-type": "application/json" } });
			}
			return new Response("unexpected", { status: 404 });
		}) as typeof fetch;

		try {
			// A. reverse.do fails -> 502, alert stays active
			bankOrderStatus = 1;
			reverseHttpStatus = 500;
			const failRev = await getApp().inject({
				method: "POST",
				url: "/api/sberbank/cancel-or-reconcile",
				headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
				payload: { orderId: orderRev },
			});
			assert.equal(failRev.statusCode, 502, failRev.body);
			assert.equal((await readAlert(ORG_A, keyRev))?.status, "active");

			// B. Bank reports code 2 (paid) -> alert stays active
			bankOrderStatus = 2;
			const paidRes = await getApp().inject({
				method: "POST",
				url: "/api/sberbank/cancel-or-reconcile",
				headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
				payload: { orderId: orderRev },
			});
			assert.equal(paidRes.statusCode, 200, paidRes.body);
			assert.equal(paidRes.json().status, "paid");
			assert.equal((await readAlert(ORG_A, keyRev))?.status, "active");

			// C. Bank reports code 3 (declined/failed) on pending order -> mappedStatus="failed", alert MUST stay active
			bankOrderStatus = 3;
			const declinedRes = await getApp().inject({
				method: "POST",
				url: "/api/sberbank/cancel-or-reconcile",
				headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
				payload: { orderId: orderDeclined },
			});
			assert.equal(declinedRes.statusCode, 200, declinedRes.body);
			assert.equal(declinedRes.json().status, "failed");
			assert.equal((await readAlert(ORG_A, keyDeclined))?.status, "active");

			// D. Bank reports code 1 and reverse.do succeeds -> alert resolved, keyCode4 stays active
			bankOrderStatus = 1;
			reverseHttpStatus = 200;
			const okRev = await getApp().inject({
				method: "POST",
				url: "/api/sberbank/cancel-or-reconcile",
				headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
				payload: { orderId: orderRev },
			});
			assert.equal(okRev.statusCode, 200, okRev.body);
			assert.equal(okRev.json().status, "reversed");
			const revAlert = await readAlert(ORG_A, keyRev);
			assert.equal(revAlert?.status, "resolved");
			assert.ok(revAlert);
			assertPayloadMetadataPreserved(revAlert.payloadJson, "300000", orderRev);
			assert.equal((await readAlert(ORG_A, keyCode4))?.status, "active");

			// E. Repeat reverse on already reversed order -> idempotent
			const firstRevAt = revAlert.payloadJson.resolvedAt;
			const repeatRev = await getApp().inject({
				method: "POST",
				url: "/api/sberbank/cancel-or-reconcile",
				headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
				payload: { orderId: orderRev },
			});
			assert.equal(repeatRev.statusCode, 200, repeatRev.body);
			assert.equal(repeatRev.json().reason, "already_refunded");
			assert.equal((await readAlert(ORG_A, keyRev))?.payloadJson.resolvedAt, firstRevAt);

			// F1. Bank reports code === 4 with PARTIAL refundedAmount (100k < 300k) -> alert MUST stay active!
			bankOrderStatus = 4;
			bankRefundedAmount = 100_000;
			const c4PartialRes = await getApp().inject({
				method: "POST",
				url: "/api/sberbank/cancel-or-reconcile",
				headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
				payload: { orderId: orderCode4 },
			});
			assert.equal(c4PartialRes.statusCode, 200, c4PartialRes.body);
			assert.equal(c4PartialRes.json().status, "refunded");
			assert.equal((await readAlert(ORG_A, keyCode4))?.status, "active");

			// F2. Bank reports code === 4 with full refundedAmount (300k >= 300k) -> keyCode4 resolved
			bankOrderStatus = 4;
			bankRefundedAmount = 300_000;
			const c4Res = await getApp().inject({
				method: "POST",
				url: "/api/sberbank/cancel-or-reconcile",
				headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
				payload: { orderId: orderCode4 },
			});
			assert.equal(c4Res.statusCode, 200, c4Res.body);
			assert.equal(c4Res.json().status, "refunded");
			const c4Alert = await readAlert(ORG_A, keyCode4);
			assert.equal(c4Alert?.status, "resolved");
			assert.ok(c4Alert);
			assertPayloadMetadataPreserved(c4Alert.payloadJson, "300000", orderCode4);
		} finally {
			globalThis.fetch = prevFetch;
			delete process.env.SBERBANK_TERMINAL_TOKEN;
			delete process.env.SBERBANK_IS_TEST_MODE;
		}
	});

	it("3. sbp webhook REFUNDED closes alert for sberTx-only & payment-only records, preserves sibling alert, and is idempotent", async () => {
		const opSberOnly = `SBPA-B227-WH-TX-${NS.slice(-6)}`;
		const opPayOnly = `SBPA-B227-WH-PAY-${NS.slice(-6)}`;
		const opSibling = `SBPA-B227-WH-SIB-${NS.slice(-6)}`;
		const txSberOnlyId = fixtureUuid(NS, 120);
		const txSiblingId = fixtureUuid(NS, 121);
		const payOnlyId = fixtureUuid(NS, 122);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(sberbankTransactions).values([
				{ id: txSberOnlyId, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_SBP_WH, orderId: opSberOnly, amountKopecks: 180_000n, status: "success" },
				{ id: txSiblingId, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_SBP_WH, orderId: opSibling, amountKopecks: 180_000n, status: "success" },
			]);
			await tx.insert(payments).values({
				id: payOnlyId,
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: INV_SBP_WH,
				clientMutationId: `sbp:${opPayOnly}`,
				amountKopecks: 180_000n,
				method: "online",
				status: "paid",
			});
		});

		const keySberOnly = await seedDupAlert({
			orgId: ORG_A,
			patientId: PAT_A,
			invoiceId: INV_SBP_WH,
			dedupeOrderId: opSberOnly,
			sberTxId: txSberOnlyId,
			amountKopecks: "180000",
		});
		const keyPayOnly = await seedDupAlert({
			orgId: ORG_A,
			patientId: PAT_A,
			invoiceId: INV_SBP_WH,
			dedupeOrderId: opPayOnly,
			amountKopecks: "180000",
		});

		// Refund sibling order first -> neither alert closes
		const sibParams = { operationId: opSibling, status: "REFUNDED", amountKopecks: "180000" };
		const sibRes = await getApp().inject({
			method: "POST",
			url: "/api/sbp/webhook",
			payload: { ...sibParams, signature: signSbpParams(sibParams, SBP_WEBHOOK_SECRET) },
		});
		assert.equal(sibRes.statusCode, 200, sibRes.body);
		assert.equal((await readAlert(ORG_A, keySberOnly))?.status, "active");
		assert.equal((await readAlert(ORG_A, keyPayOnly))?.status, "active");

		// Refund sberTx-only duplicate
		const sberParams = { operationId: opSberOnly, status: "REFUNDED", amountKopecks: "180000" };
		const sberSig = signSbpParams(sberParams, SBP_WEBHOOK_SECRET);
		const sberRes1 = await getApp().inject({
			method: "POST",
			url: "/api/sbp/webhook",
			payload: { ...sberParams, signature: sberSig },
		});
		assert.equal(sberRes1.statusCode, 200, sberRes1.body);
		assert.equal(sberRes1.json().processed, true);
		const sberAlert1 = await readAlert(ORG_A, keySberOnly);
		assert.equal(sberAlert1?.status, "resolved");
		assert.ok(sberAlert1);
		assertPayloadMetadataPreserved(sberAlert1.payloadJson, "180000", opSberOnly);
		assert.equal((await readAlert(ORG_A, keyPayOnly))?.status, "active");

		// Repeat webhook is idempotent
		const firstAt = sberAlert1.payloadJson.resolvedAt;
		const sberRes2 = await getApp().inject({
			method: "POST",
			url: "/api/sbp/webhook",
			payload: { ...sberParams, signature: sberSig },
		});
		assert.equal(sberRes2.statusCode, 200, sberRes2.body);
		assert.equal(sberRes2.json().reason, "already_refunded");
		assert.equal((await readAlert(ORG_A, keySberOnly))?.payloadJson.resolvedAt, firstAt);

		// Refund payment-only duplicate (`clientMutationId = sbp:${opPayOnly}`)
		const payParams = { operationId: opPayOnly, status: "REFUNDED", amountKopecks: "180000" };
		const payRes = await getApp().inject({
			method: "POST",
			url: "/api/sbp/webhook",
			payload: { ...payParams, signature: signSbpParams(payParams, SBP_WEBHOOK_SECRET) },
		});
		assert.equal(payRes.statusCode, 200, payRes.body);
		const payAlert = await readAlert(ORG_A, keyPayOnly);
		assert.equal(payAlert?.status, "resolved");
		assert.ok(payAlert);
		assertPayloadMetadataPreserved(payAlert.payloadJson, "180000", opPayOnly);
	});

	it("4. manual SBP refund keeps alert active on partial refund, resolves on full completion, and resolves sberTx-only duplicate", async () => {
		const opManual = `SBPA-B227-MAN-${NS.slice(-6)}`;
		const opManualSberOnly = `SBPA-B227-MAN-TX-${NS.slice(-6)}`;
		const txManualId = fixtureUuid(NS, 130);
		const payManualId = fixtureUuid(NS, 131);
		const txManualOnlyId = fixtureUuid(NS, 132);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(sberbankTransactions).values([
				{ id: txManualId, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_SBP_MANUAL, orderId: opManual, amountKopecks: 200_000n, status: "success" },
				{ id: txManualOnlyId, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_SBP_MANUAL_SBERTX_ONLY, orderId: opManualSberOnly, amountKopecks: 140_000n, status: "success" },
			]);
			await tx.insert(payments).values({
				id: payManualId,
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: INV_SBP_MANUAL,
				clientMutationId: `sbp:${opManual}`,
				amountKopecks: 200_000n,
				method: "online",
				status: "paid",
			});
		});

		const keyManual = await seedDupAlert({
			orgId: ORG_A,
			patientId: PAT_A,
			invoiceId: INV_SBP_MANUAL,
			dedupeOrderId: opManual,
			sberTxId: txManualId,
			amountKopecks: "200000",
		});
		const keyManualOnly = await seedDupAlert({
			orgId: ORG_A,
			patientId: PAT_A,
			invoiceId: INV_SBP_MANUAL_SBERTX_ONLY,
			dedupeOrderId: opManualSberOnly,
			sberTxId: txManualOnlyId,
			amountKopecks: "140000",
		});

		// Partial refund (80k of 200k) -> alert MUST stay active!
		const partialRes = await getApp().inject({
			method: "POST",
			url: `/api/sbp/qr/${opManual}/refund`,
			headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
			payload: { refundAmountKopecks: 80_000, reason: "Частичный возврат" },
		});
		assert.equal(partialRes.statusCode, 200, partialRes.body);
		assert.equal((await readAlert(ORG_A, keyManual))?.status, "active");

		// Second refund completing full 200k -> alert MUST resolve!
		const fullRes = await getApp().inject({
			method: "POST",
			url: `/api/sbp/qr/${opManual}/refund`,
			headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
			payload: { refundAmountKopecks: 120_000, reason: "Остаток возврата" },
		});
		assert.equal(fullRes.statusCode, 200, fullRes.body);
		const manualAlert = await readAlert(ORG_A, keyManual);
		assert.equal(manualAlert?.status, "resolved");
		assert.ok(manualAlert);
		assertPayloadMetadataPreserved(manualAlert.payloadJson, "200000", opManual);

		// Repeat manual refund on already-refunded payment -> 409, resolvedAt untouched
		const firstAt = manualAlert.payloadJson.resolvedAt;
		const repeatRes = await getApp().inject({
			method: "POST",
			url: `/api/sbp/qr/${opManual}/refund`,
			headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
			payload: { refundAmountKopecks: 10_000, reason: "Повтор" },
		});
		assert.equal(repeatRes.statusCode, 409, repeatRes.body);
		assert.equal((await readAlert(ORG_A, keyManual))?.payloadJson.resolvedAt, firstAt);

		// Partial refund on sberTx-only duplicate -> stays active; full refund -> resolves!
		const sberOnlyPartial = await getApp().inject({
			method: "POST",
			url: `/api/sbp/qr/${opManualSberOnly}/refund`,
			headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
			payload: { refundAmountKopecks: 40_000, reason: "Частичный возврат дубля" },
		});
		assert.equal(sberOnlyPartial.statusCode, 200, sberOnlyPartial.body);
		assert.equal((await readAlert(ORG_A, keyManualOnly))?.status, "active");

		const sberOnlyFull = await getApp().inject({
			method: "POST",
			url: `/api/sbp/qr/${opManualSberOnly}/refund`,
			headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
			payload: { refundAmountKopecks: 140_000, reason: "Полный возврат дубля" },
		});
		assert.equal(sberOnlyFull.statusCode, 200, sberOnlyFull.body);
		const onlyAlert = await readAlert(ORG_A, keyManualOnly);
		assert.equal(onlyAlert?.status, "resolved");
		assert.ok(onlyAlert);
		assertPayloadMetadataPreserved(onlyAlert.payloadJson, "140000", opManualSberOnly);
	});

	it("5. resolveDuplicatePaymentAlertInTx enforces domain, active status, empty orderIds, and invoiceId:null exact JSONB fallback", async () => {
		const orderTarget = `SBPA-B227-HLP-${NS.slice(-6)}`;
		const orderOther = `SBPA-B227-HLP-OTH-${NS.slice(-6)}`;
		const orderAck = `SBPA-B227-HLP-ACK-${NS.slice(-6)}`;
		const orderDismissed = `SBPA-B227-HLP-DIS-${NS.slice(-6)}`;

		const keyTarget = await seedDupAlert({
			orgId: ORG_A,
			patientId: PAT_A,
			invoiceId: INV_HELPER,
			dedupeOrderId: orderTarget,
			amountKopecks: "120000",
		});
		const keyOther = await seedDupAlert({
			orgId: ORG_A,
			patientId: PAT_A,
			invoiceId: INV_HELPER,
			dedupeOrderId: orderOther,
			amountKopecks: "120000",
		});
		const keyWrongDomain = await seedDupAlert({
			orgId: ORG_A,
			patientId: PAT_A,
			invoiceId: INV_HELPER,
			dedupeOrderId: orderTarget,
			amountKopecks: "120000",
			alertDomain: "unmatched_imaging",
		});
		const keyAck = await seedDupAlert({
			orgId: ORG_A,
			patientId: PAT_A,
			invoiceId: INV_HELPER,
			dedupeOrderId: orderAck,
			amountKopecks: "120000",
		});
		const keyDismissed = await seedDupAlert({
			orgId: ORG_A,
			patientId: PAT_A,
			invoiceId: INV_HELPER,
			dedupeOrderId: orderDismissed,
			amountKopecks: "120000",
		});

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.update(proactiveClinicalAlerts)
				.set({ status: "acknowledged" })
				.where(eq(proactiveClinicalAlerts.dedupeKey, keyAck));
			await tx
				.update(proactiveClinicalAlerts)
				.set({ status: "dismissed" })
				.where(eq(proactiveClinicalAlerts.dedupeKey, keyDismissed));

			// Empty / whitespace orderIds & invalid org UUID -> 0
			assert.equal(
				await resolveDuplicatePaymentAlertInTx(tx, {
					organizationId: ORG_A,
					invoiceId: INV_HELPER,
					orderIds: ["", "   "],
				}),
				0,
			);
			assert.equal(
				await resolveDuplicatePaymentAlertInTx(tx, {
					organizationId: "not-a-uuid",
					invoiceId: INV_HELPER,
					orderIds: [orderTarget],
				}),
				0,
			);

			// Non-active statuses MUST NOT be overwritten
			assert.equal(
				await resolveDuplicatePaymentAlertInTx(tx, {
					organizationId: ORG_A,
					invoiceId: INV_HELPER,
					orderIds: [orderAck, orderDismissed],
				}),
				0,
			);

			// invoiceId: null resolves strictly by exact JSONB match (target only!)
			const resolvedCount = await resolveDuplicatePaymentAlertInTx(tx, {
				organizationId: ORG_A,
				invoiceId: null,
				orderIds: [orderTarget],
				resolutionNote: "Закрыто по orderId без invoiceId",
			});
			assert.equal(resolvedCount, 1);

			// Repeat call returns 0
			assert.equal(
				await resolveDuplicatePaymentAlertInTx(tx, {
					organizationId: ORG_A,
					invoiceId: null,
					orderIds: [orderTarget],
				}),
				0,
			);
		});

		assert.equal((await readAlert(ORG_A, keyTarget))?.status, "resolved");
		assert.equal((await readAlert(ORG_A, keyOther))?.status, "active");
		assert.equal((await readAlert(ORG_A, keyWrongDomain, "unmatched_imaging"))?.status, "active");
		assert.equal((await readAlert(ORG_A, keyAck))?.status, "acknowledged");
		assert.equal((await readAlert(ORG_A, keyDismissed))?.status, "dismissed");
	});

	it("6. FORCE RLS isolates Clinic A vs Clinic B even with identical orderId and verifies indexed query plan", async () => {
		const sharedOrderId = `SBPA-SHARED-RLS-${NS.slice(-6)}`;
		const txAId = fixtureUuid(NS, 140);
		const txBId = fixtureUuid(NS, 141);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				id: txAId,
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: INV_SBER_WH,
				orderId: sharedOrderId,
				amountKopecks: 220_000n,
				status: "success",
			});
		});
		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				id: txBId,
				organizationId: ORG_B,
				patientId: PAT_B,
				invoiceId: INV_B_RLS,
				orderId: sharedOrderId,
				amountKopecks: 220_000n,
				status: "success",
			});
		});

		const keyA = await seedDupAlert({
			orgId: ORG_A,
			patientId: PAT_A,
			invoiceId: INV_SBER_WH,
			dedupeOrderId: sharedOrderId,
			sberTxId: txAId,
			amountKopecks: "220000",
		});
		const keyB = await seedDupAlert({
			orgId: ORG_B,
			patientId: PAT_B,
			invoiceId: INV_B_RLS,
			dedupeOrderId: sharedOrderId,
			sberTxId: txBId,
			amountKopecks: "220000",
		});

		// Under NOSUPERUSER NOBYPASSRLS scoped to ORG_B: cannot touch ORG_A even targeting ORG_A's UUID!
		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_B,
				selectTables: ["proactive_clinical_alerts"],
				updateTables: ["proactive_clinical_alerts"],
			},
			async (tx) => {
				const roleRes = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`select rolsuper, rolbypassrls from pg_roles where rolname = current_user`,
				);
				assert.equal(roleRes.rows[0]?.rolsuper, false);
				assert.equal(roleRes.rows[0]?.rolbypassrls, false);

				const crossCount = await resolveDuplicatePaymentAlertInTx(tx, {
					organizationId: ORG_A,
					invoiceId: INV_SBER_WH,
					orderIds: [sharedOrderId],
				});
				assert.equal(crossCount, 0);

				// Verify index eligibility (no unbounded seqscan when seqscan disabled)
				await tx.execute(sql`SET LOCAL enable_seqscan = off`);
				const explainRes = await tx.execute<{ "QUERY PLAN": string }>(
					sql`EXPLAIN SELECT id FROM proactive_clinical_alerts WHERE organization_id = ${ORG_B}::uuid AND alert_domain = 'duplicate_payment_conflict' AND status = 'active' AND dedupe_key = ${keyB}`,
				);
				const planText = explainRes.rows.map((r) => r["QUERY PLAN"]).join("\n");
				assert.match(planText, /Index (?:Only )?Scan/, planText);
			},
		);

		assert.equal((await readAlert(ORG_A, keyA))?.status, "active");

		// Clinic B manual SBP refund closes Clinic B's alert, leaving Clinic A's alert ACTIVE!
		const refBRes = await getApp().inject({
			method: "POST",
			url: `/api/sbp/qr/${sharedOrderId}/refund`,
			headers: { ...staffHeadersB, "idempotency-key": generateUuidV7() },
			payload: { refundAmountKopecks: 220_000, reason: "Возврат в клинике Б" },
		});
		assert.equal(refBRes.statusCode, 200, refBRes.body);
		assert.equal((await readAlert(ORG_B, keyB))?.status, "resolved");
		assert.equal((await readAlert(ORG_A, keyA))?.status, "active");

		// Clinic A resolves its own alert cleanly under NOSUPERUSER NOBYPASSRLS
		// (withTxLocalRlsTesterRole always rolls back via RollbackSentinel, so assert inside the TX)
		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_A,
				selectTables: ["proactive_clinical_alerts"],
				updateTables: ["proactive_clinical_alerts"],
			},
			async (tx) => {
				const ownCount = await resolveDuplicatePaymentAlertInTx(tx, {
					organizationId: ORG_A,
					invoiceId: INV_SBER_WH,
					orderIds: [sharedOrderId],
					resolutionNote: "Закрыто в клинике А под RLS",
				});
				assert.equal(ownCount, 1);
				const [updatedRow] = await tx
					.select()
					.from(proactiveClinicalAlerts)
					.where(
						and(
							eq(proactiveClinicalAlerts.organizationId, ORG_A),
							eq(proactiveClinicalAlerts.alertDomain, "duplicate_payment_conflict"),
							eq(proactiveClinicalAlerts.dedupeKey, keyA),
						),
					);
				assert.equal(updatedRow?.status, "resolved");
				assert.equal(updatedRow?.payloadJson.taskCode, "DUPLICATE_PAYMENT_CONFLICT");
				assert.equal(updatedRow?.payloadJson.resolutionNote, "Закрыто в клинике А под RLS");
			},
		);
		assert.equal((await readAlert(ORG_A, keyA))?.status, "active");
	});
});
