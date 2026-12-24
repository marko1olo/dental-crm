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

export function parseBillingServicesList(
	rawList: readonly RawBillingEventItem[],
	detail?: RawBillingEventDetail | null | undefined,
): VisitBillingServiceItem[] {
	return rawList.map((s, idx) => {
		const idSuffix = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID().slice(0, 8) : `${Date.now()}-${idx}`;
		const itemId = s.id || `inv-svc-${Date.now()}-${idSuffix}`;
		const rawPrice = s.unitPriceRub ?? s.priceRub ?? s.price ?? (typeof s.priceKopecks === "number" && Number.isFinite(s.priceKopecks) ? kopecksToRubles(s.priceKopecks) : undefined);
		const priceRub = parseOptionalBillingRubles(rawPrice, { itemId, field: "priceRub" });
		const parsedQty = parseOptionalBillingNumber(s.quantity, { itemId, field: "quantity" });
		const discountPercent = parseOptionalBillingNumber(s.discountPercent, { itemId, field: "discountPercent" });
		const discountRub = parseOptionalBillingRubles(s.discountRub, { itemId, field: "discountRub" });
		const parsedLabCost = parseOptionalBillingRubles(s.labCostRub, { itemId, field: "labCostRub" });
		let tooth = s.toothCode ?? s.toothNumber ?? detail?.toothCode ?? detail?.toothNumber;
		if (!tooth) {
			const match = (s.title || s.name || s.nameRu || "").match(/(?:\(?зуб(?:ы)?\s+([A-Za-z0-9,\s]+)\)?|^зуб(?:ы)?\s+([A-Za-z0-9,\s]+):)/i);
			if (match) tooth = (match[1] || match[2] || "").trim();
		}
		return {
			id: itemId,
			code804n: s.code804n || s.code || "A16.07.001",
			title: s.title || s.name || s.nameRu || "Стоматологическая услуга",
			toothCode: tooth ? String(tooth) : undefined,
			quantity: parsedQty > 0 ? parsedQty : 1,
			unitPriceRub: Math.max(0, priceRub),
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
	const rawPrice =
		item.unitPriceRub ??
		item.priceRub ??
		item.price ??
		item.basePriceRub ??
		(typeof item.priceKopecks === "number" && Number.isFinite(item.priceKopecks) ? kopecksToRubles(item.priceKopecks) : undefined);
	const price = parseOptionalBillingRubles(rawPrice, { itemId, field: "priceRub" });
	const discountRub = parseOptionalBillingRubles(item.discountRub ?? item.discount, { itemId, field: "discountRub" });
	const discountPercent =
		item.discountPercent !== undefined && item.discountPercent !== null && (typeof item.discountPercent !== "string" || item.discountPercent.trim() !== "")
			? parseOptionalBillingNumber(item.discountPercent, { itemId, field: "discountPercent" })
			: (price > 0 && discountRub > 0
				? Math.min(100, calculateKopecksSharePercent(rublesToKopecks(discountRub), rublesToKopecks(price), 0))
				: 0);
	const parsedQty = parseOptionalBillingNumber(item.quantity, { itemId, field: "quantity" });
	const parsedLabCost = parseOptionalBillingRubles(item.labCostRub, { itemId, field: "labCostRub" });

	return {
		id: itemId,
		code804n: item.code804n || item.code || item.priceId || "A16.07.001",
		title: item.title || item.name || "Услуга",
		toothCode: tooth ? String(tooth) : undefined,
		quantity: parsedQty > 0 ? parsedQty : 1,
		unitPriceRub: Math.max(0, price),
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
	};
}
