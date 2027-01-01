/**
 * labExpressPresetsData.ts — Canonical Express Presets for Chairside Dental Lab Orders.
 * Consolidated into orderEngine/ per Mandate 8b.
 */

export interface ExpressLabPreset {
	readonly id: string;
	readonly title: string;
	readonly shortDesc: string;
	readonly constructionType: string;
	readonly materialId: string;
	readonly colorVita: string;
	readonly workingDays: number;
	readonly priceRub: number | null;
	readonly labCostRub: number | null;
	readonly patientPriceRub: number | null;
	readonly patientPriceKopecks: number | null;
	readonly labCostKopecks: number | null;
	readonly occlusalScheme: string;
	readonly contactTightness: string;
	readonly surfaceTexture: string;
	readonly cementGapMicrons: number;
	readonly impressionType?: string | undefined;
	readonly badge: string;
	readonly implantSystem?: string | undefined;
	readonly abutmentType?: string | undefined;
	readonly toothFdi?: string | undefined;
	readonly isFullArchOrJaw?: boolean | undefined;
}

export const EXPRESS_PRESET_ZIRCONIA_CROWN: ExpressLabPreset = {
	id: "zirconia_crown_express",
	title: "Коронка диоксид циркония (многослойный) — стандарт",
	shortDesc:
		"Анатомическая форма (многослойный диоксид циркония), контакт 50 мкм, зазор под цемент 30 мкм, цвет VITA A2, 5 раб. дней (цена не задана)",
	constructionType: "single_crown",
	materialId: "zirconia_multilayer",
	colorVita: "A2",
	workingDays: 5,
	priceRub: null,
	labCostRub: null,
	patientPriceRub: null,
	patientPriceKopecks: null,
	labCostKopecks: null,
	occlusalScheme: "mutually_protected",
	contactTightness: "normal",
	surfaceTexture: "natural_anatomy",
	cementGapMicrons: 30,
	impressionType: "a_silicone",
	badge: "Цирконий многосл. (5 дн.)",
};

export const EXPRESS_PRESET_PMMA_TEMPORARY: ExpressLabPreset = {
	id: "pmma_temporary_express",
	title: "Временная фрезерованная коронка PMMA",
	shortDesc:
		"Фрезерованная провизорная пластмасса CAD/CAM PMMA, зазор 40 мкм, срок 2 раб. дня (цена не задана)",
	constructionType: "single_crown",
	materialId: "pmma_temporary",
	colorVita: "A2",
	workingDays: 2,
	priceRub: null,
	labCostRub: null,
	patientPriceRub: null,
	patientPriceKopecks: null,
	labCostKopecks: null,
	occlusalScheme: "group_function",
	contactTightness: "normal",
	surfaceTexture: "natural_anatomy",
	cementGapMicrons: 40,
	impressionType: "a_silicone",
	badge: "PMMA CAD/CAM (2 дн.)",
};

export const EXPRESS_PRESET_PFM_DUCERAM: ExpressLabPreset = {
	id: "pfm_duceram_express",
	title: "Металлокерамическая коронка — классика",
	shortDesc:
		"Металлокерамика Co-Cr, цвет VITA A2, зазор 40 мкм, срок 7 раб. дней (цена не задана)",
	constructionType: "single_crown",
	materialId: "pfm_cocr",
	colorVita: "A2",
	workingDays: 7,
	priceRub: null,
	labCostRub: null,
	patientPriceRub: null,
	patientPriceKopecks: null,
	labCostKopecks: null,
	occlusalScheme: "group_function",
	contactTightness: "normal",
	surfaceTexture: "natural_anatomy",
	cementGapMicrons: 40,
	impressionType: "a_silicone",
	badge: "МК Co-Cr (7 дн.)",
};

export const EXPRESS_PRESET_IMPLANT_SCREW_RETAINED: ExpressLabPreset = {
	id: "implant_screw_retained_express",
	title: "Коронка на имплантате с винтовой фиксацией (Multi-unit / титановое основание)",
	shortDesc:
		"Винтовая фиксация: диоксид циркония + Ti-Base / Multi-unit, зазор 30 мкм, срок 7 раб. дней (цена не задана)",
	constructionType: "implant_abutment",
	materialId: "titanium_custom_abutment",
	abutmentType: "Ti-Base (Титановое основание / Multi-unit)",
	colorVita: "A2",
	workingDays: 7,
	priceRub: null,
	labCostRub: null,
	patientPriceRub: null,
	patientPriceKopecks: null,
	labCostKopecks: null,
	occlusalScheme: "mutually_protected",
	contactTightness: "normal",
	surfaceTexture: "natural_anatomy",
	cementGapMicrons: 30,
	impressionType: "digital_scan_stl_ply",
	badge: "Винтовая Ti-Base (7 дн.)",
};

