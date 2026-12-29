/**
 * @dental/web/components/orthodontics/orthodonticsCatalogData.ts
 *
 * Канонический SSOT ортодонтического каталога, классификатора Энгля,
 * дуг, эластиков, аппаратуры, фотопротокола и элайнеров (Мандаты 8b, 8e, 8x, 8am).
 *
 * Sweet Spot: 300–350 строк (Мандат 8b/8zi).
 */

import type { ArchwireMaterial } from "@dental/shared";
import type { AngleClassId } from "@dental/shared";
import { normalizeAngleClass } from "@dental/shared";

// SSOT реэкспорт канонических клинических справочников из @dental/shared
export {
	UPPER_TEETH,
	LOWER_TEETH,
	ANTERIOR_TEETH,
	ANGLE_CLASS_OPTIONS,
	ANB_CLASS_OPTIONS,
	WORKHORSE_ARCHWIRES,
	BRACKET_SYSTEMS,
	ARCHWIRE_MATERIALS,
	ROUND_SECTIONS,
	RECT_SECTIONS,
	ELASTIC_SCHEMES,
	ELASTIC_SIZES,
	CLINICAL_ACTIONS,
	ALIGNER_ATTACHMENT_PRESETS,
	ORTHODONTIC_QUICK_PRESETS,
	generateOrthodonticSoapNote,
	normalizeAngleClass,
} from "@dental/shared";
export type { AngleClassId };

export type ApplianceCategory = "brackets" | "aligners" | "plate";
export type ArchwireAlloy = "niti" | "cuniti" | "ss" | "tma" | ArchwireMaterial;
export type ArchwireSection = "0.012" | "0.014" | "0.016" | "0.018" | "16x22" | "17x25" | "19x25";
export type ArchwireShape = "round" | "rectangular";
export type AngleClass = AngleClassId;
export type LegacyAngleClass = "class_1" | "class_2_1" | "class_2_2" | "class_3" | AngleClassId;
export type VerticalBite = "normal" | "deep" | "open" | "cross";

export interface ApplianceDef {
	id: string;
	category: ApplianceCategory;
	name: string;
	description: string;
}

export const APPLIANCES_CATALOG: ApplianceDef[] = [
	{ id: "metal_self_ligating", category: "brackets", name: "Металлическая самолигирующая (.022)", description: "Самолигирующая металлическая брекет-система с пассивным пазом" },
	{ id: "ceramic_aesthetic", category: "brackets", name: "Керамическая эстетическая (.022)", description: "Эстетические сапфирово-керамические самолигирующие замки" },
	{ id: "damon_q2", category: "brackets", name: "Самолигирующая (.022)", description: "Самолигирующая металлическая брекет-система с пассивным пазом" },
	{ id: "damon_clear", category: "brackets", name: "Керамическая самолигирующая (.022, эстетическая)", description: "Эстетические сапфирово-керамические самолигирующие замки" },
	{ id: "clarity_adv", category: "brackets", name: "Керамические эстетические брекеты", description: "Ультраэстетичные поликристаллические керамические брекеты" },
	{ id: "incognito", category: "brackets", name: "Лингвальная брекет-система", description: "Индивидуализированная невидимая язычная система" },
	{ id: "clear_aligners", category: "aligners", name: "Элайнеры (ортодонтические каппы)", description: "Прозрачные биосовместимые полимерные каппы для коррекции окклюзии" },
	{ id: "flexiligner", category: "aligners", name: "Ортодонтические элайнеры (каппы с аттачментами)", description: "Прозрачные биосовместимые полимерные каппы для коррекции окклюзии" },
	{ id: "starsmile", category: "aligners", name: "Ортодонтические элайнеры (3D-сетап)", description: "Серия поликарбонатных ортодонтических кап с шагом перемещения 0.25 мм" },
	{ id: "ortho_plate", category: "plate", name: "Пластинка с расширяющим винтом", description: "Съёмный пластиночный аппарат трехмерного расширения челюсти" },
	{ id: "marco_rosa", category: "plate", name: "Аппарат небного расширения (Марко Роса)", description: "Несъёмный аппарат для раннего форсированного расширения небного шва" },
	{ id: "bertoni_plate", category: "plate", name: "Пластинка с винтом Бертони", description: "Съёмный пластиночный аппарат трехмерного расширения челюсти" },
];

