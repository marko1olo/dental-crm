/**
 * Клинические сниппеты и быстрые блоки для конструктора протоколов медицинской карты.
 * Позволяют врачу быстро вставить клинические формулировки (анестезия, коффердам,
 * адгезив, реставрация, удаление, имплантация, костная пластика, гигиена) без ручного набора текста.
 * Автоматически подтягивают персональные настройки врача (композит, адгезив, анестетик, изоляция).
 */

import type { ProtocolTemplate } from "@dental/shared";
import {
	ADHESIVE_OPTIONS,
	ANESTHETIC_OPTIONS,
	COMPOSITE_OPTIONS,
	DENTAL_NEEDLE_OPTIONS,
	ETCHANT_OPTIONS,
	ISOLATION_OPTIONS,
	type DoctorPreferences,
} from "../../store/doctorPreferencesStore";

export interface ProtocolSnippet {
	readonly id: string;
	readonly label: string;
	readonly category:
		| "anesthesia"
		| "isolation"
		| "therapy"
		| "surgery"
		| "bone_graft"
		| "hygiene"
		| "complaints";
	readonly targetField:
		| "complaintPrompt"
		| "objectiveTemplate"
		| "treatmentPlanTemplate";
	readonly text: string;
}

export interface Icd10Preset {
	readonly code: string;
	readonly title: string;
	readonly specialty:
		| "therapist"
		| "surgeon"
		| "orthopedist"
		| "hygienist"
		| "universal";
}

export const ICD10_CLINICAL_PRESETS: readonly Icd10Preset[] = [
	{ code: "K02.1", title: "Кариес дентина (средний / глубокий)", specialty: "therapist" },
	{ code: "K02.0", title: "Кариес эмали (стадия пятна)", specialty: "therapist" },
	{ code: "K04.0", title: "Острый пульпит", specialty: "therapist" },
	{ code: "K04.4", title: "Острый апикальный периодонтит", specialty: "therapist" },
	{ code: "K04.5", title: "Хронический апикальный периодонтит", specialty: "therapist" },
	{ code: "K05.0", title: "Острый гингивит", specialty: "hygienist" },
	{ code: "K05.3", title: "Хронический пародонтит", specialty: "therapist" },
	{ code: "K08.1", title: "Потеря зубов вследствие удаления (адентия)", specialty: "surgeon" },
	{ code: "K07.2", title: "Аномалии соотношений зубных дуг", specialty: "orthopedist" },
	{ code: "Z01.2", title: "Стоматологическое обследование (профосмотр)", specialty: "universal" },
];

/** Получение читаемого названия материала по ключу */
export function resolveCompositeName(key?: string): string {
	const found = COMPOSITE_OPTIONS.find((c) => c.id === key || c.key === key);
	return found?.title || found?.name || "светоотверждаемый нанокомпозит";
}

export function resolveAdhesiveName(key?: string): string {
	const found = ADHESIVE_OPTIONS.find((a) => a.id === key || a.key === key);
	return found?.title || found?.name || "адгезивная система IV поколения";
}

export function resolveAnestheticName(key?: string): string {
	const found = ANESTHETIC_OPTIONS.find((a) => a.id === key || a.key === key);
	return found?.title || found?.name || "артикаин 4% с эпинефрином 1:100 000 — 1.7 мл";
}

export function resolveNeedleName(key?: string): string {
	const found = DENTAL_NEEDLE_OPTIONS.find((n) => n.id === key || n.key === key);
	return found?.title || found?.name || "карпульные иглы 30G короткие";
}

export function resolveIsolationName(key?: string): string {
	const found = ISOLATION_OPTIONS.find((i) => i.id === key || i.key === key);
	return found?.title || found?.name || "коффердам (латексная завеса)";
}

export function resolveEtchantName(key?: string): string {
	const found = ETCHANT_OPTIONS.find((e) => e.id === key || e.key === key);
	return found?.title || found?.name || "травильный гель (ортофосфорная кислота 35%)";
}

