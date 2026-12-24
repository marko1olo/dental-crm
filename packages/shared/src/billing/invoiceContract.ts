/**
 * packages/shared/src/billing/invoiceContract.ts
 *
 * Canonical Single Source of Truth (SSOT) for Invoice, InvoiceItem & InvoiceStatus
 * across @dental/shared, apps/api (PostgreSQL patient_invoices), and apps/web (Billing & POS).
 *
 * Eliminates contract drift between `totalRub` and `totalAmountRub` by establishing
 * `totalAmountRub` as the single canonical numeric total field.
 */

import { z } from "zod";
import {
	kopecksToRubles,
	parseStrictFiniteNumber,
	parseStrictRublesToKopecks,
	rublesToKopecks,
} from "../money.js";

export const INVOICE_STATUS_VALUES = [
	"draft",
	"issued",
	"partially_paid",
	"paid",
	"cancelled",
] as const;

export type InvoiceStatus = (typeof INVOICE_STATUS_VALUES)[number];

export const invoiceStatusSchema = z.enum(INVOICE_STATUS_VALUES);

export interface InvoiceItem {
	id: string;
	serviceId?: string | null | undefined;
	serviceCode?: string | null | undefined;
	name: string;
	serviceName?: string | undefined;
	toothNumber?: string | null | undefined;
	toothCode?: string | null | undefined;
	quantity: number;
	unitPriceRub: number;
	discountPercent?: number | undefined;
	discountRub?: number | undefined;
	totalRub: number;
	totalAmountRub?: number | undefined;
	status?: string | undefined;
}

/**
 * Alias for backward compatibility with UI components expecting InvoiceLineItem.
 */
export type InvoiceLineItem = InvoiceItem;

export const invoiceItemSchema = z.object({
	id: z.string().min(1),
	serviceId: z.string().nullable().optional(),
	serviceCode: z.string().nullable().optional(),
	name: z.string().min(1),
	serviceName: z.string().optional(),
	toothNumber: z.string().nullable().optional(),
	toothCode: z.string().nullable().optional(),
	quantity: z.number().positive(),
	unitPriceRub: z.number().nonnegative(),
	discountPercent: z.number().min(0).max(100).optional(),
	discountRub: z.number().nonnegative().optional(),
	totalRub: z.number().nonnegative(),
	totalAmountRub: z.number().nonnegative().optional(),
	status: z.string().optional(),
}).strict();

export interface Invoice {
	id: string;
	organizationId: string;
	patientId: string;
	visitId: string | null;
	appointmentId?: string | null | undefined;
	doctorId?: string | null | undefined;
	invoiceNumber?: string | undefined;
	status: InvoiceStatus;
	subtotalRub?: number | undefined;
	discountPercent?: number | undefined;
	discountRub?: number | undefined;
	/**
	 * Canonical invoice total in RUB (SSOT across DB, API, and Web UI).
	 */
	totalAmountRub: number;
	paidAmountRub: number;
	remainingRub?: number | undefined;
	paymentMethod?: string | null | undefined;
	items: InvoiceItem[];
	notes?: string | null | undefined;
	issuedAt?: string | undefined;
	paidAt?: string | null | undefined;
	createdAt: string;
	updatedAt?: string | undefined;
}

export const invoiceSchema = z.object({
	id: z.string().min(1),
	organizationId: z.string().min(1),
	patientId: z.string().min(1),
	visitId: z.string().nullable(),
	appointmentId: z.string().nullable().optional(),
	doctorId: z.string().nullable().optional(),
	invoiceNumber: z.string().optional(),
	status: invoiceStatusSchema,
	subtotalRub: z.number().nonnegative().optional(),
	discountPercent: z.number().min(0).max(100).optional(),
	discountRub: z.number().nonnegative().optional(),
	totalAmountRub: z.number().nonnegative(),
	paidAmountRub: z.number().nonnegative(),
	remainingRub: z.number().nonnegative().optional(),
	paymentMethod: z.string().nullable().optional(),
	items: z.array(invoiceItemSchema),
	notes: z.string().nullable().optional(),
	issuedAt: z.string().optional(),
	paidAt: z.string().nullable().optional(),
	createdAt: z.string().min(1),
	updatedAt: z.string().optional(),
}).strict();

/**
 * Normalizes any raw status string into the canonical InvoiceStatus union.
 */
export function normalizeInvoiceStatus(
	rawStatus: string | null | undefined,
	totalAmountRub = 0,
	paidAmountRub = 0,
): InvoiceStatus {
	const lower = (rawStatus ?? "").trim().toLowerCase();
	if (lower === "paid" || lower === "оплачен" || lower === "оплачено") {
		return "paid";
	}
	if (
		lower === "partially_paid" ||
		lower === "partial" ||
		lower === "частично оплачен"
	) {
		return "partially_paid";
	}
	if (
		lower === "cancelled" ||
		lower === "canceled" ||
		lower === "void" ||
		lower === "refunded" ||
		lower === "отменен"
	) {
		return "cancelled";
	}
	if (lower === "draft" || lower === "черновик") {
		return "draft";
	}
	if (lower === "issued" || lower === "unpaid" || lower === "overdue") {
		if (paidAmountRub > 0 && paidAmountRub >= totalAmountRub && totalAmountRub > 0) {
			return "paid";
		}
		if (paidAmountRub > 0 && paidAmountRub < totalAmountRub) {
			return "partially_paid";
		}
		return "issued";
	}
	if (paidAmountRub > 0 && paidAmountRub >= totalAmountRub && totalAmountRub > 0) {
		return "paid";
	}
	if (paidAmountRub > 0 && paidAmountRub < totalAmountRub) {
		return "partially_paid";
	}
	return "issued";
}

