/**
 * index.ts — публичный интерфейс модуля планов лечения и финансовой оценки DENTE CRM.
 */

export * from "./types";
export type { ToothData } from "./types";
export {
	treatmentPlanItemSchema,
	treatmentPlanStageSchema,
	treatmentPlanSchema,
	type TreatmentPlan,
	type PlanPriceCatalogItem,
	kopecksToRub,
	rubToKopecks,
	formatRubles,
	isPlanPriceImmutable,
} from "./treatmentPlanTypes";
export { calculateChairsideInstallments } from "./treatmentPlanPricingEngine";
export * from "./treatmentPlanStagesEngine";
export * from "./treatmentPlanMaterialEngine";
export * from "./threeTier";
export * from "./TreatmentPlanSignatureModal";
export * from "./TreatmentPlanContractPrint";
export {
	TreatmentRoadmapPrintSvg,
	buildTreatmentRoadmapLayout,
	buildTreatmentRoadmapPrintSvgHtml,
	mapTreatmentPlanStagesToRoadmap,
	type TreatmentRoadmapConnector,
	type TreatmentRoadmapLayout,
	type TreatmentRoadmapLayoutCard,
	type TreatmentRoadmapPrintLabels,
	type TreatmentRoadmapPrintSvgProps,
	type TreatmentRoadmapStageInput,
	type TreatmentRoadmapStageStatus,
} from "./TreatmentRoadmapPrintSvg";
export * from "./completedActPrint";
export { TreatmentPlanStudioModal as TreatmentPlanPresenterModal } from "./TreatmentPlanStudioModal";
export { isMicroConsumable } from "./treatmentPlanConsumables";
export * from "./bundlesEngine";
export * from "./autoGenerator";
export * from "./planPricing";
export * from "./treatmentPlanTherapyNorms";
export * from "./treatmentPlanSurgicalNorms";
export * from "./treatmentPlanActFormatters";
export * from "./actHeader";
export * from "./actMaterialsTable";
export * from "./actSignatures";
export * from "./treatmentPlanPricingEngine";
export * from "./TreatmentPlanStudioModal";
export * from "./treatmentPlanCatalogData";
