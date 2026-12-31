import {
	calculateStaged304030Schedule,
	kopecksToRubles,
	percentageOfKopecks,
	rublesToKopecks,
	sumKopecks,
	toExactKopecks,
	type Synthesize3TierPlanResponse,
	type ThreeTierId,
	type ThreeTierStage,
	type TreatmentPlanTierVariant,
} from "@dental/shared";
import { calculateNdflDeduction } from "../treatmentPlanPricingEngine";
import { formatWarrantyYearsText } from "../types/planStageTypes";
import type {
	TreatmentPlanItem,
	TreatmentPlanStage,
	TreatmentPlanStageKind,
	TreatmentPlanTier,
	TreatmentPlanTierId,
} from "../treatmentPlanTypes";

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

export interface NormalizedThreeTierItem {
	readonly key: string;
	readonly title: string;
	readonly toothNumber: number | null;
	readonly surfaces: readonly string[];
	readonly totalKopecks: number;
	readonly sourceVisionFindingId: string | null;
	readonly clinicalReasonRu: string | null;
}

export interface NormalizedThreeTierStage {
	readonly stageOrder: number;
	readonly titleRu: string;
	readonly specialtyRu: string;
	readonly subtotalKopecks: number;
	readonly items: readonly NormalizedThreeTierItem[];
}

export interface NormalizedThreeTierOption {
	readonly tierId: ThreeTierId;
	readonly labelRu: string;
	readonly shortLabelRu: string;
	readonly materialFocusRu: string;
	readonly isRecommended: boolean;
	readonly warrantyLabelRu: string;
	readonly visitCount: number;
	readonly durationLabelRu: string;
	readonly totalKopecks: number;
	readonly discount5PayKopecks: number;
	readonly stagedStart30Kopecks: number;
	readonly stagedMid40Kopecks: number;
	readonly stagedEnd30Kopecks: number;
	readonly ndfl13DeductionKopecks: number;
	readonly itemsCount: number;
	readonly highlightedTeeth: readonly number[];
	readonly stages: readonly NormalizedThreeTierStage[];
	readonly rawVariant?: TreatmentPlanTierVariant | undefined;
}

function toCanonicalTierId(raw: TreatmentPlanTierId): ThreeTierId {
	if (raw === "economy" || raw === "premium") return raw;
	return "optimum";
}

function getShortLabel(tierId: ThreeTierId, title?: string): string {
	if (tierId === "economy") return "Эконом";
	if (tierId === "optimum") return "Оптимум";
	if (tierId === "premium") return "Премиум";
	return title || "План";
}

