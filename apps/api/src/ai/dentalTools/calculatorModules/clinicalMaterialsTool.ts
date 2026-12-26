/**
 * @file clinicalMaterialsTool.ts
 * @description Сравнительный доказательный анализ стоматологических материалов и протоколов (EBM).
 */
import { z } from "zod";
import { type DentalToolContext, type DentalToolEntry, createOpenAIToolDefinition } from "../types.js";

export const compareDentalMaterialsSchema = z.object({
	comparisonCategory: z.enum([
		"bulk_fill_vs_layering", "gic_vs_sandwich", "bioceramics_vs_epoxy_sealer", "zirconia_vs_emax", "composite_vs_ceramic_inlay",
	]).describe("Категория сравниваемых материалов"),
	clinicalContext: z.string().optional().describe("Клиническая ситуация"),
});

export type CompareDentalMaterialsInput = z.infer<typeof compareDentalMaterialsSchema>;

export interface CompareDentalMaterialsResult {
	readonly category: string;
	readonly materialA: string;
	readonly materialB: string;
	readonly clinicalVerdict: string;
	readonly comparisonTable: readonly {
		readonly criterion: string;
		readonly materialAVal: string;
		readonly materialBVal: string;
		readonly winner: "A" | "B" | "tie";
	}[];
	readonly keyRecommendation: string;
}

const DEFAULT_GIC_VS_SANDWICH: Omit<CompareDentalMaterialsResult, "category"> = {
	materialA: "Стеклоиономерный цемент (СИЦ)",
	materialB: "Сэндвич-техника (СИЦ-база + светоотверждаемый композит)",
	clinicalVerdict: "Чистый СИЦ уступает в износостойкости и эстетике, но удобен на детском приёме и при затруднённой изоляции. Сэндвич-техника сочетает выделение фтора в поддесневой зоне с прочностью композита.",
	comparisonTable: [
		{ criterion: "Выделение фтора и кариесостатичность", materialAVal: "Постоянное выделение фтора", materialBVal: "Выделение фтора в поддесневой зоне", winner: "tie" },
		{ criterion: "Механическая прочность к истиранию", materialAVal: "Низкая", materialBVal: "Высокая", winner: "B" },
	],
	keyRecommendation: "При глубоких пришеечных полостях V класса и полостях II класса с выходом за эмалево-цементную границу применяют открытую или закрытую сэндвич-технику.",
};

