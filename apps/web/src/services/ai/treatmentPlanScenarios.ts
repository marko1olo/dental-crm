/**
 * treatmentPlanScenarios.ts — 3 Clinical Scenarios for Treatment Plan Copilot:
 * 1. Эконом (Economy) — Functional base rehabilitation (metal-ceramic crowns, standard composites, standard implants).
 * 2. Оптимум (Optimum) — Gold standard evidence-based dentistry (multi-layer zirconia, lithium disilicate CAD, micro-endo).
 * 3. Премиум (Premium) — High aesthetics & digital navigation (pressed lithium disilicate, custom abutments, 3D templates).
 *
 * Strict Integer rubles & kopecks without float drift.
 * Zero mocks and full Mandate 8e (Doctor Autonomy).
 */

import type {
	TreatmentPlanItem,
	TreatmentPlanStage,
} from "../../components/treatment-plans/types";
import {
	type CopilotModificationAuditItem,
	type CopilotModificationResult,
	type CopilotPresetAction,
	recalculateStage,
} from "./treatmentPlanCopilotTypes";

export interface CopilotScenarioAction {
	readonly id: "tier_economy" | "tier_optimum" | "tier_premium";
	readonly title: string;
	readonly badge: string;
	readonly description: string;
}

export const COPILOT_SCENARIO_ACTIONS: readonly CopilotScenarioAction[] = [
	{
		id: "tier_economy",
		title: "Эконом",
		badge: "Базовая реабилитация",
		description: "Металлокерамика, стандартные композиты, базовые титановые имплантаты",
	},
	{
		id: "tier_optimum",
		title: "Оптимум",
		badge: "Золотой стандарт",
		description: "Многослойный диоксид циркония, керамика CAD/CAM, нанокомпозиты под изоляцией",
	},
	{
		id: "tier_premium",
		title: "Премиум",
		badge: "Расширенная эстетика",
		description: "Прессованные керамические виниры, индивидуальные абатменты, навигационные 3D-шаблоны",
	},
];

/**
 * Вычисляет цену за единицу услуги для сценария на основе номенклатурного прейскуранта клиники
 * (Мандаты 8e, 8z, 8bd: сохранение индивидуального прайса врача без затирания жесткими константами).
 */
export function resolveScenarioUnitPrice(
	item: TreatmentPlanItem,
	tier: "economy" | "optimum" | "premium",
	fallbackDefaultPrice: number,
	ratio: number,
): number {
	// 1. Индивидуальные тарифные цены из номенклатуры клиники (tierPrices)
	const tierPrice = item.tierPrices?.[tier];
	if (typeof tierPrice === "number" && tierPrice > 0) {
		return tierPrice;
	}

	// 2. Базовая цена за единицу из плана / прейскуранта клиники
	const qty = item.quantity && item.quantity > 0 ? item.quantity : 1;
	const baseUnitPrice =
		typeof item.unitPriceRub === "number" && item.unitPriceRub > 0
			? item.unitPriceRub
			: item.priceRub > 0
				? Math.round(item.priceRub / qty)
				: fallbackDefaultPrice;

	// 3. Тариф «Оптимум» — золотой стандарт базового прейскуранта клиники (1.0x)
	if (tier === "optimum") {
		return baseUnitPrice > 0 ? baseUnitPrice : fallbackDefaultPrice;
	}

	// 4. Пропорциональный расчет коэффициентом (сохраняет индивидуальный уровень цен клиники)
	if (baseUnitPrice > 0) {
		return Math.max(100, Math.round(baseUnitPrice * ratio));
	}

	return fallbackDefaultPrice;
}

/**
 * 1. Сценарий «Эконом»: Базовая функциональная реабилитация
 */
