/**
 * sberbankEcomAdapterWebTruth6G.test.ts — Loopback WebTruth tests for Sberbank Ecom REST adapter (ROT-WebTruth 6G.7).
 *
 * Fixture sources (verified 2026):
 * - https://ecomtest.sberbank.ru/doc (`register.do`, `getOrderStatusExtended.do`, `refund.do`, `reverse.do`,
 *   `externalParams.sbpPayload`, `DYNAMIC_QR_SBP`)
 * - https://securepayments.sberbank.ru/ (`orderBundle`, `taxType` 0..15 including 10/11=5% & 12/13=7% & 14/15=22%)
 * - RBS HMAC-SHA256 `checksum` (`key1;val1;key2;val2;...;` UPPERCASE)
 */

import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import type { TenantDb } from "../../../db/client.js";
import * as schema from "../../../db/schema.js";
import {
	AcquiringGatewayError,
	acquiringProviderCodeSchema,
	AcquiringWebhookVerificationError,
	computeSberbankChecksumHexUpper,
	createAcquiringProviderAdapter,
	mapVatRateToSberbankTaxType,
	processAcquiringWebhookService,
	SBERBANK_ECOM_DEFAULT_BASE_URL,
	SBERBANK_ECOM_TEST_BASE_URL,
	SBERBANK_LEGACY_RBS_BASE_URL,
	SberbankEcomAdapter,
	SberbankEcomConfigError,
	SberbankEcomGatewayError,
	SberbankEcomWebhookAuthError,
} from "../index.js";

function readHttpBody(req: http.IncomingMessage): Promise<string> {
	return new Promise<string>((resolve, reject) => {
		const chunks: Buffer[] = [];
		req.on("data", (c: Buffer) => chunks.push(c));
		req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
		req.on("error", reject);
	});
}

test("Sberbank Ecom constants and VAT 2026 taxType table (RBS 0..15)", () => {
	assert.equal(
		SBERBANK_ECOM_DEFAULT_BASE_URL,
		"https://ecommerce.sberbank.ru/ecomm/gw/partner/api/v1",
	);
	assert.equal(
		SBERBANK_ECOM_TEST_BASE_URL,
		"https://ecomtest.sberbank.ru/ecomm/gw/partner/api/v1",
	);
	assert.equal(
		SBERBANK_LEGACY_RBS_BASE_URL,
		"https://securepayments.sberbank.ru/payment/rest",
	);

	assert.equal(mapVatRateToSberbankTaxType("none"), 0);
	assert.equal(mapVatRateToSberbankTaxType("vat0"), 1);
	assert.equal(mapVatRateToSberbankTaxType("vat10"), 2);
	assert.equal(mapVatRateToSberbankTaxType("vat10_110"), 4);
	assert.equal(mapVatRateToSberbankTaxType("vat20"), 6);
	assert.equal(mapVatRateToSberbankTaxType("vat20_120"), 7);
	assert.equal(mapVatRateToSberbankTaxType("vat5"), 10);
	assert.equal(mapVatRateToSberbankTaxType("vat5_105"), 11);
	assert.equal(mapVatRateToSberbankTaxType("vat7"), 12);
	assert.equal(mapVatRateToSberbankTaxType("vat7_107"), 13);
	assert.equal(mapVatRateToSberbankTaxType("vat22"), 14);
	assert.equal(mapVatRateToSberbankTaxType("vat22_122"), 15);

	assert.throws(
		() => new SberbankEcomAdapter({ webhookSecret: "sec" }),
		SberbankEcomConfigError,
	);
});