/** Генерация персонализированного протокола реставрации кариеса с подтягиванием любимых материалов врача */
export function buildDoctorPersonalizedTherapySnippet(
	prefs?: Partial<DoctorPreferences>,
): string {
	const composite = resolveCompositeName(prefs?.defaultComposite);
	const adhesive = resolveAdhesiveName(prefs?.defaultAdhesive);
	const anesthetic = resolveAnestheticName(prefs?.favoriteAnesthetic);
	const isolation = resolveIsolationName(prefs?.defaultIsolation);
	const etchant = resolveEtchantName(prefs?.defaultEtchant);

	return [
		`Анестезия: ${anesthetic}. Аспирационная проба отрицательная.`,
		`Изоляция операционного поля: ${isolation}, антисептическая обработка полости 0.05% хлоргексидином.`,
		`Препарирование кариозной полости алмазными борами с водяным охлаждением, некрэктомия до плотного дентина.`,
		`Протравливание: ${etchant} (эмаль 15 сек, дентин 10 сек), промывание водой, бережное подсушивание.`,
		`Адгезивный протокол: ${adhesive}, экспозиция, раздувание воздухом, полимеризация 20 сек.`,
		`Послойная анатомическая реставрация нанокомпозитом: ${composite}.`,
		`Шлифовка, полировка дисками и головками, окклюзионный контроль артикуляционной бумагой 40 мкм.`,
	].join(" ");
}