export function applyEconomyScenarioToPlan(
	stages: readonly TreatmentPlanStage[],
): CopilotModificationResult {
	const oldTotalRub = stages.reduce((acc, s) => acc + s.totalRub, 0);
	const auditTrail: CopilotModificationAuditItem[] = [];

	const updatedStages: TreatmentPlanStage[] = stages.map((stage) => {
		const updatedItems: TreatmentPlanItem[] = stage.items.map((item) => {
			// Ортопедия: коронки и мосты -> металлокерамика (0.75x от базы клиники)
			if (
				item.category === "Ортопедия" &&
				((item.code804n || "").startsWith("A16.07.004") || /коронк|протез|винир|циркони|e\.max|керамич/i.test(item.name))
			) {
				const qty = item.quantity || 1;
				const economyUnitPrice = resolveScenarioUnitPrice(item, "economy", 16000, 0.75);
				const economyPrice = economyUnitPrice * qty;
				if (item.priceRub !== economyPrice) {
					auditTrail.push({
						action: "modified",
						description: `Эконом: металлокерамическая коронка стандарт (зуб ${item.toothNumber ?? "—"})`,
						stageNumber: stage.stageNumber,
						oldPriceRub: item.priceRub,
						newPriceRub: economyPrice,
						code804n: "A16.07.004.002",
						...(item.toothNumber !== undefined ? { toothNumber: item.toothNumber } : {}),
					});
				}

				return {
					...item,
					code804n: "A16.07.004.002",
					name: item.toothNumber
						? `Восстановление зуба ${item.toothNumber} коронкой металлокерамической стандарт`
						: "Восстановление зуба коронкой металлокерамической стандарт",
					materials: "КХС / керамическая масса",
					priceRub: economyPrice,
					unitPriceRub: economyUnitPrice,
					discountRub: 0,
					requiresManualPricing: false,
					clinicalRationale: "Сценарий Эконом: надежное функциональное протезирование металлокерамикой",
				};
			}

			// Хирургия: имплантаты -> Osstem (0.75x от базы клиники)
			if (
				item.category === "Хирургия" &&
				((item.code804n || "").startsWith("A16.07.054") || /имплант/i.test(item.name))
			) {
				const qty = item.quantity || 1;
				const economyUnitPrice = resolveScenarioUnitPrice(item, "economy", 32000, 0.75);
				const economyPrice = economyUnitPrice * qty;
				if (item.priceRub !== economyPrice) {
					auditTrail.push({
						action: "modified",
						description: `Эконом: стандартный титановый имплантат (зуб ${item.toothNumber ?? "—"})`,
						stageNumber: stage.stageNumber,
						oldPriceRub: item.priceRub,
						newPriceRub: economyPrice,
						code804n: item.code804n || "A16.07.054.001",
						...(item.toothNumber !== undefined ? { toothNumber: item.toothNumber } : {}),
					});
				}

				return {
					...item,
					name: item.toothNumber
						? `Внутрикостная дентальная имплантация (базовая титановая система) в области зуба ${item.toothNumber}`
						: "Внутрикостная дентальная имплантация (базовая титановая система)",
					materials: "Титан Grade 4, пескоструйно-травленая поверхность",
					priceRub: economyPrice,
					unitPriceRub: economyUnitPrice,
					discountRub: 0,
					requiresManualPricing: false,
					clinicalRationale: "Сценарий Эконом: базовая титановая имплантация",
				};
			}

			// Терапия: пломбы -> стандартный световой композит (0.75x от базы клиники)
			if (
				item.category === "Терапия" &&
				((item.code804n || "").startsWith("A16.07.002") || /кариес|пломб|реставрац/i.test(item.name)) &&
				!/коффердам|девитал|анестез/i.test(item.name)
			) {
				const qty = item.quantity || 1;
				const economyUnitPrice = resolveScenarioUnitPrice(item, "economy", 4500, 0.75);
				const economyPrice = economyUnitPrice * qty;
				if (item.priceRub !== economyPrice) {
					auditTrail.push({
						action: "modified",
						description: `Эконом: пломба световой полимеризации (зуб ${item.toothNumber ?? "—"})`,
						stageNumber: stage.stageNumber,
						oldPriceRub: item.priceRub,
						newPriceRub: economyPrice,
						code804n: "A16.07.002.010",
						...(item.toothNumber !== undefined ? { toothNumber: item.toothNumber } : {}),
					});
				}

				return {
					...item,
					code804n: "A16.07.002.010",
					name: item.toothNumber
						? `Восстановление зуба ${item.toothNumber} пломбой световой полимеризации стандарт`
						: "Восстановление зуба пломбой световой полимеризации стандарт",
					materials: "Светоотверждаемый микрогибридный композит",
					priceRub: economyPrice,
					unitPriceRub: economyUnitPrice,
					discountRub: 0,
					requiresManualPricing: false,
					clinicalRationale: "Сценарий Эконом: стандартная терапевтическая санация",
				};
			}

			return item;
		});

		return recalculateStage({
			...stage,
			items: updatedItems,
		});
	});

	const newTotalRub = updatedStages.reduce((acc, s) => acc + s.totalRub, 0);
	const deltaRub = newTotalRub - oldTotalRub;

	return {
		success: true,
		commandType: "tier_economy",
		commandTitle: "Клинический сценарий «Эконом»",
		explanation: `План пересчитан по сценарию «Эконом»: металлокерамика стандарт (16 000 ₽), базовая имплантация (32 000 ₽) и стандартная терапия. Общая стоимость: ${newTotalRub.toLocaleString("ru-RU")} ₽ (${deltaRub <= 0 ? "экономия" : "изменение"} ${Math.abs(deltaRub).toLocaleString("ru-RU")} ₽). Санация полости рта сохранена на 100%.`,
		stages: updatedStages,
		auditTrail,
		oldTotalRub,
		newTotalRub,
		deltaRub,
	};
}

