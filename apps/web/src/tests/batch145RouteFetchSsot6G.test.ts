import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { isValidUuid } from "@dental/shared";
import { HttpResponseError } from "../lib/apiResponseHandler.js";
import { resolveClinicWsUrl } from "../lib/wsUrlResolver.js";
import { adjustInventoryStockRawApi } from "../services/inventoryApi.js";
import {
	mobileQuickDeduct,
	mobileReceiveItem,
} from "../components/inventory/viewModules/inventoryMobileTypes.js";
import { submitInventoryStockAdjustment } from "../components/inventory/operationsModules/useInventoryAdjustOperations.js";
import type { InventoryItem } from "../components/inventory/inventoryDataMappers.js";
import {
	fetchPublicBookingClinicInfoResponseApi,
	fetchPublicBookingConfigApi,
} from "../services/portalApi.js";
import {
	createCashboxRefundApi,
	createCashboxRefundResponseApi,
} from "../services/patientsApi.js";
import { executeCashboxRefundApiCall } from "../components/finance/refunds/refundServiceModalModules/useRefundServiceModalController.js";
import { executeCitoEmergencyIntake } from "../components/visit/CitoEmergencyIntakeModal.js";

const SAMPLE_ORG_ID = "01940000-0000-7000-8000-000000000101";
const SAMPLE_ITEM_ID = "01940000-0000-7000-8000-000000000202";
const SAMPLE_PATIENT_ID = "01940000-0000-7000-8000-000000000303";
const SAMPLE_INVOICE_ID = "01940000-0000-7000-8000-000000000404";
const SAMPLE_PAYMENT_ID = "01940000-0000-7000-8000-000000000505";
const SAMPLE_STAFF_TOKEN = "staff-token-batch145-ssot";

const SAMPLE_ITEM: InventoryItem = {
	id: SAMPLE_ITEM_ID,
	name: "Анестетик 4% карпула",
	stockQuantity: 10,
	criticalThreshold: 3,
	unitCostRub: "150",
	unitCostKopecks: 15000,
	unit: "шт.",
};

interface RecordedCall {
	readonly url: string;
	readonly method: string;
	readonly headers: Headers;
	readonly body: string | null;
	readonly signal: AbortSignal | null | undefined;
}

const originalFetch = globalThis.fetch;
const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
const originalSessionStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");

class MemoryStorage implements Storage {
	private readonly map = new Map<string, string>();
	get length(): number {
		return this.map.size;
	}
	clear(): void {
		this.map.clear();
	}
	getItem(key: string): string | null {
		return this.map.get(key) ?? null;
	}
	key(index: number): string | null {
		return Array.from(this.map.keys())[index] ?? null;
	}
	removeItem(key: string): void {
		this.map.delete(key);
	}
	setItem(key: string, value: string): void {
		this.map.set(key, String(value));
	}
}

function installMockFetch(
	handler: (call: RecordedCall) => Response | Promise<Response>,
): RecordedCall[] {
	const calls: RecordedCall[] = [];
	globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const call: RecordedCall = {
			url: String(input),
			method: init?.method ?? "GET",
			headers: new Headers(init?.headers),
			body: typeof init?.body === "string" ? init.body : null,
			signal: init?.signal,
		};
		calls.push(call);
		return handler(call);
	};
	return calls;
}