test("Sberbank Ecom: register.do, SBP QR, Bearer/X-IBM-Client-Id, status, refund, reverse, healthProbe", async () => {
	let lastAuthHeader: string | undefined;
	let lastIbmClientId: string | undefined;
	let returnSbpInRegister = true;
	let mockOrderStatus = 2;
	let mockRefundedAmount = 0;
	let probeErrorCode = "6";
	let probeHttpStatus = 200;
	const capturedForms = new Map<string, URLSearchParams>();

	const server = http.createServer(async (req, res) => {
		lastAuthHeader = req.headers.authorization;
		lastIbmClientId =
			typeof req.headers["x-ibm-client-id"] === "string"
				? req.headers["x-ibm-client-id"]
				: undefined;
		const bodyText = await readHttpBody(req);
		const params = new URLSearchParams(bodyText);
		capturedForms.set(req.url ?? "", params);
		res.setHeader("Content-Type", "application/json");

		if (req.url === "/register.do") {
			if (returnSbpInRegister) {
				res.writeHead(200).end(
					JSON.stringify({
						orderId: "sber-ord-001",
						formUrl: "https://ecomtest.sberbank.ru/payment/merchants/test/payment_ru.html?mdOrder=sber-ord-001",
						externalParams: {
							sbpPayload: "https://qr.nspk.ru/AD1000TEST?type=02&sum=122000&cur=RUB&crc=ABCD",
							qrcId: "AD1000TEST",
						},
					}),
				);
			} else {
				res.writeHead(200).end(
					JSON.stringify({
						orderId: "sber-ord-002",
						formUrl: "https://ecomtest.sberbank.ru/payment/merchants/test/payment_ru.html?mdOrder=sber-ord-002",
					}),
				);
			}
			return;
		}
		if (req.url === "/sbp/c2b/qr/dynamic/get.do") {
			assert.equal(params.get("mdOrder"), "sber-ord-002");
			res.writeHead(200).end(
				JSON.stringify({
					payload: "https://qr.nspk.ru/AD2000FALLBACK?type=02&sum=10000&cur=RUB&crc=1234",
					qrId: "AD2000FALLBACK",
				}),
			);
			return;
		}
		if (req.url === "/getOrderStatusExtended.do") {
			if (params.get("orderId") === "00000000-0000-0000-0000-000000000000") {
				res.writeHead(probeHttpStatus).end(
					JSON.stringify({ errorCode: probeErrorCode, errorMessage: "Order not found" }),
				);
				return;
			}
			res.writeHead(200).end(
				JSON.stringify({
					errorCode: "0",
					orderStatus: mockOrderStatus,
					amount: 122_000,
					paymentAmountInfo: {
						refundedAmount: mockRefundedAmount,
					},
					cardAuthInfo: {
						approvalCode: "A12345",
						rrn: "617700112233",
					},
				}),
			);
			return;
		}
		if (req.url === "/refund.do") {
			res.writeHead(200).end(
				JSON.stringify({ errorCode: "0", refundId: "sber-ref-1" }),
			);
			return;
		}
		if (req.url === "/reverse.do") {
			res.writeHead(200).end(JSON.stringify({ errorCode: "0" }));
			return;
		}
		res.writeHead(404).end("{}");
	});

	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.address() as AddressInfo).port;
	try {
		const adapter = new SberbankEcomAdapter({
			bearerToken: "oauth-token-123",
			ibmClientId: "ibm-client-456",
			webhookSecret: "sber-wh-secret",
			baseUrl: `http://127.0.0.1:${port}`,
			transport: { allowTestLoopback: true },
		});

		// Reject empty returnUrl (no silent localhost:3000/cabinet fallback).
		await assert.rejects(
			() =>
				adapter.createPaymentLink({
					organizationId: "org-1",
					patientId: "pat-1",
					idempotencyKeyUuidV7: "0194f000-0000-7000-8000-000000000010",
					orderNumber: "ORD-1",
					amountKopecks: 122_000n,
					currencyCode: "RUB",
					fiscalizationOwner: "acquirer_cloud_kkt",
					taxSystem: "osn",
					description: "Оплата лечения",
					returnUrl: "",
					receiptLines: [
						{
							lineId: "l1",
							name: "Лечение",
							quantity: 1n,
							unitPriceKopecks: 122_000n,
							netKopecks: 122_000n,
							vatRate: "vat22",
						},
					],
				}),
			{ statusCode: 400 },
		);

		const created = await adapter.createPaymentLink({
			organizationId: "org-1",
			patientId: "pat-1",
			idempotencyKeyUuidV7: "0194f000-0000-7000-8000-000000000011",
			orderNumber: "ORD-1",
			amountKopecks: 122_000n,
			currencyCode: "RUB",
			fiscalizationOwner: "acquirer_cloud_kkt",
			taxSystem: "osn",
			description: "Оплата лечения",
			customerEmail: "p@example.ru",
			returnUrl: "https://clinic.example.ru/pay/done",
			preferSbpQr: true,
			receiptLines: [
				{
					lineId: "l1",
					name: "Ирригатор",
					quantity: 1n,
					unitPriceKopecks: 122_000n,
					netKopecks: 122_000n,
					vatRate: "vat22",
					paymentSubject: "commodity",
					paymentMethod: "full_payment",
				},
			],
		});
		assert.equal(lastAuthHeader, "Bearer oauth-token-123");
		assert.equal(lastIbmClientId, "ibm-client-456");
		assert.equal(created.providerPaymentId, "sber-ord-001");
		assert.equal(created.qrcId, "AD1000TEST");
		assert.ok(created.qrPayload?.startsWith("https://qr.nspk.ru/AD1000TEST"));
		assert.equal(created.fiscalReceiptTransmittedToProvider, true);

		const regForm = capturedForms.get("/register.do");
		assert.equal(regForm?.get("ffdVersion"), "1.2");
		const bundle = JSON.parse(regForm?.get("orderBundle") ?? "{}") as {
			cartItems?: { items?: Array<{ tax?: { taxType?: number } }> };
		};
		assert.equal(bundle.cartItems?.items?.[0]?.tax?.taxType, 14);
		const jsonParams = JSON.parse(regForm?.get("jsonParams") ?? "{}") as Record<
			string,
			string
		>;
		assert.equal(jsonParams.qrType, "DYNAMIC_QR_SBP");
		assert.equal(jsonParams["sbp.scenario"], "C2B");

		// Fallback to /sbp/c2b/qr/dynamic/get.do when register.do omits externalParams.
		returnSbpInRegister = false;
		const createdFallback = await adapter.createPaymentLink({
			organizationId: "org-1",
			patientId: "pat-1",
			idempotencyKeyUuidV7: "0194f000-0000-7000-8000-000000000012",
			orderNumber: "ORD-2",
			amountKopecks: 10_000n,
			currencyCode: "RUB",
			fiscalizationOwner: "local_kkt",
			taxSystem: "usn_income",
			description: "Оплата без чека эквайера",
			returnUrl: "https://clinic.example.ru/pay/done",
			preferSbpQr: true,
			receiptLines: [],
		});
		assert.equal(createdFallback.qrcId, "AD2000FALLBACK");
		assert.equal(createdFallback.fiscalReceiptTransmittedToProvider, false);

		// Status transitions: succeeded, partial_refunded, refunded.
		mockOrderStatus = 2;
		mockRefundedAmount = 0;
		const stPaid = await adapter.checkPaymentStatus({
			organizationId: "org-1",
			providerPaymentId: "sber-ord-001",
		});
		assert.equal(stPaid.status, "succeeded");
		assert.equal(stPaid.rrn, "617700112233");
		assert.equal(stPaid.authCode, "A12345");

		mockRefundedAmount = 50_000;
		assert.equal(
			(
				await adapter.checkPaymentStatus({
					organizationId: "org-1",
					providerPaymentId: "sber-ord-001",
				})
			).status,
			"partial_refunded",
		);
		mockRefundedAmount = 122_000;
		assert.equal(
			(
				await adapter.checkPaymentStatus({
					organizationId: "org-1",
					providerPaymentId: "sber-ord-001",
				})
			).status,
			"refunded",
		);

		// Refund transmits orderBundle when acquirer_cloud_kkt.
		const refund = await adapter.refundPayment({
			organizationId: "org-1",
			providerPaymentId: "sber-ord-001",
			idempotencyKeyUuidV7: "0194f000-0000-7000-8000-000000000013",
			refundKopecks: 122_000n,
			currencyCode: "RUB",
			fiscalizationOwner: "acquirer_cloud_kkt",
			taxSystem: "osn",
			refundItems: [
				{
					lineId: "l1",
					name: "Ирригатор",
					quantity: 1n,
					unitPriceKopecks: 122_000n,
					netKopecks: 122_000n,
					vatRate: "vat22",
				},
			],
			reason: "Отказ пациента",
		});
		assert.equal(refund.providerRefundId, "sber-ref-1");
		assert.equal(capturedForms.get("/refund.do")?.get("ffdVersion"), "1.2");

		// Online unhold reverse.do.
		const rev = await adapter.reversePayment({
			organizationId: "org-1",
			providerPaymentId: "sber-ord-001",
			amountKopecks: 10_000n,
		});
		assert.equal(rev.status, "succeeded");
		assert.equal(capturedForms.get("/reverse.do")?.get("amount"), "10000");

		// healthProbe: errorCode 6 (order not found) = alive, HTTP 401 or errorCode 5 = auth failure.
		probeHttpStatus = 200;
		probeErrorCode = "6";
		assert.equal((await adapter.healthProbe()).ok, true);
		probeHttpStatus = 401;
		probeErrorCode = "5";
		assert.equal((await adapter.healthProbe()).ok, false);

		// SSRF guard blocks metadata host.
		const ssrfAdapter = new SberbankEcomAdapter({
			token: "tok",
			webhookSecret: "sec",
			baseUrl: "http://169.254.169.254/latest/meta-data",
		});
		await assert.rejects(
			() =>
				ssrfAdapter.checkPaymentStatus({
					organizationId: "org-1",
					providerPaymentId: "x",
				}),
			{ code: "ACQUIRING_SSRF_BLOCKED" },
		);
	} finally {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});

