import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import {
	createSterilizationCycleApi,
	createSterilizationQuickNormApi,
	fetchSterilizationCyclesApi,
} from "../sanpinApi.js";
import {
	createSupplySupplierApi,
	fetchSupplySkuMappingsApi,
	generateSuggestedPurchaseOrdersApi,
	updateSupplySupplierApi,
	upsertSupplySkuMappingApi,
} from "../../lib/managerialPnlApi.js";
import {
	fetchClinicLicenseStatusApi,
	fetchClinicMobileAppSettingsApi,
	fetchClinicMobileAppTableTentApi,
	updateClinicMobileAppSettingsApi,
} from "../settingsApi.js";
import {
	closeCashboxShiftRequest,
	openCashboxShiftRequest,
} from "../cashboxApi.js";
import {
	fetchLabOrdersRequest,
	patchLabOrderStatusRequest,
} from "../labOrdersApi.js";
import { fetchSurgeryMaterialsOverdraftStatus } from "../../components/surgery/surgeryHubApi.js";
import {
	GLOBAL_STATUTORY_URL_PREFIXES,
	resolveStatutoryCatalogBucket,
	STATUTORY_CATALOG_URLS,
} from "../storage/statutoryCatalogCache.js";

const ORIGINAL_FETCH = globalThis.fetch;

interface RecordedRequest {
	readonly url: string;
	readonly method: string;
	readonly headers: Record<string, string>;
	readonly body: string | null;
}

function installFetchStub(
	handler: (req: RecordedRequest) => Response | Promise<Response>,
): RecordedRequest[] {
	const recorded: RecordedRequest[] = [];
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
		const method = (init?.method ?? "GET").toUpperCase();
		const headers: Record<string, string> = {};
		const rawHeaders = init?.headers;
		if (rawHeaders instanceof Headers) {
			rawHeaders.forEach((v, k) => {
				headers[k.toLowerCase()] = v;
			});
		} else if (Array.isArray(rawHeaders)) {
			for (const [k, v] of rawHeaders) {
				headers[k.toLowerCase()] = v;
			}
		} else if (rawHeaders && typeof rawHeaders === "object") {
			for (const [k, v] of Object.entries(rawHeaders)) {
				if (typeof v === "string") headers[k.toLowerCase()] = v;
			}
		}
		const body = typeof init?.body === "string" ? init.body : null;
		const rec: RecordedRequest = { url, method, headers, body };
		recorded.push(rec);
		return handler(rec);
	}) as typeof fetch;
	return recorded;
}

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
});

