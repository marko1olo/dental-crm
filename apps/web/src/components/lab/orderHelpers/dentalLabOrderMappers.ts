/**
 * apps/web/src/components/lab/orderHelpers/dentalLabOrderMappers.ts
 *
 * DENTE Dental CRM — Хелперы маппинга и нормализации параметров наряда ЗТЛ (Мандаты 8b, 8e, 8bf).
 */

import { DEFAULT_CLINIC_TIMEZONE, formatDateIsoInTimeZone, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { CANONICAL_LAB_MATERIALS, type DentalLabOrderEntry } from "../dentalLabCatalogData.js";
import type { DentalLabOrderData } from "../labMath.js";
import { isPlainRecord } from "../../../utils/typeGuards.js";

function readRawOrderField(order: unknown, key: string): unknown {
	return isPlainRecord(order) ? order[key] : undefined;
}

function readFirstNonEmptyOrderString(order: unknown, keys: readonly string[]): string | null {
	if (!isPlainRecord(order)) return null;
	for (const key of keys) {
		const value = order[key];
		if (typeof value === "string" && value.trim()) return value.trim();
	}
	return null;
}

export const getLabApiBaseUrl = (): string =>
	typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null" && window.location.origin.startsWith("http")
		? window.location.origin
		: "http://127.0.0.1:5173";

export function parseOrderTeeth(order: DentalLabOrderData | DentalLabOrderEntry | null | undefined): number[] {
	if (!order) return [];
	if (Array.isArray(order.teeth) && order.teeth.length > 0) {
		return order.teeth.map(Number).filter((t) => !Number.isNaN(t) && t > 0);
	}
	const selectedTeeth = readRawOrderField(order, "selectedTeeth");
	if (Array.isArray(selectedTeeth) && selectedTeeth.length > 0) {
		return selectedTeeth.map(Number).filter((t) => !Number.isNaN(t) && t > 0);
	}
	const toothFdi = readRawOrderField(order, "toothFdi");
	if (typeof toothFdi === "string" && toothFdi.trim()) {
		return toothFdi.split(/[,;\s]+/).map(Number).filter((t) => !Number.isNaN(t) && t > 0);
	}
	if (typeof toothFdi === "number" && toothFdi > 0) {
		return [toothFdi];
	}
	return [];
}

export function resolveOrderMaterialId(
	order: DentalLabOrderData | DentalLabOrderEntry | { readonly material?: string | null | undefined; readonly materialId?: string | null | undefined; readonly workTypeId?: string | null | undefined; readonly constructionType?: string | null | undefined } | null | undefined,
): string | null {
	if (!order) return null;
	const candidate = order.materialId || readFirstNonEmptyOrderString(order, ["workTypeId", "constructionType", "material"]);
	if (!candidate) return null;
	const candStr = String(candidate).trim();
	if (CANONICAL_LAB_MATERIALS.some((m) => m.id === candStr)) {
		return candStr;
	}
	const lower = candStr.toLowerCase();
	if (lower.includes("zircon") || lower.includes("циркон")) return "zirconia_multilayer";
	if (lower.includes("emax") || lower.includes("пресс") || lower.includes("дисиликат")) return "emax_press";
	if (lower.includes("metal") || lower.includes("металлокерамика") || lower.includes("cocr") || lower.includes("кобальт")) return "metal_ceramic_cocr";
	if (lower.includes("clasp") || lower.includes("бюгел")) return "clasp_prosthesis";
	if (lower.includes("abutment") || lower.includes("абатмент")) return "zirconia_abutment";
	if (lower.includes("pmma") || lower.includes("врем") || lower.includes("пластмасс")) return "pmma_temp";
	if (lower.includes("aligner") || lower.includes("элайнер") || lower.includes("каппа")) return "aligner_splint";
	return null;
}

export function resolveOrderShade(order: DentalLabOrderData | DentalLabOrderEntry | null | undefined): string | null {
	if (!order) return null;
	return readFirstNonEmptyOrderString(order, ["shadeCode", "colorVita", "shadeBody"]);
}

export function resolveOrderLab(order: DentalLabOrderData | DentalLabOrderEntry | null | undefined): string | null {
	if (!order) return null;
	return readFirstNonEmptyOrderString(order, ["laboratoryName", "labName", "technicianName", "lab_name"]);
}

export function resolveOrderDueDate(
	order: DentalLabOrderData | DentalLabOrderEntry | null | undefined,
	clinicTimezone?: string | null,
): string | null {
	if (!order) return null;
	const d = readFirstNonEmptyOrderString(order, ["dueDate", "expectedLabDateIso", "fittingDate", "deliveryDate"]);
	if (!d) return null;
	if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
	const parsed = new Date(d);
	if (!Number.isNaN(parsed.getTime())) {
		const candidate = clinicTimezone?.trim();
		const tz = candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
		return formatDateIsoInTimeZone(parsed, tz);
	}
	return d.includes("T") ? (d.split("T")[0] ?? d.slice(0, 10)) : d.slice(0, 10);
}

export function resolveOrderNotes(order: DentalLabOrderData | DentalLabOrderEntry | null | undefined): string | null {
	if (!order || !isPlainRecord(order)) return null;
	for (const key of ["notes", "clinicalNotes", "labComments"] as const) {
		const value = order[key];
		if (typeof value === "string" && value.length > 0) return value;
	}
	for (const key of ["notes", "clinicalNotes", "labComments"] as const) {
		if (typeof order[key] === "string") return "";
	}
	return null;
}
