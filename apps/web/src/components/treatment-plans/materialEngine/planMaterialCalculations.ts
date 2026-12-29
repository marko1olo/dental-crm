/**
 * apps/web/src/components/treatment-plans/materialEngine/planMaterialCalculations.ts
 *
 * Расчет суммарной себестоимости плана и генерация Акта выполненных работ.
 */

import {
	calculateKopecksSharePercent,
	formatDateKeyInTimeZone,
	formatShortEntityCode,
	kopecksSub,
	kopecksToRubles,
	resolveValidIanaTimeZone,
	sumKopecks,
	toExactKopecks,
} from "@dental/shared";
import type {
	CompletedWorksActAndWriteOffData,
	StageMaterialCostSummary,
	TreatmentPlanStage,
} from "../types";
import { type InventoryItemLookup } from "./inventoryMatching";
import {
	calculateStageMaterialRequirements,
	type StageMaterialCalculationOptions,
} from "./stageMaterialCalculations";

export function calculatePlanTotalMaterialCost(
	stages: readonly TreatmentPlanStage[],
	inventoryItems?: readonly InventoryItemLookup[],
	options?: StageMaterialCalculationOptions,
) {
	const summaries = stages.map((s) =>
		calculateStageMaterialRequirements(s, inventoryItems, options),
	);
	const totalMaterialsCostKopecks = sumKopecks(summaries.map((s) => s.totalMaterialsCostKopecks));
	const totalMaterialsCostRub = Math.round(kopecksToRubles(totalMaterialsCostKopecks));
	const totalServiceRevenueKopecks = sumKopecks(summaries.map((s) => s.serviceRevenueKopecks));
	const totalServiceRevenueRub = Math.round(kopecksToRubles(totalServiceRevenueKopecks));
	const totalGrossMarginKopecks = toExactKopecks(
		Math.max(0, kopecksSub(totalServiceRevenueKopecks, totalMaterialsCostKopecks)),
	);
	const totalGrossMarginRub = Math.round(kopecksToRubles(totalGrossMarginKopecks));
	const overallMarginPercent = calculateKopecksSharePercent(
		totalGrossMarginKopecks,
		totalServiceRevenueKopecks,
		0,
	);
	const totalDeficitItemsCount = summaries.reduce((acc, s) => acc + s.deficitCount, 0);

	return {
		summaries,
		totalMaterialsCostKopecks,
		totalMaterialsCostRub,
		totalServiceRevenueKopecks,
		totalServiceRevenueRub,
		totalGrossMarginKopecks,
		totalGrossMarginRub,
		overallMarginPercent,
		totalDeficitItemsCount,
	};
}

export function generateCompletedWorksActAndWriteOff(params: {
	readonly stage: TreatmentPlanStage;
	readonly contractNumber: string;
	readonly patientId: string;
	readonly patientName: string;
	readonly doctorFullName: string;
	readonly clinicName: string;
	readonly inventoryItems?: readonly InventoryItemLookup[] | undefined;
	readonly customActNumber?: string | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly now?: Date | undefined;
	readonly materialCostOptions?: StageMaterialCalculationOptions | undefined;
}): CompletedWorksActAndWriteOffData {
	const {
		stage,
		contractNumber,
		patientId,
		patientName,
		doctorFullName,
		clinicName,
		inventoryItems,
		customActNumber,
		clinicTimezone,
		now: nowParam,
		materialCostOptions,
	} = params;

	const summary = calculateStageMaterialRequirements(stage, inventoryItems, materialCostOptions);
	const resolvedTz = resolveValidIanaTimeZone(clinicTimezone, "Europe/Moscow");
	const instant = nowParam ?? new Date();
	const todayYmd = formatDateKeyInTimeZone(instant, resolvedTz);
	const actDate = new Intl.DateTimeFormat("ru-RU", { timeZone: resolvedTz }).format(instant);
	const patientShortCode = formatShortEntityCode(patientId, 6).replace(/^-+/, "");
	const actNumber =
		customActNumber ||
		`ACT-${todayYmd.slice(0, 4)}-${stage.stageNumber}${patientShortCode ? `-${patientShortCode}` : ""}`;

	return {
		actNumber,
		actDate,
		contractNumber,
		patientId,
		patientName,
		doctorFullName,
		clinicName,
		stageNumber: stage.stageNumber,
		stageTitle: stage.title,
		completedProcedures: stage.items,
		writtenOffMaterials: summary.items,
		totalServiceRub: stage.totalRub,
		totalServiceKopecks: stage.totalKopecks,
		totalMaterialCostRub: summary.totalMaterialsCostRub,
		totalMaterialCostKopecks: summary.totalMaterialsCostKopecks,
		marginRub: summary.grossMarginRub,
		marginPercent: summary.marginPercent,
		status: "draft",
		createdAtIso: instant.toISOString(),
	};
}