export function normalizeThreeTierComparisonInput(params: {
	readonly data?: Synthesize3TierPlanResponse | null | undefined;
	readonly tiers?: readonly TreatmentPlanTier[] | undefined;
}): readonly NormalizedThreeTierOption[] {
	const dataHasContent = Boolean(
		params.data?.tiers.some(
			(variant) =>
				toExactKopecks(variant.totalKopecks) > 0 ||
				variant.stages.some((st) => st.items.length > 0),
		),
	);
	if (params.data && params.data.tiers.length > 0 && (dataHasContent || !params.tiers?.length)) {
		return params.data.tiers.map((variant) => {
			const totalKopecks = toExactKopecks(variant.totalKopecks);
			const discountKopecks = percentageOfKopecks(totalKopecks, 500);
			const staged = calculateStaged304030Schedule(totalKopecks, true);
			return {
				tierId: variant.tierId,
				labelRu: variant.labelRu,
				shortLabelRu: getShortLabel(variant.tierId, variant.labelRu),
				materialFocusRu: variant.materialFocusRu,
				isRecommended: variant.isRecommended,
				warrantyLabelRu:
					variant.warrantyMonths === 0
						? "Без отдельной гарантии"
						: variant.warrantyMonths >= 12 && variant.warrantyMonths % 12 === 0
							? `Гарантия ${formatWarrantyYearsText(variant.warrantyMonths / 12)}`
							: `Гарантия ${variant.warrantyMonths} мес.`,
				visitCount: variant.visitCount,
				durationLabelRu: `~${variant.totalDurationDays} дн.`,
				totalKopecks,
				discount5PayKopecks: Math.max(0, totalKopecks - discountKopecks),
				stagedStart30Kopecks: staged.stage1AdvanceTherapyKopecks,
				stagedMid40Kopecks: staged.stage2SurgeryImplantKopecks,
				stagedEnd30Kopecks: staged.stage3OrthopedicsKopecks,
				ndfl13DeductionKopecks: toExactKopecks(variant.ndfl13DeductionKopecks),
				itemsCount: variant.stages.reduce((acc, st) => acc + st.items.length, 0),
				highlightedTeeth: variant.highlightedTeeth,
				stages: variant.stages.map((st) => ({
					stageOrder: st.stageOrder,
					titleRu: st.titleRu,
					specialtyRu: st.specialtyRu,
					subtotalKopecks: toExactKopecks(st.subtotalKopecks),
					items: st.items.map((it, idx) => ({
						key: `${it.serviceCatalogItemId}-${it.toothNumber ?? "arch"}-${idx}`,
						title: it.title,
						toothNumber: it.toothNumber,
						surfaces: it.surfaces,
						totalKopecks: toExactKopecks(it.totalKopecks),
						sourceVisionFindingId: it.sourceVisionFindingId,
						clinicalReasonRu: it.clinicalReasonRu,
					})),
				})),
				rawVariant: variant,
			};
		});
	}

	if (!params.tiers || params.tiers.length === 0) {
		return [];
	}

	return params.tiers.map((tier) => {
		const canonicalId = toCanonicalTierId(tier.tierId);
		const totalKopecks =
			typeof tier.totalKopecks === "number" && Number.isFinite(tier.totalKopecks)
				? toExactKopecks(tier.totalKopecks)
				: rublesToKopecks(tier.totalRub || 0);
		const discountKopecks = percentageOfKopecks(totalKopecks, 500);
		const staged = calculateStaged304030Schedule(totalKopecks, true);
		const ndflDetails =
			tier.ndflDetails ?? calculateNdflDeduction(totalKopecks, false);
		const warrantyLabelRu =
			typeof tier.warrantyYears === "number"
				? tier.warrantyYears === 0
					? "Без отдельной гарантии"
					: `Гарантия ${formatWarrantyYearsText(tier.warrantyYears)}`
				: tier.warrantyYears
					? `Гарантия: ${tier.warrantyYears}`
					: "Гарантия клиники";
		const itemsCount =
			typeof tier.itemsCount === "number"
				? tier.itemsCount
				: tier.stages.reduce((acc, st) => acc + st.items.length, 0);
		const visitCount =
			typeof tier.durationVisits === "number"
				? tier.durationVisits
				: Math.max(1, tier.stages.reduce((acc, st) => acc + (st.estimatedVisits || 1), 0));
		const durationLabelRu =
			typeof tier.durationWeeks === "number" && tier.durationWeeks > 0
				? `~${tier.durationWeeks} нед.`
				: "";

		return {
			tierId: canonicalId,
			labelRu: tier.title,
			shortLabelRu: getShortLabel(canonicalId, tier.title),
			materialFocusRu: tier.materialsHeadline || tier.subtitle || "",
			isRecommended: Boolean(tier.isRecommended),
			warrantyLabelRu,
			visitCount,
			durationLabelRu,
			totalKopecks,
			discount5PayKopecks: Math.max(0, totalKopecks - discountKopecks),
			stagedStart30Kopecks: staged.stage1AdvanceTherapyKopecks,
			stagedMid40Kopecks: staged.stage2SurgeryImplantKopecks,
			stagedEnd30Kopecks: staged.stage3OrthopedicsKopecks,
			ndfl13DeductionKopecks: rublesToKopecks(ndflDetails.refundRub),
			itemsCount,
			highlightedTeeth: [],
			stages: tier.stages.map((st) => ({
				stageOrder: st.stageNumber,
				titleRu: st.title,
				specialtyRu: st.subtitle || st.title,
				subtotalKopecks:
					typeof st.totalKopecks === "number"
						? toExactKopecks(st.totalKopecks)
						: rublesToKopecks(st.totalRub || 0),
				items: st.items.map((it, idx) => {
					const itemKopecks =
						typeof it.amountKopecks === "number"
							? toExactKopecks(it.amountKopecks)
							: rublesToKopecks((it.priceRub || 0) * (it.quantity || 1));
					return {
						key: `${it.id}-${it.toothNumber ?? "arch"}-${idx}`,
						title: it.name,
						toothNumber: typeof it.toothNumber === "number" ? it.toothNumber : null,
						surfaces: [],
						totalKopecks: itemKopecks,
						sourceVisionFindingId: null,
						clinicalReasonRu: it.clinicalRationale ?? null,
					};
				}),
			})),
		};
	});
}
