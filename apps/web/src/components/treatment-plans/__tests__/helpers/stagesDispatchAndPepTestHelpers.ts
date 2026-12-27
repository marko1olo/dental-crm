import { parseKopecks } from "@dental/shared";
import type { TreatmentPlanStage, TreatmentPlanTier } from "../../types";

export const sampleStage: TreatmentPlanStage = {
	id: "stage-1",
	stageNumber: 1,
	stageKind: "stage_1_therapy",
	title: "Профессиональная гигиена и санация полости рта",
	subtitle: "Гигиенический протокол",
	clinicalGoal: "Устранение наддесневых и поддесневых зубных отложений",
	estimatedWeeks: 1,
	estimatedVisits: 1,
	totalRub: 6500,
	totalKopecks: parseKopecks(6500),
	items: [
		{
			id: "item-1",
			serviceCode: "A16.07.051",
			code804n: "A16.07.051",
			name: "Профессиональная гигиена полости рта и ультразвуковое удаление зубных отложений",
			category: "hygiene",
			toothNumber: undefined,
			quantity: 1,
			unitPriceRub: 6500,
			priceRub: 6500,
			discountRub: 0,
			stageKind: "stage_1_therapy",
		},
	],
};

export const sampleTier: TreatmentPlanTier = {
	tierId: "standard",
	title: "Комплексный стандартный план",
	subtitle: "Оптимальный протокол",
	badge: "Стандарт",
	badgeClass: "badge-teal",
	borderClass: "border-teal",
	isRecommended: true,
	totalRub: 6500,
	totalKopecks: 650000,
	durationWeeks: 1,
	durationVisits: 1,
	warrantyYears: 2,
	materialsHeadline: "Премиальные материалы",
	materialsList: ["EMS AirFlow Prophylaxis"],
	keyAdvantages: ["Безболезненно", "Эффективно"],
	stages: [sampleStage],
	itemsCount: 1,
	ndflRefundRub: 845,
	priceWithNdflRefundRub: 5655,
	monthlyInstallment12Rub: 541,
};
