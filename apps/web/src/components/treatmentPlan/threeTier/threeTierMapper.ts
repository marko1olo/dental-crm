import {
	kopecksToRubles,
	sumKopecks,
	toExactKopecks,
	type Synthesize3TierPlanResponse,
	type ThreeTierId,
	type ThreeTierStage,
	type TreatmentPlanTierVariant,
} from "@dental/shared";
import type {
	TreatmentPlanItem,
	TreatmentPlanStage,
	TreatmentPlanStageKind,
	TreatmentPlanTier,
} from "../../treatment-plans/treatmentPlanTypes";

const STAGE_KIND_BY_SPECIALTY: ReadonlyArray<{
	readonly match: RegExp;
	readonly kind: TreatmentPlanStageKind;
}> = [
	{ match: /терап|гигиен|эндо/i, kind: "stage_1_therapy" },
	{ match: /хирург|имплант/i, kind: "stage_2_surgery" },
	{ match: /ортопед/i, kind: "stage_3_orthopedics" },
	{ match: /ортодонт/i, kind: "stage_4_orthodontics" },
	{ match: /пародонт/i, kind: "stage_5_periodontics" },
];

function resolveStageKind(specialtyRu: string): TreatmentPlanStageKind {
	for (const entry of STAGE_KIND_BY_SPECIALTY) {
		if (entry.match.test(specialtyRu)) {
			return entry.kind;
		}
	}
	return "stage_custom";
}

function mapStageToStudioStage(
	stage: ThreeTierStage,
	tierId: ThreeTierId,
): TreatmentPlanStage {
	const stageKind = resolveStageKind(stage.specialtyRu);
	const items: TreatmentPlanItem[] = stage.items.map((item, idx) => {
		const unitKopecks = toExactKopecks(item.unitPriceKopecks);
		const totalKopecks = toExactKopecks(item.totalKopecks);
		return {
			id: `v6-${tierId}-${stage.stageOrder}-${idx}-${item.serviceCode}`,
			priceId: item.serviceCatalogItemId,
			serviceCode: item.serviceCode,
			name: item.title,
			category: item.specialty ?? stage.specialtyRu,
			...(item.toothNumber !== null ? { toothNumber: item.toothNumber } : {}),
			priceRub: kopecksToRubles(totalKopecks),
			unitPriceRub: kopecksToRubles(unitKopecks),
			totalPriceRub: kopecksToRubles(totalKopecks),
			priceKopecks: unitKopecks,
			amountKopecks: totalKopecks,
			discountRub: 0,
			quantity: item.quantity,
			stageKind,
			stageNumber: stage.stageOrder,
			fromCatalog: true,
			clinicalRationale: item.clinicalReasonRu,
			isCompleted: false,
		};
	});

	const subtotalKopecks = toExactKopecks(
		sumKopecks(stage.items.map((it) => it.totalKopecks)),
	);
	const estimatedWeeks = Math.max(1, Math.ceil(stage.estimatedDays / 7));

	return {
		id: `v6-stage-${tierId}-${stage.stageOrder}`,
		stageNumber: stage.stageOrder,
		stageKind,
		title: stage.titleRu,
		subtitle: stage.specialtyRu,
		clinicalGoal: stage.titleRu,
		items,
		totalRub: kopecksToRubles(subtotalKopecks),
		totalKopecks: subtotalKopecks,
		estimatedVisits: stage.visitEstimate,
		estimatedWeeks,
		serviceCatalogCodes: stage.items.map((it) => it.serviceCode),
		status: "draft",
	};
}

export function mapThreeTierVariantToStages(
	variant: TreatmentPlanTierVariant,
): readonly TreatmentPlanStage[] {
	return variant.stages.map((st) => mapStageToStudioStage(st, variant.tierId));
}

export function mapSynthesized3TierResponseToStudioTiers(
	response: Synthesize3TierPlanResponse,
): readonly TreatmentPlanTier[] {
	return response.tiers.map((variant) => {
		const stages = mapThreeTierVariantToStages(variant);
		const totalKopecks = toExactKopecks(variant.totalKopecks);
		const ndflRefundKopecks = toExactKopecks(variant.ndfl13DeductionKopecks);
		const netAfterNdflKopecks = toExactKopecks(variant.netAfterNdflKopecks);
		const monthlyInstallmentKopecks = toExactKopecks(
			variant.monthlyInstallmentKopecks,
		);
		const warrantyYears = Math.max(1, Math.round(variant.warrantyMonths / 12));
		const durationWeeks = Math.max(1, Math.ceil(variant.totalDurationDays / 7));

		return {
			tierId: variant.tierId,
			title: variant.labelRu.replace("★ ", ""),
			subtitle: variant.materialFocusRu,
			...(variant.isRecommended ? { badge: "Рекомендуем врачом" } : {}),
			isRecommended: variant.isRecommended,
			totalRub: kopecksToRubles(totalKopecks),
			totalKopecks,
			amountKopecks: totalKopecks,
			durationWeeks,
			durationVisits: variant.visitCount,
			warrantyYears,
			materialsHeadline: variant.materialFocusRu,
			stages,
			itemsCount: stages.reduce((acc, s) => acc + s.items.length, 0),
			ndflRefundRub: kopecksToRubles(ndflRefundKopecks),
			priceWithNdflRefundRub: kopecksToRubles(netAfterNdflKopecks),
			monthlyInstallment12Rub: kopecksToRubles(monthlyInstallmentKopecks),
		};
	});
}