export const EXPRESS_PRESET_BRUXISM_SPLINT: ExpressLabPreset = {
	id: "bruxism_splint_guard",
	title: "Каппа от бруксизма / Сплинт (3 дня)",
	shortDesc:
		'Каппа от бруксизма / Сплинт (3 дня, без привязки к одиночным зубам: toothFdi: "Общий наряд / Челюсть")',
	constructionType: "aligner_nightguard",
	materialId: "biocompatible_3d_resin",
	colorVita: "A2",
	workingDays: 3,
	priceRub: null,
	labCostRub: null,
	patientPriceRub: null,
	patientPriceKopecks: null,
	labCostKopecks: null,
	toothFdi: "Общий наряд / Челюсть",
	isFullArchOrJaw: true,
	occlusalScheme: "balanced_articulation",
	contactTightness: "normal",
	surfaceTexture: "satin_semi_matte",
	cementGapMicrons: 0,
	impressionType: "a_silicone",
	badge: "Сплинт / Каппа (3 дн.)",
};

export const EXPRESS_PRESET_CUSTOM_ABUTMENT: ExpressLabPreset = {
	id: "custom_abutment_zirconia",
	title: "Индивидуальный абатмент Ti-Base и коронка из диоксида циркония (7 дней)",
	shortDesc:
		"Индивидуальный абатмент Ti-Base и коронка из диоксида циркония (7 дней, цена не задана)",
	constructionType: "implant_abutment",
	materialId: "titanium_custom_abutment",
	abutmentType: "Ti-Base (Титановое основание)",
	colorVita: "A2",
	workingDays: 7,
	priceRub: null,
	labCostRub: null,
	patientPriceRub: null,
	patientPriceKopecks: null,
	labCostKopecks: null,
	occlusalScheme: "mutually_protected",
	contactTightness: "normal",
	surfaceTexture: "natural_anatomy",
	cementGapMicrons: 30,
	impressionType: "digital_scan_stl_ply",
	badge: "Ti-Base и цирконий (7 дн.)",
};

export const EXPRESS_PRESET_REMOVABLE_ACRY_FREE: ExpressLabPreset = {
	id: "removable_acry_free",
	title: "Съемный безакриловый протез (термопласт, 8 дней)",
	shortDesc:
		"Съемный безакриловый термопластичный протез (8 дней, цена не задана)",
	constructionType: "clasp_denture",
	materialId: "acry_free_nylon",
	colorVita: "A2",
	workingDays: 8,
	priceRub: null,
	labCostRub: null,
	patientPriceRub: null,
	patientPriceKopecks: null,
	labCostKopecks: null,
	toothFdi: "Общий наряд / Челюсть",
	isFullArchOrJaw: true,
	occlusalScheme: "balanced_articulation",
	contactTightness: "normal",
	surfaceTexture: "high_gloss_glaze",
	cementGapMicrons: 50,
	impressionType: "a_silicone",
	badge: "Термопласт (8 дн.)",
};

export const EXPRESS_PRESET_REMOVABLE_NYLON = EXPRESS_PRESET_REMOVABLE_ACRY_FREE;

export const EXPRESS_PRESET_EMAX_CROWN: ExpressLabPreset = {
	id: "emax_crown_express",
	title: "Коронка из дисиликата лития (фрезерованная / прессованная)",
	shortDesc:
		"Дисиликат лития, цвет VITA A2, зазор 30 мкм, срок 5 раб. дней (цена не задана)",
	constructionType: "single_crown",
	materialId: "emax_lithium_disilicate",
	colorVita: "A2",
	workingDays: 5,
	priceRub: null,
	labCostRub: null,
	patientPriceRub: null,
	patientPriceKopecks: null,
	labCostKopecks: null,
	occlusalScheme: "mutually_protected",
	contactTightness: "normal",
	surfaceTexture: "natural_anatomy",
	cementGapMicrons: 30,
	impressionType: "a_silicone",
	badge: "Дисиликат лития (5 дн.)",
};