export interface AngleClassificationDef {
	key: AngleClass;
	titleRu: string;
	descriptionRu: string;
}

export const ANGLE_CLASSES_CATALOG: AngleClassificationDef[] = [
	{ key: "class_1", titleRu: "I Класс по Энглю (Нейтральный)", descriptionRu: "Мезиально-щечный бугор 16/26 смыкается с межбугорковой фиссурой 36/46. Аномалии положения отдельных зубов" },
	{ key: "class_2_div_1", titleRu: "II Класс, 1 подкласс (Дистальный, протрузия)", descriptionRu: "Дистальное положение нижних моляров относительно верхних. Веерообразная протрузия резцов верхней челюсти" },
	{ key: "class_2_div_2", titleRu: "II Класс, 2 подкласс (Дистальный, ретрузия)", descriptionRu: "Дистальное смыкание моляров с небным наклоном верхних центральных резцов и глубоким перекрытием" },
	{ key: "class_3", titleRu: "III Класс по Энглю (Мезиальный)", descriptionRu: "Мезиальное положение нижних моляров, мезиально-щечный бугор 16/26 позади межбугорковой фиссуры 36/46, обратное перекрытие" },
];

export function getAngleClassDef(rawKey?: string | null): AngleClassificationDef | undefined {
	const normalized = normalizeAngleClass(rawKey);
	return ANGLE_CLASSES_CATALOG.find((ac) => ac.key === normalized);
}

export interface ArchwireAlloyDef {
	key: ArchwireAlloy;
	label: string;
	shortRu: string;
	description: string;
	colorToken: string;
}

export const ARCHWIRE_ALLOYS_SSOT: ArchwireAlloyDef[] = [
	{ key: "niti", label: "NiTi Термоактивный", shortRu: "NiTi", description: "Никель-титан с памятью формы для первичного нивелирования и деротации", colorToken: "var(--primary)" },
	{ key: "cuniti", label: "CuNiTi (Медь-Никель-Титан)", shortRu: "CuNiTi", description: "Сплав с добавлением меди, выражает торк при температуре полости рта", colorToken: "var(--primary)" },
	{ key: "ss", label: "Сталь SS (Stainless Steel)", shortRu: "Сталь SS", description: "Жесткая медицинская сталь для закрытия экстракционных промежутков и тяг", colorToken: "var(--ink-muted)" },
	{ key: "tma", label: "ТМА (Титан-Молибден)", shortRu: "ТМА", description: "Бета-титановый сплав для ювелирной детализации и индивидуальных изгибов", colorToken: "var(--warning)" },
];

export interface ArchwireSectionDef {
	section: ArchwireSection;
	shape: ArchwireShape;
	dimensionRu: string;
	clinicalStageRu: string;
}

export const ARCHWIRE_SECTIONS_SSOT: ArchwireSectionDef[] = [
	{ section: "0.012", shape: "round", dimensionRu: "0.012 круг", clinicalStageRu: "Раннее нивелирование" },
	{ section: "0.014", shape: "round", dimensionRu: "0.014 круг", clinicalStageRu: "Нивелирование скученности" },
	{ section: "0.016", shape: "round", dimensionRu: "0.016 круг", clinicalStageRu: "Завершение 1 этапа" },
	{ section: "0.018", shape: "round", dimensionRu: "0.018 круг", clinicalStageRu: "Подготовка к прямоугольным" },
	{ section: "16x22", shape: "rectangular", dimensionRu: "16×22 прям.", clinicalStageRu: "Ранний контроль торка" },
	{ section: "17x25", shape: "rectangular", dimensionRu: "17×25 прям.", clinicalStageRu: "Рабочий контроль торка" },
	{ section: "19x25", shape: "rectangular", dimensionRu: "19×25 прям.", clinicalStageRu: "Жесткий паз .022" },
];

export type ElasticClass = "class_2" | "class_3" | "oblique" | "triangular" | "box";
export type ElasticForce = "light" | "medium" | "heavy";

