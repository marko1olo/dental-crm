import type {
	DiaryState,
	OdontogramFindingInput,
	ClinicalProtocolSoap,
} from "./protocolTypes.js";
import { getToothAnatomicalNameRu } from "./fdiAnatomy.js";

/** Пресет быстрого протоколирования анестезии */
export interface AnesthesiaQuickPreset {
	readonly id: string;
	readonly label: string;
	readonly subLabel: string;
	readonly volume: string;
	readonly textToInsert: string;
	readonly isAdrenalineFree?: boolean;
	readonly containsSulfites?: boolean;
	readonly cardioSafe?: boolean;
	readonly pregnancyPreferred?: boolean;
}

/** 5 основных анестетиков в стоматологической практике */
export const ANESTHESIA_QUICK_PRESETS: readonly AnesthesiaQuickPreset[] = [
	{
		id: "ultracain_ds",
		label: "Ультракаин Д-С",
		subLabel: "1.7 мл · 1:200 000",
		volume: "1.7 мл",
		textToInsert:
			"Анестезия: Ультракаин Д-С (Артикаин 4% с эпинефрином 1:200 000) 1.7 мл.",
		isAdrenalineFree: false,
		containsSulfites: true,
		cardioSafe: false,
		pregnancyPreferred: true,
	},
	{
		id: "ultracain_ds_forte",
		label: "Ультракаин Д-С Форте",
		subLabel: "1.7 мл · 1:100 000",
		volume: "1.7 мл",
		textToInsert:
			"Анестезия: Ультракаин Д-С Форте (Артикаин 4% с эпинефрином 1:100 000) 1.7 мл.",
		isAdrenalineFree: false,
		containsSulfites: true,
		cardioSafe: false,
		pregnancyPreferred: false,
	},
	{
		id: "septanest",
		label: "Септанест",
		subLabel: "1.7 мл · 1:100 000",
		volume: "1.7 мл",
		textToInsert:
			"Анестезия: Септанест (Артикаин 4% с адреналином 1:100 000) 1.7 мл.",
		isAdrenalineFree: false,
		containsSulfites: true,
		cardioSafe: false,
		pregnancyPreferred: false,
	},
	{
		id: "scandonest",
		label: "Скандонест 3%",
		subLabel: "1.7 мл · без адреналина",
		volume: "1.7 мл",
		textToInsert:
			"Анестезия: Скандонест 3% (Мепивакаин 3% без адреналина/вазоконстриктора) 1.7 мл.",
		isAdrenalineFree: true,
		containsSulfites: false,
		cardioSafe: true,
		pregnancyPreferred: false,
	},
	{
		id: "lidocaine",
		label: "Лидокаин 2%",
		subLabel: "2.0 мл",
		volume: "2.0 мл",
		textToInsert: "Анестезия: Лидокаин 2% 2.0 мл.",
		isAdrenalineFree: true,
		containsSulfites: false,
		cardioSafe: true,
		pregnancyPreferred: false,
	},
];

/**
 * Добавление анестетика в поле лечения P (с дедупликацией)
 */
export function appendAnesthesiaToSoap(
	current: DiaryState,
	anestheticText: string,
): DiaryState {
	const curTreatment = (current.treatmentDescription ?? "").trim();
	if (!curTreatment) {
		return {
			...current,
			treatmentDescription: anestheticText,
		};
	}
	if (curTreatment.includes(anestheticText)) {
		return current;
	}
	return {
		...current,
		treatmentDescription: `${anestheticText}\n${curTreatment}`,
	};
}

/** 1-клик пресеты карпульной анестезии для клинического дневника 043/у */
export interface CarpuleAnesthesiaPreset {
	readonly key: string;
	readonly title: string;
	readonly shortLabel: string;
	readonly description: string;
	readonly text: string;
	readonly hasAdrenaline: boolean;
	readonly adrenalineRatio: "1:100000" | "1:200000" | "none";
}

/** Канонический 1-клик протокол анестезии нормы */
export const STANDARD_ANESTHESIA_NORM_PRESET_RU =
	"Артикаин 4% с эпинефрином 1:100 000, 1.7 мл, инфильтрационная/проводниковая, аспирационная проба отрицательная, аллергических реакций нет.";

export const STANDARD_ANESTHESIA_NORM_FULL_043 =
	"Проведена местная инфильтрационная/проводниковая анестезия: Артикаин 4% с эпинефрином 1:100 000, 1.7 мл (1 карпула). Аспирационная проба отрицательная (кровь в карпуле отсутствует). Обезболивание глубокое, наступило по клиническим признакам, аллергических реакций нет.";

export const CARPULE_ANESTHESIA_PRESETS: readonly CarpuleAnesthesiaPreset[] = [
	{
		key: "articaine_100k",
		title: "Артикаин 4% + Адреналин 1:100 000 (Физиологическая норма)",
		shortLabel: "Артикаин 1:100k (Норма)",
		description: "Стандарт норма: аспирация (-), аллергий нет",
		text: "Инфильтрационная/проводниковая анестезия: Артикаин 4% с эпинефрином 1:100 000, 1.7 мл. Аспирационная проба отрицательная, аллергических реакций нет. Обезболивание глубокое, наступило по клиническим признакам.",
		hasAdrenaline: true,
		adrenalineRatio: "1:100000",
	},
	{
		key: "articaine_200k",
		title: "Артикаин 4% + Адреналин 1:200 000",
		shortLabel: "Артикаин 1:200k",
		description: "Сосудистый щадящий режим",
		text: "Анестезия инфильтрационная/проводниковая (Артикаин 4% с адреналином 1:200 000, 1.7 мл). Щадящий кардиоваскулярный режим. Обезболивание наступило через 3 минуты.",
		hasAdrenaline: true,
		adrenalineRatio: "1:200000",
	},
	{
		key: "scandonest_mepivacaine_3",
		title: "Мепивакаин (Скандонест) 3% без вазоконстриктора",
		shortLabel: "Скандонест 3% (без адреналина)",
		description: "Для гипертоников, ССЗ, глаукомы, аллергии на сульфиты, беременных",
		text: "Анестезия инфильтрационная/проводниковая (Мепивакаин 3% без вазоконстриктора, 1.7 мл). Препарат выбора при сопутствующей кардиоваскулярной патологии и гипертонии. Обезболивание адекватное.",
		hasAdrenaline: false,
		adrenalineRatio: "none",
	},
];

