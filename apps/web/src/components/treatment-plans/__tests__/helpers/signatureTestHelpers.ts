import type { TreatmentPlanTier } from "../../types";

export const sampleSignatureTier: TreatmentPlanTier = {
	tierId: "standard",
	title: "Комплексный стандартный план",
	subtitle: "Оптимальный клинический протокол лечения",
	badge: "Рекомендуемый",
	badgeClass: "badge-teal",
	borderClass: "border-teal",
	isRecommended: true,
	totalRub: 125000,
	totalKopecks: 12500000,
	durationWeeks: 4,
	durationVisits: 5,
	warrantyYears: 3,
	materialsHeadline: "Премиальные наногибридные композиты",
	materialsList: ["Filtek Supreme XTE", "Gradia Direct"],
	keyAdvantages: ["Долговечность", "Высокая эстетика", "Гарантия 3 года"],
	stages: [],
	itemsCount: 4,
	ndflRefundRub: 16250,
	priceWithNdflRefundRub: 108750,
	monthlyInstallment12Rub: 10416,
};