export interface ElasticDef {
	id: string;
	classType: ElasticClass;
	classNameRu: string;
	force: ElasticForce;
	forceNameRu: string;
	forceOz: string;
	sizeInch: string;
	animalName: string;
	hookSchemeRu: string;
}

export const ELASTICS_CATALOG: ElasticDef[] = [
	{ id: "c2_fox", classType: "class_2", classNameRu: "Класс II (Дистальный)", force: "medium", forceNameRu: "Средняя", forceOz: "3.5 oz (100 г)", sizeInch: "1/4\"", animalName: "Fox (Лиса)", hookSchemeRu: "Верхний клык (13/23) → Нижний первый моляр (36/46)" },
	{ id: "c2_bear", classType: "class_2", classNameRu: "Класс II Усиленный", force: "heavy", forceNameRu: "Сильная", forceOz: "4.5 oz (130 г)", sizeInch: "1/4\"", animalName: "Bear (Медведь)", hookSchemeRu: "Верхний клык (13/23) → Нижний второй моляр (37/47)" },
	{ id: "c3_rabbit", classType: "class_3", classNameRu: "Класс III (Мезиальный)", force: "medium", forceNameRu: "Средняя", forceOz: "3.5 oz (100 г)", sizeInch: "3/16\"", animalName: "Rabbit (Кролик)", hookSchemeRu: "Нижний клык (33/43) → Верхний первый моляр (16/26)" },
	{ id: "tri_quail", classType: "triangular", classNameRu: "Треугольная тяга", force: "light", forceNameRu: "Легкая", forceOz: "2.5 oz (70 г)", sizeInch: "1/8\"", animalName: "Quail (Перепел)", hookSchemeRu: "Верхний клык → Нижний клык и премоляр для смыкания" },
	{ id: "oblique_cross", classType: "oblique", classNameRu: "Косая перекрестная", force: "medium", forceNameRu: "Средняя", forceOz: "3.5 oz (100 г)", sizeInch: "5/16\"", animalName: "Penguin (Пингвин)", hookSchemeRu: "Вестибулярно ВЧ → Орально НЧ для исправления перекреста" },
	{ id: "box_vertical", classType: "box", classNameRu: "Коробчатая (Box)", force: "medium", forceNameRu: "Средняя", forceOz: "3.5 oz (100 г)", sizeInch: "1/4\"", animalName: "Zebra (Зебра)", hookSchemeRu: "Закрытие передней вертикальной щели (12-22 к 32-42)" },
];

export interface TrgAngleNorm {
	key: "sna" | "snb" | "anb" | "u1_na" | "l1_nb" | "fma";
	name: string;
	symbol: string;
	normDeg: number;
	toleranceDeg: number;
	unit: "deg" | "mm";
	author: "Steiner" | "Tweed";
	interpretationRu: string;
}

export const TRG_ANGLES_NORMS_SSOT: TrgAngleNorm[] = [
	{ key: "sna", name: "Положение верхней челюсти", symbol: "SNA", normDeg: 82, toleranceDeg: 2, unit: "deg", author: "Steiner", interpretationRu: "Угол SN-A. Прогнатия ВЧ при >84°, ретрогнатия при <80°." },
	{ key: "snb", name: "Положение нижней челюсти", symbol: "SNB", normDeg: 80, toleranceDeg: 2, unit: "deg", author: "Steiner", interpretationRu: "Угол SN-B. Прогнатия НЧ при >82°, ретрогнатия при <78°." },
	{ key: "anb", name: "Сагиттальное соотношение челюстей", symbol: "ANB", normDeg: 2, toleranceDeg: 2, unit: "deg", author: "Steiner", interpretationRu: "Разность SNA - SNB. Норма 0°..4° (Класс I). >4.5° — Класс II, <0° — Класс III." },
	{ key: "u1_na", name: "Наклон верхнего резца", symbol: "1-NA", normDeg: 22, toleranceDeg: 2, unit: "deg", author: "Steiner", interpretationRu: "Угол оси верхнего резца к линии N-A. Протрузия при >24°." },
	{ key: "l1_nb", name: "Наклон нижнего резца", symbol: "1-NB", normDeg: 25, toleranceDeg: 2, unit: "deg", author: "Steiner", interpretationRu: "Угол оси нижнего резца к линии N-B. Протрузия при >27°." },
	{ key: "fma", name: "Угол плоскости нижней челюсти", symbol: "FMA", normDeg: 25, toleranceDeg: 3, unit: "deg", author: "Tweed", interpretationRu: "Франкфуртская горизонталь к мандибулярной линии Go-Me. Тип роста." },
];

