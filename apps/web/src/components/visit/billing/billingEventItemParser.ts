/**
 * apps/web/src/components/visit/billing/billingEventItemParser.ts
 * Parser utilities for external billing and copilot custom events.
 * Compliant with Mandate 8b (<= 120 lines).
 */

import { calculateKopecksSharePercent, kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	parseStrictFiniteNumber,
	parseStrictRublesInput,
} from "../../../utils/strictNumberParsing";
import type { VisitBillingServiceItem } from "../visitBillingTypes.js";

export interface RawBillingEventItem {
	id?: string | undefined;
	code?: string | undefined;
	code804n?: string | undefined;
	priceId?: string | undefined;
	title?: string | undefined;
	name?: string | undefined;
	nameRu?: string | undefined;
	price?: number | string | undefined;
	priceRub?: number | string | undefined;
	basePriceRub?: number | string | undefined;
	unitPriceRub?: number | string | undefined;
	priceKopecks?: number | undefined;
	quantity?: number | string | undefined;
	toothCode?: string | number | undefined;
	toothNumber?: string | number | undefined;
	discountPercent?: number | string | undefined;
	discountRub?: number | string | undefined;
	discount?: number | string | undefined;
	isWarranty?: boolean | undefined;
	labCostRub?: number | string | undefined;
	labOrderId?: string | undefined;
	labOrderNumber?: string | undefined;
	technicianName?: string | undefined;
	materialName?: string | undefined;
	material?: string | undefined;
	warrantyPassport?: string | undefined;
	fittingConfirmed?: boolean | undefined;
	requiresManualPricing?: boolean | undefined;
	[key: string]: unknown;
}

export interface RawBillingEventDetail {
	toothCode?: string | number | undefined;
	toothNumber?: string | number | undefined;
	labOrderId?: string | undefined;
	labOrderNumber?: string | undefined;
	technicianName?: string | undefined;
	material?: string | undefined;
	warrantyPassport?: string | undefined;
	[key: string]: unknown;
}

function parseOptionalBillingNumber(
	raw: number | string | undefined,
	context: { readonly itemId: string; readonly field: string },
): number {
	if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
		return 0;
	}
	const parsed = parseStrictFiniteNumber(raw);
	if (parsed === null) {
		clientLogger.warn("[billingEventItemParser] Invalid numeric billing field", {
			...context,
			rawValue: raw,
		});
		return 0;
	}
	return parsed;
}

function parseOptionalBillingRubles(
	raw: number | string | undefined,
	context: { readonly itemId: string; readonly field: string },
): number {
	if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
		return 0;
	}
	const parsed = parseStrictRublesInput(raw);
	if (parsed === null) {
		clientLogger.warn("[billingEventItemParser] Invalid ruble billing field", {
			...context,
			rawValue: raw,
		});
		return 0;
	}
	return parsed;
}

function isPresentRawValue(raw: number | string | undefined): raw is number | string {
	return raw !== undefined && raw !== null && !(typeof raw === "string" && raw.trim() === "");
}

export function hasExplicitBillingPrice(item: RawBillingEventItem): boolean {
	if (item.requiresManualPricing === true) {
		return false;
	}
	if (item.priceKopecks !== undefined && item.priceKopecks !== null) {
		return true;
	}
	return [item.unitPriceRub, item.priceRub, item.price].some(isPresentRawValue);
}

function resolveUnitPriceRub(
	item: RawBillingEventItem,
	itemId: string,
	includeBasePrice: boolean,
): number {
	if (item.priceKopecks !== undefined) {
		if (typeof item.priceKopecks === "number" && Number.isFinite(item.priceKopecks)) {
			if (item.priceKopecks < 0) {
				clientLogger.warn("[billingEventItemParser] Negative priceKopecks clamped to 0", {
					itemId,
					field: "priceKopecks",
					rawValue: item.priceKopecks,
				});
				return 0;
			}
			return kopecksToRubles(Math.round(item.priceKopecks));
		}
		clientLogger.warn("[billingEventItemParser] Invalid priceKopecks billing field", {
			itemId,
			field: "priceKopecks",
			rawValue: item.priceKopecks,
		});
	}

	const candidates: Array<number | string | undefined> = includeBasePrice
		? [item.unitPriceRub, item.priceRub, item.price, item.basePriceRub]
		: [item.unitPriceRub, item.priceRub, item.price];
	const firstPresent = candidates.find(isPresentRawValue);
	const parsed = parseOptionalBillingRubles(firstPresent, { itemId, field: "priceRub" });
	if (parsed < 0) {
		clientLogger.warn("[billingEventItemParser] Negative unitPriceRub clamped to 0", {
			itemId,
			field: "priceRub",
			rawValue: firstPresent,
		});
		return 0;
	}
	return parsed;
}

function clampDiscountPercent(
	rawValue: number,
	context: { readonly itemId: string; readonly field: string },
): number {
	if (rawValue < 0 || rawValue > 100) {
		clientLogger.warn("[billingEventItemParser] Out-of-range discountPercent clamped to [0, 100]", {
			...context,
			rawValue,
		});
	}
	return Math.min(100, Math.max(0, rawValue));
}

function clampNonNegativeRub(
	rawValue: number,
	context: { readonly itemId: string; readonly field: string },
): number {
	if (rawValue < 0) {
		clientLogger.warn("[billingEventItemParser] Negative discountRub clamped to 0", {
			...context,
			rawValue,
		});
		return 0;
	}
	return rawValue;
}

