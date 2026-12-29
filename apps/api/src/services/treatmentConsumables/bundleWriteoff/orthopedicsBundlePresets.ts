/**
 * orthopedicsBundlePresets.ts — Layer 1: Orthopedic visit consumables presets.
 */

import type { UnifiedStockItemDefinition } from "../unifiedStockDeductionTypes.js";

export function getOrthopedicsVisitDefinitions(
	visitType: "orthopedics_prep" | "orthopedics_impression" | "orthopedics_temporary" | "orthopedics_cementation",
): UnifiedStockItemDefinition[] {
	if (visitType === "orthopedics_prep") {
		return [
			{ patterns: ["ретракцион", "нить"], defaultName: "Нить ретракционная #00", category: "Расходные материалы", unit: "уп.", qty: 1, defaultCost: "850.00" },
			{ patterns: ["а-силикон", "слепочн"], defaultName: "Силиконовый оттискной материал (база и корректор)", category: "Слепочные материалы", unit: "компл.", qty: 1, defaultCost: "1600.00" },
			{ patterns: ["канюл", "смесительн"], defaultName: "Канюли смесительные для силиконового материала", category: "Расходные материалы", unit: "шт.", qty: 2, defaultCost: "45.00" },
			{ patterns: ["артикаин", "анестетик"], defaultName: "Артикаин 1:100 000 (карпула 1.7 мл)", category: "Анестетики", unit: "карп.", qty: 1, defaultCost: "120.00" },
			{ patterns: ["игла карпульн"], defaultName: "Иглы карпульные 0.3x21 мм", category: "Расходные материалы", unit: "шт.", qty: 1, defaultCost: "18.00" },
			{ patterns: ["бис-акрил", "временн"], defaultName: "Бис-акриловый композит для временных коронок", category: "Ортопедические материалы", unit: "доза", qty: 1, defaultCost: "450.00" },
			{ patterns: ["временный цемент", "цемент временн"], defaultName: "Цемент для временной фиксации", category: "Ортопедические материалы", unit: "доза", qty: 1, defaultCost: "180.00" },
		];
	}
	if (visitType === "orthopedics_impression") {
		return [
			{ patterns: ["а-силикон", "силиконовый оттискной"], defaultName: "Силиконовый оттискной материал (А-силикон)", category: "Слепочные материалы", unit: "компл.", qty: 1, defaultCost: "1600.00" },
			{ patterns: ["альгинат"], defaultName: "Альгинатный оттискной материал", category: "Слепочные материалы", unit: "порция", qty: 1, defaultCost: "320.00" },
			{ patterns: ["скан-спрей"], defaultName: "Интраоральный скан-спрей 3D", category: "Расходные материалы", unit: "доза", qty: 1, defaultCost: "150.00" },
			{ patterns: ["канюл", "смесительн"], defaultName: "Канюли смесительные с насадками", category: "Расходные материалы", unit: "шт.", qty: 2, defaultCost: "45.00" },
			{ patterns: ["окклюзион", "прикус"], defaultName: "Окклюзионный силикон для регистрации прикуса", category: "Слепочные материалы", unit: "доза", qty: 1, defaultCost: "350.00" },
			{ patterns: ["ложк", "слепочн"], defaultName: "Ложка слепочная перфорированная", category: "Расходные материалы", unit: "шт.", qty: 1, defaultCost: "60.00" },
		];
	}
	if (visitType === "orthopedics_temporary") {
		return [
			{ patterns: ["бис-акрил", "временн"], defaultName: "Бис-акриловый композит для временных коронок", category: "Ортопедические материалы", unit: "доза", qty: 1, defaultCost: "450.00" },
			{ patterns: ["канюл", "смесительн"], defaultName: "Смесительные канюли для композита 1:10", category: "Расходные материалы", unit: "шт.", qty: 1, defaultCost: "50.00" },
			{ patterns: ["временный цемент", "цемент временн"], defaultName: "Цемент для временной фиксации", category: "Ортопедические материалы", unit: "доза", qty: 1, defaultCost: "180.00" },
			{ patterns: ["диск", "полировочн"], defaultName: "Диски полировочные", category: "Расходные материалы", unit: "шт.", qty: 1, defaultCost: "65.00" },
		];
	}
	return [
		{ patterns: ["композитный цемент", "фиксац"], defaultName: "Композитный цемент двойного отверждения", category: "Ортопедические материалы", unit: "доза", qty: 1, defaultCost: "650.00" },
		{ patterns: ["праймер", "керамик"], defaultName: "Праймер для керамики", category: "Ортопедические материалы", unit: "доза", qty: 1, defaultCost: "250.00" },
		{ patterns: ["пескоструй", "оксид алюминия"], defaultName: "Оксид алюминия 50 мкм для пескоструйной обработки", category: "Ортопедические материалы", unit: "порция", qty: 1, defaultCost: "120.00" },
		{ patterns: ["ретракцион", "нить"], defaultName: "Нить ретракционная #000", category: "Расходные материалы", unit: "уп.", qty: 1, defaultCost: "850.00" },
		{ patterns: ["глицерин", "гель"], defaultName: "Глицериновый защитный гель", category: "Ортопедические материалы", unit: "доза", qty: 1, defaultCost: "90.00" },
	];
}
