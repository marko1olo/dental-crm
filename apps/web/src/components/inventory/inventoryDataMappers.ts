import { kopecksToRubles, rublesToKopecks } from "@dental/shared";

export interface InventoryItem {
	id: string;
	name: string;
	stockQuantity: number;
	criticalThreshold: number;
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
	const rawId = readProp("id");
	const rawName = readProp("name");
	const rawUpdatedAt = readProp("updatedAt");
	return {
		id: String(rawId ?? ""),
		name: typeof rawName === "string" ? rawName : "",
		stockQuantity: asNumber(
			readProp("stockQuantity") ?? readProp("stock_quantity") ?? readProp("currentQty") ?? readProp("current_qty"),
		),
		criticalThreshold: asNumber(
			readProp("criticalThreshold") ?? readProp("critical_threshold") ?? readProp("minQty") ?? readProp("min_qty"),
		),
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