export const PROTOCOL_CLINICAL_SNIPPETS: readonly ProtocolSnippet[] = [
	// Анестезия
	{
		id: "anes_articaine",
		label: "Артикаин 1:100k (1,7 мл)",
		category: "anesthesia",
		targetField: "treatmentPlanTemplate",
		text: "Инфильтрационная/проводниковая анестезия: артикаин 4% с эпинефрином 1:100 000 — 1.7 мл (1 карпула). Аспирационная проба отрицательная. Обезболивание глубокое, аллергических реакций нет.",
	},
	{
		id: "anes_articaine_200",
		label: "Артикаин 1:200k (щадящий, 1,7 мл)",
		category: "anesthesia",
		targetField: "treatmentPlanTemplate",
		text: "Инфильтрационная анестезия: артикаин 4% с эпинефрином 1:200 000 — 1.7 мл (1 карпула). Аспирационная проба отрицательная. Щадящий кардиоваскулярный режим.",
	},
	{
		id: "anes_scandonest",
		label: "Мепивакаин 3% (без адреналина)",
		category: "anesthesia",
		targetField: "treatmentPlanTemplate",
		text: "Анестезия инфильтрационная/проводниковая (Мепивакаин 3% без вазоконстриктора, 1.7 мл). Щадящий кардиоваскулярный режим. Обезболивание адекватное.",
	},
	{
		id: "anes_septanest",
		label: "Артикаин 1:100k (карпула 1,7 мл)",
		category: "anesthesia",
		targetField: "treatmentPlanTemplate",
		text: "Анестезия инфильтрационная/проводниковая: артикаин 4% с эпинефрином 1:100 000 — 1.7 мл. Аспирационная проба отрицательная. Глубокая анестезия, аллергических реакций нет.",
	},
	{
		id: "anes_mepivastesin",
		label: "Мепивакаин 3% (без вазоконстриктора)",
		category: "anesthesia",
		targetField: "treatmentPlanTemplate",
		text: "Анестезия: мепивакаин 3% (1.7 мл) без вазоконстриктора. Щадящий кардиологический протокол.",
	},

	// Изоляция
	{
		id: "iso_cofferdam",
		label: "Коффердам (платок и кламп)",
		category: "isolation",
		targetField: "treatmentPlanTemplate",
		text: "Изоляция операционного поля системой коффердам (латексный платок и кламп), антисептическая обработка полости 0.05% раствором хлоргексидина биглюконата.",
	},
	{
		id: "iso_optragate",
		label: "Круговой ретрактор губ и щёк",
		category: "isolation",
		targetField: "treatmentPlanTemplate",
		text: "Установка кругового безлатексного ретрактора губ и щёк, изоляция слюноотсосом и ватными валиками.",
	},
	{
		id: "iso_liquiddam",
		label: "Жидкий коффердам (гингивальный барьер)",
		category: "isolation",
		targetField: "treatmentPlanTemplate",
		text: "Изоляция краевой десны светоотверждаемым жидким коффердамом с полимеризацией 20 сек.",
	},
	{
		id: "iso_nic_tone",
		label: "Коффердам повышенной эластичности",
		category: "isolation",
		targetField: "treatmentPlanTemplate",
		text: "Изоляция системой раббердам с контрастным платком повышенной эластичности.",
	},

	// Терапия
	{
		id: "prep_caries_composite",
		label: "Кариес: препарирование и реставрация",
		category: "therapy",
		targetField: "treatmentPlanTemplate",
		text: "Препарирование кариозной полости алмазными борами с водяным охлаждением, некрэктомия до плотного дентина. Адгезивный протокол, послойная реставрация субмикронным нанокомпозитом. Шлифовка, полировка дисками, окклюзионный контроль артикуляционной бумагой 40 мкм.",
	},
	{
		id: "prep_caries_filtek",
		label: "Кариес: универсальный нанокомпозит",
		category: "therapy",
		targetField: "treatmentPlanTemplate",
		text: "Препарирование кариозной полости с водяным охлаждением, медикаментозная обработка. Универсальный адгезивный протокол, послойная реставрация наногибридным композитом, финишная полировка.",
	},
	{
		id: "prep_pulpitis_complete",
		label: "Пульпит: экстирпация и обтурация",
		category: "therapy",
		targetField: "treatmentPlanTemplate",
		text: "Раскрытие полости зуба, ампутация и экстирпация пульпы под анестезией. Инструментальная обработка корневых каналов машинными никель-титановыми файлами до рабочей длины (апекслокатор). Ирригация 3% NaOCl с УЗ-активацией, высушивание бумажными пинами. Обтурация каналов гуттаперчей и эпоксидным силером методом латеральной конденсации. Рентген-контроль.",
	},
	{
		id: "prep_endo_first_visit",
		label: "Эндодонтия: мехобработка и гидроксид кальция",
		category: "therapy",
		targetField: "treatmentPlanTemplate",
		text: "Раскрытие полости зуба, ампутация и экстирпация пульпы. Инструментальная обработка корневых каналов машинными файлами с обильной ирригацией 3% NaOCl. Временное пломбирование гидроксидом кальция, герметичная временная пломба.",
	},

	// Хирургия
	{
		id: "surg_extraction_simple",
		label: "Удаление простое и кюретаж",
		category: "surgery",
		targetField: "treatmentPlanTemplate",
		text: "Синдесмотомия круговой связки зуба. Удаление щипцами и элеватором. Тщательный ревизионный кюретаж лунки, гемостаз, сформирован полноценный кровяной сгусток.",
	},
	{
		id: "surg_extraction_complex",
		label: "Удаление сложное атипичное и швы",
		category: "surgery",
		targetField: "treatmentPlanTemplate",
		text: "Атипичное удаление ретенированного/дистопированного зуба: выкраивание слизисто-надкостничного лоскута, фрагментация зуба бормашиной с охлаждением физраствором. Удаление фрагментов элеватором. Кюретаж лунки, антисептическая обработка, гемостатическая губка, ушивание нерассасывающейся нитью 4-0.",
	},
	{
		id: "surg_implant_placement",
		label: "Имплантация: ложе и установка",
		category: "surgery",
		targetField: "treatmentPlanTemplate",
		text: "Разрез по гребню альвеолярного отростка, отслаивание слизисто-надкостничного лоскута. Формирование костного ложа пилотным и формирующими сверлами с физиодиспенсером (охлаждение физраствором 4°C). Установка дентального имплантата (торк по факту). Установка заглушки/формирователя, ушивание нерассасывающейся нитью 4-0.",
	},

	// Костная пластика
	{
		id: "surg_bone_graft_sinus",
		label: "Костная пластика: синус-лифтинг",
		category: "bone_graft",
		targetField: "treatmentPlanTemplate",
		text: "Синус-лифтинг: формирование латерального костного окна или трансальвеолярный доступ. Аккуратная элевация мембраны Шнайдера без перфораций. Субантральное внесение ксеногенного костнопластического материала, перекрытие резорбируемой коллагеновой мембраной, фиксация титановыми пинами. Ушивание раны наглухо без натяжения лоскута нитью PTFE 4-0.",
	},
	{
		id: "surg_bone_graft_gbr",
		label: "Костная пластика: НКР гребня и мембрана",
		category: "bone_graft",
		targetField: "treatmentPlanTemplate",
		text: "Направленная костная регенерация (НКР): мобилизация слизисто-надкостничного лоскута, кортикальная перфорация принимающего костного ложа. Аугментация костным матриксом в соотношении 1:1 (аутогенная костная стружка и ксеногранулят), адаптация резорбируемой барьерной мембраны с фиксацией пинами. Периостальные послабляющие разрезы, послойное глухое ушивание.",
	},

	// Пародонтология и гигиена
	{
		id: "hygiene_airflow",
		label: "Ультразвук, воздушно-абразивная обработка, полировка",
		category: "hygiene",
		targetField: "treatmentPlanTemplate",
		text: "Ультразвуковое удаление над- и поддесневых зубных отложений. Воздушно-абразивная обработка порошком на основе глицина. Полировка циркулярными щёточками с полировочной пастой. Аппликация фторлака.",
	},
	{
		id: "perio_closed_curettage",
		label: "Пародонтология: закрытый кюретаж",
		category: "hygiene",
		targetField: "treatmentPlanTemplate",
		text: "Закрытый кюретаж пародонтальных карманов зоноспецифическими кюретами с удалением поддесневого камня и грануляционной ткани. Ирригация карманов 0.05% раствором хлоргексидина биглюконата, аппликация антимикробного пародонтального геля.",
	},

	// Жалобы
	{
		id: "comp_caries",
		label: "Жалобы: Кариес (чувствительность)",
		category: "complaints",
		targetField: "complaintPrompt",
		text: "Жалобы на наличие кариозной полости, кратковременные боли от температурных и химических раздражителей, быстро проходящие после устранения причины, застревание пищи.",
	},
	{
		id: "comp_pulpitis",
		label: "Жалобы: Пульпит (ночные приступы)",
		category: "complaints",
		targetField: "complaintPrompt",
		text: "Жалобы на приступообразные самопроизвольные боли в зубе, усиливающиеся в ночное время, иррадиирующие по ходу ветвей тройничного нерва, длительные боли от холодного и горячего.",
	},
	{
		id: "comp_bone_defect",
		label: "Жалобы: Атрофия кости / подготовка к имплантации",
		category: "complaints",
		targetField: "complaintPrompt",
		text: "Жалобы на отсутствие зуба, затруднённое пережевывание пищи, убыль объема альвеолярного отростка. Обратился для восстановления целостности зубного ряда и консультации по имплантации.",
	},
	{
		id: "comp_checkup",
		label: "Жалобы: Профосмотр (жалоб нет)",
		category: "complaints",
		targetField: "complaintPrompt",
		text: "Жалобы отсутствуют. Обратился для планового профилактического осмотра и санации полости рта.",
	},
];

