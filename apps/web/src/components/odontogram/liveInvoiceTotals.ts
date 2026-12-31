import { calculatePercentDiscountKopecksBigInt, kopecksToRubles, rublesToKopecks } from "@dental/shared";
import type { LiveInvoiceItem } from "./odontogramLiveInvoiceCalculations";

export function computeLiveInvoiceCategoryBreakdown(
	items: readonly LiveInvoiceItem[],
): Record<string, { count: number; subtotal: number }> {
	const map: Record<string, { count: number; subtotal: number }> = {};
	for (const item of items) {
		const current = map[item.category] ?? { count: 0, subtotal: 0 };
		current.count += item.quantity;
		if (typeof item.price === "number" && Number.isFinite(item.price)) {
			current.subtotal = kopecksToRubles(
				rublesToKopecks(current.subtotal) + rublesToKopecks(item.price) * item.quantity,
			);
		}
		map[item.category] = current;
	}
	return map;
}

export function computeLiveInvoiceGrossTotal(
	items: readonly LiveInvoiceItem[],
): number {
	let totalKopecks = 0n;
	for (const it of items) {
		if (typeof it.grossAmountKopecks === "number" && Number.isSafeInteger(it.grossAmountKopecks)) {
			totalKopecks += BigInt(it.grossAmountKopecks);
		} else if (typeof it.price === "number" && Number.isFinite(it.price)) {
			totalKopecks += BigInt(rublesToKopecks(it.price)) * BigInt(Math.max(1, Math.round(it.quantity)));
		}
	}
	return kopecksToRubles(totalKopecks);
}

export function computeLiveInvoiceDiscount(
	grossTotalPrice: number,
	discountPercent: number,
): number {
	if (!Number.isFinite(discountPercent) || discountPercent <= 0) return 0;
	const clamped = Math.min(100, discountPercent);
	const grossKopecks = BigInt(rublesToKopecks(grossTotalPrice));
	const discountKopecks = calculatePercentDiscountKopecksBigInt(grossKopecks, clamped);
	return kopecksToRubles(discountKopecks);
}