test("Sberbank Ecom webhook checksum verification: valid, tamper, missing, cross-tenant, status=0", async () => {
	const secret = "sber-super-secret";
	const adapter = new SberbankEcomAdapter({
		token: "merchant-token",
		webhookSecret: secret,
	});

	const basePayload: Record<string, unknown> = {
		mdOrder: "sber-ord-777",
		orderNumber: "ORD-777",
		operation: "deposited",
		status: "1",
		amount: "122000",
		jsonParams: JSON.stringify({ organizationId: "org-clinic-A" }),
	};
	const checksum = computeSberbankChecksumHexUpper(basePayload, secret);
	const signedPayload = { ...basePayload, checksum };

	const verified = await adapter.verifyAndParseWebhook({
		rawBodyBuffer: Buffer.from(JSON.stringify(signedPayload), "utf8"),
		parsedBody: signedPayload,
		headers: {},
		expectedOrganizationId: "org-clinic-A",
	});
	assert.equal(verified.eventType, "succeeded");
	assert.equal(verified.amountKopecks, 122_000n);
	assert.equal(verified.organizationId, "org-clinic-A");

	// Tampered amount rejected with 401.
	await assert.rejects(
		() =>
			adapter.verifyAndParseWebhook({
				rawBodyBuffer: Buffer.from("{}", "utf8"),
				parsedBody: { ...signedPayload, amount: "100" },
				headers: {},
			}),
		(err: unknown) =>
			err instanceof SberbankEcomWebhookAuthError && err.statusCode === 401,
	);

	// Missing checksum rejected with 401.
	await assert.rejects(
		() =>
			adapter.verifyAndParseWebhook({
				rawBodyBuffer: Buffer.from("{}", "utf8"),
				parsedBody: basePayload,
				headers: {},
			}),
		(err: unknown) =>
			err instanceof SberbankEcomWebhookAuthError && err.statusCode === 401,
	);

	// Cross-tenant organizationId rejected with 403.
	await assert.rejects(
		() =>
			adapter.verifyAndParseWebhook({
				rawBodyBuffer: Buffer.from("{}", "utf8"),
				parsedBody: signedPayload,
				headers: {},
				expectedOrganizationId: "org-clinic-B",
			}),
		(err: unknown) =>
			err instanceof SberbankEcomWebhookAuthError && err.statusCode === 403,
	);

	// Failed deposited (status="0") MUST NOT be mapped as succeeded.
	const failedPayload: Record<string, unknown> = {
		...basePayload,
		status: "0",
	};
	const failedSigned = {
		...failedPayload,
		checksum: computeSberbankChecksumHexUpper(failedPayload, secret),
	};
	const failedEvent = await adapter.verifyAndParseWebhook({
		rawBodyBuffer: Buffer.from(JSON.stringify(failedSigned), "utf8"),
		parsedBody: failedSigned,
		headers: {},
	});
	assert.equal(failedEvent.eventType, "canceled");

	// Zero amount rejected with 401.
	const zeroPayload: Record<string, unknown> = {
		...basePayload,
		amount: "0",
	};
	const zeroSigned = {
		...zeroPayload,
		checksum: computeSberbankChecksumHexUpper(zeroPayload, secret),
	};
	await assert.rejects(
		() =>
			adapter.verifyAndParseWebhook({
				rawBodyBuffer: Buffer.from("{}", "utf8"),
				parsedBody: zeroSigned,
				headers: {},
			}),
		SberbankEcomWebhookAuthError,
	);

	// Missing amount rejected fail-closed with 401 ACQUIRING_AMOUNT_MISMATCH (no ?? 0n).
	const missingAmtPayload: Record<string, unknown> = {
		mdOrder: "sber-ord-777",
		orderNumber: "ORD-777",
		operation: "deposited",
		status: "1",
		jsonParams: JSON.stringify({ organizationId: "org-clinic-A" }),
	};
	const missingAmtSigned = {
		...missingAmtPayload,
		checksum: computeSberbankChecksumHexUpper(missingAmtPayload, secret),
	};
	await assert.rejects(
		() =>
			adapter.verifyAndParseWebhook({
				rawBodyBuffer: Buffer.from("{}", "utf8"),
				parsedBody: missingAmtSigned,
				headers: {},
			}),
		(err: unknown) =>
			err instanceof SberbankEcomWebhookAuthError &&
			err.statusCode === 401 &&
			err.code === "ACQUIRING_AMOUNT_MISMATCH",
	);
});