/**
 * Resolves the canonical `totalAmountRub` from any DB row or API payload,
 * bridging legacy `totalRub` / `subtotalRub` fields without silent NaN/0 loss.
 */
function parseOptionalStrictNumber(val: unknown, fieldName: string): number | null {
	if (val === undefined || val === null) return null;
	if (typeof val === "string" && val.trim().length === 0) return null;
	const parsed = parseStrictFiniteNumber(val);
	if (parsed === null) {
		throw new RangeError(`Invalid numeric value for ${fieldName}: ${String(val)}`);
	}
	return parsed;
}

export function resolveInvoiceTotalAmountRub(input: {
	totalAmountRub?: number | string | null | undefined;
	totalRub?: number | string | null | undefined;
	subtotalRub?: number | string | null | undefined;
	discountRub?: number | string | null | undefined;
}): number {
	const canonical = parseOptionalStrictNumber(input.totalAmountRub, "totalAmountRub");
	const legacy = parseOptionalStrictNumber(input.totalRub, "totalRub");

	if (canonical !== null && canonical > 0) return canonical;
	if (legacy !== null && legacy > 0) return legacy;
	if (canonical !== null) return canonical;
	if (legacy !== null) return legacy;

	const subtotal = parseOptionalStrictNumber(input.subtotalRub, "subtotalRub") ?? 0;
	const discount = parseOptionalStrictNumber(input.discountRub, "discountRub") ?? 0;
	return Math.max(0, subtotal - discount);
}

/**
 * Normalizes a raw invoice item into canonical InvoiceItem format.
 */
export function normalizeInvoiceItem(
	raw: Record<string, unknown>,
	fallbackIndex = 0,
): InvoiceItem {
	const parsedQuantity = parseOptionalStrictNumber(raw.quantity, "quantity");
	const quantity = parsedQuantity !== null && parsedQuantity > 0 ? parsedQuantity : 1;

	const rawUnitPriceVal = raw.unitPriceRub ?? raw.priceRub ?? raw.totalRub;
	const parsedUnitPriceKop =
		rawUnitPriceVal === undefined ||
		rawUnitPriceVal === null ||
		(typeof rawUnitPriceVal === "string" && rawUnitPriceVal.trim().length === 0)
			? 0
			: parseStrictRublesToKopecks(rawUnitPriceVal);
	if (parsedUnitPriceKop === null) {
		throw new RangeError(`Invalid unitPriceRub in invoice item: ${String(rawUnitPriceVal)}`);
	}
	const unitPriceKopecks = Math.max(0, parsedUnitPriceKop);
	const unitPriceRub = kopecksToRubles(unitPriceKopecks);

	const rawDiscountVal = raw.discountRub;
	const parsedDiscountKop =
		rawDiscountVal === undefined ||
		rawDiscountVal === null ||
		(typeof rawDiscountVal === "string" && rawDiscountVal.trim().length === 0)
			? 0
			: parseStrictRublesToKopecks(rawDiscountVal);
	if (parsedDiscountKop === null) {
		throw new RangeError(`Invalid discountRub in invoice item: ${String(rawDiscountVal)}`);
	}
	const discountKopecks = Math.max(0, parsedDiscountKop);
	const discountRub = kopecksToRubles(discountKopecks);

	const parsedDiscountPct = parseOptionalStrictNumber(raw.discountPercent, "discountPercent");
	const discountPercent = Math.max(0, Math.min(100, parsedDiscountPct ?? 0));

	const explicitTotal = raw.totalAmountRub ?? raw.totalRub;
	let totalKopecks: number;
	if (
		explicitTotal !== undefined &&
		explicitTotal !== null &&
		!(typeof explicitTotal === "string" && explicitTotal.trim().length === 0)
	) {
		const parsedTotalKop = parseStrictRublesToKopecks(explicitTotal);
		if (parsedTotalKop === null) {
			throw new RangeError(`Invalid totalAmountRub in invoice item: ${String(explicitTotal)}`);
		}
		totalKopecks = Math.max(0, parsedTotalKop);
	} else {
		totalKopecks = Math.max(0, Math.round(quantity * unitPriceKopecks) - discountKopecks);
	}
	const totalRub = kopecksToRubles(totalKopecks);
	const name = String(
		raw.name ?? raw.serviceName ?? raw.title ?? "Стоматологическая услуга",
	);
	const tooth =
		raw.toothNumber != null
			? String(raw.toothNumber)
			: raw.toothCode != null
				? String(raw.toothCode)
				: null;

	return {
		id: String(raw.id ?? `item-${fallbackIndex + 1}`),
		serviceId: raw.serviceId != null ? String(raw.serviceId) : null,
		serviceCode: raw.serviceCode != null ? String(raw.serviceCode) : null,
		name,
		serviceName: name,
		toothNumber: tooth,
		toothCode: tooth,
		quantity,
		unitPriceRub,
		discountPercent,
		discountRub,
		totalRub,
		totalAmountRub: totalRub,
		status: raw.status != null ? String(raw.status) : undefined,
	};
}