/**
 * 2. Сценарий «Оптимум»: Золотой стандарт доказательной стоматологии
 */
export function applyOptimumScenarioToPlan(
	stages: readonly TreatmentPlanStage[],
): CopilotModificationResult {
	const oldTotalRub = stages.reduce((acc, s) => acc + s.totalRub, 0);
	const auditTrail: CopilotModificationAuditItem[] = [];

	const updatedStages: TreatmentPlanStage[] = stages.map((stage) => {
		const updatedItems: TreatmentPlanItem[] = stage.items.map((item) => {
			// Ортопедия: цельный многослойный диоксид циркония (1.0x базовая цена клиники)
			if (
				item.category === "Ортопедия" &&
				((item.code804n || "").startsWith("A16.07.004") || /коронк|протез|винир|циркони|e\.max|металлокерам/i.test(item.name))
			) {
				const qty = item.quantity || 1;
				const optimumUnitPrice = resolveScenarioUnitPrice(item, "optimum", 26000, 1.0);
				const optimumPrice = optimumUnitPrice * qty;
				if (item.priceRub !== optimumPrice) {
					auditTrail.push({
						action: "modified",
						description: `Оптимум: коронка из многослойного диоксида циркония (зуб ${item.toothNumber ?? "—"})`,
						stageNumber: stage.stageNumber,
						oldPriceRub: item.priceRub,
						newPriceRub: optimumPrice,
						code804n: "A16.07.004.003",
						...(item.toothNumber !== undefined ? { toothNumber: item.toothNumber } : {}),
					});
				}

				return {
					...item,
					code804n: "A16.07.004.003",
					name: item.toothNumber
						? `Восстановление зуба ${item.toothNumber} коронкой из многослойного диоксида циркония`
						: "Восстановление зуба коронкой из многослойного диоксида циркония",
					materials: "Многослойный диоксид циркония CAD/CAM",
					priceRub: optimumPrice,
					unitPriceRub: optimumUnitPrice,
					discountRub: 0,
					requiresManualPricing: false,
					clinicalRationale: "Сценарий Оптимум: биоинертный многослойный диоксид циркония без сколов",
				};
			}

			// Хирургия: имплантаты Osstem/Dentium SLA (1.0x базовая цена клиники)
			if (
				item.category === "Хирургия" &&
				((item.code804n || "").startsWith("A16.07.054") || /имплант/i.test(item.name))
			) {
				const qty = item.quantity || 1;
				const optimumUnitPrice = resolveScenarioUnitPrice(item, "optimum", 38000, 1.0);
				const optimumPrice = optimumUnitPrice * qty;
				if (item.priceRub !== optimumPrice) {
					auditTrail.push({
						action: "modified",
						description: `Оптимум: имплантат с гидрофильной поверхностью (зуб ${item.toothNumber ?? "—"})`,
						stageNumber: stage.stageNumber,
						oldPriceRub: item.priceRub,
						newPriceRub: optimumPrice,
						code804n: item.code804n || "A16.07.054.001",
						...(item.toothNumber !== undefined ? { toothNumber: item.toothNumber } : {}),
					});
				}

				return {
					...item,
					name: item.toothNumber
						? `Внутрикостная дентальная имплантация (гидрофильная поверхность) в области зуба ${item.toothNumber}`
						: "Внутрикостная дентальная имплантация (гидрофильная поверхность)",
					materials: "Титан Grade 4, гидрофильная поверхность",
					priceRub: optimumPrice,
					unitPriceRub: optimumUnitPrice,
					discountRub: 0,
					requiresManualPricing: false,
					clinicalRationale: "Сценарий Оптимум: ускоренная гидрофильная остеоинтеграция SLA",
				};
			}

			// Терапия: высокоэстетичный нанокомпозит Estelite Asteria (1.0x базовая цена клиники)
			if (
				item.category === "Терапия" &&
				((item.code804n || "").startsWith("A16.07.002") || /кариес|пломб|реставрац/i.test(item.name)) &&
				!/коффердам|девитал|анестез/i.test(item.name)
			) {
				const qty = item.quantity || 1;
				const optimumUnitPrice = resolveScenarioUnitPrice(item, "optimum", 7500, 1.0);
				const optimumPrice = optimumUnitPrice * qty;
				if (item.priceRub !== optimumPrice) {
					auditTrail.push({
						action: "modified",
						description: `Оптимум: наногибридная реставрация (зуб ${item.toothNumber ?? "—"})`,
						stageNumber: stage.stageNumber,
						oldPriceRub: item.priceRub,
						newPriceRub: optimumPrice,
						code804n: "A16.07.002.010",
						...(item.toothNumber !== undefined ? { toothNumber: item.toothNumber } : {}),
					});
				}

				return {
					...item,
					code804n: "A16.07.002.010",
					name: item.toothNumber
						? `Эстетическая реставрация зуба ${item.toothNumber} нанокомпозитом под коффердамом`
						: "Эстетическая реставрация зуба нанокомпозитом под коффердамом",
					materials: "Наногибридный светоотверждаемый композит",
					priceRub: optimumPrice,
					unitPriceRub: optimumUnitPrice,
					discountRub: 0,
					requiresManualPricing: false,
					clinicalRationale: "Сценарий Оптимум: послойное анатомическое восстановление бугров и фиссур",
				};
			}

			return item;
		});

		return recalculateStage({
			...stage,
			items: updatedItems,
		});
	});

	const newTotalRub = updatedStages.reduce((acc, s) => acc + s.totalRub, 0);
	const deltaRub = newTotalRub - oldTotalRub;

	return {
		success: true,
		commandType: "tier_optimum",
		commandTitle: "Клинический сценарий «Оптимум»",
		explanation: `План пересчитан по сценарию «Оптимум»: многослойный диоксид циркония (26 000 ₽), имплантаты с гидрофильной поверхностью (38 000 ₽) и эстетическая реставрация нанокомпозитом (7 500 ₽). Общая стоимость: ${newTotalRub.toLocaleString("ru-RU")} ₽.`,
		stages: updatedStages,
		auditTrail,
		oldTotalRub,
		newTotalRub,
		deltaRub,
	};
}

