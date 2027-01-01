import {
	type Ffd12PaymentMethod,
	type Ffd12PaymentSubject,
	type Ffd12VatRate,
	type Kopecks,
	VAT_RATE_LABELS_RU,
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

export function formatReceiptVatLabel(vatRate: Ffd12VatRate | string | undefined): string {
	if (!vatRate || vatRate === "vat_none" || vatRate === "none") {
		return "Без НДС";
	}
	return Object.prototype.hasOwnProperty.call(VAT_RATE_LABELS_RU, vatRate)
		? VAT_RATE_LABELS_RU[vatRate as Ffd12VatRate]
		: "Без НДС";
}

export function mapTreatmentItemsToFiscalReceipt(
	items: readonly (TreatmentPlanItem | Order804nFiscalReceiptItem)[],
	paymentMethod: Ffd12PaymentMethod = "full_payment",
	/** Розничная ставка НДС из налогового профиля клиники (дефолт РФ с 01.01.2026: "vat_22"). */
	retailDefaultVatRate: Ffd12VatRate = "vat_22",
) {
	const resultItems: Order804nFiscalReceiptItem[] = [];
	const zeroKop = toExactKopecks(0);
	let vat20Kopecks: Kopecks = zeroKop;
	let vat22Kopecks: Kopecks = zeroKop;
	let vatNoneKopecks: Kopecks = zeroKop;
	let retailTotalKopecks: Kopecks = zeroKop;
	let medicalTotalKopecks: Kopecks = zeroKop;
	const vatByRateKopecks: Partial<Record<Ffd12VatRate, Kopecks>> = {};

	for (const it of items) {
		const qty = Math.max(1, it.quantity || 1);
		const unitPriceRub = it.unitPriceRub || it.priceRub || 0;
		const grossAmountKopecks = multiplyKopecks(parseKopecks(unitPriceRub), qty);
		const netAmountKopecks = toExactKopecks(Math.max(0, grossAmountKopecks - parseKopecks(it.discountRub || 0)));
		const isCertificate = it.category === "certificates" || it.paymentSubject === "payment";
		const isRetail = isRetailCommodityItem({
			name: it.name, category: it.category, paymentSubject: it.paymentSubject, vatRate: it.vatRate, isRetail: it.isRetail,
		});
		const isMarked = isMarkedCommodity(it.name, it.materials);
		const taxCat = isRetail ? "1" : resolveTaxDeductionCategory(it.code804n, it.name);

		let vatRate: Ffd12VatRate;
		let taxRateKopecks: Kopecks;
		let paymentSubject: Ffd12PaymentSubject;

		if (isCertificate) {
			vatRate = it.vatRate ?? "vat_none";
			paymentSubject = it.paymentSubject ?? "payment";
			taxRateKopecks =
				vatRate === "vat_none" || vatRate === "vat_0"
					? zeroKop
					: toExactKopecks(calculateVatKopecks(netAmountKopecks, vatRate));
			retailTotalKopecks = kopecksAdd(retailTotalKopecks, netAmountKopecks);
		} else if (isRetail) {
			vatRate = it.vatRate ?? retailDefaultVatRate;
			paymentSubject = it.paymentSubject ?? "commodity";
			taxRateKopecks =
				vatRate === "vat_none" || vatRate === "vat_0"
					? zeroKop
					: toExactKopecks(calculateVatKopecks(netAmountKopecks, vatRate));
			retailTotalKopecks = kopecksAdd(retailTotalKopecks, netAmountKopecks);
		} else {
			vatRate = "vat_none";
			taxRateKopecks = zeroKop;
			paymentSubject = isMarked ? "goods_with_marking" : "service";
			medicalTotalKopecks = kopecksAdd(medicalTotalKopecks, netAmountKopecks);
		}

		if (vatRate === "vat_none") {
			vatNoneKopecks = kopecksAdd(vatNoneKopecks, netAmountKopecks);
		} else if (taxRateKopecks > 0) {
			vatByRateKopecks[vatRate] = kopecksAdd(vatByRateKopecks[vatRate] ?? zeroKop, taxRateKopecks);
			if (vatRate === "vat_20" || vatRate === "vat_20_120") {
				vat20Kopecks = kopecksAdd(vat20Kopecks, taxRateKopecks);
			} else if (vatRate === "vat_22" || vatRate === "vat_22_122") {
				vat22Kopecks = kopecksAdd(vat22Kopecks, taxRateKopecks);
			}
		}

		resultItems.push({
			id: it.id, name: formatFiscalItemName(it.name, it.code804n, it.toothNumber),
			code804n: it.code804n || (isRetail ? "RETAIL" : ""),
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
	const taxRateKopecks = sumKopecks(resultItems.map((i) => i.taxRateKopecks));
	const hasExpensiveTreatment = resultItems.some((i) => !i.isRetail && i.taxDeductionCategory === "2");
	const taxDeductionSummaryCode: "1" | "2" = hasExpensiveTreatment ? "2" : "1";

	return {
		items: resultItems, totalKopecks, totalRub: kopecksToRubles(totalKopecks),
		grossKopecks, grossRub: kopecksToRubles(grossKopecks),
		taxRateKopecks,
		vat20Kopecks, vat20Rub: kopecksToRubles(vat20Kopecks),
		vat22Kopecks, vat22Rub: kopecksToRubles(vat22Kopecks),
		vatByRateKopecks,
		vatNoneKopecks, vatNoneRub: kopecksToRubles(vatNoneKopecks),
		hasMixedItems: taxRateKopecks > 0 && vatNoneKopecks > 0, retailTotalKopecks, medicalTotalKopecks,
		hasExpensiveTreatment, taxDeductionSummaryCode,
	};
}

function isMarkedCommodity(name?: string, materials?: string): boolean {
	const text = `${name || ""} ${materials || ""}`.toLowerCase();
	return text.includes("импланта") || text.includes("имплантат") || text.includes("анестези") ||
		text.includes("ультракаин") || text.includes("септанест") || text.includes("убистезин") ||
		text.includes("bio-oss") || text.includes("анестетик");
}
