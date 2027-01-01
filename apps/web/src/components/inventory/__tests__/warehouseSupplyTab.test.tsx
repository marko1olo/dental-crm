import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HttpResponseError } from "../../../lib/apiResponseHandler.js";
import {
	fetchSupplyProcurementForecastApi,
	fetchSupplySuppliersApi,
	type ProcurementForecastData,
	type SupplyPurchaseOrder,
	type SupplySupplier,
} from "../../../lib/managerialPnlApi.js";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../../../lib/safeLocalStorage.js";
import { InventoryToolbarIdentity } from "../toolbarModules/InventoryToolbarIdentity.js";
import { InventoryViewContentRouter } from "../viewModules/InventoryViewContentRouter.js";
import { MobileInventoryBottomBar } from "../mobileGroupedListModules/MobileInventoryBottomBar.js";
import {
	WarehouseSupplyTabView,
	buildSupplierNameMap,
	formatClinicDateRu,
	formatSupplyMoneyRu,
	getDocumentChannelLabel,
	getOrderStatusMeta,
	isAllSupplyForbidden,
	sumForecastEstimatedKopecks,
	summarizeSupplyMetrics,
	toKopecksBigInt,
	toSectionFailureState,
	type SupplyDataBundle,
} from "../supplyTab/index.js";

const SUPPLIER_1: SupplySupplier = {
	id: "01945000-0000-7000-8000-000000000901",
	organizationId: "01945000-0000-7000-8000-000000000900",
	name: "МедСнаб Сервис",
	inn: "7701234567",
	kpp: "770101001",
	edoOperator: "diadoc",
	edoBoxId: "box-1",
	leadTimeDays: 3,
	paymentTermsDays: 14,
	phone: "+7 495 100-20-30",
	email: "orders@medsnab.test",
	isActive: true,
	createdAt: "2026-12-20T10:00:00.000Z",
	updatedAt: "2026-12-20T10:00:00.000Z",
};

const SUPPLIER_2: SupplySupplier = {
	id: "01945000-0000-7000-8000-000000000902",
	organizationId: "01945000-0000-7000-8000-000000000900",
	name: "ДентМаркет",
	inn: null,
	kpp: null,
	edoOperator: "manual",
	edoBoxId: null,
	leadTimeDays: 5,
	paymentTermsDays: 0,
	phone: null,
	email: null,
	isActive: false,
	createdAt: "2026-12-20T10:00:00.000Z",
	updatedAt: "2026-12-20T10:00:00.000Z",
};

const FORECAST_DEFICIT: ProcurementForecastData = {
	generatedAtIso: "2026-12-31T22:30:00.000Z",
	items: [
		{
			inventoryItemId: "01945000-0000-7000-8000-000000001101",
			inventoryItemName: "Артикаин 4% карпула 1,7 мл",
			sku: "ART-4",
			unit: "карп.",
			currentStock: -2,
			criticalThreshold: 10,
			avgDailyUsage30d: 1.5,
			upcomingBom14d: 8,
			leadTimeDays: 3,
			reorderPointUnits: 23,
			deficitBaseUnits: 25,
			suggestedOrderPacks: 1,
			suggestedOrderBaseUnits: 50,
			preferredSupplierId: SUPPLIER_1.id,
			preferredSupplierName: SUPPLIER_1.name,
			preferredSupplierSku: "MS-ART-50",
			packMultiplier: 50,
			estimatedUnitCostKopecks: 12550,
			estimatedLineTotalKopecks: "627500",
		},
		{
			inventoryItemId: "01945000-0000-7000-8000-000000001102",
			inventoryItemName: "Композит светового отверждения A2",
			sku: null,
			unit: "шпр.",
			currentStock: 1,
			criticalThreshold: 4,
			avgDailyUsage30d: 0.4,
			upcomingBom14d: 2,
			leadTimeDays: 5,
			reorderPointUnits: 8,
			deficitBaseUnits: 7,
			suggestedOrderPacks: 2,
			suggestedOrderBaseUnits: 8,
			preferredSupplierId: null,
			preferredSupplierName: null,
			preferredSupplierSku: null,
			packMultiplier: 4,
			estimatedUnitCostKopecks: 345000,
			estimatedLineTotalKopecks: "9007199254740993",
		},
	],
};

