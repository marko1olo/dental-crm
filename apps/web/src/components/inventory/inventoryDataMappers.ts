import { kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { parseStrictFiniteNumber } from "../../utils/strictNumberParsing.js";

export type InventoryLocationScope = "main" | "chairside" | "both";

export interface ChairsideWarehouseBreakdown {
	readonly warehouseId: string;
	readonly name: string;
	readonly code: string | null;
	readonly qty: number;
}

export interface InventoryItem {
	id: string;
	name: string;
	stockQuantity: number;
	criticalThreshold: number | null;
	unitCostKopecks?: number;
	unitCostRub: string;
	updatedAt: string;
	unit?: string;
	unitOfMeasure?: string;
	sku?: string;
	barcode?: string;
	expirationDate?: string;
	lotNumber?: string;
	category?: string;
	supplier?: string;
	locationScope?: InventoryLocationScope;
	mainStockQuantity?: number;
	chairsideStockQuantity?: number;
	chairId?: string;
	cabinetId?: string;
	locationId?: string;
	warehouseId?: string;
	warehouseName?: string;
	warehouseCode?: string;
	chairsideWarehouses?: readonly ChairsideWarehouseBreakdown[];
}

/** Календарный день значения даты по местному времени, в виде «ГГГГ-ММ-ДД». */
export function localDayOf(value: string): string {
	if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
	const parsed = new Date(value);
	if (Number.isNaN(parsed.getTime())) return value.slice(0, 10);
	const month = String(parsed.getMonth() + 1).padStart(2, "0");
	const day = String(parsed.getDate()).padStart(2, "0");
	return `${parsed.getFullYear()}-${month}-${day}`;
}

/**
 * Приведение строки склада, пришедшей с сервера, к обещанному виду.
 *
 * Тип InventoryItem объявляет stockQuantity и criticalThreshold числами, а
 * сервер присылает их СТРОКАМИ: колонки объявлены numeric без mode "number", и
 * drizzle гонит значение через String(). Компилятор об этом не знает, потому
 * что ответ раскладывался в состояние без разбора — `Array.isArray(data)`, и
 * готово.
 */
export function inventoryItemFromServer(raw: unknown): InventoryItem {
	const row: object = typeof raw === "object" && raw !== null ? raw : {};
	const readProp = (key: string): unknown => Reflect.get(row, key);
	const asNumber = (value: unknown) => {
		const parsed = typeof value === "number" ? value : Number(value);
		return Number.isFinite(parsed) ? parsed : 0;
	};
	/*
	 * Необязательные поля собираются через локальные строки, а не через функцию,
	 * возвращающую `string | undefined`: при exactOptionalPropertyTypes значение
	 * `undefined` не подходит свойству, объявленному как `sku?: string`.
	 */
	const asText = (value: unknown) =>
		typeof value === "string" ? value.trim() : "";
	const sku = asText(readProp("sku"));
	const barcode = asText(readProp("barcode"));
	const lotNumber = asText(readProp("lotNumber") ?? readProp("lot_number") ?? readProp("batchNumber") ?? readProp("batch_number"));
	const expiration = asText(readProp("expirationDate") ?? readProp("expiration_date"));
	const category = asText(readProp("category"));
	const supplier = asText(readProp("supplier"));
	const unit = asText(readProp("unit") || readProp("unitOfMeasure"));
	const rawLocationScope = asText(readProp("locationScope") ?? readProp("location_scope"));
	const locationScope: InventoryLocationScope | undefined =
		rawLocationScope === "main" || rawLocationScope === "chairside" || rawLocationScope === "both"
			? rawLocationScope
			: undefined;
	const rawMainQty = readProp("mainStockQuantity") ?? readProp("main_stock_quantity");
	const mainStockQuantity =
		rawMainQty !== null && rawMainQty !== undefined && Number.isFinite(Number(rawMainQty))
			? asNumber(rawMainQty)
			: undefined;
	const rawChairsideQty = readProp("chairsideStockQuantity") ?? readProp("chairside_stock_quantity");
	const chairsideStockQuantity =
		rawChairsideQty !== null && rawChairsideQty !== undefined && Number.isFinite(Number(rawChairsideQty))
			? asNumber(rawChairsideQty)
			: undefined;
	const chairId = asText(readProp("chairId") ?? readProp("chair_id"));
	const cabinetId = asText(readProp("cabinetId") ?? readProp("cabinet_id"));
	const locationId = asText(readProp("locationId") ?? readProp("location_id"));
	const warehouseId = asText(readProp("warehouseId") ?? readProp("warehouse_id"));
	const warehouseName = asText(readProp("warehouseName") ?? readProp("warehouse_name"));
	const warehouseCode = asText(readProp("warehouseCode") ?? readProp("warehouse_code"));
	const rawChairsideWarehouses = readProp("chairsideWarehouses") ?? readProp("chairside_warehouses");
	const chairsideWarehouses: ChairsideWarehouseBreakdown[] = [];
	if (Array.isArray(rawChairsideWarehouses)) {
		for (const entry of rawChairsideWarehouses) {
			if (!entry || typeof entry !== "object") continue;
			const rec = entry;
			const whId = "warehouseId" in rec && typeof rec.warehouseId === "string" ? rec.warehouseId.trim() : "";
			const whName = "name" in rec && typeof rec.name === "string" ? rec.name.trim() : "";
			const whCodeRaw = "code" in rec && typeof rec.code === "string" ? rec.code.trim() : "";
			const whQty = "qty" in rec ? asNumber(rec.qty) : 0;
			if (whId) {
				chairsideWarehouses.push({
					warehouseId: whId,
					name: whName || "Склад у кресел",
					code: whCodeRaw || null,
					qty: whQty,
				});
			}
		}
	}
	const rawKopecks =
		readProp("unitCostKopecks") ??
		readProp("unit_cost_kopecks") ??
		readProp("pricePerUnitKopecks") ??
		readProp("price_per_unit_kopecks");
	const rawLegacyRub =
		readProp("unitCostRub") ??
		readProp("unit_cost_rub") ??
		readProp("pricePerUnit") ??
		readProp("price_per_unit");
	const parsedKopecks =
		rawKopecks !== null && rawKopecks !== undefined ? asNumber(rawKopecks) : null;
	const parsedLegacyRub =
		rawLegacyRub !== null && rawLegacyRub !== undefined ? asNumber(rawLegacyRub) : null;
	const resolvedUnitCostKopecks =
		parsedKopecks !== null &&
		(parsedKopecks !== 0 || parsedLegacyRub === null || parsedLegacyRub === 0)
			? Math.round(parsedKopecks)
			: rublesToKopecks(parsedLegacyRub ?? 0);
	const rawThreshold =
		readProp("criticalThreshold") ??
		readProp("critical_threshold") ??
		readProp("minQty") ??
		readProp("min_qty");
	const parsedThreshold = parseStrictFiniteNumber(rawThreshold);
	const criticalThreshold =
		parsedThreshold !== null && parsedThreshold >= 0 ? parsedThreshold : null;
	const rawId = readProp("id");
	const rawName = readProp("name");
	const rawUpdatedAt = readProp("updatedAt");
	return {
		id: String(rawId ?? ""),
		name: typeof rawName === "string" ? rawName : "",
		stockQuantity: asNumber(
			readProp("stockQuantity") ?? readProp("stock_quantity") ?? readProp("currentQty") ?? readProp("current_qty"),
		),
		criticalThreshold,
		unitCostKopecks: resolvedUnitCostKopecks,
		// Цена остаётся строкой: так объявлен тип, и её везде читают через Number().
		unitCostRub: String(kopecksToRubles(resolvedUnitCostKopecks)),
		updatedAt: typeof rawUpdatedAt === "string" ? rawUpdatedAt : "",
		...(unit ? { unit } : {}),
		...(sku ? { sku } : {}),
		...(barcode ? { barcode } : {}),
		...(lotNumber ? { lotNumber } : {}),
		...(category ? { category } : {}),
		...(supplier ? { supplier } : {}),
		...(locationScope ? { locationScope } : {}),
		...(mainStockQuantity !== undefined ? { mainStockQuantity } : {}),
		...(chairsideStockQuantity !== undefined ? { chairsideStockQuantity } : {}),
		...(chairId ? { chairId } : {}),
		...(cabinetId ? { cabinetId } : {}),
		...(locationId ? { locationId } : {}),
		...(warehouseId ? { warehouseId } : {}),
		...(warehouseName ? { warehouseName } : {}),
		...(warehouseCode ? { warehouseCode } : {}),
		...(chairsideWarehouses.length > 0 ? { chairsideWarehouses } : {}),
		/*
		 * Срок годности приводим к «ГГГГ-ММ-ДД» по местному дню.
		 *
		 * Колонка date часового пояса не несёт, но сервер отдаёт её строкой ISO с
		 * временем; взять первые десять знаков напрямую нельзя — при отрицательном
		 * смещении часового пояса дата уехала бы на сутки назад.
		 */
		...(expiration ? { expirationDate: localDayOf(expiration) } : {}),
	};
}