test("Sberbank Ecom checkPaymentStatus fails closed (502 ACQUIRING_INVALID_RESPONSE) on missing, invalid, or zero amount for paid statuses", async () => {
	const adapter = new SberbankEcomAdapter({
		token: "merchant-token",
		webhookSecret: "sec",
		baseUrl: "https://ecomtest.sberbank.ru/ecomm/gw/partner/api/v1",
		transport: {
			resolveDns: undefined,
			fetchFn: async (_url, init) => {
				const orderId = new URLSearchParams(String(init?.body ?? "")).get("orderId");
				if (orderId === "missing-amount") {
					return new Response(JSON.stringify({ errorCode: "0", orderStatus: 2 }), { status: 200 });
				}
				if (orderId === "zero-succeeded") {
					return new Response(JSON.stringify({ errorCode: "0", orderStatus: 2, amount: 0 }), { status: 200 });
				}
				if (orderId === "zero-refunded") {
					return new Response(JSON.stringify({ errorCode: "0", orderStatus: 4, amount: "0" }), { status: 200 });
				}
				return new Response(JSON.stringify({ errorCode: "0", orderStatus: 2, amount: -500 }), { status: 200 });
			},
		},
	});

	for (const badOrderId of ["missing-amount", "zero-succeeded", "zero-refunded", "negative-amount"]) {
		await assert.rejects(
			() =>
				adapter.checkPaymentStatus({
					organizationId: "org-1",
					providerPaymentId: badOrderId,
				}),
			(err: unknown) =>
				err instanceof SberbankEcomGatewayError &&
				err.statusCode === 502 &&
				err.code === "ACQUIRING_INVALID_RESPONSE",
			`Expected fail-closed 502 for ${badOrderId}`,
		);
	}
});

