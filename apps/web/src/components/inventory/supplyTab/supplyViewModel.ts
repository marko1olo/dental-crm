import type { ReorderSuggestionsResponse } from "@dental/shared";
import { formatKopecksHumanRu, parseStrictInteger } from "@dental/shared";
import { HttpResponseError, getErrorStatus, sanitizeServerErrorMessage } from "../../../lib/apiResponseHandler.js";
import type {
	ProcurementForecastData,
	ProcurementForecastItem,
	SupplierSkuMapping,
	SupplyPurchaseOrder,
	SupplyPurchaseOrderStatus,
	SupplySupplier,
} from "../../../lib/managerialPnlApi.js";
import type { DenteBadgeTone } from "../../ui/index.js";
import { formatClinicDateRu } from "../clinicDateHelpers.js";

export { formatClinicDateRu };

export type SupplySectionKey = "forecast" | "orders" | "suppliers" | "edo";

export type SupplySectionState<T> =
	| { readonly status: "idle" }
	| { readonly status: "loading" }
	| { readonly status: "ready"; readonly data: T }
	| { readonly status: "forbidden"; readonly message: string }
	| { readonly status: "error"; readonly message: string };

export interface SupplyDataBundle {
	readonly forecast: SupplySectionState<ProcurementForecastData>;
	readonly orders: SupplySectionState<readonly SupplyPurchaseOrder[]>;
	readonly suppliers: SupplySectionState<readonly SupplySupplier[]>;
	readonly skuMappings?: SupplySectionState<readonly SupplierSkuMapping[]> | undefined;
	readonly reorderSuggestions?: SupplySectionState<ReorderSuggestionsResponse> | undefined;
}

export const DEFAULT_SUPPLIER_LEAD_TIME_DAYS = 5;

export function parseSupplierLeadTimeDays(raw: string): number | null {
	const trimmed = raw.trim();
	if (trimmed === "") {
		return DEFAULT_SUPPLIER_LEAD_TIME_DAYS;
	}
	const parsed = parseStrictInteger(trimmed, 10);
	if (parsed === null || parsed < 0 || parsed > 365) {
		return null;
	}
	return parsed;
}

// Note: @dental/shared/src/money.ts has no toKopecksBigInt returning bigint | null for >2^53 strings yet.
// Reuses SSOT parseStrictInteger for number inputs while keeping exact BigInt parsing for bigint/decimal strings.
export function toKopecksBigInt(
	value: number | string | bigint | null | undefined,
): bigint | null {
	if (typeof value === "bigint") {
		return value;
	}
	if (typeof value === "number") {
		const parsed = parseStrictInteger(value, 10);
		return parsed === null ? null : BigInt(parsed);
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (!/^-?\d+$/.test(trimmed)) {
			return null;
		}
		return BigInt(trimmed);
	}
	return null;
}

export function formatSupplyMoneyRu(
	value: number | string | bigint | null | undefined,
): string {
	const kopecks = toKopecksBigInt(value);
	if (kopecks === null) {
		return "—";
	}
	return formatKopecksHumanRu(kopecks);
}

export function formatSupplyUnitCostRu(
	unitCostKopecks: number | string | bigint | null | undefined,
): string {
	const kopecks = toKopecksBigInt(unitCostKopecks);
	if (kopecks === null || kopecks <= 0n) {
		return "Цена не указана";
	}
	return formatKopecksHumanRu(kopecks);
}

export function formatSupplyLineEstimateRu(
	lineTotalKopecks: number | string | bigint | null | undefined,
	unitCostKopecks: number | string | bigint | null | undefined,
): string {
	const unitKopecks = toKopecksBigInt(unitCostKopecks);
	if (unitKopecks === null || unitKopecks <= 0n) {
		return "Цена не указана";
	}
	const totalKopecks = toKopecksBigInt(lineTotalKopecks);
	if (totalKopecks === null) {
		return "—";
	}
	return formatKopecksHumanRu(totalKopecks);
}