export interface OrthoPhotoSlotDef {
	id: "frontal_rest" | "frontal_smile" | "profile" | "occlusion_right" | "occlusion_center" | "occlusion_left" | "occlusion_upper" | "occlusion_lower";
	titleRu: string;
	category: "portrait" | "intraoral";
	descriptionRu: string;
}

export const ORTHO_PHOTO_SLOTS_SSOT: OrthoPhotoSlotDef[] = [
	{ id: "frontal_rest", titleRu: "Анфас в покое", category: "portrait", descriptionRu: "Симметрия лица, пропорции третей, смыкание губ" },
	{ id: "frontal_smile", titleRu: "Анфас с улыбкой", category: "portrait", descriptionRu: "Линия улыбки, экспозиция резцов, щечные коридоры" },
	{ id: "profile", titleRu: "Профиль лица", category: "portrait", descriptionRu: "Носогубный угол, профиль по Риккетсу, положение губ" },
	{ id: "occlusion_right", titleRu: "Окклюзия справа", category: "intraoral", descriptionRu: "Класс смыкания по молярам и клыкам (16-46, 13-43)" },
	{ id: "occlusion_center", titleRu: "Окклюзия по центру", category: "intraoral", descriptionRu: "Совпадение центральных линий, перекрытие резцов" },
	{ id: "occlusion_left", titleRu: "Окклюзия слева", category: "intraoral", descriptionRu: "Класс смыкания по молярам и клыкам (26-36, 23-33)" },
	{ id: "occlusion_upper", titleRu: "Окклюзия верхней челюсти", category: "intraoral", descriptionRu: "Форма зубного ряда ВЧ, симметрия небного шва" },
	{ id: "occlusion_lower", titleRu: "Окклюзия нижней челюсти", category: "intraoral", descriptionRu: "Форма зубного ряда НЧ, кривая Шпее, положение резцов" },
];

export interface IprContactItem {
	contact: string; // e.g. "12-11", "11-21", "21-22", "42-41", "41-31", "31-32"
	thicknessMm: number; // 0.1, 0.2, 0.3, 0.4, 0.5
	completed: boolean;
	code804n?: string; // "A16.07.025.001"
}

export interface AlignerTrackingState {
	currentStep: number;
	totalSteps: number;
	wearDaysPerStep: number;
	issuedSetsCount: number;
	nextPlannedDate: string;
	iprCompleted: boolean;
	attachmentsVerified: boolean;
	iprContacts?: IprContactItem[];
}

export interface ChairsideActionItem {
	id: string;
	label: string;
	category: "setup" | "archwire" | "elastics" | "aligners" | "retention";
}

export const CHAIRSIDE_ACTIONS_CATALOG: ChairsideActionItem[] = [
	{ id: "bracket_setup", label: "Установка брекет-системы", category: "setup" },
	{ id: "archwire_replace", label: "Замена ортодонтической дуги", category: "archwire" },
	{ id: "aligner_dispense", label: "Выдача комплекта элайнеров", category: "aligners" },
	{ id: "attachments_bonding", label: "Фиксация композитных аттачментов", category: "aligners" },
	{ id: "elastics_prescription", label: "Назначение межчелюстных эластиков", category: "elastics" },
	{ id: "change_ligatures", label: "Замена эластических лигатур", category: "archwire" },
	{ id: "power_chain", label: "Установка эластической цепочки", category: "elastics" },
	{ id: "cinch_back", label: "Загиб дистальных концов дуги", category: "archwire" },
	{ id: "ipr_stripping", label: "Сепарация эмали (IPR стриппинг)", category: "aligners" },
	{ id: "occlusal_stops", label: "Разобщающие окклюзионные накладки", category: "setup" },
	{ id: "debonding_retainer", label: "Снятие аппаратуры и несъёмный ретейнер", category: "retention" },
];