const ORDERS_SAMPLE: readonly SupplyPurchaseOrder[] = [
	{
		id: "01945000-0000-7000-8000-000000001001",
		organizationId: "01945000-0000-7000-8000-000000000900",
		clinicId: null,
		supplierId: SUPPLIER_1.id,
		orderNumber: "PO-20261221-01-ABCD",
		status: "suggested",
		totalKopecks: "1450050",
		edoUpdNumber: null,
		edoUpdDate: null,
		edoXmlSha256: null,
		notes: "Сформирован по прогнозу расхода",
		createdByUserId: null,
		receivedAt: null,
		createdAt: "2026-12-21T09:00:00.000Z",
		updatedAt: "2026-12-21T09:00:00.000Z",
		items: [
			{
				id: "line-1",
				organizationId: "01945000-0000-7000-8000-000000000900",
				purchaseOrderId: "01945000-0000-7000-8000-000000001001",
				inventoryItemId: "item-1",
				supplierSku: "MS-1",
				itemTitle: "Артикаин 4%",
				orderedPacks: 1,
				packMultiplier: 50,
				orderedBaseUnits: 50,
				receivedBaseUnits: 0,
				unitCostKopecks: 12550,
				lineTotalKopecks: "627500",
				createdAt: "2026-12-21T09:00:00.000Z",
			},
			{
				id: "line-2",
				organizationId: "01945000-0000-7000-8000-000000000900",
				purchaseOrderId: "01945000-0000-7000-8000-000000001001",
				inventoryItemId: "item-2",
				supplierSku: "MS-2",
				itemTitle: "Перчатки нитриловые M",
				orderedPacks: 2,
				packMultiplier: 100,
				orderedBaseUnits: 200,
				receivedBaseUnits: 0,
				unitCostKopecks: 650,
				lineTotalKopecks: "130000",
				createdAt: "2026-12-21T09:00:00.000Z",
			},
			{
				id: "line-3",
				organizationId: "01945000-0000-7000-8000-000000000900",
				purchaseOrderId: "01945000-0000-7000-8000-000000001001",
				inventoryItemId: "item-3",
				supplierSku: "MS-3",
				itemTitle: "Валики ватные №2",
				orderedPacks: 1,
				packMultiplier: 500,
				orderedBaseUnits: 500,
				receivedBaseUnits: 0,
				unitCostKopecks: 120,
				lineTotalKopecks: "60000",
				createdAt: "2026-12-21T09:00:00.000Z",
			},
			{
				id: "line-4",
				organizationId: "01945000-0000-7000-8000-000000000900",
				purchaseOrderId: "01945000-0000-7000-8000-000000001001",
				inventoryItemId: "item-4",
				supplierSku: "MS-4",
				itemTitle: "Маски медицинские",
				orderedPacks: 1,
				packMultiplier: 50,
				orderedBaseUnits: 50,
				receivedBaseUnits: 0,
				unitCostKopecks: 500,
				lineTotalKopecks: "25000",
				createdAt: "2026-12-21T09:00:00.000Z",
			},
		],
	},
	{
		id: "01945000-0000-7000-8000-000000001002",
		organizationId: "01945000-0000-7000-8000-000000000900",
		clinicId: null,
		supplierId: "01945000-0000-7000-8000-000000009999",
		orderNumber: "PO-20261215-02-DONE",
		status: "received",
		totalKopecks: "500000",
		edoUpdNumber: null,
		edoUpdDate: null,
		edoXmlSha256: null,
		notes: null,
		createdByUserId: null,
		receivedAt: "2026-12-18T12:00:00.000Z",
		createdAt: "2026-12-15T10:00:00.000Z",
		updatedAt: "2026-12-18T12:00:00.000Z",
		items: [],
	},
];