export function sumForecastEstimatedKopecks(
	items: readonly Pick<ProcurementForecastItem, "estimatedLineTotalKopecks" | "estimatedUnitCostKopecks">[],
): bigint {
	let total = 0n;
	for (const item of items) {
		const unit = toKopecksBigInt(item.estimatedUnitCostKopecks);
		if (unit === null || unit <= 0n) {
			continue;
		}
		const line = toKopecksBigInt(item.estimatedLineTotalKopecks);
		if (line !== null) {
			total += line;
		}
	}
	return total;
}

export function formatStockNumberRu(value: number): string {
	if (!Number.isFinite(value)) {
		return "0";
	}
	return new Intl.NumberFormat("ru-RU", {
		maximumFractionDigits: 2,
	}).format(value);
}

export function getOrderStatusMeta(status: SupplyPurchaseOrderStatus): {
	readonly label: string;
	readonly tone: DenteBadgeTone;
} {
	switch (status) {
		case "suggested":
			return { label: "Предложен", tone: "info" };
		case "draft":
			return { label: "Черновик", tone: "neutral" };
		case "sent":
			return { label: "Отправлен", tone: "accent" };
		case "partially_received":
			return { label: "Принят частично", tone: "warning" };
		case "received":
			return { label: "Принят", tone: "success" };
		case "cancelled":
			return { label: "Отменён", tone: "neutral" };
	}
}

export function getDocumentChannelLabel(
	operator: SupplySupplier["edoOperator"],
): string {
	switch (operator) {
		case "diadoc":
			return "Диадок";
		case "sbis":
			return "СБИС";
		case "manual":
			return "Вручную";
		case "other":
			return "Другой сервис";
	}
}

export function isAbortRequestError(err: unknown): boolean {
	return err instanceof Error && err.name === "AbortError";
}

export function extractCleanSupplyErrorMessage(
	err: unknown,
	fallback: string,
): string {
	if (err instanceof HttpResponseError) {
		return sanitizeServerErrorMessage(err.message, fallback);
	}
	return fallback;
}

export function toSectionFailureState<T>(
	err: unknown,
	fallbackMessage: string,
): SupplySectionState<T> {
	const status = getErrorStatus(err);
	if (status === 403) {
		return {
			status: "forbidden",
			message: "Этот раздел доступен руководителю.",
		};
	}
	return {
		status: "error",
		message: extractCleanSupplyErrorMessage(err, fallbackMessage),
	};
}

export function isAllSupplyForbidden(bundle: SupplyDataBundle): boolean {
	return (
		bundle.forecast.status === "forbidden" &&
		bundle.orders.status === "forbidden" &&
		bundle.suppliers.status === "forbidden"
	);
}

export function buildSupplierNameMap(
	suppliers: readonly SupplySupplier[],
): ReadonlyMap<string, string> {
	const map = new Map<string, string>();
	for (const sup of suppliers) {
		map.set(sup.id, sup.name);
	}
	return map;
}

export function summarizeSupplyMetrics(bundle: SupplyDataBundle): {
	readonly deficitCount: number;
	readonly hasNegativeStock: boolean;
	readonly totalDeficitKopecks: bigint;
	readonly activeOrdersCount: number;
	readonly activeSuppliersCount: number;
} {
	const forecastItems =
		bundle.forecast.status === "ready" ? bundle.forecast.data.items : [];
	const deficitItems = forecastItems.filter((it) => it.deficitBaseUnits > 0);
	const hasNegativeStock = forecastItems.some((it) => it.currentStock < 0);
	const totalDeficitKopecks = sumForecastEstimatedKopecks(deficitItems);

	const orders = bundle.orders.status === "ready" ? bundle.orders.data : [];
	const activeOrdersCount = orders.filter(
		(order) => order.status !== "received" && order.status !== "cancelled",
	).length;

	const suppliers =
		bundle.suppliers.status === "ready" ? bundle.suppliers.data : [];
	const activeSuppliersCount = suppliers.filter((s) => s.isActive).length;

	return {
		deficitCount: deficitItems.length,
		hasNegativeStock,
		totalDeficitKopecks,
		activeOrdersCount,
		activeSuppliersCount,
	};
}