export interface OrthoActivationPreset {
	id: string;
	title: string;
	stageName: string;
	upperAlloy: ArchwireAlloy;
	upperSection: ArchwireSection;
	lowerAlloy: ArchwireAlloy;
	lowerSection: ArchwireSection;
	elasticId: string | null;
	actionIds: string[];
	nextVisitWeeks: number;
}

export const ORTHO_ACTIVATION_PRESETS: OrthoActivationPreset[] = [
	{
		id: "class_1_norm", title: "✓ Класс I (Норма ANB 2°)", stageName: "Скелетный класс I (нейтральное соотношение челюстей, ANB 2°)",
		upperAlloy: "cuniti", upperSection: "17x25", lowerAlloy: "cuniti", lowerSection: "17x25",
		elasticId: null, actionIds: ["archwire_replace", "change_ligatures"], nextVisitWeeks: 4,
	},
	{
		id: "wire_niti_014", title: "✓ Активация дуги (NiTi 0.014)", stageName: "Первичное нивелирование и деротация дугой NiTi .014",
		upperAlloy: "niti", upperSection: "0.014", lowerAlloy: "niti", lowerSection: "0.014",
		elasticId: null, actionIds: ["archwire_replace", "change_ligatures", "cinch_back"], nextVisitWeeks: 6,
	},
	{
		id: "aligners_28d", title: "✓ Выдача кап (2 шт. на 28 дн.)", stageName: "Выдача следующего комплекта элайнеров (2 шага по 14 дней)",
		upperAlloy: "niti", upperSection: "0.014", lowerAlloy: "niti", lowerSection: "0.014",
		elasticId: null, actionIds: ["aligner_dispense", "attachments_bonding"], nextVisitWeeks: 4,
	},
	{
		id: "working_space_closure", title: "Закрытие щелей (SS)", stageName: "Рабочий этап закрытия промежутков на стальных дугах",
		upperAlloy: "ss", upperSection: "19x25", lowerAlloy: "ss", lowerSection: "19x25",
		elasticId: "c2_bear", actionIds: ["power_chain", "cinch_back"], nextVisitWeeks: 4,
	},
	{
		id: "detailing_tma", title: "Детализация (ТМА)", stageName: "Юстировка и индивидуальные изгибы на дугах ТМА",
		upperAlloy: "tma", upperSection: "19x25", lowerAlloy: "tma", lowerSection: "19x25",
		elasticId: "tri_quail", actionIds: ["change_ligatures"], nextVisitWeeks: 3,
	},
	{
		id: "debonding_stage", title: "Снятие и ретенция", stageName: "Фиксация несъёмного ретейнера",
		upperAlloy: "ss", upperSection: "19x25", lowerAlloy: "ss", lowerSection: "19x25",
		elasticId: null, actionIds: ["debonding_retainer"], nextVisitWeeks: 8,
	},
];

export interface OrthoPatientMemoSection {
	id: string;
	titleRu: string;
	textRu: string;
}

export const ORTHO_PATIENT_MEMO_SECTIONS: OrthoPatientMemoSection[] = [
	{
		id: "hygiene", titleRu: "Гигиена полости рта при ортодонтическом лечении",
		textRu: "Чистить зубы после каждого приема пищи в течение 3–4 минут ортодонтической щеткой с V-образным пазом, монопучком и ершиками. Ирригатор рекомендуется применять ежедневно вечером со специализированной насадкой.",
	},
	{
		id: "wax", titleRu: "Использование ортодонтического воска",
		textRu: "В первые 7–10 дней после смены дуги выступающие замки могут натирать слизистую щек или губ. Оторвите шарик воска с горошину, согрейте чистыми пальцами и прижмите к замку. Перед приемом пищи воск необходимо снять.",
	},
	{
		id: "diet", titleRu: "Ограничения в питании",
		textRu: "Запрещается откусывать передними зубами жесткие продукты: яблоки, груши, морковь и тосты нарезайте тонкими кусочками. Исключите орехи, сухарики, ириски и жевательную резинку во избежание отклейки замков брекетов.",
	},
	{
		id: "elastics_aligners", titleRu: "Режим ношения эластиков и кап",
		textRu: "Межчелюстные эластики и элайнеры требуется носить не менее 22 часов в сутки. Снятие допускается строго во время еды и чистки зубов. Замена тяг выполняется дважды в день. При поломке капы немедленно свяжитесь с клиникой.",
	},
];

