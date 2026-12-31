/**
 * Batch431 — WebTruth SBP Sber QR v3 & T-Bank EACQ v2 Adapters, Unified qrcEndpoint JSON Parser,
 * and Safe Kopecks Parsing in sbpWebhookContext / sbpPaymentStatus (6G PG18).
 *
 * Official WebTruth Sources:
 * - T-Bank EACQ v2 (`https://developer.tbank.ru/` / `https://securepay.tinkoff.ru/v2/`):
 *   - `AUTHORIZED` = hold-only (two-stage `PayType = "T"`), requires `/v2/Confirm`; NOT settled/paid.
 *   - `CONFIRMED` = captured/paid.
 *   - HTTP 200 requires checking `Success === true` AND `ErrorCode === "0"` (or omitted in stubs).
 *   - Nested `Receipt` object is passed in `/v2/Init` and `/v2/Cancel` (mandatory for partial refunds
 *     with cloud KKT), and strictly excluded from SHA-256 `Token` signature.
 *   - SBP cancel failures may carry `QrCancelCode` and `QrCancelMessage`.
 * - Sber Plati QR v3 (`https://developers.sber.ru/`, base `https://mc.api.sberbank.ru/prod/qr/order/v3/*`):
 *   [ЗАКРЫТАЯ СПЕКА — https://developers.sber.ru/] Full required/optional matrix (`id_qr`, `sbp_member_id`,
 *   cancel error catalog) is gated behind SberBusiness ID portal login. Public excerpts confirm
 *   `/creation`, `/status`, `/cancel`, header `rquid`, `rq_uid`, `rq_tm`, `member_id`, `order_sum`,
 *   `order_form_url`, `order_state` (`CREATED`, `ON_PAYMENT`, `PAID`, `REVOKED`, `REVERSED`, `REFUNDED`,
 *   `DECLINED`), `order_operation_params` (`operation_type`: `PAY`/`REVERSE`/`REFUND`, `operation_sum`),
 *   and `cancel_operation_sum`.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { generateUuidV7, SbpNotConfiguredError } from "@dental/shared";
import { organizations, patients, payments, sberbankTransactions } from "../../db/schema.js";
import { getSbpPaymentStatus } from "../../routes/sbp/sbpPaymentStatus.js";
import {
	generateSbpDynamicQrAsyncService,
	parseSbpQrGatewayResponseText,
} from "../../routes/sbp/sbpQrService.js";
import { locateSbpWebhookContext } from "../../routes/sbp/sbpWebhookContext.js";
import {
	computeTbankEacqToken,
	parseSbpGatewayJsonText,
	SberSbpAdapter,
	TBankSbpAdapter,
} from "../../services/sbp/sbpBankAdapters.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = `batch431SbpAdaptersCtx_${crypto.randomBytes(4).toString("hex")}`;
const ORG_A = fixtureUuid(NS, 1);
const PAT_A = fixtureUuid(NS, 10);
const OVERFLOW_KOP = BigInt(Number.MAX_SAFE_INTEGER) + 2n;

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

describe("Batch431 — Sber v3, T-Bank EACQ v2, qrcEndpoint Parser & Safe sbpWebhookContext (6G)", { concurrency: 1 }, () => {
	let server: http.Server;
	let baseUrl = "";
	const requests: Array<{ method: string; url: string; headers: http.IncomingHttpHeaders; body: Record<string, unknown> }> = [];
	let routeHandler: (url: string, body: Record<string, unknown>, headers: http.IncomingHttpHeaders) => { status: number; body: string } =
		() => ({ status: 404, body: "{}" });

	before(async () => {
		server = http.createServer((req, res) => {
			const chunks: Buffer[] = [];
			req.on("data", (c: Buffer) => chunks.push(c));
			req.on("end", () => {
				const rawText = Buffer.concat(chunks).toString("utf8");
				const parsed = rawText.trim() ? readJsonRecord(JSON.parse(rawText)) : {};
				const reqUrl = req.url || "/";
				requests.push({
					method: req.method || "GET",
					url: reqUrl,
					headers: req.headers,
					body: parsed,
				});
				const reply = routeHandler(reqUrl, parsed, req.headers);
				res.writeHead(reply.status, { "content-type": "application/json" });
				res.end(reply.body);
			});
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const addr = server.address();
		assert.ok(addr && typeof addr === "object");
		baseUrl = `http://127.0.0.1:${addr.port}`;

		await purgeFixtureOrganizations([ORG_A]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника СБП 431",
				clinicMode: "small_clinic",
			});
			await tx.insert(patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Тестовый Пациент 431",
			});
		});
	});

	after(async () => {
		await new Promise<void>((resolve) => server?.close(() => resolve()));
		await purgeFixtureOrganizations([ORG_A]);
	});

	it("1. TBankSbpAdapter treats AUTHORIZED as pending, checks Success/ErrorCode, excludes Receipt from Token, and surfaces QrCancelMessage", async () => {
		const terminalKey = "1611740000000DEMO";
		const password = "SynthTbankPassword431";
		const adapter = new TBankSbpAdapter({
			provider: "tbank",
			baseUrl,
			terminalKey,
			secretPassword: password,
			timeoutMs: 3000,
		});

		const sampleReceipt = {
			Email: "patient@example.com",
			Taxation: "usn_income",
			Items: [
				{
					Name: "Лечение кариеса",
					Price: 250_000,
					Quantity: 1,
					Amount: 250_000,
					Tax: "none",
				},
			],
		};

		// A. AUTHORIZED must map to pending (hold-only, NOT paid)
		routeHandler = (url) => {
			if (url === "/v2/GetState") {
				return {
					status: 200,
					body: JSON.stringify({
						Success: true,
						ErrorCode: "0",
						Status: "AUTHORIZED",
						PaymentId: "TB-431-HOLD",
						Amount: 250_000,
					}),
				};
			}
			return { status: 404, body: "{}" };
		};
		const holdRes = await adapter.pollStatus({
			organizationId: ORG_A,
			qrcId: "qr-hold",
			providerOrderId: "TB-431-HOLD",
		});
		assert.equal(holdRes.status, "pending", "AUTHORIZED must NOT be treated as paid");
		assert.equal(holdRes.paidAt, undefined);

		// B. Success=true with ErrorCode="305" and omitted Success MUST fail closed
		routeHandler = () => ({
			status: 200,
			body: JSON.stringify({ Success: true, ErrorCode: "305", Status: "CONFIRMED", Amount: 250_000 }),
		});
		await assert.rejects(
			() => adapter.pollStatus({ organizationId: ORG_A, qrcId: "q", providerOrderId: "o" }),
			/T-Bank GetState failed/,
		);
		routeHandler = () => ({
			status: 200,
			body: JSON.stringify({ Status: "CONFIRMED", Amount: 250_000 }),
		});
		await assert.rejects(
			() => adapter.pollStatus({ organizationId: ORG_A, qrcId: "q", providerOrderId: "o" }),
			/T-Bank GetState failed/,
		);

		// C. Init with missing PaymentId rejects
		routeHandler = () => ({
			status: 200,
			body: JSON.stringify({ Success: true, ErrorCode: "0" }),
		});
		await assert.rejects(
			() =>
				adapter.createDynamicQr({
					organizationId: ORG_A,
					orderId: "ORD-NO-PID",
					amountKopecks: 250_000,
					purpose: "Оплата",
					idempotencyKey: generateUuidV7(),
				}),
			/PaymentId/,
		);

		// D. Init & Cancel forward Receipt in body while excluding Receipt from SHA-256 Token
		requests.length = 0;
		routeHandler = (url) => {
			if (url === "/v2/Init") {
				return {
					status: 200,
					body: JSON.stringify({ Success: true, ErrorCode: "0", PaymentId: "TB-431-PAY" }),
				};
			}
			if (url === "/v2/GetQr") {
				return {
					status: 200,
					body: JSON.stringify({
						Success: true,
						ErrorCode: "0",
						Data: "https://qr.nspk.ru/AS1000TB431",
						RequestKey: "RK-431",
					}),
				};
			}
			if (url === "/v2/Cancel") {
				return {
					status: 200,
					body: JSON.stringify({
						Success: false,
						ErrorCode: "299",
						QrCancelCode: "I05043",
						QrCancelMessage: "У клиента нет счёта в банке",
					}),
				};
			}
			return { status: 404, body: "{}" };
		};
		const issued = await adapter.createDynamicQr({
			organizationId: ORG_A,
			orderId: "ORD-431",
			amountKopecks: 250_000,
			purpose: "Лечение кариеса",
			idempotencyKey: generateUuidV7(),
			receipt: sampleReceipt,
		});
		assert.equal(issued.providerOrderId, "TB-431-PAY");
		const initReq = requests.find((r) => r.url === "/v2/Init");
		assert.ok(initReq);
		assert.deepEqual(initReq.body.Receipt, sampleReceipt);
		const expectedInitToken = computeTbankEacqToken(
			{
				TerminalKey: terminalKey,
				Amount: 250_000,
				OrderId: "ORD-431",
				Description: "Лечение кариеса",
			},
			password,
		);
		assert.equal(initReq.body.Token, expectedInitToken, "Receipt must be excluded from Init Token");

		const cancelRes = await adapter.createRefund({
			organizationId: ORG_A,
			qrcId: "RK-431",
			providerOrderId: "TB-431-PAY",
			originalTrxId: "TB-431-PAY",
			refundAmountKopecks: 100_000,
			idempotencyKey: generateUuidV7(),
			receipt: sampleReceipt,
		});
		const cancelReq = requests.find((r) => r.url === "/v2/Cancel");
		assert.ok(cancelReq);
		assert.deepEqual(cancelReq.body.Receipt, sampleReceipt);
		const expectedCancelToken = computeTbankEacqToken(
			{
				TerminalKey: terminalKey,
				PaymentId: "TB-431-PAY",
				Amount: 100_000,
			},
			password,
		);
		assert.equal(cancelReq.body.Token, expectedCancelToken, "Receipt must be excluded from Cancel Token");
		assert.equal(cancelRes.status, "rejected");
		assert.equal(cancelRes.message, "У клиента нет счёта в банке");
	});

	it("2. SberSbpAdapter uses v3 endpoints (/prod/qr/order/v3/*), rquid header, order_operation_params, DECLINED/REVOKED, and fails closed", async () => {
		const adapter = new SberSbpAdapter({
			provider: "sber",
			baseUrl,
			bearerToken: "sber-oauth-synth",
			merchantId: "MID-431",
			idQr: "QR-TERM-01",
			timeoutMs: 3000,
		});

		requests.length = 0;
		routeHandler = (url) => {
			if (url === "/prod/qr/order/v3/creation") {
				return {
					status: 200,
					body: JSON.stringify({
						status: { error_code: "000000", error_description: "Success" },
						rq_uid: "e1a0bd56da294ddba5ea5760625dc23b",
						rq_tm: "2026-12-31T12:00:00Z",
						order_id: "acce59772765431f8be55849588946e2",
						order_number: "ORD-SBER-431",
						order_state: "CREATED",
						order_form_url: "https://qr.nspk.ru/AS1000SBER431",
					}),
				};
			}
			if (url === "/prod/qr/order/v3/status") {
				return {
					status: 200,
					body: JSON.stringify({
						error_code: "000000",
						order_state: "PAID",
						order_operation_params: [
							{
								operation_type: "PAY",
								operation_sum: 180_000,
								operation_id: "OP-PAY-431",
								auth_code: "123456",
							},
						],
					}),
				};
			}
			if (url === "/prod/qr/order/v3/cancel") {
				return {
					status: 200,
					body: JSON.stringify({
						status: { error_code: "000000" },
						operation_id: "OP-REF-431",
					}),
				};
			}
			return { status: 404, body: "{}" };
		};

		const createKey = generateUuidV7();
		const issued = await adapter.createDynamicQr({
			organizationId: ORG_A,
			orderId: "ORD-SBER-431",
			amountKopecks: 180_000,
			purpose: "Консультация",
			idempotencyKey: createKey,
		});
		assert.equal(issued.providerOrderId, "acce59772765431f8be55849588946e2");
		assert.equal(issued.qrPayload, "https://qr.nspk.ru/AS1000SBER431");
		const createReq = requests.find((r) => r.url === "/prod/qr/order/v3/creation");
		assert.ok(createReq);
		assert.equal(createReq.headers.rquid, createKey);
		assert.equal(createReq.body.member_id, "MID-431");
		assert.equal(createReq.body.id_qr, "QR-TERM-01");
		assert.equal(typeof createReq.body.rq_tm, "string");
		assert.equal(createReq.body.order_sum, 180_000);

		const paidStatus = await adapter.pollStatus({
			organizationId: ORG_A,
			qrcId: issued.qrcId,
			providerOrderId: issued.providerOrderId,
		});
		assert.equal(paidStatus.status, "paid");
		assert.equal(paidStatus.amountKopecks, 180_000);
		assert.equal(paidStatus.providerTrxId, "OP-PAY-431");

		const refundKey = generateUuidV7();
		const refundRes = await adapter.createRefund({
			organizationId: ORG_A,
			qrcId: issued.qrcId,
			providerOrderId: issued.providerOrderId,
			originalTrxId: "OP-PAY-431",
			refundAmountKopecks: 90_000,
			idempotencyKey: refundKey,
		});
		assert.equal(refundRes.status, "completed");
		assert.equal(refundRes.refundId, "OP-REF-431");
		const cancelReq = requests.find((r) => r.url === "/prod/qr/order/v3/cancel");
		assert.ok(cancelReq);
		assert.equal(cancelReq.body.operation_type, "REFUND");
		assert.equal(cancelReq.body.cancel_operation_sum, 90_000);
		assert.equal(cancelReq.body.member_id, "MID-431");

		// DECLINED -> failed, REVOKED -> cancelled, nested error_code != "000000" -> throw, HTTP 500 -> throw
		routeHandler = () => ({ status: 200, body: JSON.stringify({ order_state: "DECLINED" }) });
		assert.equal(
			(await adapter.pollStatus({ organizationId: ORG_A, qrcId: "q", providerOrderId: "o" })).status,
			"failed",
		);
		routeHandler = () => ({ status: 200, body: JSON.stringify({ order_state: "REVOKED" }) });
		assert.equal(
			(await adapter.pollStatus({ organizationId: ORG_A, qrcId: "q", providerOrderId: "o" })).status,
			"cancelled",
		);
		routeHandler = () => ({ status: 200, body: JSON.stringify({ order_state: "PAID" }) });
		await assert.rejects(
			() => adapter.pollStatus({ organizationId: ORG_A, qrcId: "q", providerOrderId: "o" }),
			/missing or non-positive amount/,
		);
		routeHandler = () => ({
			status: 200,
			body: JSON.stringify({ status: { error_code: "999999" }, order_state: "PAID", order_sum: 1000 }),
		});
		await assert.rejects(
			() => adapter.pollStatus({ organizationId: ORG_A, qrcId: "q", providerOrderId: "o" }),
			/Sber SBP QR v3 status error/,
		);
		routeHandler = () => ({ status: 500, body: "{}" });
		await assert.rejects(
			() => adapter.pollStatus({ organizationId: ORG_A, qrcId: "q", providerOrderId: "o" }),
			/HTTP 500/,
		);

		// Missing merchantId in createRefund throws SbpNotConfiguredError
		const unconfigured = new SberSbpAdapter({ provider: "sber", baseUrl });
		await assert.rejects(
			() =>
				unconfigured.createRefund({
					organizationId: ORG_A,
					qrcId: "q",
					providerOrderId: "o",
					originalTrxId: "t",
					refundAmountKopecks: 1000,
					idempotencyKey: generateUuidV7(),
				}),
			SbpNotConfiguredError,
		);
	});

	it("3. parseSbpGatewayJsonText & parseSbpQrGatewayResponseText handle envelopes and reject javascript: URLs / malformed JSON", async () => {
		assert.equal(parseSbpGatewayJsonText("{bad", "test", 200).ok, false);
		assert.equal(parseSbpGatewayJsonText("[1,2,3]", "test", 200).ok, false);

		const tochka = parseSbpQrGatewayResponseText(
			JSON.stringify({ Data: { qrcId: "TOCHKA-1", payload: "https://qr.nspk.ru/AS1000TOCHKA" } }),
			200,
			"fallback",
		);
		assert.deepEqual(tochka, { qrcId: "TOCHKA-1", payloadUrl: "https://qr.nspk.ru/AS1000TOCHKA" });

		const sber = parseSbpQrGatewayResponseText(
			JSON.stringify({ order_id: "SBER-1", order_form_url: "https://qr.nspk.ru/AS1000SBER" }),
			200,
			"fallback",
		);
		assert.deepEqual(sber, { qrcId: "SBER-1", payloadUrl: "https://qr.nspk.ru/AS1000SBER" });

		assert.throws(
			() =>
				parseSbpQrGatewayResponseText(
					JSON.stringify({ payloadUrl: "javascript:alert(1)" }),
					200,
					"fallback",
				),
			/неожиданном формате/,
		);
		assert.throws(
			() => parseSbpQrGatewayResponseText("{not-json", 200, "fallback"),
			/некорректный JSON/,
		);
		assert.throws(
			() => parseSbpQrGatewayResponseText(JSON.stringify({ qrcId: "only-id" }), 200, "fallback"),
			/не вернул ссылку/,
		);

		// End-to-end fetch via generateSbpDynamicQrAsyncService with Tochka Data envelope
		routeHandler = (url) => {
			if (url === "/qr-endpoint") {
				return {
					status: 200,
					body: JSON.stringify({ Data: { qrcId: "QR-E2E-431", payload: "https://qr.nspk.ru/AS1000E2E431" } }),
				};
			}
			return { status: 404, body: "{}" };
		};
		const qrRes = await generateSbpDynamicQrAsyncService(
			{
				operationId: "OP-E2E-431",
				bankMemberId: "100000000111",
				amountKopecks: 120_000,
				currency: "RUB",
				ttlSeconds: 300,
				merchantName: "",
				merchantCity: "MOSCOW",
				mcc: "8021",
			},
			{ qrcEndpoint: `${baseUrl}/qr-endpoint`, allowUnconfiguredFallback: false },
		);
		assert.equal(qrRes.operationId, "QR-E2E-431");
		assert.equal(qrRes.payloadUrl, "https://qr.nspk.ru/AS1000E2E431");
		assert.equal(qrRes.amountRub, 1200);
	});

	it("4. locateSbpWebhookContext & getSbpPaymentStatus enforce requireSafeKopecksNumber and reject silent NaN/empty-to-zero", async () => {
		const opOverflowTx = `SBP-OVF-TX-${NS.slice(-6)}`;
		const opOverflowPay = `SBP-OVF-PAY-${NS.slice(-6)}`;
		const opValidPay = `SBP-VALID-PAY-${NS.slice(-6)}`;

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_A,
				patientId: PAT_A,
				orderId: opOverflowTx,
				amountKopecks: OVERFLOW_KOP,
				status: "pending",
			});
			await tx.insert(payments).values([
				{
					organizationId: ORG_A,
					patientId: PAT_A,
					clientMutationId: `sbp:${opOverflowPay}`,
					method: "online",
					status: "planned",
					amountKopecks: OVERFLOW_KOP,
				},
				{
					organizationId: ORG_A,
					patientId: PAT_A,
					clientMutationId: `sbp:${opValidPay}`,
					method: "online",
					status: "planned",
					amountKopecks: 245_050n,
				},
			]);
		});

		await assert.rejects(
			() => locateSbpWebhookContext(opOverflowTx, {}, { allowPayloadFallback: false }),
			(err: unknown) => err instanceof RangeError && err.message.includes("sbpWebhookContext.sberTx.amountKopecks"),
		);
		await assert.rejects(
			() => locateSbpWebhookContext(opOverflowPay, {}, { allowPayloadFallback: false }),
			(err: unknown) => err instanceof RangeError && err.message.includes("sbpWebhookContext.payment.amountKopecks"),
		);
		await assert.rejects(
			() => getSbpPaymentStatus(opOverflowTx, ORG_A),
			(err: unknown) => err instanceof RangeError && err.message.includes("sbpPaymentStatus.sberTx.amountKopecks"),
		);
		await assert.rejects(
			() => getSbpPaymentStatus(opOverflowPay, ORG_A),
			(err: unknown) => err instanceof RangeError && err.message.includes("sbpPaymentStatus.payment.amountKopecks"),
		);

		const validCtx = await locateSbpWebhookContext(opValidPay, {}, { allowPayloadFallback: false });
		assert.equal(validCtx?.amountKopecks, 245_050);
		const validStatus = await getSbpPaymentStatus(opValidPay, ORG_A);
		assert.equal(validStatus?.amountKopecks, 245_050);

		// Payload fallback strictness: never coerce "", "abc", "1e5", NaN, or 12.5 into 0/100000!
		for (const badVal of ["", "abc", "1e5", 12.5, Number.NaN, Number.POSITIVE_INFINITY]) {
			const ctx = await locateSbpWebhookContext(
				`SBP-FALLBACK-${NS.slice(-6)}`,
				{ organizationId: ORG_A, patientId: PAT_A, amountKopecks: badVal },
				{ allowPayloadFallback: true },
			);
			assert.equal(ctx?.amountKopecks, null, `Bad payload amountKopecks=${String(badVal)} must yield null`);
		}
		for (const badRub of ["", "abc", "1e5", "12.345"]) {
			const ctx = await locateSbpWebhookContext(
				`SBP-FALLBACK-RUB-${NS.slice(-6)}`,
				{ organizationId: ORG_A, patientId: PAT_A, amountRub: badRub },
				{ allowPayloadFallback: true },
			);
			assert.equal(ctx?.amountKopecks, null, `Bad payload amountRub=${String(badRub)} must yield null`);
		}

		const validRubCtx = await locateSbpWebhookContext(
			`SBP-FALLBACK-OK-${NS.slice(-6)}`,
			{ organizationId: ORG_A, patientId: PAT_A, amountRub: "1 500,50" },
			{ allowPayloadFallback: true },
		);
		assert.equal(validRubCtx?.amountKopecks, 150_050);

		await assert.rejects(
			() =>
				locateSbpWebhookContext(
					`SBP-FALLBACK-OVF-${NS.slice(-6)}`,
					{ organizationId: ORG_A, patientId: PAT_A, amountKopecks: OVERFLOW_KOP.toString() },
					{ allowPayloadFallback: true },
				),
			RangeError,
		);
	});
});