export const STANDARD_PROTOCOLS_SEED: readonly Partial<ProtocolTemplate>[] = [
	{
		specialty: "therapist",
		title: "Первичный осмотр и консультация",
		visitReason: "Консультация и составление плана лечения",
		defaultDurationMinutes: 30,
		complaintPrompt: "Жалобы отсутствуют / профилактический осмотр",
		objectiveTemplate:
			"Слизистая оболочка полости рта бледно-розовая, умеренно увлажнена. Прикус физиологический. Зубные ряды интактны либо с дефектами.",
		treatmentPlanTemplate:
			"1. КЛКТ / ОПТГ\n2. Профгигиена\n3. Санация кариозных полостей",
		diagnosisHints: ["Z01.2"],
		requiredDocuments: ["informed_consent"],
		suggestedImaging: ["opg"],
		safetyWarnings: [],
	},
	{
		specialty: "therapist",
		title: "Лечение кариеса (световая пломба)",
		visitReason: "Лечение кариеса",
		defaultDurationMinutes: 60,
		complaintPrompt:
			"Кратковременные боли от температурных и химических раздражителей",
		objectiveTemplate:
			"На жевательной/контактной поверхности кариозная полость в пределах дентина. Зондирование безболезненно. Перкуссия отрицательна.",
		treatmentPlanTemplate:
			"Анестезия: артикаин 4% с эпинефрином 1:200 000 — 1.7 мл. Изоляция коффердам. Препарирование, медикаментозная обработка, адгезивный протокол, послойная реставрация нанокомпозитом, шлифовка, полировка.",
		diagnosisHints: ["K02.1"],
		requiredDocuments: ["informed_consent"],
		suggestedImaging: ["periapical"],
		safetyWarnings: ["Аллергоанамнез на анестетики"],
	},
	{
		specialty: "therapist",
		title: "Эндодонтическое лечение пульпита",
		visitReason: "Лечение острого пульпита",
		defaultDurationMinutes: 60,
		complaintPrompt:
			"Острые самопроизвольные приступообразные боли в зубе, усиливающиеся в ночное время, длительные боли от температурных раздражителей.",
		objectiveTemplate:
			"Глубокая кариозная полость, сообщающаяся с полостью зуба. Зондирование резко болезненно в точке вскрытия. Перкуссия безболезненна.",
		treatmentPlanTemplate:
			"Анестезия: артикаин 4% с эпинефрином 1:100 000. Коффердам. Раскрытие полости, экстирпация пульпы, мехобработка NiTi ротационными файлами с ирригацией 3% NaOCl. Пломбирование каналов гуттаперчей с эпоксидным силером.",
		diagnosisHints: ["K04.0"],
		requiredDocuments: ["informed_consent"],
		suggestedImaging: ["periapical"],
		safetyWarnings: ["Контроль рабочей длины по апекслокатору"],
	},
	{
		specialty: "surgeon",
		title: "Удаление зуба простое",
		visitReason:
			"Удаление зуба по ортодонтическим или терапевтическим показаниям",
		defaultDurationMinutes: 45,
		complaintPrompt: "Разрушение коронковой части зуба, подвижность",
		objectiveTemplate:
			"Коронка зуба разрушена более чем на 2/3. Перкуссия слабо чувствительна. Слизистая десны без выраженного воспаления.",
		treatmentPlanTemplate:
			"Инфильтрационная/проводниковая анестезия (Артикаин 1:100k, 1.7 мл), синдесмотомия, удаление щипцами/элеватором, кюретаж лунки, гемостаз.",
		diagnosisHints: ["K08.1"],
		requiredDocuments: [
			"informed_consent",
			"procedure_specific_consent_packet",
		],
		suggestedImaging: ["periapical", "cbct"],
		safetyWarnings: ["Контроль АД", "Аллергоанамнез"],
	},
	{
		specialty: "surgeon",
		title: "Дентальная имплантация и костная пластика",
		visitReason: "Дентальная имплантация и аугментация кости",
		defaultDurationMinutes: 90,
		complaintPrompt: "Отсутствие зуба, убыль костной ткани альвеолярного гребня",
		objectiveTemplate:
			"Дефект зубного ряда, атрофия альвеолярного отростка по ширине/высоте. Слизистая оболочка интактна.",
		treatmentPlanTemplate:
			"Анестезия: артикаин 4% с эпинефрином 1:100 000. Разрез, отслаивание лоскута. Формирование ложа, установка имплантата (торк по факту). Костная пластика (ксеногенный костный материал и коллагеновая мембрана с фиксацией пинами). Глухое ушивание нитью PTFE 4-0.",
		diagnosisHints: ["K08.1"],
		requiredDocuments: [
			"informed_consent",
			"procedure_specific_consent_packet",
		],
		suggestedImaging: ["cbct"],
		safetyWarnings: ["Оценка плотности кости по КЛКТ", "Аллергоанамнез"],
	},
	{
		specialty: "hygienist",
		title: "Комплексная профессиональная гигиена",
		visitReason: "Профгигиена полости рта",
		defaultDurationMinutes: 45,
		complaintPrompt: "Наличие пигментированного налета и зубного камня",
		objectiveTemplate:
			"Обильный над- и поддесневой зубной камень во фронтальном отделе нижней челюсти, пигментированный мягкий налет. Десневые сосочки гиперемированы.",
		treatmentPlanTemplate:
			"Ультразвуковой скейлинг, воздушно-абразивная обработка, полировка пастами, аппликация реминерализующего геля.",
		diagnosisHints: ["K05.0"],
		requiredDocuments: ["informed_consent"],
		suggestedImaging: [],
		safetyWarnings: [],
	},
];