export const EXPRESS_PRESET_BRIDGE_ZIRCONIA: ExpressLabPreset = {
	id: "bridge_zirconia_express",
	title: "Мостовидный протез из диоксида циркония",
	shortDesc:
		"Диоксид циркония Multi-Layer, цвет VITA A2, зазор 30 мкм, срок 7 раб. дней (цена не задана)",
	constructionType: "bridge",
	materialId: "zirconia_multilayer",
	colorVita: "A2",
	workingDays: 7,
	priceRub: null,
	labCostRub: null,
	patientPriceRub: null,
	patientPriceKopecks: null,
	labCostKopecks: null,
	occlusalScheme: "mutually_protected",
	contactTightness: "normal",
	surfaceTexture: "natural_anatomy",
	cementGapMicrons: 30,
	impressionType: "a_silicone",
	badge: "Мост из циркония (7 дн.)",
};

export const EXPRESS_PRESET_EMAX_INLAY: ExpressLabPreset = {
	id: "emax_inlay_express",
	title: "Вкладка из дисиликата лития (Inlay/Onlay)",
	shortDesc:
		"Дисиликат лития (пресс-керамика), цвет VITA A2, зазор 20 мкм, срок 5 раб. дней (цена не задана)",
	constructionType: "inlay_onlay",
	materialId: "emax_lithium_disilicate",
	colorVita: "A2",
	workingDays: 5,
	priceRub: null,
	labCostRub: null,
	patientPriceRub: null,
	patientPriceKopecks: null,
	labCostKopecks: null,
	occlusalScheme: "mutually_protected",
	contactTightness: "normal",
	surfaceTexture: "natural_anatomy",
	cementGapMicrons: 20,
	impressionType: "a_silicone",
	badge: "Вкладка (5 дн.)",
};

export const CANONICAL_EXPRESS_LAB_PRESETS: readonly ExpressLabPreset[] = [
	EXPRESS_PRESET_ZIRCONIA_CROWN,
	EXPRESS_PRESET_PMMA_TEMPORARY,
	EXPRESS_PRESET_PFM_DUCERAM,
	EXPRESS_PRESET_IMPLANT_SCREW_RETAINED,
	EXPRESS_PRESET_BRUXISM_SPLINT,
	EXPRESS_PRESET_CUSTOM_ABUTMENT,
	EXPRESS_PRESET_REMOVABLE_ACRY_FREE,
] as const;

