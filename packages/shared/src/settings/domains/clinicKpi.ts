import { z } from "zod";
import { defineSetting, type SettingDefinition } from "../registryTypes.js";

const DOMAIN = "clinic_branches" as const;
const SECTION = "clinic" as const;

export const kpiNormRangeTupleSchema = z
	.tuple([z.number().min(0).max(100), z.number().min(0).max(100)])
	.refine(([minPct, maxPct]) => minPct <= maxPct, {
		message: "Нижняя граница коридора нормы не может превышать верхнюю.",
	});

export const clinicKpiTargetNormPresetsSchema = z
	.object({
		chair_occupancy: kpiNormRangeTupleSchema,
		rebooking: kpiNormRangeTupleSchema,
		plan_execution: kpiNormRangeTupleSchema,
	})
	.strict();

export const clinicKpiSettings: readonly SettingDefinition[] = [
	defineSetting({
		key: "clinic.kpi.chair_occupancy_norm_range",
		domain: DOMAIN,
		section: SECTION,
		subsection: "Целевые показатели клиники",
		titleRu: "Целевой коридор загрузки кресел (%)",
		descriptionRu:
			"Нижняя и верхняя границы оптимальной загрузки кресел в отчётах и теплокарте.",
		keywordsRu: [
			"загрузка кресел",
			"норма",
			"коридор",
			"график",
			"цель",
			"kpi",
		],
		schema: kpiNormRangeTupleSchema,
		defaultValue: [65, 85],
		allowedScopes: ["org", "branch"],
		tier: "guided",
		saveMode: "instant_optimistic",
		minRole: "head_doctor",
		readPermission: "analytics.read",
		writePermission: "settings.write",
		exportableInBranchClone: true,
	}),
	defineSetting({
		key: "clinic.kpi.rebooking_norm_range",
		domain: DOMAIN,
		section: SECTION,
		subsection: "Целевые показатели клиники",
		titleRu: "Целевой коридор повторной записи (%)",
		descriptionRu:
			"Оптимальный диапазон доли пациентов, записанных на следующий визит.",
		keywordsRu: [
			"повторная запись",
			"возвращаемость",
			"норма",
			"коридор",
			"удержание",
			"kpi",
		],
		schema: kpiNormRangeTupleSchema,
		defaultValue: [65, 85],
		allowedScopes: ["org", "branch"],
		tier: "guided",
		saveMode: "instant_optimistic",
		minRole: "head_doctor",
		readPermission: "analytics.read",
		writePermission: "settings.write",
		exportableInBranchClone: true,
	}),
	defineSetting({
		key: "clinic.kpi.plan_execution_norm_range",
		domain: DOMAIN,
		section: SECTION,
		subsection: "Целевые показатели клиники",
		titleRu: "Целевой коридор выполнения планов (%)",
		descriptionRu:
			"Оптимальный процент согласованных и выполненных планов лечения врачей.",
		keywordsRu: [
			"выполнение планов",
			"план лечения",
			"конверсия",
			"норма",
			"коридор",
			"kpi",
		],
		schema: kpiNormRangeTupleSchema,
		defaultValue: [65, 85],
		allowedScopes: ["org", "branch"],
		tier: "guided",
		saveMode: "instant_optimistic",
		minRole: "head_doctor",
		readPermission: "analytics.read",
		writePermission: "settings.write",
		exportableInBranchClone: true,
	}),
	defineSetting({
		key: "clinic.kpi.target_norm_presets",
		domain: DOMAIN,
		section: SECTION,
		subsection: "Целевые показатели клиники",
		titleRu: "Пресеты целевой нормы клиники (%)",
		descriptionRu:
			"Единый набор целевых коридоров нормы для отчётов загрузки кресел, повторной записи и выполнения планов.",
		keywordsRu: [
			"пресет",
			"целевая норма",
			"загрузка кресел",
			"повторная запись",
			"выполнение планов",
		],
		schema: clinicKpiTargetNormPresetsSchema,
		defaultValue: {
			chair_occupancy: [65, 85],
			rebooking: [65, 85],
			plan_execution: [65, 85],
		},
		allowedScopes: ["org", "branch"],
		tier: "power_user",
		saveMode: "instant_optimistic",
		minRole: "head_doctor",
		readPermission: "analytics.read",
		writePermission: "settings.write",
		exportableInBranchClone: true,
	}),
];
