/**
 * Batch408 — P0 SBP Tochka 100x Refund Fix, Saga TX-Split, Webhook State Machine,
 * QR Pre-Bank Idempotency & Idempotent DMS Guarantee Letter Release (6G PG18).
 *
 * WebTruth source for Tochka Bank SBP fixtures:
 * - Start Refund: POST https://enter.tochka.com/uapi/sbp/v1.0/refund (docs.tochka.com, permission EditSBPData)
 *   Data: { bankCode, accountCode, amount (in RUBLES, number, NOT kopecks!), qrcId, refTransactionId | trxId, purpose? }
 * - Get Refund Data: GET https://enter.tochka.com/uapi/sbp/v1.0/refund/{request_id}
 *   Statuses: Initiated | WaitingForClientConfirm | WaitingForConfirm | Confirmed | WaitingForAccept | Accepted | Rejected
 * - Register QR Code: POST https://enter.tochka.com/uapi/sbp/v1.0/qr-code/merchant/{merchantId}/{accountId}
 *   Data.amount is integer kopecks for dynamic QR (qrcType: "02").
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { generateUuidV7, SbpNotConfiguredError } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import {
	accountingPeriods,
	auditEvents,
	clinicalAuditLogs,
	dmsGuaranteeLetters,
	fiscalReceiptQueue,
	organizations,
	patientInvoices,
	patients,
	paymentExecutionSagas,
	payments,
	revenueAttributionEvents,
	sberbankTransactions,
	taxDeductionSubmissions,
	taxSubmissionPaymentLinks,
	users,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { reconcileInvoiceBalanceInDb, bigintToSafeKopecks } from "../../routes/billingRoutes/invoiceBalanceReconciler.js";
import { handleGenerateQr } from "../../routes/sbp/handlers/sbpQrRouteHandlers.js";
import { handleRefundSbpQr } from "../../routes/sbp/handlers/sbpRefundRouteHandler.js";
import { processSbpWebhookTransaction } from "../../routes/sbp/sbpWebhookProcessor.js";
import { handleSbpWebhookRefund } from "../../routes/sbp/sbpWebhookRefund.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import {
	SberSbpAdapter,
	TBankSbpAdapter,
	TochkaSbpAdapter,
} from "../../services/sbp/sbpBankAdapters.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = `batch408SbpTochkaRefundDms_${crypto.randomBytes(4).toString("hex")}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_CLOSED = fixtureUuid(NS, 2);
const OWNER_A = fixtureUuid(NS, 10);
const OWNER_CLOSED = fixtureUuid(NS, 11);
const PAT_A1 = fixtureUuid(NS, 20);
const PAT_A2 = fixtureUuid(NS, 21);
const PAT_CLOSED = fixtureUuid(NS, 22);

function readJsonRecord(raw: unknown): Record<string, unknown> {
	if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(raw)) {
			out[k] = v;
		}
		return out;
	}
	return {};
}

describe("Batch408 — Tochka 100x, SBP Saga/Refund/Webhook/QR & Idempotent DMS Release (6G)", { concurrency: 1 }, () => {
	let bankServer: http.Server;
	let bankBaseUrl = "";
	let lastRefundRequestBody: Record<string, unknown> = {};
	let bankRefundCallCount = 0;
	let bankQrCallCount = 0;
	let nextRefundHttpStatus = 200;
	let nextRefundStatus = "Accepted";
	let nextPollStatus = 200;

	let app: FastifyInstance;
	let headersA: Record<string, string> = {};
	let headersClosed: Record<string, string> = {};
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		SBP_BANK_BASE_URL: process.env.SBP_BANK_BASE_URL,
		SBP_API_TOKEN: process.env.SBP_API_TOKEN,
		TOCHKA_BANK_CODE: process.env.TOCHKA_BANK_CODE,
		TOCHKA_ACCOUNT_CODE: process.env.TOCHKA_ACCOUNT_CODE,
	};

	before(async () => {
		bankServer = http.createServer((req, res) => {
			const url = req.url || "/";
			const chunks: Buffer[] = [];
			req.on("data", (c: Buffer) => chunks.push(c));
			req.on("end", () => {
				const rawText = Buffer.concat(chunks).toString("utf8");
				const parsed = rawText.trim() ? readJsonRecord(JSON.parse(rawText)) : {};
				if (req.method === "POST" && url === "/sbp/v1.0/refund") {
					bankRefundCallCount += 1;
					lastRefundRequestBody = parsed;
					res.writeHead(nextRefundHttpStatus, { "content-type": "application/json" });
					res.end(
						JSON.stringify({
							Data: {
								requestId: `openapi-req-${bankRefundCallCount}`,
								status: nextRefundStatus,
								statusDescription: nextRefundStatus === "Rejected" ? "Недостаточно средств на счёте" : "OK",
							},
							Links: { self: "https://enter.tochka.com/uapi/sbp/v1.0/refund" },
							Meta: { totalPages: 1 },
						}),
					);
					return;
				}
				if (req.method === "GET" && url.includes("/payment-status")) {
					res.writeHead(nextPollStatus, { "content-type": "application/json" });
					res.end(JSON.stringify({ Data: { status: "ACWP", amount: 15000 } }));
					return;
				}
				if (req.method === "POST" && url === "/mock-qr-gateway") {
					bankQrCallCount += 1;
					res.writeHead(200, { "content-type": "application/json" });
					res.end(
						JSON.stringify({
							qrcId: `QRC-B408-${bankQrCallCount}`,
							payload: `https://qr.nspk.ru/AS1000B408${bankQrCallCount}`,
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
				name: "Клиника СБП 408",
				clinicMode: "small_clinic",
				workspaceFeatureFlags: { taxationSystem: "usn_income" },
			});
			await ensureOrganizationCashBoxes(tx, ORG_A);
			await tx.insert(users).values({
				id: OWNER_A,
				organizationId: ORG_A,
				fullName: "Петрова Анна Игоревна",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values([
				{ id: PAT_A1, organizationId: ORG_A, fullName: "Пациент Первый 408", phone: "+79004080001" },
				{ id: PAT_A2, organizationId: ORG_A, fullName: "Пациент Второй 408", phone: "+79004080002" },
			]);
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey: "acquiring.sbp.qrc_endpoint",
				providerGroup: "acquiring",
				plaintextValue: `${bankBaseUrl}/mock-qr-gateway`,
				changeSource: "api",
				tx,
			});
		});

		await withFixtureTenant(ORG_CLOSED, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_CLOSED,
				name: "Клиника Закрытый Период 408",
				clinicMode: "small_clinic",
				workspaceFeatureFlags: { taxationSystem: "usn_income" },
			});
			await ensureOrganizationCashBoxes(tx, ORG_CLOSED);
			await tx.insert(users).values({
				id: OWNER_CLOSED,
				organizationId: ORG_CLOSED,
				fullName: "Соколов Игорь Павлович",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_CLOSED,
				organizationId: ORG_CLOSED,
				fullName: "Пациент Периода 408",
			});
			const now = new Date();
			const year = now.getUTCFullYear();
			const month = String(now.getUTCMonth() + 1).padStart(2, "0");
			const lastDay = String(new Date(Date.UTC(year, now.getUTCMonth() + 1, 0)).getUTCDate()).padStart(2, "0");
			await tx.insert(accountingPeriods).values({
				organizationId: ORG_CLOSED,
				periodMonth: `${year}-${month}`,
				startDate: `${year}-${month}-01`,
				endDate: `${year}-${month}-${lastDay}`,
				status: "closed",
				closedBy: OWNER_CLOSED,
				closedAt: now,
			});
		});

		const secret = authTokenSecret();
		const sessionA = await withFixtureTenant(ORG_A, (tx) =>
			issueStaffSession({
				organizationId: ORG_A,
				user: { id: OWNER_A, fullName: "Петрова Анна Игоревна", role: "owner" },
				tx,
			}),
		);
		const sessionClosed = await withFixtureTenant(ORG_CLOSED, (tx) =>
			issueStaffSession({
				organizationId: ORG_CLOSED,
				user: { id: OWNER_CLOSED, fullName: "Соколов Игорь Павлович", role: "owner" },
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
		app.post("/api/sbp/generate-qr", (req, reply) => handleGenerateQr(req, reply));
		app.post<{ Params: { id: string } }>("/api/sbp/qr/:id/refund", (req, reply) => handleRefundSbpQr(req, reply));
		await app.ready();
	});

	after(async () => {
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
		await app?.close();
		await new Promise<void>((resolve) => bankServer?.close(() => resolve()));
		await purgeFixtureOrganizations([ORG_A, ORG_CLOSED]);
	});

	it("1. TochkaSbpAdapter Start Refund sends rubles (not 100x kopecks), real fields, maps statuses, and forbids phantom defaults", async () => {
		const tochka = new TochkaSbpAdapter({
			provider: "tochka",
			baseUrl: bankBaseUrl,
			bearerToken: "tok-synthetic",
			merchantId: "MF0001234567",
			accountId: "40702810000000001234",
			bankCode: "044525104",
			accountCode: "40702810000000001234/044525104",
		});

		// 150 RUB (15_000 kopecks) MUST be sent as 150, NEVER 15000!
		nextRefundHttpStatus = 200;
		nextRefundStatus = "Initiated";
		const res150 = await tochka.createRefund({
			organizationId: ORG_A,
			qrcId: "AS1000QRC",
			providerOrderId: "ORD-150",
			originalTrxId: "A22031016256670100000533E625FCB3",
			refundAmountKopecks: 15_000,
			reason: "Частичный возврат",
			idempotencyKey: generateUuidV7(),
		});
		const data150 = readJsonRecord(lastRefundRequestBody.Data);
		assert.equal(data150.amount, 150, "150 RUB must NOT be sent as 15000 kopecks");
		assert.equal(data150.bankCode, "044525104");
		assert.equal(data150.accountCode, "40702810000000001234/044525104");
		assert.equal(data150.qrcId, "AS1000QRC");
		assert.equal(data150.refTransactionId, "A22031016256670100000533E625FCB3");
		assert.equal("originalTrxId" in data150, false);
		assert.equal("currency" in data150, false);
		assert.equal(res150.status, "accepted");

		// Exact decimal check: 150.55 RUB & 19.99 RUB
		nextRefundStatus = "Accepted";
		const resDec = await tochka.createRefund({
			organizationId: ORG_A,
			qrcId: "AS1000QRC",
			providerOrderId: "ORD-DEC",
			originalTrxId: "TRX-DEC",
			refundAmountKopecks: 15_055,
			idempotencyKey: generateUuidV7(),
		});
		assert.equal(readJsonRecord(lastRefundRequestBody.Data).amount, 150.55);
		assert.equal(resDec.status, "completed");

		nextRefundStatus = "Rejected";
		const resRej = await tochka.createRefund({
			organizationId: ORG_A,
			qrcId: "AS1000QRC",
			providerOrderId: "ORD-REJ",
			originalTrxId: "TRX-REJ",
			refundAmountKopecks: 1_999,
			idempotencyKey: generateUuidV7(),
		});
		assert.equal(readJsonRecord(lastRefundRequestBody.Data).amount, 19.99);
		assert.equal(resRej.status, "rejected");

		// Fail-closed: missing credentials throw SbpNotConfiguredError (zero phantom defaults!)
		const missingBankCodeTochka = new TochkaSbpAdapter({
			provider: "tochka",
			baseUrl: bankBaseUrl,
			accountCode: "40702810000000001234/044525104",
		});
		await assert.rejects(
			() =>
				missingBankCodeTochka.createRefund({
					organizationId: ORG_A,
					qrcId: "Q1",
					providerOrderId: "O1",
					originalTrxId: "T1",
					refundAmountKopecks: 1000,
					idempotencyKey: generateUuidV7(),
				}),
			SbpNotConfiguredError,
		);
		const missingAccountCodeTochka = new TochkaSbpAdapter({
			provider: "tochka",
			baseUrl: bankBaseUrl,
			bankCode: "044525104",
		});
		await assert.rejects(
			() =>
				missingAccountCodeTochka.createRefund({
					organizationId: ORG_A,
					qrcId: "Q1",
					providerOrderId: "O1",
					originalTrxId: "T1",
					refundAmountKopecks: 1000,
					idempotencyKey: generateUuidV7(),
				}),
			SbpNotConfiguredError,
		);
		const unconfiguredTochka = new TochkaSbpAdapter({ provider: "tochka", baseUrl: bankBaseUrl });
		await assert.rejects(
			() =>
				unconfiguredTochka.createRefund({
					organizationId: ORG_A,
					qrcId: "Q1",
					providerOrderId: "O1",
					originalTrxId: "T1",
					refundAmountKopecks: 1000,
					idempotencyKey: generateUuidV7(),
				}),
			SbpNotConfiguredError,
		);
		await assert.rejects(
			() =>
				unconfiguredTochka.createDynamicQr({
					organizationId: ORG_A,
					orderId: "O1",
					amountKopecks: 1000,
					purpose: "Тест",
					idempotencyKey: generateUuidV7(),
				}),
			SbpNotConfiguredError,
		);
		const unconfiguredSber = new SberSbpAdapter({ provider: "sber", baseUrl: bankBaseUrl });
		await assert.rejects(
			() =>
				unconfiguredSber.createDynamicQr({
					organizationId: ORG_A,
					orderId: "O1",
					amountKopecks: 1000,
					purpose: "Тест",
					idempotencyKey: generateUuidV7(),
				}),
			SbpNotConfiguredError,
		);
		const unconfiguredTbank = new TBankSbpAdapter({ provider: "tbank", baseUrl: bankBaseUrl });
		await assert.rejects(
			() =>
				unconfiguredTbank.createRefund({
					organizationId: ORG_A,
					qrcId: "Q1",
					providerOrderId: "O1",
					originalTrxId: "T1",
					refundAmountKopecks: 1000,
					idempotencyKey: generateUuidV7(),
				}),
			SbpNotConfiguredError,
		);

		// pollStatus throws on non-2xx HTTP status
		nextPollStatus = 502;
		await assert.rejects(
			() =>
				tochka.pollStatus({
					organizationId: ORG_A,
					qrcId: "Q1",
					providerOrderId: "O1",
				}),
			/HTTP 502/,
		);
		nextPollStatus = 200;
	});

	it("2. sbpRefundRouteHandler Saga: rejected bank refund writes nothing, 150 RUB uses rubles, status=refunded, queue.paymentId=refundRow.id, legacy [ref:] over-refund guard, idempotency replay, tax/audit/attribution hooks, and 501 in prod without config", async () => {
		const opId = `SBP-B408-SAGA-${NS.slice(-6)}`;
		const payId = fixtureUuid(NS, 40);
		const invId = fixtureUuid(NS, 41);
		const subId = fixtureUuid(NS, 42);
		const legacyRefundId = fixtureUuid(NS, 43);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invId,
				organizationId: ORG_A,
				patientId: PAT_A1,
				status: "paid",
				totalPriceKopecks: 50_000n,
			});
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_A,
				patientId: PAT_A1,
				invoiceId: invId,
				orderId: opId,
				amountKopecks: 50_000n,
				status: "success",
			});
			await tx.insert(payments).values({
				id: payId,
				organizationId: ORG_A,
				patientId: PAT_A1,
				invoiceId: invId,
				clientMutationId: `sbp:${opId}`,
				method: "online",
				status: "paid",
				amountKopecks: 50_000n,
				paidAt: new Date(),
			});
			// Legacy note-only refund of 100 RUB (10_000 kop) without parentPaymentId!
			await tx.insert(payments).values({
				id: legacyRefundId,
				organizationId: ORG_A,
				patientId: PAT_A1,
				invoiceId: invId,
				parentPaymentId: null,
				method: "online",
				status: "refunded",
				amountKopecks: -10_000n,
				note: `Старый частичный возврат [ref:${payId}]`,
				paidAt: new Date(),
			});
			await tx.insert(revenueAttributionEvents).values({
				organizationId: ORG_A,
				patientId: PAT_A1,
				paymentId: payId,
				sourceChannel: "ads_utm",
				attributionKind: "marketing_utm",
				grossAmountKopecks: 50_000n,
				refundedKopecks: 0n,
				attributedAt: new Date(),
			});
			await tx.insert(taxDeductionSubmissions).values({
				id: subId,
				organizationId: ORG_A,
				patientId: PAT_A1,
				taxYear: new Date().getUTCFullYear(),
				certificateNumber: "B408-001",
				correctionNumber: 0,
				payerFullName: "Пациент Первый 408",
				patientKinshipCode: "1",
				code1Kopecks: 50_000n,
				code2Kopecks: 0n,
				xmlEncoding: "UTF-8",
				xmlFileName: "b408.xml",
				xmlSha256: "a".repeat(64),
				submissionChannel: "paper_and_xml_zip",
				submissionStatus: "validated",
			});
			await tx.insert(taxSubmissionPaymentLinks).values({
				organizationId: ORG_A,
				submissionId: subId,
				paymentId: payId,
				taxYear: new Date().getUTCFullYear(),
				financingKind: "direct_cash_card_sbp",
				allocatedCode1Kopecks: 50_000n,
				allocatedCode2Kopecks: 0n,
				isActive: true,
			});
		});

		const baseBankArgs = {
			provider: "tochka" as const,
			baseUrl: bankBaseUrl,
			bankCode: "044525104",
			accountCode: "40702810000000001234/044525104",
			originalTrxId: "TRX-B408-1",
		};

		// A. Over-refund factoring legacy [ref:<id>] (100 + 450 = 550 > 500) -> 409 WITHOUT calling bank!
		const callsBeforeOver = bankRefundCallCount;
		const overRes = await app.inject({
			method: "POST",
			url: `/api/sbp/qr/${opId}/refund`,
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: { ...baseBankArgs, refundAmountKopecks: 45_000 },
		});
		assert.equal(overRes.statusCode, 409, overRes.body);
		assert.equal(overRes.json().error, "RefundExceedsPayment");
		assert.equal(bankRefundCallCount, callsBeforeOver, "Must NOT call bank on over-refund");

		// B. Bank returns Rejected -> 422, zero payment/receipt mutation, claim released!
		nextRefundStatus = "Rejected";
		const rejRes = await app.inject({
			method: "POST",
			url: `/api/sbp/qr/${opId}/refund`,
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: { ...baseBankArgs, refundAmountKopecks: 15_000, reason: "Тест отказа" },
		});
		assert.equal(rejRes.statusCode, 422, rejRes.body);
		assert.equal(rejRes.json().error, "RefundRejectedByBank");
		await withFixtureTenant(ORG_A, async (tx) => {
			const [orig] = await tx.select().from(payments).where(eq(payments.id, payId));
			assert.equal(orig?.status, "paid", "Rejected refund must leave original payment paid");
			const negRows = await tx.select().from(payments).where(eq(payments.parentPaymentId, payId));
			assert.equal(negRows.length, 0, "Rejected refund must not insert negative row");
			const qRows = await tx.select().from(fiscalReceiptQueue).where(eq(fiscalReceiptQueue.organizationId, ORG_A));
			assert.equal(qRows.length, 0, "Rejected refund must not enqueue return receipt");
		});

		// C. Accepted partial 150 RUB (15_000 kop) -> bank gets 150 (not 15000), replay never hits bank twice!
		nextRefundStatus = "Accepted";
		const idempKey = generateUuidV7();
		const callsBeforeOk = bankRefundCallCount;
		const okRes = await app.inject({
			method: "POST",
			url: `/api/sbp/qr/${opId}/refund`,
			headers: { ...headersA, "idempotency-key": idempKey },
			payload: { ...baseBankArgs, refundAmountKopecks: 15_000, reason: "Возврат 150 руб." },
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		assert.equal(bankRefundCallCount, callsBeforeOk + 1);
		assert.equal(readJsonRecord(lastRefundRequestBody.Data).amount, 150);

		const replayRes = await app.inject({
			method: "POST",
			url: `/api/sbp/qr/${opId}/refund`,
			headers: { ...headersA, "idempotency-key": idempKey },
			payload: { ...baseBankArgs, refundAmountKopecks: 15_000, reason: "Возврат 150 руб." },
		});
		assert.equal(replayRes.statusCode, 200, replayRes.body);
		assert.equal(bankRefundCallCount, callsBeforeOk + 1, "Idempotent replay must NOT call bank twice");

		await withFixtureTenant(ORG_A, async (tx) => {
			const [refundRow] = await tx.select().from(payments).where(eq(payments.parentPaymentId, payId));
			assert.ok(refundRow);
			assert.equal(refundRow.status, "refunded");
			assert.equal(refundRow.amountKopecks, -15_000n);
			assert.equal(
				Reflect.get(refundRow.fiscalReceipt ?? {}, "operationType"),
				"income_return",
			);

			const [qRow] = await tx
				.select()
				.from(fiscalReceiptQueue)
				.where(and(eq(fiscalReceiptQueue.organizationId, ORG_A), eq(fiscalReceiptQueue.paymentId, refundRow.id)));
			assert.ok(qRow, "Queue row paymentId must reference refundRow.id (not original paymentId)");
			assert.ok(qRow.clientMutationId, "Queue row clientMutationId must be populated");

			const [attr] = await tx
				.select()
				.from(revenueAttributionEvents)
				.where(and(eq(revenueAttributionEvents.organizationId, ORG_A), eq(revenueAttributionEvents.paymentId, payId)));
			assert.equal(attr?.refundedKopecks, 15_000n);

			const corrections = await tx
				.select()
				.from(taxDeductionSubmissions)
				.where(and(eq(taxDeductionSubmissions.organizationId, ORG_A), eq(taxDeductionSubmissions.supersedesSubmissionId, subId)));
			assert.equal(corrections.length, 1, "Refund must trigger tax deduction correction");
			assert.equal(corrections[0]?.code1Kopecks, 35_000n);

			const auditRows = await tx
				.select()
				.from(auditEvents)
				.where(and(eq(auditEvents.organizationId, ORG_A), eq(auditEvents.entityId, refundRow.id)));
			assert.equal(auditRows.length, 1);
			const metaRows = await tx
				.select()
				.from(clinicalAuditLogs)
				.where(and(eq(clinicalAuditLogs.organizationId, ORG_A), eq(clinicalAuditLogs.entityId, refundRow.id)));
			assert.equal(metaRows.length, 1);
		});

		// D. Final 250 RUB completes 500 RUB -> sberbankTransactions.status === "refunded" (lowercase!)
		const fullRes = await app.inject({
			method: "POST",
			url: `/api/sbp/qr/${opId}/refund`,
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: { ...baseBankArgs, refundAmountKopecks: 25_000 },
		});
		assert.equal(fullRes.statusCode, 200, fullRes.body);
		await withFixtureTenant(ORG_A, async (tx) => {
			const [sberRow] = await tx
				.select()
				.from(sberbankTransactions)
				.where(and(eq(sberbankTransactions.organizationId, ORG_A), eq(sberbankTransactions.orderId, opId)));
			assert.equal(sberRow?.status, "refunded");
		});

		// E. Missing provider/baseUrl in production -> 501 SbpNotConfiguredError; manual mode requires document number!
		const opProd = `SBP-B408-PROD-${NS.slice(-6)}`;
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(payments).values({
				organizationId: ORG_A,
				patientId: PAT_A1,
				clientMutationId: `sbp:${opProd}`,
				method: "online",
				status: "paid",
				amountKopecks: 12_000n,
				paidAt: new Date(),
			});
		});

		const prevEnv = process.env.NODE_ENV;
		try {
			process.env.NODE_ENV = "production";
			const noCfgRes = await app.inject({
				method: "POST",
				url: `/api/sbp/qr/${opProd}/refund`,
				headers: { ...headersA, "idempotency-key": generateUuidV7() },
				payload: { refundAmountKopecks: 12_000 },
			});
			assert.equal(noCfgRes.statusCode, 501, noCfgRes.body);
			assert.equal(noCfgRes.json().error, "SbpNotConfiguredError");

			const badManualRes = await app.inject({
				method: "POST",
				url: `/api/sbp/qr/${opProd}/refund`,
				headers: { ...headersA, "idempotency-key": generateUuidV7() },
				payload: { refundAmountKopecks: 12_000, manualConfirmation: true },
			});
			assert.equal(badManualRes.statusCode, 400, badManualRes.body);
			assert.equal(badManualRes.json().error, "ManualBankDocumentRequired");

			const okManualRes = await app.inject({
				method: "POST",
				url: `/api/sbp/qr/${opProd}/refund`,
				headers: { ...headersA, "idempotency-key": generateUuidV7() },
				payload: {
					refundAmountKopecks: 12_000,
					manualConfirmation: true,
					manualBankDocumentNumber: "ПП-2026-8841",
				},
			});
			assert.equal(okManualRes.statusCode, 200, okManualRes.body);
			assert.equal(okManualRes.json().manualBankDocumentNumber, "ПП-2026-8841");
		} finally {
			if (prevEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prevEnv;
		}

		// F. acquirer_cloud_kkt skips local fiscalReceiptQueue insert
		const opCloud = `SBP-B408-CLOUD-${NS.slice(-6)}`;
		const payCloudId = fixtureUuid(NS, 44);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(payments).values({
				id: payCloudId,
				organizationId: ORG_A,
				patientId: PAT_A1,
				clientMutationId: `sbp:${opCloud}`,
				method: "online",
				status: "paid",
				amountKopecks: 9_000n,
				paidAt: new Date(),
			});
			await tx.insert(paymentExecutionSagas).values({
				organizationId: ORG_A,
				patientId: PAT_A1,
				clientMutationId: `saga-${opCloud}`,
				operationKind: "sale",
				paymentChannel: "sbp_qr",
				amountKopecks: 9_000n,
				state: "COMPLETED",
				paymentId: payCloudId,
				lastError: "fiscalizationOwner:acquirer_cloud_kkt",
			});
		});
		const cloudRes = await app.inject({
			method: "POST",
			url: `/api/sbp/qr/${opCloud}/refund`,
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: { ...baseBankArgs, refundAmountKopecks: 9_000 },
		});
		assert.equal(cloudRes.statusCode, 200, cloudRes.body);
		await withFixtureTenant(ORG_A, async (tx) => {
			const [cloudRefRow] = await tx.select().from(payments).where(eq(payments.parentPaymentId, payCloudId));
			assert.ok(cloudRefRow);
			const qCloud = await tx
				.select()
				.from(fiscalReceiptQueue)
				.where(and(eq(fiscalReceiptQueue.organizationId, ORG_A), eq(fiscalReceiptQueue.paymentId, cloudRefRow.id)));
			assert.equal(qCloud.length, 0, "acquirer_cloud_kkt must NOT enqueue duplicate local return receipt");
		});
	});

	it("3. SBP webhook keeps intermediate/unknown statuses pending so subsequent paid settles; closed period returns 409; refund syncs sberTx & omits fake cashier", async () => {
		const opId = `SBP-B408-WH-${NS.slice(-6)}`;
		const sberTxId = fixtureUuid(NS, 50);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				id: sberTxId,
				organizationId: ORG_A,
				patientId: PAT_A1,
				orderId: opId,
				amountKopecks: 22_000n,
				status: "pending",
			});
		});

		const baseCtx = {
			source: "sberbankTransactions" as const,
			organizationId: ORG_A,
			patientId: PAT_A1,
			visitId: null,
			documentId: null,
			invoiceId: null,
			amountKopecks: 22_000,
		};

		for (const interim of ["processing", "pending", "created", "in_progress", "wait", "custom_bank_hold"]) {
			const res = await processSbpWebhookTransaction({
				orgId: ORG_A,
				operationId: opId,
				targetContext: baseCtx,
				payload: { status: interim, amountKopecks: 22_000 },
			});
			assert.equal(res.statusCode, 200);
			assert.equal(res.body.status, "PENDING", `Status '${interim}' must NOT become FAILED`);
			assert.equal(res.body.processed, false);
		}

		// Subsequent real "paid" MUST settle cleanly!
		const paidRes = await processSbpWebhookTransaction({
			orgId: ORG_A,
			operationId: opId,
			targetContext: baseCtx,
			payload: { status: "paid", amountKopecks: 22_000 },
		});
		assert.equal(paidRes.statusCode, 200);
		assert.equal(paidRes.body.status, "PAID");
		assert.equal(paidRes.body.processed, true);

		// Verify tag1021 does NOT contain fake placeholder "Система быстрых платежей (СБП)"
		await withFixtureTenant(ORG_A, async (tx) => {
			const [pay] = await tx
				.select()
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_A), eq(payments.clientMutationId, `sbp:${opId}`)));
			assert.ok(pay);
			const [qIncome] = await tx
				.select()
				.from(fiscalReceiptQueue)
				.where(and(eq(fiscalReceiptQueue.organizationId, ORG_A), eq(fiscalReceiptQueue.paymentId, pay.id)));
			assert.ok(qIncome);
			const cashier = Reflect.get(readJsonRecord(qIncome.payloadJson), "tag1021_cashierName");
			assert.notEqual(cashier, "Система быстрых платежей (СБП)");
		});

		// Terminal failure must NOT downgrade already settled paid transaction
		const lateFail = await processSbpWebhookTransaction({
			orgId: ORG_A,
			operationId: opId,
			targetContext: baseCtx,
			payload: { status: "expired", amountKopecks: 22_000 },
		});
		assert.equal(lateFail.statusCode, 200);
		assert.equal(lateFail.body.status, "PAID");

		// Webhook refund syncs sberbankTransactions when payment was already refunded
		const opSync = `SBP-B408-SYNC-${NS.slice(-6)}`;
		await withFixtureTenant(ORG_A, async (tx) => {
			const [txRow] = await tx
				.insert(sberbankTransactions)
				.values({
					organizationId: ORG_A,
					patientId: PAT_A1,
					orderId: opSync,
					amountKopecks: 11_000n,
					status: "success",
				})
				.returning();
			const [payRow] = await tx
				.insert(payments)
				.values({
					organizationId: ORG_A,
					patientId: PAT_A1,
					clientMutationId: `sbp:${opSync}`,
					method: "online",
					status: "refunded",
					amountKopecks: 11_000n,
				})
				.returning();
			const syncRes = await handleSbpWebhookRefund({
				tx,
				orgId: ORG_A,
				lockedSberTx: txRow,
				lockedPayment: payRow,
			});
			assert.equal(syncRes.statusCode, 200);
			const [afterTx] = await tx.select().from(sberbankTransactions).where(eq(sberbankTransactions.id, txRow!.id));
			assert.equal(afterTx?.status, "refunded");
		});

		// Closed accounting period blocks webhook success (409) and refund (409)
		const opClosed = `SBP-B408-CLOSED-${NS.slice(-6)}`;
		await withFixtureTenant(ORG_CLOSED, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_CLOSED,
				patientId: PAT_CLOSED,
				orderId: opClosed,
				amountKopecks: 10_000n,
				status: "pending",
			});
		});
		const closedRes = await processSbpWebhookTransaction({
			orgId: ORG_CLOSED,
			operationId: opClosed,
			targetContext: {
				source: "sberbankTransactions",
				organizationId: ORG_CLOSED,
				patientId: PAT_CLOSED,
				visitId: null,
				documentId: null,
				invoiceId: null,
				amountKopecks: 10_000,
			},
			payload: { status: "paid", amountKopecks: 10_000 },
		});
		assert.equal(closedRes.statusCode, 409);
		assert.equal(closedRes.body.error, "AccountingPeriodClosed");

		// Closed accounting period also blocks manual SBP refund BEFORE calling bank!
		const callsClosed = bankRefundCallCount;
		await withFixtureTenant(ORG_CLOSED, async (tx) => {
			await tx.insert(payments).values({
				organizationId: ORG_CLOSED,
				patientId: PAT_CLOSED,
				clientMutationId: `sbp:${opClosed}`,
				method: "online",
				status: "paid",
				amountKopecks: 10_000n,
				paidAt: new Date(),
			});
		});
		const closedRefRes = await app.inject({
			method: "POST",
			url: `/api/sbp/qr/${opClosed}/refund`,
			headers: { ...headersClosed, "idempotency-key": generateUuidV7() },
			payload: {
				provider: "tochka",
				baseUrl: bankBaseUrl,
				bankCode: "044525104",
				accountCode: "40702810000000001234/044525104",
				refundAmountKopecks: 10_000,
			},
		});
		assert.equal(closedRefRes.statusCode, 409, closedRefRes.body);
		assert.equal(bankRefundCallCount, callsClosed);
	});

	it("4. POST /api/sbp/generate-qr validates patient/invoice ownership, blocks paid/voided invoices (409), checks idempotency BEFORE bank HTTP, and always saves sberbankTransactions", async () => {
		const invPaid = fixtureUuid(NS, 60);
		const invOpen = fixtureUuid(NS, 61);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values([
				{ id: invPaid, organizationId: ORG_A, patientId: PAT_A1, status: "paid", totalPriceKopecks: 20_000n },
				{ id: invOpen, organizationId: ORG_A, patientId: PAT_A1, status: "issued", totalPriceKopecks: 20_000n },
			]);
		});

		// Missing both invoiceId and patientId -> 400
		const orphanRes = await app.inject({
			method: "POST",
			url: "/api/sbp/generate-qr",
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: { operationId: `ORPHAN-${NS.slice(-6)}`, amountKopecks: 20_000 },
		});
		assert.equal(orphanRes.statusCode, 400);
		assert.equal(orphanRes.json().error, "MissingPatientOrInvoice");

		// Mismatched patientId vs invoice.patientId -> 409
		const mismatchRes = await app.inject({
			method: "POST",
			url: "/api/sbp/generate-qr",
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: { operationId: `MIS-${NS.slice(-6)}`, invoiceId: invOpen, patientId: PAT_A2, amountKopecks: 20_000 },
		});
		assert.equal(mismatchRes.statusCode, 409);
		assert.equal(mismatchRes.json().error, "PatientInvoiceMismatch");

		// Already paid invoice -> 409 InvoiceNotPayable
		const paidInvRes = await app.inject({
			method: "POST",
			url: "/api/sbp/generate-qr",
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: { operationId: `PAID-${NS.slice(-6)}`, invoiceId: invPaid, amountKopecks: 20_000 },
		});
		assert.equal(paidInvRes.statusCode, 409);
		assert.equal(paidInvRes.json().error, "InvoiceNotPayable");

		// Non-existent patientId -> 404 PatientNotFound
		const missingPatRes = await app.inject({
			method: "POST",
			url: "/api/sbp/generate-qr",
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: { operationId: `NOPAT-${NS.slice(-6)}`, patientId: crypto.randomUUID(), amountKopecks: 20_000 },
		});
		assert.equal(missingPatRes.statusCode, 404);
		assert.equal(missingPatRes.json().error, "PatientNotFound");

		// Valid request + idempotent replay calls bank EXACTLY ONCE and persists sberbankTransactions!
		const qrKey = generateUuidV7();
		const qrCallsBefore = bankQrCallCount;
		const okQr1 = await app.inject({
			method: "POST",
			url: "/api/sbp/generate-qr",
			headers: { ...headersA, "idempotency-key": qrKey },
			payload: { operationId: `VALID-QR-${NS.slice(-6)}`, invoiceId: invOpen, patientId: PAT_A1, amountKopecks: 20_000 },
		});
		assert.equal(okQr1.statusCode, 201, okQr1.body);
		assert.equal(bankQrCallCount, qrCallsBefore + 1);

		const okQr2 = await app.inject({
			method: "POST",
			url: "/api/sbp/generate-qr",
			headers: { ...headersA, "idempotency-key": qrKey },
			payload: { operationId: `VALID-QR-${NS.slice(-6)}`, invoiceId: invOpen, patientId: PAT_A1, amountKopecks: 20_000 },
		});
		assert.equal(okQr2.statusCode, 201, okQr2.body);
		assert.equal(bankQrCallCount, qrCallsBefore + 1, "Idempotent replay must NOT call bank QR endpoint twice");

		const mismatchKeyRes = await app.inject({
			method: "POST",
			url: "/api/sbp/generate-qr",
			headers: { ...headersA, "idempotency-key": qrKey },
			payload: { operationId: `VALID-QR-${NS.slice(-6)}`, invoiceId: invOpen, patientId: PAT_A1, amountKopecks: 25_000 },
		});
		assert.equal(mismatchKeyRes.statusCode, 409);
		assert.equal(mismatchKeyRes.json().error, "IdempotencyPayloadMismatch");

		await withFixtureTenant(ORG_A, async (tx) => {
			const [saved] = await tx
				.select()
				.from(sberbankTransactions)
				.where(and(eq(sberbankTransactions.organizationId, ORG_A), eq(sberbankTransactions.orderId, okQr1.json().operationId)));
			assert.ok(saved);
			assert.equal(saved.patientId, PAT_A1);
			assert.equal(saved.invoiceId, invOpen);
			assert.equal(saved.amountKopecks, 20_000n);
		});
	});

	it("5. reconcileInvoiceBalanceInDb releases DMS guarantee letter EXACTLY ONCE across repeated & concurrent reconciles and bigintToSafeKopecks throws RangeError", async () => {
		const letterId = fixtureUuid(NS, 70);
		const invId = fixtureUuid(NS, 71);
		const todayYmd = "2026-01-01";

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(dmsGuaranteeLetters).values({
				id: letterId,
				organizationId: ORG_A,
				patientId: PAT_A1,
				patientFullName: "Пациент Первый 408",
				policyNumber: "DMS-B408-IDEM",
				insurerKey: "sogaz",
				insurerName: "АО «СОГАЗ»",
				letterNumber: "ГП-B408-IDEM",
				issueDate: todayYmd,
				validFrom: todayYmd,
				validUntil: "2099-12-31",
				maxCoverageKopecks: 150_000n,
				// 100k used: 20k manual debit (no payment row!) + 80k from this invoice (40k later refunded)
				usedAmountKopecks: 100_000n,
				status: "active",
			});
			await tx.insert(patientInvoices).values({
				id: invId,
				organizationId: ORG_A,
				patientId: PAT_A1,
				status: "paid",
				totalPriceKopecks: 80_000n,
			});
			await tx.insert(payments).values([
				{
					organizationId: ORG_A,
					patientId: PAT_A1,
					invoiceId: invId,
					documentId: letterId,
					method: "insurance",
					status: "paid",
					amountKopecks: 80_000n,
					paidAt: new Date(),
				},
				{
					organizationId: ORG_A,
					patientId: PAT_A1,
					invoiceId: invId,
					documentId: letterId,
					method: "insurance",
					status: "refunded",
					amountKopecks: -40_000n,
					paidAt: new Date(),
				},
			]);
		});

		// Reconcile 3 times sequentially + 2 times concurrently!
		for (let i = 0; i < 3; i += 1) {
			await withFixtureTenant(ORG_A, (tx) => reconcileInvoiceBalanceInDb(tx, ORG_A, invId));
		}
		await Promise.all([
			withFixtureTenant(ORG_A, (tx) => reconcileInvoiceBalanceInDb(tx, ORG_A, invId)),
			withFixtureTenant(ORG_A, (tx) => reconcileInvoiceBalanceInDb(tx, ORG_A, invId)),
		]);

		await withFixtureTenant(ORG_A, async (tx) => {
			const [letter] = await tx
				.select()
				.from(dmsGuaranteeLetters)
				.where(and(eq(dmsGuaranteeLetters.organizationId, ORG_A), eq(dmsGuaranteeLetters.id, letterId)));
			// 100_000n - 40_000n = 60_000n EXACTLY (never 20_000n, never 0n, manual 20k preserved!)
			assert.equal(letter?.usedAmountKopecks, 60_000n);
		});

		// Growing partial in-place refund (40k -> 65k): delta 25k MUST release once, repeat releases 0!
		await withFixtureTenant(ORG_A, async (tx) => {
			const [negRow] = await tx
				.select({ id: payments.id })
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_A), eq(payments.invoiceId, invId), eq(payments.amountKopecks, -40_000n)));
			assert.ok(negRow);
			await tx
				.update(payments)
				.set({ amountKopecks: -65_000n })
				.where(and(eq(payments.organizationId, ORG_A), eq(payments.id, negRow.id)));
		});
		await withFixtureTenant(ORG_A, (tx) => reconcileInvoiceBalanceInDb(tx, ORG_A, invId));
		await withFixtureTenant(ORG_A, (tx) => reconcileInvoiceBalanceInDb(tx, ORG_A, invId));
		await withFixtureTenant(ORG_A, async (tx) => {
			const [letter] = await tx
				.select()
				.from(dmsGuaranteeLetters)
				.where(and(eq(dmsGuaranteeLetters.organizationId, ORG_A), eq(dmsGuaranteeLetters.id, letterId)));
			// 60_000n - (65_000n - 40_000n) = 35_000n EXACTLY
			assert.equal(letter?.usedAmountKopecks, 35_000n);
		});

		assert.throws(
			() => bigintToSafeKopecks(BigInt(Number.MAX_SAFE_INTEGER) + 1n, "overflowTest"),
			RangeError,
		);
	});
});
