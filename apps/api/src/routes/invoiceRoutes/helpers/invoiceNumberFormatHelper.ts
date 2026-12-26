import crypto from "node:crypto";
import type { PriceLockResolutionPolicy } from "@dental/shared";
import type { GenerateInvoiceItemInput } from "../types.js";

export function buildEffectiveItemResolutionOverrides(
	items: GenerateInvoiceItemInput[],
): Record<string, PriceLockResolutionPolicy> | undefined {
	const map: Record<string, PriceLockResolutionPolicy> = {};
	let hasAny = false;
	for (const it of items) {
		if (it.resolutionPolicy && typeof it.itemId === "string") {
			map[it.itemId] = it.resolutionPolicy;
			hasAny = true;
		}
	}
	return hasAny ? map : undefined;
}

/**
 * Канонический номер счёта/акта из UUID (включая UUIDv7):
 * ВСЕГДА использует хвостовые энтропийные hex-символы (последние 6 символов),
 * НИКОГДА не использует префикс UUIDv7 (`01a000...` одинаковый для всей эпохи!).
 */
export function formatCanonicalInvoiceNumber(
	invoiceId: string,
	year?: number,
	prefix = "СЧ",
): string {
	const clean = invoiceId.replace(/-/g, "").trim();
	const entropyTail = (clean.length >= 6 ? clean.slice(-6) : clean.padStart(6, "0")).toUpperCase();
	if (typeof year === "number" && Number.isFinite(year) && year > 0) {
		return `${prefix}-${Math.trunc(year)}-${entropyTail}`;
	}
	return `${prefix}-${entropyTail}`;
}

export function formatInvoiceNumber(
	documentType: string,
	patientId: string,
): string {
	const prefix = documentType === "act" ? "АКТ" : documentType === "work_order" ? "НАР" : "СЧ";
	const cleanPatient = patientId.replace(/-/g, "").trim();
	const tail = (cleanPatient.length >= 4 ? cleanPatient.slice(-4) : cleanPatient.padStart(4, "0")).toUpperCase();
	const rand = crypto.randomInt(1000, 10000);
	return `${prefix}-${tail}-${rand}`;
}
