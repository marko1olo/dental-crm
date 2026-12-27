/**
 * labMaterialsCatalog.ts — Canonical Dental Lab Materials (CAD/CAM & Orthopedics).
 * Compliant with Wheeler clinical standards and Mandate 8b exact kopecks.
 */

export interface LabMaterialDefinition {
	readonly id: string;
	readonly name: string;
	readonly desc: string;
	readonly category: string;
	readonly tag: string;
	readonly costTier: string;
	readonly baseCostKopecks: number;
	readonly unitCostRub: number;
}

export const CANONICAL_MATERIALS_LIST: readonly LabMaterialDefinition[] = [
	{
		id: "zirconia_multilayer",
		name: "Диоксид циркония (многослойный)",
		desc: "Градиентная транслюцентность диоксида циркония, прочность 1100 МПа",
		category: "Цирконий",
		tag: "Премиум",
		costTier: "Премиум",
		baseCostKopecks: 650000,
		unitCostRub: 6500,
	},
	{
		id: "emax_press",
		name: "Прессованная стеклокерамика (дисиликат лития)",
		desc: "Высокоэстетичная прессованная керамика (470 МПа)",
		category: "Стеклокерамика",
		tag: "Эстетика",
		costTier: "Эстетик",
		baseCostKopecks: 750000,
		unitCostRub: 7500,
	},
	{
		id: "emax_lithium_disilicate",
		name: "Стеклокерамика прессованная / фрезерованная (дисиликат лития)",
		desc: "Максимальная флюоресценция и адгезивная фиксация (500 МПа)",
		category: "Стеклокерамика",
		tag: "Эстетика",
		costTier: "Эстетик",
		baseCostKopecks: 750000,
		unitCostRub: 7500,
	},
	{
		id: "lithium_disilicate_cad",
		name: "Дисиликат лития (CAD/CAM блоки)",
		desc: "Высокоточный фрезерованный дисиликат лития",
		category: "Стеклокерамика",
		tag: "Эстетика",
		costTier: "Эстетик",
		baseCostKopecks: 700000,
		unitCostRub: 7000,
	},
	{
		id: "pfm_cocr",
		name: "Металлокерамика CoCr (фрезерованная / литая)",
		desc: "Классическая металлокерамическая конструкция CoCr",
		category: "Металл",
		tag: "Стандарт",
		costTier: "Стандарт",
		baseCostKopecks: 400000,
		unitCostRub: 4000,
	},
	{
		id: "pmma_temporary",
		name: "Временная пластмасса PMMA CAD/CAM",
		desc: "Высокоточный фрезерованный полимер для провизорного ношения",
		category: "Временные",
		tag: "Временная",
		costTier: "Эконом",
		baseCostKopecks: 150000,
		unitCostRub: 1500,
	},
	{
		id: "titanium_custom_abutment",
		name: "Индивидуальный абатмент Ti-Base Grade 5 (Ti-6Al-4V ELI)",
		desc: "Биосовместимый титановый сплав с шахтой винта для имплантатов",
		category: "Титан",
		tag: "Импланты",
		costTier: "Премиум",
		baseCostKopecks: 550000,
		unitCostRub: 5500,
	},
	{
		id: "peek_biohpp",
		name: "Биополимер PEEK (керамическое наполнение)",
		desc: "Безметалловый амортизирующий каркас с модулем кости",
		category: "Полимер",
		tag: "Инновация",
		costTier: "Премиум",
		baseCostKopecks: 800000,
		unitCostRub: 8000,
	},
	{
		id: "biocompatible_3d_resin",
		name: "Биосовместимый 3D-фотополимер",
		desc: "Высокоточная печать капп, сплинтов и шаблонов",
		category: "3D-печать",
		tag: "3D-печать",
		costTier: "Стандарт",
		baseCostKopecks: 300000,
		unitCostRub: 3000,
	},
	{
		id: "cobalt_chrome_cocr",
		name: "Кобальт-хромовый сплав CoCr (КХС литой / фрезерованный)",
		desc: "Высокопрочный литейный сплав CoCr для культевых вкладок",
		category: "Металл",
		tag: "Стандарт",
		costTier: "Стандарт",
		baseCostKopecks: 250000,
		unitCostRub: 2500,
	},
	{
		id: "acry_free_nylon",
		name: "Безакриловый термопласт (нейлон)",
		desc: "Гипоаллергенный полугибкий термопласт для съемных протезов",
		category: "Съемное",
		tag: "Гипоаллергенный",
		costTier: "Премиум",
		baseCostKopecks: 1600000,
		unitCostRub: 16000,
	},
	{
		id: "buegel_cocr_clasp",
		name: "Бюгельный протез CoCr (литой кламмерный / замковый)",
		desc: "Высокоточный дуговой каркас из кобальт-хрома с литыми кламмерами или замками",
		category: "Съемное",
		tag: "Бюгель",
		costTier: "Стандарт",
		baseCostKopecks: 1400000,
		unitCostRub: 14000,
	},
] as const;

export const MATERIALS = CANONICAL_MATERIALS_LIST;
export const LAB_MATERIALS = CANONICAL_MATERIALS_LIST;