export interface AnesthesiaRiskEvaluation {
	readonly hasHypertensionRisk: boolean;
	readonly detectedAnestheticWithAdrenaline: boolean;
	readonly isWarningTriggered: boolean;
	readonly warningMessage?: string | undefined;
}

/** Автоматическая оценка кардиоваскулярных рисков при выборе анестетика */
export function evaluateAnesthesiaRisk(
	anamnesisText?: string,
	treatmentPlanText?: string,
	patientMedicalAlerts?: readonly string[] | string,
): AnesthesiaRiskEvaluation {
	const textToSearch = [
		anamnesisText || "",
		Array.isArray(patientMedicalAlerts) ? patientMedicalAlerts.join(" ") : (patientMedicalAlerts || ""),
	].join(" ").toLowerCase();

	const HYPERTENSION_PATTERNS = [
		/гипертон/i,
		/гипертенз/i,
		/i10/i,
		/i11/i,
		/i15/i,
		/высокое\s*давлен/i,
		/ад\s*(?:>|>=|выше|140|150|160|170|180)/i,
		/артериальн.*давлен/i,
		/ибс/i,
		/стенокард/i,
		/кардио/i,
		/инфаркт/i,
		/инсульт/i,
		/аритми/i,
	];

	const hasHypertensionRisk = HYPERTENSION_PATTERNS.some((p) => p.test(textToSearch));

	const treatmentLower = (treatmentPlanText || "").toLowerCase();
	const ADRENALINE_PATTERNS = [
		/1:100\s*000/i,
		/1:200\s*000/i,
		/1:100k/i,
		/1:200k/i,
		/адреналин/i,
		/эпинефрин/i,
		/форте/i,
		/септанест/i,
		/ультракаин\s*д-с/i,
	];

	const detectedAnestheticWithAdrenaline = ADRENALINE_PATTERNS.some((p) => p.test(treatmentLower));
	const isWarningTriggered = hasHypertensionRisk && detectedAnestheticWithAdrenaline;

	const warningMessage = isWarningTriggered
		? "Внимание: У пациента в анамнезе зафиксирована гипертония / риск ССЗ. Применение анестетика с адреналином требует осторожности (макс. 0.04 мг адреналина / 2 карпулы). Рекомендуется Мепивакаин (Скандонест) 3% без вазоконстриктора."
		: undefined;

	return {
		hasHypertensionRisk,
		detectedAnestheticWithAdrenaline,
		isWarningTriggered,
		warningMessage,
	};
}

/**
 * ⚠️ ТАБУ СОЗДАТЕЛЯ: СТРОГО НЕ ТРОГАТЬ ПЕДИАТРИЮ (молочные зубы)!
 * Удаление временного зуба / физиологическая смена (K00.6 / зубы 51–85)
 */
export function generatePediatricSoap(
	finding: OdontogramFindingInput,
): ClinicalProtocolSoap | null {
	const tooth = finding.toothNumber;
	const isPrimary = tooth >= 51 && tooth <= 85;
	if (!isPrimary) return null;

	const stateNorm = (finding.state || "").toLowerCase();
	if (
		stateNorm === "extraction" ||
		stateNorm === "to_extract" ||
		stateNorm === "missing" ||
		stateNorm === "exfoliation" ||
		stateNorm === "resorption" ||
		stateNorm.startsWith("k00.6")
	) {
		const toothTitle = getToothAnatomicalNameRu(tooth);
		const icd = finding.icd10Override || "K00.6";
		const icdLabel = "Нарушения прорезывания зубов (физиологическая смена временного зуба)";
		const anamnesis = `Жалобы на подвижность временного зуба ${toothTitle}, дискомфорт при приеме твердой пищи, физиологическая смена зуба.`;
		const statusLocalis = `Зуб ${toothTitle}: Временный зуб. Физиологическая резорбция корней III степени (сохранена только коронковая часть). Подвижность зуба II-III степени. Слизистая оболочка бледно-розовая, без воспаления. Зачаток постоянного зуба в фазе прорезывания.`;
		const treatmentDescription = `Аппликационная анестезия десны (местная анестезия амидного ряда). Бережная люксация и удаление подвижной коронки временного зуба ${tooth} детскими анатомическими щипцами. Ревизия лунки. Гемостаз марлевым шариком (2-3 мин). Устойчивый кровяной сгусток. Выданы рекомендации родителям и ребенку.`;
		return {
			toothNumber: tooth,
			toothNameRu: toothTitle,
			diagnosisIcd10: icd,
			diagnosisIcd10Label: icdLabel,
			diagnosisTooth: String(tooth),
			anamnesis,
			statusLocalis,
			treatmentDescription,
			recommendations:
				"Не пить и не принимать пищу 1.5–2 часа. Не полоскать рот активно (сохранять сгусток). Щадящая диета 1-2 дня. Медаль/подарок за смелость.",
		};
	}

	return null;
}