describe("Batch145 SSOT fetch/WS consolidation (6G behavioral)", () => {
	beforeEach(() => {
		const ls = new MemoryStorage();
		ls.setItem("dente_staff_token", SAMPLE_STAFF_TOKEN);
		Object.defineProperty(globalThis, "localStorage", {
			value: ls,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "sessionStorage", {
			value: new MemoryStorage(),
			configurable: true,
			writable: true,
		});
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		if (originalLocalStorageDescriptor) {
			Object.defineProperty(globalThis, "localStorage", originalLocalStorageDescriptor);
		} else {
			Reflect.deleteProperty(globalThis, "localStorage");
		}
		if (originalSessionStorageDescriptor) {
			Object.defineProperty(globalThis, "sessionStorage", originalSessionStorageDescriptor);
		} else {
			Reflect.deleteProperty(globalThis, "sessionStorage");
		}
	});

	it("adjustInventoryStockRawApi encodes params, attaches Authorization + UUID Idempotency-Key, strips admin secret, and omits undefined fields", async () => {
		const calls = installMockFetch(
			() =>
				new Response(JSON.stringify({ ok: true }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
		);

		const res = await adjustInventoryStockRawApi(
			"org / spaced",
			"item#42",
			{ adjustment: -2, allowOverdraft: true },
			{
				headers: {
					"x-dente-admin-secret": "forbidden-secret",
				},
			},
		);
		assert.equal(res.status, 200);
		assert.equal(calls.length, 1);
		const req = calls[0];
		assert.ok(req);
		assert.equal(req.method, "PATCH");
		assert.ok(req.url.endsWith("/api/inventory/org%20%2F%20spaced/item%2342/stock"));
		assert.equal(req.headers.get("Authorization"), `Bearer ${SAMPLE_STAFF_TOKEN}`);
		assert.equal(req.headers.get("x-dente-admin-secret"), null);
		const idemKey = req.headers.get("Idempotency-Key");
		assert.ok(idemKey && isValidUuid(idemKey));
		assert.deepEqual(JSON.parse(req.body ?? "{}"), {
			adjustment: -2,
			allowOverdraft: true,
		});
	});

	it("adjustInventoryStockRawApi rejects empty org/item IDs before hitting network", async () => {
		const calls = installMockFetch(
			() => new Response(JSON.stringify({ ok: true }), { status: 200 }),
		);

		await assert.rejects(
			() => adjustInventoryStockRawApi("   ", SAMPLE_ITEM_ID, { adjustment: 1 }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400,
		);
		await assert.rejects(
			() => adjustInventoryStockRawApi(SAMPLE_ORG_ID, "", { adjustment: 1 }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400,
		);
		assert.equal(calls.length, 0);
	});

	it("mobileQuickDeduct, mobileReceiveItem, and submitInventoryStockAdjustment handle 422/500 cleanly via SSOT", async () => {
		const calls = installMockFetch(
			() =>
				new Response(JSON.stringify({ message: "Склад временно недоступен" }), {
					status: 500,
					headers: { "Content-Type": "application/json" },
				}),
		);

		let refreshed = 0;
		const emptyHeaders = (extra?: Record<string, string>) => ({ ...(extra ?? {}) });
		await mobileQuickDeduct(SAMPLE_ORG_ID, SAMPLE_ITEM_ID, 2, emptyHeaders, () => {
			refreshed += 1;
		});
		await mobileReceiveItem(
			SAMPLE_ORG_ID,
			SAMPLE_ITEM_ID,
			5,
			undefined,
			undefined,
			emptyHeaders,
			() => {
				refreshed += 1;
			},
		);
		assert.equal(refreshed, 0);
		assert.equal(calls.length, 2);
		assert.deepEqual(JSON.parse(calls[0]?.body ?? "{}"), {
			adjustment: -2,
			allowOverdraft: true,
		});
		assert.deepEqual(JSON.parse(calls[1]?.body ?? "{}"), {
			adjustment: 5,
			allowOverdraft: true,
		});
		for (const call of calls) {
			assert.equal(call.headers.get("Authorization"), `Bearer ${SAMPLE_STAFF_TOKEN}`);
			assert.ok(isValidUuid(call.headers.get("Idempotency-Key") ?? ""));
		}

		const submitRes = await submitInventoryStockAdjustment({
			effectiveOrgId: SAMPLE_ORG_ID,
			item: SAMPLE_ITEM,
			adjustType: "out",
			adjustAmount: "3",
			getHeaders: emptyHeaders,
		});
		assert.equal(submitRes.ok, false);
		if (!submitRes.ok) {
			assert.equal(submitRes.errorMessage, "Склад временно недоступен");
		}
	});

	it("fetchPublicBookingClinicInfoResponseApi preserves 404 vs 503 + AbortSignal and rejects blank orgId", async () => {
		const calls = installMockFetch((call) => {
			if (call.url.includes("missing-clinic")) {
				return new Response(JSON.stringify({ message: "Not found" }), { status: 404 });
			}
			if (call.url.includes("broken-clinic")) {
				return new Response(JSON.stringify({ message: "Unavailable" }), { status: 503 });
			}
			return new Response(
				JSON.stringify({ data: { organizationId: SAMPLE_ORG_ID, name: "Дента" } }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		});

		await assert.rejects(
			() => fetchPublicBookingClinicInfoResponseApi("  "),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400,
		);
		assert.equal(calls.length, 0);

		const controller = new AbortController();
		const res404 = await fetchPublicBookingClinicInfoResponseApi("missing-clinic", {
			signal: controller.signal,
		});
		assert.equal(res404.status, 404);
		assert.equal(calls[0]?.url, "/api/public/booking/missing-clinic/clinic-info");
		assert.equal(calls[0]?.signal, controller.signal);

		const res503 = await fetchPublicBookingClinicInfoResponseApi("broken-clinic");
		assert.equal(res503.status, 503);
		assert.equal(await fetchPublicBookingConfigApi("broken-clinic"), null);

		const okConfig = await fetchPublicBookingConfigApi("demo slug");
		assert.equal(calls[3]?.url, "/api/public/booking/demo%20slug/clinic-info");
		assert.deepEqual(okConfig, { organizationId: SAMPLE_ORG_ID, name: "Дента" });
	});

	it("createCashboxRefundResponseApi and createCashboxRefundApi attach auth + UUID Idempotency-Key and surface 422/500", async () => {
		const calls = installMockFetch((call) => {
			const parsed = JSON.parse(call.body ?? "{}") as { amountRub?: number };
			if (parsed.amountRub === 9999) {
				return new Response(
					JSON.stringify({ message: "Сумма возврата превышает оплату" }),
					{ status: 422, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({
					data: {
						status: "completed",
						fiscalReceiptQueueId: "q-145",
						fnSerial: "FN-145",
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		});

		const okRes = await createCashboxRefundResponseApi({ amountRub: 1000 });
		assert.equal(okRes.status, 200);
		assert.equal(calls[0]?.url, "/api/cashbox/refund");
		assert.equal(calls[0]?.headers.get("Authorization"), `Bearer ${SAMPLE_STAFF_TOKEN}`);
		assert.ok(isValidUuid(calls[0]?.headers.get("Idempotency-Key") ?? ""));

		await assert.rejects(
			() => createCashboxRefundApi({ amountRub: 9999 }),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 422 &&
				err.message === "Сумма возврата превышает оплату",
		);

		const ctrlOk = await executeCashboxRefundApiCall({
			clientMutationId: "01940000-0000-7000-8000-000000000777",
			originalPaymentId: SAMPLE_PAYMENT_ID,
			invoiceId: SAMPLE_INVOICE_ID,
			patientId: SAMPLE_PATIENT_ID,
			selectedItemIds: new Set([SAMPLE_ITEM_ID]),
			totalRefundRub: 1000,
			paymentMethod: "card",
			reasonText: "Гарантийный возврат",
		});
		assert.equal(ctrlOk.ok, true);
		assert.equal(ctrlOk.finalQueueId, "q-145");
		assert.equal(ctrlOk.finalFnSerial, "FN-145");
		assert.equal(calls[2]?.headers.get("Idempotency-Key"), "01940000-0000-7000-8000-000000000777");
		assert.equal(calls[2]?.headers.get("Authorization"), `Bearer ${SAMPLE_STAFF_TOKEN}`);

		const ctrlFail = await executeCashboxRefundApiCall({
			clientMutationId: "01940000-0000-7000-8000-000000000778",
			originalPaymentId: SAMPLE_PAYMENT_ID,
			invoiceId: SAMPLE_INVOICE_ID,
			patientId: SAMPLE_PATIENT_ID,
			selectedItemIds: new Set([SAMPLE_ITEM_ID]),
			totalRefundRub: 9999,
			paymentMethod: "card",
			reasonText: "Гарантийный возврат",
		});
		assert.equal(ctrlFail.ok, false);
		assert.equal(ctrlFail.errorMessage, "Сумма возврата превышает оплату");
	});

	it("executeCitoEmergencyIntake routes POST /api/patients via createPatientRecord even with custom fetchImpl", async () => {
		const calls: RecordedCall[] = [];
		let attempts = 0;
		const customFetch: typeof fetch = async (input, init) => {
			const call: RecordedCall = {
				url: String(input),
				method: init?.method ?? "GET",
				headers: new Headers(init?.headers),
				body: typeof init?.body === "string" ? init.body : null,
				signal: init?.signal,
			};
			calls.push(call);
			if (call.url === "/api/patients") {
				attempts += 1;
				if (attempts === 1) {
					return new Response(JSON.stringify({ message: "Найден дубликат" }), {
						status: 409,
						headers: { "Content-Type": "application/json" },
					});
				}
				return new Response(
					JSON.stringify({ data: { id: SAMPLE_PATIENT_ID, fullName: "Тестов А." } }),
					{ status: 201, headers: { "Content-Type": "application/json" } },
				);
			}
			if (call.url === "/api/appointments") {
				return new Response(
					JSON.stringify({ id: "01940000-0000-7000-8000-000000000888", patientId: SAMPLE_PATIENT_ID }),
					{ status: 201, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({ visit: { id: "01940000-0000-7000-8000-000000000999" } }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const result = await executeCitoEmergencyIntake({
			fullName: "Тестов А.",
			phone: "+79161112233",
			complaint: "Острая боль",
			fetchImpl: customFetch,
		});
		assert.equal(result.patient.id, SAMPLE_PATIENT_ID);
		assert.equal(calls.length, 4);
		assert.equal(calls[0]?.headers.get("Authorization"), `Bearer ${SAMPLE_STAFF_TOKEN}`);
		assert.equal(calls[0]?.headers.get("Accept"), "application/json");
		assert.equal(calls[1]?.headers.get("Authorization"), `Bearer ${SAMPLE_STAFF_TOKEN}`);
		assert.equal(JSON.parse(calls[1]?.body ?? "{}").allowDuplicate, true);
		assert.notEqual(
			calls[0]?.headers.get("Idempotency-Key"),
			calls[1]?.headers.get("Idempotency-Key"),
		);

		const failCalls: string[] = [];
		const failFetch: typeof fetch = async (input) => {
			failCalls.push(String(input));
			return new Response(JSON.stringify({ message: "Сервер перегружен" }), {
				status: 503,
				headers: { "Content-Type": "application/json" },
			});
		};
		await assert.rejects(
			() =>
				executeCitoEmergencyIntake({
					fullName: "Тестов Б.",
					phone: "",
					complaint: "Острая боль",
					fetchImpl: failFetch,
				}),
			/Сервер перегружен/,
		);
		assert.deepEqual(failCalls, ["/api/patients"]);
	});

	it("resolveClinicWsUrl resolves /api/ws/schedule safely across https, LAN server, env override, and native webview", () => {
		assert.equal(
			resolveClinicWsUrl("/api/ws/schedule", {
				envWsUrl: undefined,
				envApiOrigin: undefined,
				lanServerUrl: null,
				activeBaseUrl: null,
				location: { protocol: "https:", host: "clinic.example.com", hostname: "clinic.example.com" },
			}),
			"wss://clinic.example.com/api/ws/schedule",
		);
		assert.equal(
			resolveClinicWsUrl("/api/ws/schedule", {
				envWsUrl: undefined,
				envApiOrigin: undefined,
				lanServerUrl: "http://192.168.10.50:4100/",
				activeBaseUrl: null,
				location: { protocol: "capacitor:", host: "localhost", hostname: "localhost" },
			}),
			"ws://192.168.10.50:4100/api/ws/schedule",
		);
		assert.equal(
			resolveClinicWsUrl("/api/ws/schedule", {
				envWsUrl: "https://ws.clinic.example.com/api/ws/custom",
				location: { protocol: "http:", host: "127.0.0.1:5173", hostname: "127.0.0.1", port: "5173" },
			}),
			"wss://ws.clinic.example.com/api/ws/schedule",
		);
		assert.equal(
			resolveClinicWsUrl("/api/ws/schedule", {
				envWsUrl: undefined,
				envApiOrigin: undefined,
				lanServerUrl: null,
				activeBaseUrl: null,
				location: { protocol: "capacitor:", host: "localhost", hostname: "localhost" },
				isNativeWebView: true,
			}),
			"",
		);
	});
});