test("Sberbank Ecom end-to-end wiring: acquiringProviderCodeSchema, createAcquiringProviderAdapter, processAcquiringWebhookService", async () => {
	assert.equal(acquiringProviderCodeSchema.parse("sberbank"), "sberbank");
	assert.ok(new SberbankEcomConfigError("x") instanceof AcquiringGatewayError);
	assert.ok(
		new SberbankEcomGatewayError("ACQUIRING_HTTP_ERROR", "x", 502) instanceof
			AcquiringGatewayError,
	);
	assert.ok(
		new SberbankEcomWebhookAuthError("x", 401) instanceof
			AcquiringWebhookVerificationError,
	);

	const secret = "sber-e2e-webhook-secret";
	const adapter = createAcquiringProviderAdapter({
		providerCode: "sberbank",
		token: "merchant-token",
		webhookSecret: secret,
	});
	assert.ok(adapter instanceof SberbankEcomAdapter);

	const pool = new pg.Pool({ connectionString: "postgres://stub:stub@127.0.0.1:1/stub" });
	Object.defineProperty(pool, "query", {
		value: async () => ({
			rows: [],
			rowCount: 0,
			command: "SELECT",
			oid: 0,
			fields: [],
		}),
		configurable: true,
		writable: true,
	});
	const stubTx: TenantDb = drizzle(pool, { schema });
	const txRunnerFactory = () => ({
		runReadTx: async <T>(fn: (tx: TenantDb) => Promise<T>): Promise<T> => fn(stubTx),
		runWriteTx: async <T>(fn: (tx: TenantDb) => Promise<T>): Promise<T> => fn(stubTx),
	});
	const deps = {
		resolveOrganizationIdOverride: async () => "11111111-1111-7111-8111-111111111111",
		resolveClinicContext: async () => ({
			providerCode: "sberbank" as const,
			fiscalizationOwner: "acquirer_cloud_kkt" as const,
			providerConfig: {
				providerCode: "sberbank" as const,
				token: "merchant-token",
				webhookSecret: secret,
			},
		}),
	};

	try {
		// 1. Missing mdOrder/orderId returns 400 MissingPaymentId (does NOT fall through to tochka extractor).
		const missingId = await processAcquiringWebhookService(
			txRunnerFactory,
			{
				provider: "sberbank",
				rawBodyBuffer: Buffer.from("{}", "utf8"),
				parsedBody: { operation: "deposited", status: "1", amount: "122000" },
				headers: {},
			},
			deps,
		);
		assert.equal(missingId.statusCode, 400);
		assert.equal(missingId.body.error, "MissingPaymentId");

		// 2. Tampered checksum returns 401 ACQUIRING_WEBHOOK_INVALID_SIGNATURE (caught, NOT unhandled 500).
		const basePayload: Record<string, unknown> = {
			mdOrder: "sber-e2e-777",
			orderNumber: "ORD-E2E-777",
			operation: "deposited",
			status: "1",
			amount: "122000",
			jsonParams: JSON.stringify({
				organizationId: "11111111-1111-7111-8111-111111111111",
			}),
		};
		const validChecksum = computeSberbankChecksumHexUpper(basePayload, secret);
		const badSig = await processAcquiringWebhookService(
			txRunnerFactory,
			{
				provider: "sberbank",
				rawBodyBuffer: Buffer.from("{}", "utf8"),
				parsedBody: { ...basePayload, amount: "100", checksum: validChecksum },
				headers: {},
			},
			deps,
		);
		assert.equal(badSig.statusCode, 401);
		assert.equal(badSig.body.error, "ACQUIRING_WEBHOOK_INVALID_SIGNATURE");

		// 3. Valid checksum with wrong tenant organizationId returns 403.
		const crossTenantPayload: Record<string, unknown> = {
			...basePayload,
			jsonParams: JSON.stringify({
				organizationId: "22222222-2222-7222-8222-222222222222",
			}),
		};
		const crossTenantRes = await processAcquiringWebhookService(
			txRunnerFactory,
			{
				provider: "sberbank",
				rawBodyBuffer: Buffer.from("{}", "utf8"),
				parsedBody: {
					...crossTenantPayload,
					checksum: computeSberbankChecksumHexUpper(crossTenantPayload, secret),
				},
				headers: {},
			},
			deps,
		);
		assert.equal(crossTenantRes.statusCode, 403);

		// 4. Valid signed webhook reaches write TX cleanly (404 TransactionNotFound when no row exists).
		const validReachedTx = await processAcquiringWebhookService(
			txRunnerFactory,
			{
				provider: "sberbank",
				rawBodyBuffer: Buffer.from("{}", "utf8"),
				parsedBody: { ...basePayload, checksum: validChecksum },
				headers: {},
			},
			deps,
		);
		assert.equal(validReachedTx.statusCode, 404);
		assert.equal(validReachedTx.body.error, "TransactionNotFound");
	} finally {
		await pool.end();
	}
});