function makeBundle(overrides?: Partial<SupplyDataBundle>): SupplyDataBundle {
	return {
		forecast: { status: "ready", data: FORECAST_DEFICIT },
		orders: { status: "ready", data: ORDERS_SAMPLE },
		suppliers: { status: "ready", data: [SUPPLIER_1, SUPPLIER_2] },
		...overrides,
	};
}

const FORBIDDEN_COPY_RE = /\b(?:SKU|UUID|API|Procurement|SQL|HTTP\s*\d{3})\b|ЭДО|1 клик|\.\.\./i;

describe("Warehouse supply UI (suppliers, procurement forecast, purchase orders)", () => {
	const originalFetch = globalThis.fetch;
	const originalLocalStorage = globalThis.localStorage;
	const originalWindow = globalThis.window;

	afterEach(() => {
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		globalThis.fetch = originalFetch;
		if (originalLocalStorage === undefined) {
			delete (globalThis as { localStorage?: unknown }).localStorage;
		} else {
			Object.defineProperty(globalThis, "localStorage", {
				value: originalLocalStorage,
				configurable: true,
				writable: true,
			});
		}
		if (originalWindow === undefined) {
			delete (globalThis as { window?: unknown }).window;
		} else {
			Object.defineProperty(globalThis, "window", {
				value: originalWindow,
				configurable: true,
				writable: true,
			});
		}
	});

	it("preserves exact BigInt kopecks precision without float division and formats dates in clinicTimezone", () => {
		assert.equal(toKopecksBigInt("9007199254740993"), 9007199254740993n);
		assert.equal(toKopecksBigInt(1450050), 1450050n);
		assert.equal(toKopecksBigInt(10.5), null);
		assert.equal(toKopecksBigInt("bad"), null);
		assert.equal(formatSupplyMoneyRu(null), "—");
		assert.equal(formatSupplyMoneyRu(1450000), "14\u00A0500 ₽");
		assert.equal(formatSupplyMoneyRu("1450050"), "14\u00A0500,50 ₽");
		assert.equal(
			formatSupplyMoneyRu("9007199254740993"),
			"90\u00A0071\u00A0992\u00A0547\u00A0409,93 ₽",
		);
		assert.equal(
			sumForecastEstimatedKopecks(FORECAST_DEFICIT.items),
			9007199255368493n,
		);

		assert.equal(formatClinicDateRu("2026-12-31T22:30:00.000Z", "UTC"), "31.12.2026");
		assert.equal(formatClinicDateRu("2026-12-31T22:30:00.000Z", "Europe/Moscow"), "01.01.2027");
		assert.equal(formatClinicDateRu(null, "Europe/Moscow"), "—");

		assert.deepEqual(getOrderStatusMeta("suggested"), { label: "Предложен", tone: "info" });
		assert.deepEqual(getOrderStatusMeta("partially_received"), {
			label: "Принят частично",
			tone: "warning",
		});
		assert.equal(getDocumentChannelLabel("diadoc"), "Диадок");
		assert.equal(getDocumentChannelLabel("manual"), "Вручную");

		const names = buildSupplierNameMap([SUPPLIER_1]);
		assert.equal(names.get(SUPPLIER_1.id), "МедСнаб Сервис");
		assert.equal(names.get("missing-id"), undefined);

		const metrics = summarizeSupplyMetrics(makeBundle());
		assert.equal(metrics.deficitCount, 2);
		assert.equal(metrics.hasNegativeStock, true);
		assert.equal(metrics.totalDeficitKopecks, 9007199255368493n);
		assert.equal(metrics.activeOrdersCount, 1);
		assert.equal(metrics.activeSuppliersCount, 1);
	});

	it("renders forecast happy-path with exact BigInt kopecks, Soft Negative Stock notice, and mobile HIG classes", () => {
		const html = renderToStaticMarkup(
			<WarehouseSupplyTabView
				bundle={makeBundle()}
				onlyDeficit={true}
				isRefreshing={false}
				clinicTimezone="Europe/Moscow"
				onRefresh={() => {}}
				onToggleOnlyDeficit={() => {}}
				onOpenWaybills={() => {}}
				onOpenStock={() => {}}
			/>,
		);

		assert.ok(html.includes('data-testid="warehouse-supply-tab"'));
		assert.ok(html.includes("Артикаин 4% карпула 1,7 мл"));
		assert.ok(html.includes("МедСнаб Сервис"));
		assert.ok(html.includes("6\u00A0275 ₽"));
		assert.ok(html.includes("90\u00A0071\u00A0992\u00A0547\u00A0409,93 ₽"));
		assert.ok(html.includes("01.01.2027"));
		assert.ok(html.includes("Есть материалы с отрицательным остатком"));
		assert.ok(html.includes("Приём не блокируется"));
		assert.ok(html.includes("max-md:min-h-[44px]"));
		assert.ok(html.includes("md:hidden"));
		assert.ok(html.includes("overflow-x-clip"));
		assert.equal(html.includes("disabled="), false);
		assert.equal(FORBIDDEN_COPY_RE.test(html.replace(/<[^>]+>/g, " ")), false);
	});

	it("renders purchase orders with resolved supplier names and hides raw supplier UUIDs", () => {
		const html = renderToStaticMarkup(
			<WarehouseSupplyTabView
				bundle={makeBundle()}
				onlyDeficit={true}
				isRefreshing={false}
				clinicTimezone="Europe/Moscow"
				initialSection="orders"
				onRefresh={() => {}}
				onToggleOnlyDeficit={() => {}}
				onOpenWaybills={() => {}}
			/>,
		);

		assert.ok(html.includes('data-testid="supply-orders-section"'));
		assert.ok(html.includes("PO-20261221-01-ABCD"));
		assert.ok(html.includes("Предложен"));
		assert.ok(html.includes("МедСнаб Сервис"));
		assert.ok(html.includes("14\u00A0500,50 ₽"));
		assert.ok(html.includes("Ещё 1 поз. в заказе"));
		assert.ok(html.includes("Поставщик не указан"));
		assert.equal(html.includes(SUPPLIER_1.id), false);
		assert.equal(html.includes("01945000-0000-7000-8000-000000009999"), false);
		assert.equal(FORBIDDEN_COPY_RE.test(html.replace(/<[^>]+>/g, " ")), false);
	});

	it("renders suppliers cleanly and hides corporate payment terms column for solo_doctor", () => {
		const clinicHtml = renderToStaticMarkup(
			<WarehouseSupplyTabView
				bundle={makeBundle()}
				onlyDeficit={true}
				isRefreshing={false}
				isSoloDoctor={false}
				initialSection="suppliers"
				onRefresh={() => {}}
				onToggleOnlyDeficit={() => {}}
			/>,
		);
		assert.ok(clinicHtml.includes("Отсрочка оплаты"));
		assert.ok(clinicHtml.includes("14 дн."));
		assert.ok(clinicHtml.includes("Диадок"));
		assert.ok(clinicHtml.includes("Неактивен"));

		const soloHtml = renderToStaticMarkup(
			<WarehouseSupplyTabView
				bundle={makeBundle()}
				onlyDeficit={true}
				isRefreshing={false}
				isSoloDoctor={true}
				initialSection="suppliers"
				onRefresh={() => {}}
				onToggleOnlyDeficit={() => {}}
			/>,
		);
		assert.equal(soloHtml.includes("Отсрочка оплаты"), false);
		assert.equal(soloHtml.includes("Отсрочка 14 дн."), false);
		assert.ok(soloHtml.includes("МедСнаб Сервис"));
		assert.ok(soloHtml.includes("Срок поставки"));
		assert.equal(FORBIDDEN_COPY_RE.test(soloHtml.replace(/<[^>]+>/g, " ")), false);
	});

	it("renders calm empty states with 0px alarm noise when deficit, orders, and suppliers are empty", () => {
		const emptyBundle: SupplyDataBundle = {
			forecast: { status: "ready", data: { generatedAtIso: "2026-12-22T09:00:00.000Z", items: [] } },
			orders: { status: "ready", data: [] },
			suppliers: { status: "ready", data: [] },
		};

		const forecastHtml = renderToStaticMarkup(
			<WarehouseSupplyTabView
				bundle={emptyBundle}
				onlyDeficit={true}
				isRefreshing={false}
				onRefresh={() => {}}
				onToggleOnlyDeficit={() => {}}
				onOpenWaybills={() => {}}
			/>,
		);
		assert.ok(forecastHtml.includes("Дефицита расходников нет"));
		assert.ok(forecastHtml.includes("Показать весь расчёт"));
		assert.equal(forecastHtml.includes('data-testid="supply-deficit-summary"'), false);

		const ordersHtml = renderToStaticMarkup(
			<WarehouseSupplyTabView
				bundle={emptyBundle}
				onlyDeficit={true}
				isRefreshing={false}
				initialSection="orders"
				onRefresh={() => {}}
				onToggleOnlyDeficit={() => {}}
				onOpenWaybills={() => {}}
			/>,
		);
		assert.ok(ordersHtml.includes("Активных заказов пока нет"));
		assert.ok(ordersHtml.includes("Открыть накладные"));

		const suppliersHtml = renderToStaticMarkup(
			<WarehouseSupplyTabView
				bundle={emptyBundle}
				onlyDeficit={true}
				isRefreshing={false}
				initialSection="suppliers"
				onRefresh={() => {}}
				onToggleOnlyDeficit={() => {}}
				onOpenWaybills={() => {}}
			/>,
		);
		assert.ok(suppliersHtml.includes("Список поставщиков пуст"));
		assert.ok(suppliersHtml.includes("Открыть накладные"));
	});

	it("handles 403 RBAC access denial calmly and shows honest retry state on 500 errors", () => {
		const forbiddenState = toSectionFailureState<ProcurementForecastData>(
			new HttpResponseError("Недостаточно прав", 403),
			"fallback",
		);
		assert.equal(forbiddenState.status, "forbidden");

		const serverErrorState = toSectionFailureState<ProcurementForecastData>(
			new HttpResponseError("SQLSTATE 42P01 HTTP 500 UUID", 500),
			"Не удалось загрузить прогноз закупок.",
		);
		assert.deepEqual(serverErrorState, {
			status: "error",
			message: "Не удалось загрузить прогноз закупок.",
		});

		const allForbidden: SupplyDataBundle = {
			forecast: { status: "forbidden", message: "forbidden" },
			orders: { status: "forbidden", message: "forbidden" },
			suppliers: { status: "forbidden", message: "forbidden" },
		};
		assert.equal(isAllSupplyForbidden(allForbidden), true);

		const forbiddenHtml = renderToStaticMarkup(
			<WarehouseSupplyTabView
				bundle={allForbidden}
				onlyDeficit={true}
				isRefreshing={false}
				onRefresh={() => {}}
				onToggleOnlyDeficit={() => {}}
				onOpenStock={() => {}}
			/>,
		);
		assert.ok(forbiddenHtml.includes('data-testid="warehouse-supply-forbidden"'));
		assert.ok(forbiddenHtml.includes("Раздел закупок доступен руководителю"));
		assert.ok(forbiddenHtml.includes("К остаткам склада"));

		const partialErrorBundle: SupplyDataBundle = {
			forecast: serverErrorState,
			orders: { status: "forbidden", message: "forbidden" },
			suppliers: { status: "ready", data: [SUPPLIER_1] },
		};
		assert.equal(isAllSupplyForbidden(partialErrorBundle), false);

		const errorHtml = renderToStaticMarkup(
			<WarehouseSupplyTabView
				bundle={partialErrorBundle}
				onlyDeficit={true}
				isRefreshing={false}
				onRefresh={() => {}}
				onToggleOnlyDeficit={() => {}}
			/>,
		);
		assert.ok(errorHtml.includes('data-testid="supply-section-error"'));
		assert.ok(errorHtml.includes("Не удалось загрузить прогноз закупки"));
		assert.ok(errorHtml.includes("Повторить"));
		assert.ok(errorHtml.includes("Остатки склада не затронуты"));
	});

	it("wires supply tab into InventoryToolbarIdentity, InventoryViewContentRouter, and mobile bottom bar", () => {
		const toolbarHtml = renderToStaticMarkup(
			<InventoryToolbarIdentity
				activeSubTab="supply"
				setActiveSubTab={() => {}}
				stockViewMode="standard"
				setStockViewMode={() => {}}
				itemsCount={12}
				rulesCount={4}
			/>,
		);
		assert.ok(toolbarHtml.includes('data-testid="inventory-tab-supply"'));
		assert.ok(toolbarHtml.includes("Закупки"));
		assert.ok(toolbarHtml.includes('aria-selected="true"'));

		const { routerHtml } = {
			routerHtml: renderToStaticMarkup(
				<InventoryViewContentRouter
					activeSubTab="supply"
					stockViewMode="standard"
					organizationId="org-test-1"
					items={[]}
					rulesList={[]}
					isLoading={false}
					loadError={null}
					searchQuery=""
					inventorySlice={{
						visibleItems: [],
						hasMore: false,
						remainingCount: 0,
						totalCount: 0,
					}}
					setDisplayLimit={() => {}}
					fetchItems={() => {}}
					getHeaders={() => ({})}
					handleApplyInventoryAudit={async () => {}}
					openEditModal={() => {}}
					openAddModal={() => {}}
					setAdjustingItem={() => {}}
					setAdjustType={() => {}}
					setAdjustAmount={() => {}}
					handleDeleteItem={() => {}}
					setIsAcceptanceWaybillsOpen={() => {}}
					setIsWarehouseManagerOpen={() => {}}
					setIsInventoryAuditOpen={() => {}}
					setIsClinicalWriteoffOpen={() => {}}
					handleQuickWriteoffCarpules={() => {}}
					onOpenStock={() => {}}
					isSoloDoctor={false}
				/>,
			),
		};
		assert.ok(routerHtml.includes('data-testid="warehouse-supply-tab"'));

		const mobileBarHtml = renderToStaticMarkup(
			<MobileInventoryBottomBar
				onOpenInboundDrawer={() => {}}
				onOpenSupply={() => {}}
			/>,
		);
		assert.ok(mobileBarHtml.includes("Операции"));
		assert.ok(mobileBarHtml.includes("min-h-[44px]"));
	});

	it("returns grammatically clean Russian messages from supply API helpers on 401/403/500", async () => {
		const store = new Map<string, string>([
			[DENTE_CLINIC_TOKEN_KEY, "clinic-tok"],
			[DENTE_STAFF_TOKEN_KEY, "staff-tok"],
		]);
		const ls = {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => { store.set(k, v); },
			removeItem: (k: string) => { store.delete(k); },
			clear: () => { store.clear(); },
			key: (i: number) => Array.from(store.keys())[i] ?? null,
			get length() { return store.size; },
		};
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		Object.defineProperty(globalThis, "localStorage", { value: ls, configurable: true, writable: true });
		Object.defineProperty(globalThis, "window", { value: { localStorage: ls, location: { origin: "http://127.0.0.1:5173", protocol: "http:", hostname: "127.0.0.1" } }, configurable: true, writable: true });

		globalThis.fetch = (async () => new Response("", { status: 403 })) as typeof fetch;
		await assert.rejects(
			() => fetchSupplySuppliersApi(),
			(e) =>
				e instanceof HttpResponseError &&
				e.status === 403 &&
				e.message === "Недостаточно прав, чтобы просмотреть список поставщиков.",
		);

		globalThis.fetch = (async () => new Response("", { status: 500 })) as typeof fetch;
		await assert.rejects(
			() => fetchSupplyProcurementForecastApi(),
			(e) =>
				e instanceof HttpResponseError &&
				e.status === 500 &&
				e.message === "Не удалось загрузить прогноз закупок из-за сбоя сервера. Повторите попытку позже.",
		);
	});
});