export interface OrthoProtocolState {
	applianceCategory: ApplianceCategory;
	applianceId: string;
	applianceName: string;
	angleClass: AngleClass;
	verticalBite: VerticalBite;
	currentMonth: number;
	totalMonths: number;
	currentStageIndex?: number | undefined;
	nextVisitWeeks: number;
	upperAlloy: ArchwireAlloy;
	upperSection: ArchwireSection;
	lowerAlloy: ArchwireAlloy;
	lowerSection: ArchwireSection;
	selectedElasticId: string | null;
	selectedActionIds: string[];
	trgValues: Record<string, number> | null;
	alignerTracking: AlignerTrackingState;
	photoStatuses: Record<string, boolean>;
	clinicalNotes: string;
	notes?: string | undefined;
	savedAt?: string | undefined;
	overjetMm?: number | undefined;
	overbitePercent?: number | undefined;
	treatmentPlanId?: string | undefined;
}

export function createDefaultOrthoProtocolState(): OrthoProtocolState {
	return {
		applianceCategory: "brackets",
		applianceId: "damon_q2",
		applianceName: "Самолигирующая (.022)",
		angleClass: "class_1",
		verticalBite: "normal",
		currentMonth: 0,
		totalMonths: 18,
		currentStageIndex: 0,
		nextVisitWeeks: 4,
		upperAlloy: "niti",
		upperSection: "0.014",
		lowerAlloy: "niti",
		lowerSection: "0.014",
		selectedElasticId: null,
		selectedActionIds: [],
		trgValues: null,
		alignerTracking: {
			currentStep: 0,
			totalSteps: 24,
			wearDaysPerStep: 14,
			issuedSetsCount: 0,
			nextPlannedDate: "",
			iprCompleted: false,
			attachmentsVerified: false,
			iprContacts: [
				{ contact: "12-11", thicknessMm: 0.2, completed: false, code804n: "A16.07.025.001" },
				{ contact: "11-21", thicknessMm: 0.3, completed: false, code804n: "A16.07.025.001" },
				{ contact: "21-22", thicknessMm: 0.2, completed: false, code804n: "A16.07.025.001" },
				{ contact: "42-41", thicknessMm: 0.2, completed: false, code804n: "A16.07.025.001" },
				{ contact: "41-31", thicknessMm: 0.3, completed: false, code804n: "A16.07.025.001" },
				{ contact: "31-32", thicknessMm: 0.2, completed: false, code804n: "A16.07.025.001" },
			],
		},
		photoStatuses: {},
		clinicalNotes: "",
		notes: "",
	};
}

export function calculateSkeletalClassFromAnb(anbDeg: number): {
	skeletalClass: "I" | "II" | "III";
	labelRu: string;
	description: string;
} {
	if (anbDeg > 4.5) {
		return { skeletalClass: "II", labelRu: "II Скелетный класс (Дистальный)", description: "Ретрогнатия нижней челюсти или прогнатия верхней челюсти. Назначена тяга Class II." };
	}
	if (anbDeg < 0.0) {
		return { skeletalClass: "III", labelRu: "III Скелетный класс (Мезиальный)", description: "Прогнатия нижней челюсти или мезиальное соотношение. Назначена тяга Class III." };
	}
	return { skeletalClass: "I", labelRu: "I Скелетный класс (Норма)", description: "Нейтральное сагиттальное соотношение апикальных базисов челюстей." };
}