export function parseBillingServicesList(
	rawList: readonly RawBillingEventItem[],
	detail?: RawBillingEventDetail | null | undefined,
): VisitBillingServiceItem[] {
	return rawList.map((s, idx) => {
		const idSuffix = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID().slice(0, 8) : `${Date.now()}-${idx}`;
		const itemId = s.id || `inv-svc-${Date.now()}-${idSuffix}`;
		const unitPriceRub = resolveUnitPriceRub(s, itemId, false);
		const parsedQty = parseOptionalBillingNumber(s.quantity, { itemId, field: "quantity" });
		const discountPercent = clampDiscountPercent(
			parseOptionalBillingNumber(s.discountPercent, { itemId, field: "discountPercent" }),
			{ itemId, field: "discountPercent" },
		);
		const discountRub = clampNonNegativeRub(
			parseOptionalBillingRubles(s.discountRub, { itemId, field: "discountRub" }),
			{ itemId, field: "discountRub" },
		);
		const parsedLabCost = parseOptionalBillingRubles(s.labCostRub, { itemId, field: "labCostRub" });
		let tooth = s.toothCode ?? s.toothNumber ?? detail?.toothCode ?? detail?.toothNumber;
		if (!tooth) {
			const match = (s.title || s.name || s.nameRu || "").match(/(?:\(?зуб(?:ы)?\s+([A-Za-z0-9,\s]+)\)?|^зуб(?:ы)?\s+([A-Za-z0-9,\s]+):)/i);
			if (match) tooth = (match[1] || match[2] || "").trim();
		}
		return {
			id: itemId,
			code804n: s.code804n?.trim() || s.code?.trim() || "",
			title: s.title || s.name || s.nameRu || "Стоматологическая услуга",
			toothCode: tooth ? String(tooth) : undefined,
			quantity: parsedQty > 0 ? parsedQty : 1,
			unitPriceRub,
			discountPercent,
			discountRub,
			isWarranty: Boolean(s.isWarranty),
			labCostRub: parsedLabCost > 0 ? parsedLabCost : undefined,
			labOrderId: s.labOrderId || detail?.labOrderId,
			labOrderNumber: s.labOrderNumber || detail?.labOrderNumber,
			technicianName: s.technicianName || detail?.technicianName,
			materialName: s.materialName || s.material || detail?.material,
			warrantyPassport: s.warrantyPassport || detail?.warrantyPassport,
			fittingConfirmed: Boolean(s.fittingConfirmed),
			...(s.requiresManualPricing === true ? { requiresManualPricing: true } : {}),
		};
	});
}

export function parseSingleBillingItem(item: RawBillingEventItem): VisitBillingServiceItem {
	const idSuffix = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID().slice(0, 8) : Date.now().toString(36);
	const itemId = item.id || `copilot-serv-${Date.now()}-${idSuffix}`;
	let tooth = item.toothNumber !== undefined && item.toothNumber !== null && item.toothNumber !== ""
		? String(item.toothNumber)
		: item.toothCode;
	if (!tooth) {
		const match = (item.title || item.name || "").match(/(?:\(?зуб(?:ы)?\s+([A-Za-z0-9,\s]+)\)?|^зуб(?:ы)?\s+([A-Za-z0-9,\s]+):)/i);
		if (match) tooth = (match[1] || match[2] || "").trim();
	}
	const price = resolveUnitPriceRub(item, itemId, true);
	const parsedQty = parseOptionalBillingNumber(item.quantity, { itemId, field: "quantity" });
	const quantity = parsedQty > 0 ? parsedQty : 1;
	const rawDiscountRub = isPresentRawValue(item.discountRub) ? item.discountRub : item.discount;
	const discountRub = clampNonNegativeRub(
		parseOptionalBillingRubles(rawDiscountRub, { itemId, field: "discountRub" }),
		{ itemId, field: "discountRub" },
	);
	const discountPercent = isPresentRawValue(item.discountPercent)
		? clampDiscountPercent(
				parseOptionalBillingNumber(item.discountPercent, { itemId, field: "discountPercent" }),
				{ itemId, field: "discountPercent" },
			)
		: price > 0 && discountRub > 0
			? Math.min(100, calculateKopecksSharePercent(rublesToKopecks(discountRub), rublesToKopecks(price) * quantity, 0))
			: 0;
	const parsedLabCost = parseOptionalBillingRubles(item.labCostRub, { itemId, field: "labCostRub" });

	return {
		id: itemId,
		code804n: item.code804n?.trim() || item.code?.trim() || item.priceId?.trim() || "",
		title: item.title || item.name || "Услуга",
		toothCode: tooth ? String(tooth) : undefined,
		quantity,
		unitPriceRub: price,
		discountPercent,
		discountRub,
		isWarranty: Boolean(item.isWarranty),
		labCostRub: parsedLabCost > 0 ? parsedLabCost : undefined,
		labOrderId: item.labOrderId,
		labOrderNumber: item.labOrderNumber,
		technicianName: item.technicianName,
		materialName: item.materialName || item.material,
		warrantyPassport: item.warrantyPassport,
		fittingConfirmed: Boolean(item.fittingConfirmed),
		...(item.requiresManualPricing === true ? { requiresManualPricing: true } : {}),
	};
}