const COMPARISONS: Record<CompareDentalMaterialsInput["comparisonCategory"], Omit<CompareDentalMaterialsResult, "category">> = {
	bulk_fill_vs_layering: {
		materialA: "Композиты объёмного внесения (bulk-fill)",
		materialB: "Традиционная послойная реставрация нанокомпозитом",
		clinicalVerdict: "Bulk-fill быстрее в работе и лучше адаптируется на дне глубоких полостей I и II классов (порции до 4 мм со сниженным C-фактором усадки), но уступает послойным композитам в оптической многослойности фронтальной группы.",
		comparisonTable: [
			{ criterion: "Толщина порции полимеризации", materialAVal: "До 4–5 мм за один цикл", materialBVal: "До 2 мм за слой", winner: "A" },
			{ criterion: "Полимеризационный стресс / C-фактор", materialAVal: "Низкий за счёт мономеров релаксации", materialBVal: "Выше (требует косой послойной укладки)", winner: "A" },
			{ criterion: "Оптическая полихроматичность и эстетика", materialAVal: "Полупрозрачные, монохромные оттенки", materialBVal: "Высокая (дентин, опак, эмаль, транспарант)", winner: "B" },
			{ criterion: "Скорость работы у кресла", materialAVal: "Быстрее при восстановлении объёма полости", materialBVal: "Дольше (послойное моделирование)", winner: "A" },
		],
		keyRecommendation: "Рабочая связка для полостей II класса: базовая порция до окклюзионного уровня из bulk-fill композита, финишный слой около 1.5 мм — пакуемый нанокомпозит.",
	},
	bioceramics_vs_epoxy_sealer: {
		materialA: "Биокерамические силеры на основе силикатов кальция",
		materialB: "Эпоксидно-аминовые силеры",
		clinicalVerdict: "Биокерамика даёт высокую биосовместимость, щелочную среду (pH > 12) и минерализацию при контакте с дентинной жидкостью, но сложнее при повторной распломбировке канала.",
		comparisonTable: [
			{ criterion: "Биосовместимость и остеоиндукция", materialAVal: "Высокая (стимуляция минерализации)", materialBVal: "Инертная после полимеризации", winner: "A" },
			{ criterion: "Усадка при затвердевании", materialAVal: "Отсутствует (слабое расширение ~0.1%)", materialBVal: "Минимальная усадка (< 1%)", winner: "A" },
			{ criterion: "Возможность повторного лечения", materialAVal: "Сложнее (твёрдость близка к дентину)", materialBVal: "Проще распломбируется растворителями", winner: "B" },
		],
		keyRecommendation: "Биокерамические силеры подходят для первичного лечения с широкими апексами и периапикальными дефектами; эпоксидно-аминовые — для техник горячей и латеральной конденсации, когда важна прогнозируемая распломбировка.",
	},
	zirconia_vs_emax: {
		materialA: "Диоксид циркония (ZrO2, 3Y–5Y)",
		materialB: "Дисиликат лития (безметалловая стеклокерамика)",
		clinicalVerdict: "Дисиликат лития лучше подходит для виниров и одиночных коронок во фронтальной зоне за счёт адгезивной фиксации к эмали; диоксид циркония предпочтительнее для жевательных коронок при бруксизме и протяжённых мостовидных конструкций.",
		comparisonTable: [
			{ criterion: "Прочность на изгиб", materialAVal: "800–1200 МПа", materialBVal: "400–500 МПа", winner: "A" },
			{ criterion: "Адгезивная фиксация к эмали", materialAVal: "Не протравливается плавиковой кислотой (нужен пескоструй и MDP-праймер)", materialBVal: "Надёжное травление плавиковой кислотой и силанизация", winner: "B" },
			{ criterion: "Оптическая прозрачность", materialAVal: "Хорошая у 5Y-циркония, ниже стеклокерамики", materialBVal: "Близка к естественной эмали", winner: "B" },
		],
		keyRecommendation: "Фронтальная зона (13–23) и виниры — дисиликат лития; моляры, мостовидные конструкции и коронки на имплантатах — монолитный диоксид циркония.",
	},
	composite_vs_ceramic_inlay: {
		materialA: "Прямая композитная реставрация",
		materialB: "Непрямая керамическая вкладка (onlay/overlay)",
		clinicalVerdict: "Прямой композит закрывает дефект за один визит при умеренном объёме разрушения; при потере бугров и широком ИРОПЗ керамическая вкладка стабильнее по контактам, износу и полимеризационной усадке.",
		comparisonTable: [
			{ criterion: "Количество визитов", materialAVal: "1 визит", materialBVal: "2 визита (или 1 при наличии фрезера в клинике)", winner: "A" },
			{ criterion: "Краевая адаптация при крупном дефекте", materialAVal: "Зависит от компенсации полимеризационной усадки", materialBVal: "Внеротовая полимеризация/спекание без объёмной усадки в полости", winner: "B" },
			{ criterion: "Ремонтопригодность", materialAVal: "Прямая коррекция в полости рта", materialBVal: "При крупном сколе чаще требуется замена", winner: "A" },
		],
		keyRecommendation: "Средние полости без перекрытия бугров — прямой композит; обширные дефекты жевательной группы с перекрытием бугров — непрямая керамическая вкладка.",
	},
	gic_vs_sandwich: DEFAULT_GIC_VS_SANDWICH,
};

export async function handleCompareDentalMaterials(args: CompareDentalMaterialsInput, _context: DentalToolContext): Promise<CompareDentalMaterialsResult> {
	const cat = args.comparisonCategory;
	const item = COMPARISONS[cat] ?? DEFAULT_GIC_VS_SANDWICH;
	return { category: cat, ...item };
}

export const compareDentalMaterialsTool: DentalToolEntry<typeof compareDentalMaterialsSchema> = {
	name: "compare_dental_materials",
	description: "Сравнение классов стоматологических материалов (bulk-fill против послойного композита, биокерамический против эпоксидно-аминового силера, диоксид циркония против дисиликата лития, композит против керамической вкладки, СИЦ против сэндвич-техники).",
	schema: compareDentalMaterialsSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition("compare_dental_materials", "Сравнительный анализ классов стоматологических материалов.", compareDentalMaterialsSchema),
	handler: handleCompareDentalMaterials,
};

export const clinicalMaterialsTool = compareDentalMaterialsTool;
