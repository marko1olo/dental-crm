import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	CheckoutApiRequestSchema,
	buildCheckoutPayload,
	mapPaymentMethod,
	mapTariffCodeToPlanCode,
	submitCheckoutOrder,
} from "../lib/checkoutApi";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const BASE_INPUT = {
	tariffCode: "clinic_pro",
	chairsCount: 7,
	periodMonths: 12,
	paymentMethod: "invoice_b2b",
	clinicName: "Стоматология Дента Линия",
	inn: "7801234567",
	contactEmail: "clinic@example.ru",
	contactPhone: "+7 921 123-45-67",
	partnerCode: "abc-DEF1",
	dpaAccepted: true,
} as const;

describe("S13 checkout contract mapping (N1/N2)", () => {
	it("1. Maps site tariff codes and payment methods onto the control-plane contract", () => {
		assert.equal(mapTariffCodeToPlanCode("solo_1_3"), "solo");
		assert.equal(mapTariffCodeToPlanCode("clinic_pro"), "clinic");
		assert.equal(mapTariffCodeToPlanCode("network_enterprise"), "network");
		assert.equal(mapPaymentMethod("invoice_b2b"), "invoice_inn");
		assert.equal(mapPaymentMethod("sbp"), "sbp");
	});

	it("2. Builds a payload that satisfies the mirrored backend schema, with normalized partner code", () => {
		const payload = buildCheckoutPayload(BASE_INPUT);
		const parsed = CheckoutApiRequestSchema.safeParse(payload);
		assert.equal(parsed.success, true);
		assert.deepEqual(parsed.success && parsed.data.referralCode, "ABC-DEF1");
		assert.equal(parsed.success && parsed.data.dpaAccepted, true);
		assert.equal(parsed.success && parsed.data.months, 12);
	});

	it("3. Rejects start_free (no free plan in the billing contract) and invalid payloads", () => {
		assert.throws(
			() => buildCheckoutPayload({ ...BASE_INPUT, tariffCode: "start_free" }),
			/Старт/,
		);
		assert.throws(
			() => buildCheckoutPayload({ ...BASE_INPUT, inn: "123" }),
			/ИНН/,
		);
	});

	it("4. Submits a real POST with a UUID idempotency key and surfaces the server order", async () => {
		const captured: Array<{ url: string; init: RequestInit }> = [];
		const fetchImpl = (async (url: string, init: RequestInit) => {
			captured.push({ url, init });
			return new Response(
				JSON.stringify({
					ok: true,
					data: {
						order: {
							id: "01913c2f-8f2a-7d3e-b1a4-2f9c4d5e6a7b",
							status: "pending_payment",
							paymentUrl: null,
							invoiceNumber: "DN-2026-42",
							netAmountKopecks: 936_000,
						},
					},
				}),
				{ status: 201 },
			);
		}) as typeof fetch;

		const result = await submitCheckoutOrder(BASE_INPUT, {
			endpoint: "/api/control-plane/checkout",
			fetchImpl,
			newIdempotencyKey: () => "01913c2f-0000-7d3e-b1a4-2f9c4d5e6a7b",
		});

		assert.ok(result.ok);
		assert.equal(result.order.invoiceNumber, "DN-2026-42");
		const sent = captured[0];
		assert.ok(sent);
		assert.equal(sent.url, "/api/control-plane/checkout");
		assert.equal(sent.init.method, "POST");
		const headers = new Headers(sent.init.headers);
		assert.ok(UUID_RE.test(headers.get("idempotency-key") ?? ""));
		const body = JSON.parse(String(sent.init.body));
		assert.equal(body.planCode, "clinic");
		assert.equal(body.paymentMethod, "invoice_inn");
		assert.equal(body.dpaAccepted, true);
		assert.ok(body.clinicName.length >= 2);
	});

	it("5. Surfaces validation, server and network failures instead of faking success", async () => {
		const validationFetch = (async () =>
			new Response(
				JSON.stringify({ ok: false, error: "VALIDATION_ERROR", issues: [{ message: "bad inn" }] }),
				{ status: 400 },
			)) as typeof fetch;
		const validation = await submitCheckoutOrder(BASE_INPUT, {
			endpoint: "/api/control-plane/checkout",
			fetchImpl: validationFetch,
			newIdempotencyKey: () => "01913c2f-0000-7d3e-b1a4-2f9c4d5e6a7b",
		});
		assert.equal(validation.ok, false);
		assert.equal(validation.kind, "validation");

		const serverFetch = (async () => new Response("boom", { status: 500 })) as typeof fetch;
		const server = await submitCheckoutOrder(BASE_INPUT, {
			endpoint: "/api/control-plane/checkout",
			fetchImpl: serverFetch,
			newIdempotencyKey: () => "01913c2f-0000-7d3e-b1a4-2f9c4d5e6a7b",
		});
		assert.equal(server.ok, false);
		assert.equal(server.kind, "server");

		const network = await submitCheckoutOrder(BASE_INPUT, {
			endpoint: "/api/control-plane/checkout",
			fetchImpl: (() => Promise.reject(new TypeError("network down"))) as typeof fetch,
			newIdempotencyKey: () => "01913c2f-0000-7d3e-b1a4-2f9c4d5e6a7b",
		});
		assert.equal(network.ok, false);
		assert.equal(network.kind, "network");
	});
});
