export interface ReceiptItemPayload {
	id: string;
	name: string;
	code804n: string;
	quantity: number;
	priceRub: number;
	discountRub: number;
	amountRub: number;
	toothNumber?: number | undefined;
}

export interface ReceiptServiceInput {
	readonly id?: string | undefined;
	readonly title?: string | undefined;
	readonly name?: string | undefined;
	readonly serviceName?: string | undefined;
	readonly code804n?: string | undefined;
	readonly code?: string | undefined;
	readonly quantity?: number | string | undefined;
	readonly unitPriceRub?: number | string | undefined;
	readonly priceRub?: number | string | undefined;
	readonly price?: number | string | undefined;
	readonly totalRub?: number | string | undefined;
	readonly discountRub?: number | string | undefined;
	readonly toothNumber?: number | string | undefined;
	readonly toothCode?: number | string | undefined;
	readonly [key: string]: unknown;
}

export function buildEnrichedReceiptItems(
	services: readonly ReceiptServiceInput[] | undefined,
	effectiveTooth?: number | undefined,
): ReceiptItemPayload[] {
	return (services || []).map((s, idx) => {
		const rawTooth = s.toothNumber ?? s.toothCode;
		const parsedTooth =
			rawTooth !== undefined && rawTooth !== null && String(rawTooth).trim() !== ""
				? Number(rawTooth)
				: effectiveTooth;
		const tooth =
			typeof parsedTooth === "number" && Number.isFinite(parsedTooth) && parsedTooth > 0
				? parsedTooth
				: undefined;
		const rawPrice = s.unitPriceRub ?? s.priceRub ?? s.price;
		const price =
			rawPrice !== undefined && rawPrice !== null && Number.isFinite(Number(rawPrice))
				? Number(rawPrice)
				: 0;
		const rawQty = s.quantity;
		const qty =
			rawQty !== undefined && rawQty !== null && Number.isFinite(Number(rawQty)) && Number(rawQty) > 0
				? Number(rawQty)
				: 1;
		const rawTotal = s.totalRub;
		const total =
			rawTotal !== undefined && rawTotal !== null && Number.isFinite(Number(rawTotal))
				? Number(rawTotal)
				: price * qty;
		const rawDiscount = s.discountRub;
		const discount =
			rawDiscount !== undefined && rawDiscount !== null && Number.isFinite(Number(rawDiscount))
				? Number(rawDiscount)
				: 0;
		return {
			id: s.id?.trim() || `cs-${idx}`,
			name: s.title?.trim() || s.name?.trim() || s.serviceName?.trim() || "Стоматологическая услуга",
			code804n: s.code804n?.trim() || s.code?.trim() || "",
			quantity: qty,
			priceRub: price,
			discountRub: discount,
			amountRub: total,
			...(tooth !== undefined ? { toothNumber: tooth } : {}),
		};
	});
}