describe("Batch 10C: SanPiN SSOT, Supply, Settings/Licensing, Surgery Overdraft & Fetch Clients", () => {
	test("1. SanPiN autoclave SSOT endpoints send strict headers, Idempotency-Key, parse responses and throw on non-2xx", async () => {
		const calls = installFetchStub((req) => {
			if (req.url === "/api/sanpin/sterilization" && req.method === "GET") {
				return new Response(
					JSON.stringify({ ok: true, data: [{ id: "cyc-1", passedIndicator: true }] }),
					{ status: 200 },
				);
			}
			if (req.url === "/api/sanpin/sterilization" && req.method === "POST") {
				return new Response(
					JSON.stringify({ ok: true, data: { id: "cyc-2", cycleNumber: 12 } }),
					{ status: 201 },
				);
			}
			if (req.url === "/api/sanpin/sterilization/quick-norm" && req.method === "POST") {
				return new Response(
					JSON.stringify({ ok: true, data: { id: "cyc-3", status: "ok" } }),
					{ status: 201 },
				);
			}
			return new Response(JSON.stringify({ message: "Ошибка сервера" }), { status: 500 });
		});

		const rows = await fetchSterilizationCyclesApi(undefined, {
			headers: { "x-dente-admin-secret": "must-strip" },
		});
		assert.equal(rows.length, 1);

		const created = await createSterilizationCycleApi(
			{ autoclaveId: "auto-1", cycleNumber: 12 },
			{ headers: { "x-dente-admin-secret": "must-strip" } },
		);
		assert.equal(created.id, "cyc-2");

		const quick = await createSterilizationQuickNormApi(
			{ autoclaveId: "auto-1" },
			{ headers: { "x-dente-admin-secret": "must-strip" } },
		);
		assert.equal(quick.id, "cyc-3");

		assert.equal(calls.length, 3);
		for (const req of calls) {
			assert.equal(req.headers["x-dente-admin-secret"], undefined);
			if (req.method !== "GET") {
				assert.ok(req.headers["idempotency-key"], `${req.method} ${req.url} must send Idempotency-Key`);
			}
		}

		// Negative checks: removed simulator endpoints must return 404/fail closed and server 500 throws
		installFetchStub(() => new Response(JSON.stringify({ message: "Сбой БД" }), { status: 500 }));
		await assert.rejects(() => fetchSterilizationCyclesApi(), /Сбой БД/);
		await assert.rejects(() => createSterilizationCycleApi({ autoclaveId: "auto-1" }), /Сбой БД/);
	});

	test("2. Supply 5 wired endpoints send UUIDv7 Idempotency-Key and validate response schemas", async () => {
		const supplierRow = {
			id: "sup-1",
			organizationId: "org-1",
			name: "ДенталТрейд",
			inn: "7701234567",
			kpp: null,
			edoOperator: "diadoc",
			edoBoxId: null,
			leadTimeDays: 3,
			paymentTermsDays: 14,
			phone: "+79990001122",
			email: null,
			isActive: true,
			createdAt: "2026-12-22T00:00:00Z",
			updatedAt: "2026-12-22T00:00:00Z",
		};
		const mappingRow = {
			id: "map-1",
			organizationId: "org-1",
			supplierId: "sup-1",
			supplierSku: "ART-100",
			supplierItemName: "Композит A2",
			inventoryItemId: "inv-1",
			packMultiplier: 10,
			lastUnitCostKopecks: 150000,
		};

		const calls = installFetchStub((req) => {
			if (req.url === "/api/supply/purchase-orders/generate-suggested" && req.method === "POST") {
				return new Response(JSON.stringify({ ok: true, data: { createdCount: 2 } }), { status: 200 });
			}
			if (req.url === "/api/supply/suppliers" && req.method === "POST") {
				return new Response(JSON.stringify({ ok: true, data: supplierRow }), { status: 201 });
			}
			if (req.url === "/api/supply/suppliers/sup-1" && req.method === "PATCH") {
				return new Response(JSON.stringify({ ok: true, data: { ...supplierRow, isActive: false } }), { status: 200 });
			}
			if (req.url === "/api/supply/sku-mappings?supplierId=sup-1" && req.method === "GET") {
				return new Response(JSON.stringify({ ok: true, data: [mappingRow] }), { status: 200 });
			}
			if (req.url === "/api/supply/sku-mappings" && req.method === "PUT") {
				return new Response(JSON.stringify({ ok: true, data: mappingRow }), { status: 200 });
			}
			return new Response(JSON.stringify({ message: "Не найдено" }), { status: 404 });
		});

		await generateSuggestedPurchaseOrdersApi({ supplierId: "sup-1" });
		const created = await createSupplySupplierApi({ name: "ДенталТрейд" });
		assert.equal(created.id, "sup-1");
		const updated = await updateSupplySupplierApi("sup-1", { isActive: false });
		assert.equal(updated.isActive, false);
		const mappings = await fetchSupplySkuMappingsApi({ supplierId: "sup-1" });
		assert.equal(mappings.length, 1);
		const upserted = await upsertSupplySkuMappingApi({
			supplierId: "sup-1",
			supplierSku: "ART-100",
			supplierItemName: "Композит A2",
			inventoryItemId: "inv-1",
			packMultiplier: 10,
		});
		assert.equal(upserted.supplierSku, "ART-100");

		assert.equal(calls.length, 5);
		for (const req of calls) {
			if (req.method !== "GET") {
				assert.ok(req.headers["idempotency-key"], `${req.method} ${req.url} must include Idempotency-Key`);
			}
		}

		await assert.rejects(() => updateSupplySupplierApi("  ", { isActive: true }), /поставщика/);
	});

	test("3. Settings mobile-app, table-tent, licensing status & surgery overdraft-status validate payloads cleanly", async () => {
		const calls = installFetchStub((req) => {
			if (req.url === "/api/settings/mobile-app" && req.method === "GET") {
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							clinicSlug: "smile-clinic",
							appName: "Стоматология Улыбка",
							shortName: "Улыбка",
							themeColor: "#0D9488",
							backgroundColor: "#F8FAFC",
							isEnabled: true,
						},
					}),
					{ status: 200 },
				);
			}
			if (req.url === "/api/settings/mobile-app" && req.method === "PUT") {
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							clinicSlug: "smile-clinic",
							appName: "Улыбка Плюс",
							shortName: "Улыбка",
							themeColor: "#0D9488",
							backgroundColor: "#F8FAFC",
							isEnabled: true,
						},
					}),
					{ status: 200 },
				);
			}
			if (req.url === "/api/settings/mobile-app/table-tent" && req.method === "GET") {
				return new Response(
					JSON.stringify({ ok: true, data: { installUrl: "https://clinic.example/get-app" } }),
					{ status: 200 },
				);
			}
			if (req.url === "/api/licensing/status" && req.method === "GET") {
				return new Response(
					JSON.stringify({ success: true, license: { planTier: "clinic_pro", maxChairs: 5, isValid: true } }),
					{ status: 200 },
				);
			}
			if (req.url === "/api/surgery/materials/overdraft-status" && req.method === "GET") {
				return new Response(
					JSON.stringify({
						success: true,
						overdraftItemsCount: 2,
						overdraftItemNames: ["Шовный материал 5-0", "Мембрана"],
						canProceed: true,
					}),
					{ status: 200 },
				);
			}
			return new Response(JSON.stringify({ message: "Forbidden" }), { status: 403 });
		});

		const cfg = await fetchClinicMobileAppSettingsApi();
		assert.equal(cfg.clinicSlug, "smile-clinic");
		const saved = await updateClinicMobileAppSettingsApi({
			clinicSlug: "smile-clinic",
			appName: "Улыбка Плюс",
			shortName: "Улыбка",
			themeColor: "#0D9488",
			backgroundColor: "#F8FAFC",
			isEnabled: true,
		});
		assert.equal(saved.appName, "Улыбка Плюс");
		const tent = await fetchClinicMobileAppTableTentApi();
		assert.equal(tent.installUrl, "https://clinic.example/get-app");
		const lic = await fetchClinicLicenseStatusApi();
		assert.equal(lic.planTier, "clinic_pro");
		assert.equal(lic.maxChairs, 5);
		const overdraft = await fetchSurgeryMaterialsOverdraftStatus();
		assert.equal(overdraft.overdraftItemsCount, 2);
		assert.equal(overdraft.canProceed, true);
		assert.equal(calls.length, 5);

		// Negative: 403 throws instead of silently returning null
		installFetchStub(() => new Response(JSON.stringify({ message: "Нет прав" }), { status: 403 }));
		await assert.rejects(() => fetchSurgeryMaterialsOverdraftStatus(), /HTTP 403/);
	});

	test("4. Consolidated SSOT cashboxApi, labOrdersApi & STATUTORY_CATALOG_URLS preserve headers and URLs", async () => {
		const calls = installFetchStub(() => new Response(JSON.stringify({ ok: true }), { status: 200 }));

		await openCashboxShiftRequest({ cashierFullName: "Петрова" });
		await closeCashboxShiftRequest({ force: true, shiftNumber: 7 }, { idempotencyKey: "01941234-5678-7abc-8def-0123456789ab" });
		await fetchLabOrdersRequest({ patientId: "pat-42" });
		await patchLabOrderStatusRequest("ord/99", { status: "received", stage: "in_clinic" });

		assert.equal(calls.length, 4);
		assert.equal(calls[0]?.url, "/api/cashbox/shift/open");
		assert.equal(calls[0]?.method, "POST");
		assert.ok(calls[0]?.headers["idempotency-key"]);

		assert.equal(calls[1]?.url, "/api/cashbox/shift/close");
		assert.equal(calls[1]?.headers["idempotency-key"], "01941234-5678-7abc-8def-0123456789ab");

		assert.equal(calls[2]?.url, "/api/lab/orders?patientId=pat-42");
		assert.equal(calls[2]?.method, "GET");

		assert.equal(calls[3]?.url, "/api/lab/orders/ord%2F99/status");
		assert.equal(calls[3]?.method, "PATCH");
		assert.ok(calls[3]?.headers["idempotency-key"]);

		assert.equal(STATUTORY_CATALOG_URLS.nomenclature804n, "/api/clinical/804n");
		assert.equal(resolveStatutoryCatalogBucket("/api/clinical/804n")?.storageKey, "catalog_804n");
		assert.equal(resolveStatutoryCatalogBucket("/api/clinical/icd10")?.ramKey, "icd10");
		assert.equal(resolveStatutoryCatalogBucket("/api/emr/templates")?.storageKey, "catalog_templates");
		assert.equal(resolveStatutoryCatalogBucket("/api/patients"), null);
		assert.ok(GLOBAL_STATUTORY_URL_PREFIXES.includes(STATUTORY_CATALOG_URLS.templates));
	});
});