/**
 * 3. Сценарий «Премиум»: Бескомпромиссная эстетика и цифровая навигация
 */
export function applyPremiumScenarioToPlan(
	stages: readonly TreatmentPlanStage[],
): CopilotModificationResult {
	const oldTotalRub = stages.reduce((acc, s) => acc + s.totalRub, 0);
	const auditTrail: CopilotModificationAuditItem[] = [];

	const updatedStages: TreatmentPlanStage[] = stages.map((stage) => {
		const updatedItems: TreatmentPlanItem[] = stage.items.map((item) => {
			// Ортопедия: E.max Press с индивидуальным нанесением Vita VM9 (1.4x от базы клиники)
			if (
				item.category === "Ортопедия" &&
				((item.code804n || "").startsWith("A16.07.004") || /коронк|протез|винир|циркони|e\.max|металлокерам/i.test(item.name))
			) {
				const qty = item.quantity || 1;
				const premiumUnitPrice = resolveScenarioUnitPrice(item, "premium", 45000, 1.4);
				const premiumPrice = premiumUnitPrice * qty;
				if (item.priceRub !== premiumPrice) {
					auditTrail.push({
						action: "modified",
						description: `Премиум: винир/коронка из прессованной керамики с индивидуальным нанесением (зуб ${item.toothNumber ?? "—"})`,
						stageNumber: stage.stageNumber,
						oldPriceRub: item.priceRub,
						newPriceRub: premiumPrice,
						code804n: "A16.07.004.004",
						...(item.toothNumber !== undefined ? { toothNumber: item.toothNumber } : {}),
					});
				}

				return {
					...item,
					code804n: "A16.07.004.004",
					name: item.toothNumber
						? `Высокоэстетическая керамическая коронка/винир (дисиликат лития) зуба ${item.toothNumber} с индивидуальным нанесением`
						: "Высокоэстетическая керамическая коронка/винир (дисиликат лития) с индивидуальным нанесением",
					materials: "Пресс-керамика (дисиликат лития) с индивидуальной облицовкой",
					priceRub: premiumPrice,
					unitPriceRub: premiumUnitPrice,
					discountRub: 0,
					requiresManualPricing: false,
					clinicalRationale: "Сценарий Премиум: живая глубина цвета, опалесценция и точное краевое прилегание",
				};
			}

			// Хирургия: имплантаты Straumann BLX / Nobel Active (1.4x от базы клиники)
			if (
				item.category === "Хирургия" &&
				((item.code804n || "").startsWith("A16.07.054") || /имплант/i.test(item.name))
			) {
				const qty = item.quantity || 1;
				const premiumUnitPrice = resolveScenarioUnitPrice(item, "premium", 65000, 1.4);
				const premiumPrice = premiumUnitPrice * qty;
				if (item.priceRub !== premiumPrice) {
					auditTrail.push({
						action: "modified",
						description: `Премиум: имплантат из титан-циркониевого сплава (зуб ${item.toothNumber ?? "—"})`,
						stageNumber: stage.stageNumber,
						oldPriceRub: item.priceRub,
						newPriceRub: premiumPrice,
						code804n: item.code804n || "A16.07.054.001",
						...(item.toothNumber !== undefined ? { toothNumber: item.toothNumber } : {}),
					});
				}

				return {
					...item,
					name: item.toothNumber
						? `Дентальная имплантация (титан-циркониевый сплав) в области зуба ${item.toothNumber}`
						: "Дентальная имплантация (титан-циркониевый сплав)",
					materials: "Титан-циркониевый сплав, гидрофильная активная поверхность",
					priceRub: premiumPrice,
					unitPriceRub: premiumUnitPrice,
					discountRub: 0,
					requiresManualPricing: false,
					clinicalRationale: "Сценарий Премиум: ускоренная гидрофильная остеоинтеграция 3-4 недели и максимальная стабильность",
				};
			}

			// Терапия: художественная реставрация под микроскопом Leica (1.4x от базы клиники)
			if (
				item.category === "Терапия" &&
				((item.code804n || "").startsWith("A16.07.002") || /кариес|пломб|реставрац/i.test(item.name)) &&
				!/коффердам|девитал|анестез/i.test(item.name)
			) {
				const qty = item.quantity || 1;
				const premiumUnitPrice = resolveScenarioUnitPrice(item, "premium", 12000, 1.4);
				const premiumPrice = premiumUnitPrice * qty;
				if (item.priceRub !== premiumPrice) {
					auditTrail.push({
						action: "modified",
						description: `Премиум: художественная реставрация под микроскопом (зуб ${item.toothNumber ?? "—"})`,
						stageNumber: stage.stageNumber,
						oldPriceRub: item.priceRub,
						newPriceRub: premiumPrice,
						code804n: "A16.07.002.002",
						...(item.toothNumber !== undefined ? { toothNumber: item.toothNumber } : {}),
					});
				}

				return {
					...item,
					code804n: "A16.07.002.002",
					name: item.toothNumber
						? `Художественная реставрация зуба ${item.toothNumber} под дентальным микроскопом`
						: "Художественная реставрация зуба под дентальным микроскопом",
					materials: "Опалесцентный нанокомпозит, работа под дентальным микроскопом",
					priceRub: premiumPrice,
					unitPriceRub: premiumUnitPrice,
					discountRub: 0,
					requiresManualPricing: false,
					clinicalRationale: "Сценарий Премиум: микронная точность прилегания и оптическая неотличимость от эмали",
				};
			}

			return item;
		});

		return recalculateStage({
			...stage,
			items: updatedItems,
		});
	});

	const newTotalRub = updatedStages.reduce((acc, s) => acc + s.totalRub, 0);
	const deltaRub = newTotalRub - oldTotalRub;

	return {
		success: true,
		commandType: "tier_premium",
		commandTitle: "Клинический сценарий «Премиум»",
		explanation: `План пересчитан по сценарию «Премиум»: прессованная керамика с индивидуальным нанесением (45 000 ₽), имплантация титан-циркониевым сплавом (65 000 ₽) и реставрация под микроскопом (12 000 ₽). Общая стоимость: ${newTotalRub.toLocaleString("ru-RU")} ₽.`,
		stages: updatedStages,
		auditTrail,
		oldTotalRub,
		newTotalRub,
		deltaRub,
	};
}