export const EXTENDED_PRESETS: readonly ExpressLabPreset[] = [
	{
		id: "zirconia_a2_std",
		title: "Коронка из диоксида циркония, цвет A2, анатомическая форма, срок 5 рабочих дней",
		shortDesc: "Коронка из диоксида циркония, цвет A2, анатомическая форма, срок 5 рабочих дней",
		constructionType: "single_crown",
		materialId: "zirconia_multilayer",
		colorVita: "A2",
		workingDays: 5,
		priceRub: null,
		labCostRub: null,
		patientPriceRub: null,
		patientPriceKopecks: null,
		labCostKopecks: null,
		occlusalScheme: "mutually_protected",
		contactTightness: "normal",
		surfaceTexture: "natural_anatomy",
		cementGapMicrons: 30,
		badge: "Стандарт (5 дней)",
	},
	{
		id: "zirconia_a2",
		title: "Коронка из диоксида циркония A2 (5 дней)",
		shortDesc: "Диоксид циркония Multi-layer, цвет VITA A2, анатомическая форма, срок 5 рабочих дней",
		constructionType: "single_crown",
		materialId: "zirconia_multilayer",
		colorVita: "A2",
		workingDays: 5,
		priceRub: null,
		labCostRub: null,
		patientPriceRub: null,
		patientPriceKopecks: null,
		labCostKopecks: null,
		occlusalScheme: "mutually_protected",
		contactTightness: "normal",
		surfaceTexture: "natural_anatomy",
		cementGapMicrons: 30,
		badge: "Топ выбор",
	},
	{
		id: "emax_a2",
		title: "Коронка дисиликат лития A2 (5 дней)",
		shortDesc: "Прессованная керамика (дисиликат лития), цвет VITA A2, срок 5 рабочих дней",
		constructionType: "single_crown",
		materialId: "emax_lithium_disilicate",
		colorVita: "A2",
		workingDays: 5,
		priceRub: null,
		labCostRub: null,
		patientPriceRub: null,
		patientPriceKopecks: null,
		labCostKopecks: null,
		occlusalScheme: "mutually_protected",
		contactTightness: "normal",
		surfaceTexture: "natural_anatomy",
		cementGapMicrons: 30,
		badge: "Эстетика",
	},
	{
		id: "pfm_cocr_a2",
		title: "Металлокерамика CoCr A2 (7 дней)",
		shortDesc: "Металлокерамическая коронка CoCr, цвет VITA A2, срок 7 рабочих дней",
		constructionType: "single_crown",
		materialId: "pfm_cocr",
		colorVita: "A2",
		workingDays: 7,
		priceRub: null,
		labCostRub: null,
		patientPriceRub: null,
		patientPriceKopecks: null,
		labCostKopecks: null,
		occlusalScheme: "group_function",
		contactTightness: "normal",
		surfaceTexture: "natural_anatomy",
		cementGapMicrons: 40,
		badge: "Классика",
	},
	{
		id: "removable_clasp",
		title: "Съемный протез бюгельный (10 дней)",
		shortDesc: "Бюгельный / частично-съемный протез с кламмерами, срок 10 рабочих дней",
		constructionType: "clasp_denture",
		materialId: "cobalt_chrome_cocr",
		colorVita: "A2",
		workingDays: 10,
		priceRub: null,
		labCostRub: null,
		patientPriceRub: null,
		patientPriceKopecks: null,
		labCostKopecks: null,
		occlusalScheme: "balanced_articulation",
		contactTightness: "normal",
		surfaceTexture: "natural_anatomy",
		cementGapMicrons: 50,
		badge: "Съемный",
	},
	{
		id: "pmma_temp",
		title: "Временная PMMA (2 дня)",
		shortDesc: "Фрезерованная провизорная пластмасса CAD/CAM, цвет VITA A2, срок 2 дня",
		constructionType: "single_crown",
		materialId: "pmma_temporary",
		colorVita: "A2",
		workingDays: 2,
		priceRub: null,
		labCostRub: null,
		patientPriceRub: null,
		patientPriceKopecks: null,
		labCostKopecks: null,
		occlusalScheme: "group_function",
		contactTightness: "normal",
		surfaceTexture: "smooth",
		cementGapMicrons: 40,
		badge: "Срочно",
	},
	{
		id: "core_post_cocr",
		title: "Культевая вкладка КХС (3 дня)",
		shortDesc: "Штифтовая культевая вкладка CoCr (КХС) под коронку, срок 3 дня",
		constructionType: "core_buildup_post",
		materialId: "cobalt_chrome_cocr",
		colorVita: "A2",
		workingDays: 3,
		priceRub: null,
		labCostRub: null,
		patientPriceRub: null,
		patientPriceKopecks: null,
		labCostKopecks: null,
		occlusalScheme: "group_function",
		contactTightness: "normal",
		surfaceTexture: "smooth",
		cementGapMicrons: 50,
		badge: "База",
	},
	{
		id: "warranty_rework_free",
		title: "Гарантийная переделка (бесплатно / 4 дня)",
		shortDesc: "Бесплатная гарантийная доработка / переделка скола или прилегания (бесплатно для пациента)",
		constructionType: "single_crown",
		materialId: "zirconia_multilayer",
		colorVita: "A2",
		workingDays: 4,
		priceRub: 0,
		labCostRub: 0,
		patientPriceRub: 0,
		patientPriceKopecks: 0,
		labCostKopecks: 0,
		occlusalScheme: "mutually_protected",
		contactTightness: "normal",
		surfaceTexture: "natural_anatomy",
		cementGapMicrons: 30,
		badge: "Гарантия",
	},
];

export const EXPRESS_LAB_PRESETS: ExpressLabPreset[] = [
	...CANONICAL_EXPRESS_LAB_PRESETS,
	...EXTENDED_PRESETS,
];

export const MODAL_EXPRESS_LAB_PRESETS: readonly ExpressLabPreset[] = [
	EXPRESS_PRESET_ZIRCONIA_CROWN,
	EXPRESS_PRESET_BRIDGE_ZIRCONIA,
	EXPRESS_PRESET_EMAX_INLAY,
	EXPRESS_PRESET_EMAX_CROWN,
	EXPRESS_PRESET_PFM_DUCERAM,
	EXPRESS_PRESET_PMMA_TEMPORARY,
	...EXPRESS_LAB_PRESETS.filter(
		(p) =>
			p.id !== "zirconia_crown_express" &&
			p.id !== "bridge_zirconia_express" &&
			p.id !== "emax_inlay_express" &&
			p.id !== "pfm_duceram_express" &&
			p.id !== "pmma_temporary_express" &&
			p.id !== "emax_crown_express",
	),
];
