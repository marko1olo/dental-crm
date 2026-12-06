import {
	type Ffd12PaymentMethod,
	type Ffd12PaymentSubject,
	type Ffd12VatRate,
	type Kopecks,
	calculateVatKopecks,
	isRetailCommodityItem,
	kopecksAdd,
	kopecksToRubles,
	multiplyKopecks,
	parseKopecks,
	sumKopecks,
	toExactKopecks,
} from "@dental/shared";
import type { TreatmentPlanItem } from "../../treatment-plans/types";
import { TREATMENT_STAGE_LABELS, type Order804nFiscalReceiptItem } from "./types";
import { formatFiscalItemName, resolveTaxDeductionCategory } from "./taxAndMathHelpers";

export function mapTreatmentItemsToFiscalReceipt(
	items: readonly (TreatmentPlanItem | Order804nFiscalReceiptItem)[],
	paymentMethod: Ffd12PaymentMethod = "full_payment",
) {
	const resultItems: Order804nFiscalReceiptItem[] = [];
	const zeroKop = toExactKopecks(0);
	let vat20Kopecks: Kopecks = zeroKop;
	let vatNoneKopecks: Kopecks = zeroKop;
	let retailTotalKopecks: Kopecks = zeroKop;
	let medicalTotalKopecks: Kopecks = zeroKop;

	for (const it of items) {
		const qty = Math.max(1, it.quantity || 1);
		const unitPriceRub = it.unitPriceRub || it.priceRub || 0;
		const grossAmountKopecks = multiplyKopecks(parseKopecks(unitPriceRub), qty);
		const netAmountKopecks = toExactKopecks(Math.max(0, grossAmountKopecks - parseKopecks(it.discountRub || 0)));
		const isRetail = isRetailCommodityItem({
			name: it.name, category: it.category, paymentSubject: it.paymentSubject, vatRate: it.vatRate, isRetail: it.isRetail,
		});
		const isMarked = isMarkedCommodity(it.name, it.materials);
		const taxCat = isRetail ? "1" : resolveTaxDeductionCategory(it.code804n, it.name);

		let vatRate: Ffd12VatRate;
		let taxRateKopecks: Kopecks;
		let paymentSubject: Ffd12PaymentSubject;

		if (isRetail) {
			vatRate = it.vatRate || "vat_20";
			paymentSubject = it.paymentSubject || (it.category === "certificates" ? "payment" : "commodity");
			taxRateKopecks = vatRate === "vat_none" ? zeroKop : toExactKopecks(calculateVatKopecks(netAmountKopecks, "vat_20"));
			retailTotalKopecks = kopecksAdd(retailTotalKopecks, netAmountKopecks);
			if (vatRate === "vat_20") vat20Kopecks = kopecksAdd(vat20Kopecks, taxRateKopecks);
			else vatNoneKopecks = kopecksAdd(vatNoneKopecks, netAmountKopecks);
		} else {
			vatRate = "vat_none";
			taxRateKopecks = zeroKop;
			paymentSubject = isMarked ? "goods_with_marking" : "service";
			medicalTotalKopecks = kopecksAdd(medicalTotalKopecks, netAmountKopecks);
			vatNoneKopecks = kopecksAdd(vatNoneKopecks, netAmountKopecks);
		}

		resultItems.push({
			id: it.id, name: formatFiscalItemName(it.name, it.code804n, it.toothNumber),
			code804n: it.code804n || (isRetail ? "RETAIL" : "A16.07.002"),
			...(it.toothNumber !== undefined ? { toothNumber: it.toothNumber } : {}),
			quantity: qty, unitPriceRub, unitPriceKopecks: parseKopecks(unitPriceRub),
			discountRub: it.discountRub || 0, discountKopecks: parseKopecks(it.discountRub || 0),
			grossRub: kopecksToRubles(grossAmountKopecks), grossKopecks: grossAmountKopecks,
			amountRub: kopecksToRubles(netAmountKopecks), amountKopecks: netAmountKopecks,
			vatRate, taxRateKopecks, paymentSubject, paymentMethod, quantityMeasure: "piece",
			taxDeductionCategory: taxCat, stageKind: it.stageKind,
			stageCategoryTitle: (it.stageKind ? TREATMENT_STAGE_LABELS[it.stageKind] : undefined) || it.category || (isRetail ? "Витрина ресепшена (гигиена)" : "Стоматологическое лечение"),
			isMarkedItem: isMarked, matchedTradeName: isMarked ? it.name : undefined, isRetail, barcode: it.barcode, sku: it.sku,
		});
	}

	const totalKopecks = sumKopecks(resultItems.map((i) => i.amountKopecks));
	const grossKopecks = sumKopecks(resultItems.map((i) => i.grossKopecks));
	const hasExpensiveTreatment = resultItems.some((i) => !i.isRetail && i.taxDeductionCategory === "2");
	const taxDeductionSummaryCode: "1" | "2" = hasExpensiveTreatment ? "2" : "1";

	return {
		items: resultItems, totalKopecks, totalRub: kopecksToRubles(totalKopecks),
		grossKopecks, grossRub: kopecksToRubles(grossKopecks),
		taxRateKopecks: sumKopecks(resultItems.map((i) => i.taxRateKopecks)),
		vat20Kopecks, vat20Rub: kopecksToRubles(vat20Kopecks), vatNoneKopecks, vatNoneRub: kopecksToRubles(vatNoneKopecks),
		hasMixedItems: vat20Kopecks > 0 && vatNoneKopecks > 0, retailTotalKopecks, medicalTotalKopecks,
		hasExpensiveTreatment, taxDeductionSummaryCode,
	};
}

function isMarkedCommodity(name?: string, materials?: string): boolean {
	const text = `${name || ""} ${materials || ""}`.toLowerCase();
	return text.includes("импланта") || text.includes("имплантат") || text.includes("анестези") ||
		text.includes("ультракаин") || text.includes("септанест") || text.includes("убистезин") ||
		text.includes("bio-oss") || text.includes("анестетик");
}
