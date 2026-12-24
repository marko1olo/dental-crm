import { clientLogger } from "../../../services/logging/clientLogger.js";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing.js";
import type {
	InventoryDiscrepancyType,
	WarehouseAuditItemLine,
} from "./warehouseAuditTypes.js";
import { calculateFefoStatus } from "./warehouseAuditFefo.js";

export function computeAuditLineItem(
	raw: {
		readonly itemId: string;
		readonly sku: string;
		readonly nameRu: string;
		readonly category?: string | undefined;
		readonly unitRu: string;
		readonly okeiCode: string;
		readonly batchNumber: string;
		readonly manufactureDate?: string | undefined;
		readonly expiryDate: string;
		readonly cabinetId?: string | undefined;
		readonly chairId?: string | undefined;
		readonly storageLocationRu?: string | undefined;
		readonly temperatureRegimeRu?: string | undefined;
		readonly bookQuantity: number | string;
		readonly actualQuantity: number | string;
		readonly unitCostKopecks: number | string;
		readonly notes?: string | undefined;
		readonly isWriteoffRequired?: boolean | undefined;
	},
	referenceDateStr?: string,
): WarehouseAuditItemLine {
	const parsedBookQty = parseStrictFiniteNumber(raw.bookQuantity);
	if (
		parsedBookQty === null &&
		raw.bookQuantity !== null &&
		raw.bookQuantity !== undefined &&
		String(raw.bookQuantity).trim() !== ""
	) {
		clientLogger.warn("[warehouseAuditLineItem] Повреждённый учётный остаток", {
			itemId: raw.itemId,
			bookQuantity: String(raw.bookQuantity),
		});
	}
	const parsedActQty = parseStrictFiniteNumber(raw.actualQuantity);
	if (
		parsedActQty === null &&
		raw.actualQuantity !== null &&
		raw.actualQuantity !== undefined &&
		String(raw.actualQuantity).trim() !== ""
	) {
		clientLogger.warn("[warehouseAuditLineItem] Повреждённый фактический остаток", {
			itemId: raw.itemId,
			actualQuantity: String(raw.actualQuantity),
		});
	}
	const bookQty = parsedBookQty ?? 0;
	const actQty = parsedActQty !== null && parsedActQty > 0 ? parsedActQty : 0;
	const parsedUnitCost = parseStrictFiniteNumber(raw.unitCostKopecks);
	const unitCost =
		parsedUnitCost !== null && parsedUnitCost > 0 ? Math.round(parsedUnitCost) : 0;
	const qtyDiff = actQty - bookQty;

	let discrepancyType: InventoryDiscrepancyType = "match";
	if (qtyDiff > 0) discrepancyType = "surplus";
	else if (qtyDiff < 0) discrepancyType = "shortage";

	const bookTotalKopecks = Math.round(bookQty * unitCost);
	const actualTotalKopecks = Math.round(actQty * unitCost);
	const discrepancyCostKopecks = Math.round(qtyDiff * unitCost);
	const fefoInfo = calculateFefoStatus(raw.expiryDate, referenceDateStr);

	return {
		itemId: raw.itemId, sku: raw.sku, nameRu: raw.nameRu,
		category: raw.category || "Общие стоматологические материалы",
		unitRu: raw.unitRu, okeiCode: raw.okeiCode, batchNumber: raw.batchNumber,
		manufactureDate: raw.manufactureDate, expiryDate: raw.expiryDate,
		cabinetId: raw.cabinetId, chairId: raw.chairId,
		storageLocationRu: raw.storageLocationRu || "Складской бокс A-1",
		temperatureRegimeRu: raw.temperatureRegimeRu || "+15°C..+25°C",
		bookQuantity: bookQty, actualQuantity: actQty, unitCostKopecks: unitCost,
		discrepancyType, discrepancyQuantity: qtyDiff,
		bookTotalKopecks, actualTotalKopecks, discrepancyCostKopecks,
		fefoStatus: fefoInfo.fefoStatus, daysUntilExpiration: fefoInfo.daysUntilExpiration,
		isWriteoffRequired: raw.isWriteoffRequired || fefoInfo.fefoStatus === "expired",
		notes: raw.notes,
	};
}

export function filterAuditLinesByCabinetOrChair(
	items: readonly WarehouseAuditItemLine[],
	filter: { cabinetId?: string | undefined; chairId?: string | undefined },
): WarehouseAuditItemLine[] {
	return items.filter((it) => {
		if (filter.cabinetId && it.cabinetId && it.cabinetId !== filter.cabinetId) return false;
		if (filter.chairId && it.chairId && it.chairId !== filter.chairId) return false;
		return true;
	});
}