export function evaluateTrgAngleStatus(key: string, value: number): {
	status: "normal" | "deviation_high" | "deviation_low";
	diff: number;
	badgeLabelRu: string;
} {
	const norm = TRG_ANGLES_NORMS_SSOT.find((n) => n.key === key);
	if (!norm) return { status: "normal", diff: 0, badgeLabelRu: "Норма" };
	const diff = Math.round((value - norm.normDeg) * 10) / 10;
	if (Math.abs(diff) <= norm.toleranceDeg) return { status: "normal", diff, badgeLabelRu: "В норме" };
	if (diff > norm.toleranceDeg) return { status: "deviation_high", diff, badgeLabelRu: `+${diff}° выше нормы` };
	return { status: "deviation_low", diff, badgeLabelRu: `${diff}° ниже нормы` };
}

export function formatOrthoProtocolSoapEntry(state: OrthoProtocolState): string {
	const upperAlloyObj = ARCHWIRE_ALLOYS_SSOT.find((a) => a.key === state.upperAlloy)?.shortRu || state.upperAlloy;
	const lowerAlloyObj = ARCHWIRE_ALLOYS_SSOT.find((a) => a.key === state.lowerAlloy)?.shortRu || state.lowerAlloy;
	const elastic = ELASTICS_CATALOG.find((e) => e.id === state.selectedElasticId);
	const angleObj = getAngleClassDef(state.angleClass);
	const actionLabels = state.selectedActionIds.map((id) => CHAIRSIDE_ACTIONS_CATALOG.find((a) => a.id === id)?.label).filter(Boolean);

	const parts: string[] = [
		`[ПРОТОКОЛ ПРИЁМА ОРТОДОНТА — ${state.applianceName}]`,
		`Диагноз окклюзии: ${angleObj?.titleRu || "I класс по Энглю"}.`,
		state.currentMonth > 0
			? `Этап ортодонтического лечения: месяц ${state.currentMonth} из ${state.totalMonths}.`
			: `Этап ортодонтического лечения: первичный этап (подготовка и фиксация).`,
	];
	if (state.applianceCategory === "aligners") {
		const stepPart =
			state.alignerTracking.currentStep > 0 && state.alignerTracking.totalSteps > 0
				? `шаг ${state.alignerTracking.currentStep} из ${state.alignerTracking.totalSteps}`
				: state.alignerTracking.totalSteps > 0
					? `план ${state.alignerTracking.totalSteps} капп, выдача не начата`
					: "план капп не задан";
		const wearPart =
			state.alignerTracking.wearDaysPerStep > 0
				? ` (смена раз в ${state.alignerTracking.wearDaysPerStep} дн.)`
				: "";
		const issuedPart =
			state.alignerTracking.issuedSetsCount > 0
				? `${state.alignerTracking.issuedSetsCount} компл.`
				: "—";
		parts.push(`Элайнеры: ${stepPart}${wearPart}. Выдано: ${issuedPart}${state.alignerTracking.nextPlannedDate ? ` Плановый переход: ${state.alignerTracking.nextPlannedDate}.` : ""}`);
	} else if (state.applianceCategory === "plate") {
		parts.push(`Съёмная ортодонтическая пластинка: активация расширяющего винта на 1/4 оборота (0.25 мм). Проверка кламмерной фиксации и ретенции.`);
	} else {
		parts.push(`Дуга на верхней челюсти: ${state.upperSection} ${upperAlloyObj}; Дуга на нижней челюсти: ${state.lowerSection} ${lowerAlloyObj}.`);
	}
	if (elastic) parts.push(`Межчелюстная тяга: ${elastic.classNameRu} (${elastic.animalName}, сила ${elastic.forceOz}), схема фиксации: ${elastic.hookSchemeRu}.`);
	if (actionLabels.length > 0) parts.push(`Манипуляции у кресла: ${actionLabels.join("; ")}.`);
	if (state.clinicalNotes || state.notes) parts.push(`Клинические заметки: ${state.clinicalNotes || state.notes}`);
	parts.push(`Назначен следующий визит активации через ${state.nextVisitWeeks} нед.`);
	return parts.join("\n");
}

export function getOrthoPatientMemoText(): string {
	return ORTHO_PATIENT_MEMO_SECTIONS.map((sec) => `${sec.titleRu}\n${sec.textRu}`).join("\n\n");
}
