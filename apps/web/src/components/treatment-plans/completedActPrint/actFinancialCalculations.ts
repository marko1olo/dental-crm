/**
 * apps/web/src/components/treatment-plans/completedActPrint/actFinancialCalculations.ts
 *
 * Точный копеечный расчет сумм услуг, материалов и сумма прописью.
 */

import {
	type Kopecks,
	kopecksToRubles,
	kopecksToWordsRu,
	parseStrictRublesToKopecks,
	toExactKopecks,
} from "@dental/shared";
import type { CompletedWorksActAndWriteOffData } from "../types";

function rubToBigIntKopecks(rawRub: number | null | undefined): bigint {
	if (typeof rawRub !== "number" || !Number.isFinite(rawRub)) return 0n;
	const parsed = parseStrictRublesToKopecks(rawRub);
	return parsed === null ? 0n : BigInt(parsed);
}

function multiplyKopecksBigIntByQuantity(unitKop: bigint, quantity: number): bigint {
	if (!Number.isFinite(quantity) || quantity <= 0 || unitKop === 0n) return 0n;
	if (Number.isInteger(quantity)) return unitKop * BigInt(quantity);
	const qtyStr = quantity.toString();
	if (!/^\d+\.\d+$/.test(qtyStr)) {
		throw new RangeError(`Недопустимый формат количества услуги: ${qtyStr}`);
	}
	const [intPart = "0", fracPart = ""] = qtyStr.split(".");
	const scale = 10n ** BigInt(fracPart.length);
	const qtyScaled = BigInt(intPart + fracPart);
	const product = unitKop * qtyScaled;
	const isNegative = product < 0n;
	const abs = isNegative ? -product : product;
	const rounded = (abs + scale / 2n) / scale;
	return isNegative ? -rounded : rounded;
}

function resolveExplicitKopecksBigInt(
	explicitKopecks: number | bigint | null | undefined,
	fallbackRub: number | null | undefined,
): bigint {
	if (typeof explicitKopecks === "bigint") return explicitKopecks;
	if (typeof explicitKopecks === "number" && Number.isFinite(explicitKopecks) && Number.isInteger(explicitKopecks)) {
		return BigInt(explicitKopecks);
	}
	return rubToBigIntKopecks(fallbackRub);
}

export function calculateActFinancials(actData: CompletedWorksActAndWriteOffData) {
	const grossServicesKopecksBig = actData.completedProcedures.reduce<bigint>((acc, it) => {
		const unitKop = rubToBigIntKopecks(it.unitPriceRub ?? it.priceRub);
		return acc + multiplyKopecksBigIntByQuantity(unitKop, it.quantity);
	}, 0n);
	const discountTotalKopecksBig = actData.completedProcedures.reduce<bigint>((acc, it) => {
		return acc + rubToBigIntKopecks(it.discountRub);
	}, 0n);

	const netServicesKopecksBig = resolveExplicitKopecksBigInt(
		actData.totalServiceKopecks,
		actData.totalServiceRub,
	);
	const netMaterialKopecksBig = resolveExplicitKopecksBigInt(
		actData.totalMaterialCostKopecks,
		actData.totalMaterialCostRub,
	);

	const grossServicesKopecks: Kopecks = toExactKopecks(grossServicesKopecksBig);
	const discountTotalKopecks: Kopecks = toExactKopecks(discountTotalKopecksBig);
	const netServicesKopecks: Kopecks = toExactKopecks(netServicesKopecksBig);
	const netMaterialKopecks: Kopecks = toExactKopecks(netMaterialKopecksBig);

	const grossServicesRub = kopecksToRubles(grossServicesKopecksBig);
	const discountTotalRub = kopecksToRubles(discountTotalKopecksBig);
	const netServicesRub = kopecksToRubles(netServicesKopecksBig);
	const netMaterialRub = kopecksToRubles(netMaterialKopecksBig);

	const servicesInWords = kopecksToWordsRu(netServicesKopecksBig);
	const materialsInWords = kopecksToWordsRu(netMaterialKopecksBig);

	const hasDeficit = actData.writtenOffMaterials.some((m) => m.isDeficit);

	return {
		grossServicesKopecks,
		discountTotalKopecks,
		grossServicesRub,
		discountTotalRub,
		netServicesRub,
		netServicesKopecks,
		netMaterialRub,
		netMaterialKopecks,
		servicesInWords,
		materialsInWords,
		hasDeficit,
	};
}
