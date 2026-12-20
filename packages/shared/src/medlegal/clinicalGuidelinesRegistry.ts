export interface ClinicalGuidelineEntry {
	readonly id: string;
	readonly rubricatorId: string;
	readonly icd10Prefixes: readonly string[];
	readonly titleRu: string;
	readonly approvedBy: string;
	readonly approvedDateRu: string;
	readonly qualityCriteriaRu: readonly string[];
	readonly complicationWarningsRu: readonly string[];
}

export interface CitationVerificationIssue {
	readonly code: "UNKNOWN_REGULATORY_CITATION";
	readonly citation: string;
	readonly messageRu: string;
}

export interface ClinicalGuidelineVerificationResult {
	readonly valid: boolean;
	readonly matchedGuidelineIds: readonly string[];
	readonly unknownCitations: readonly string[];
	readonly issues: readonly CitationVerificationIssue[];
}

/**
 * Детерминированный справочник действующих клинических рекомендаций МЗ РФ / СтАР
 * для безгаллюцинационной подстановки в протоколы ВК и ответы по претензиям.
 */
export const CLINICAL_GUIDELINES_REGISTRY: readonly ClinicalGuidelineEntry[] = [
	{
		id: "kr-mz-caries-adult-1021_1",
		rubricatorId: "1021_1",
		icd10Prefixes: ["K02", "K02.0", "K02.1", "K02.2", "K02.3", "K02.5", "K02.8", "K02.9"],
		titleRu: "Кариес зубов (взрослые)",
		approvedBy: "Минздрав России / СтАР",
		approvedDateRu: "22.01.2026",
		qualityCriteriaRu: [
			"Сбор жалоб, анамнеза жизни и заболевания (аллергологический анамнез)",
			"Оценка объективного состояния твёрдых тканей зуба, термодиагностика и рентгенологический контроль по показаниям",
			"Обезболивание и изоляция рабочего поля (коффердам/оптрагейт по клинической ситуации)",
			"Препарирование кариозной полости, антисептическая обработка и пломбирование с восстановлением контактного пункта",
			"Контроль окклюзионных контактов, шлифование и полирование реставрации, выдача рекомендаций пациенту",
		],
		complicationWarningsRu: [
			"При вмешательствах с поддесневым краем и коррекции маргинальной десны обязательно информирование о сроке эпителизации и возможной временной чувствительности.",
			"При разрушении коронки ИРОПЗ > 0.4–0.5 требуется фиксация показаний и рекомендаций по ортопедическому восстановлению (вкладка/коронка).",
		],
	},
	{
		id: "kr-star-orthodontics-k07",
		rubricatorId: "СтАР-К07",
		icd10Prefixes: ["K07", "K07.0", "K07.1", "K07.2", "K07.3", "K07.4"],
		titleRu: "Челюстно-лицевые аномалии и аномалии прикуса",
		approvedBy: "Совет СтАР",
		approvedDateRu: "20.12.2024",
		qualityCriteriaRu: [
			"Диагностика с анализом ОПТГ/ТРГ/КЛКТ, диагностических моделей и фотопротокола лица и зубных рядов",
			"Составление и согласование ортодонтического плана с разъяснением длительности и этапности",
			"Регулярная активация аппаратуры и фиксация соблюдения пациентом режима ношения и гигиены",
		],
		complicationWarningsRu: [
			"При досрочном расторжении договора или смене врача оформляется акт передачи курса и смета фактически понесённых расходов.",
		],
	},
	{
		id: "kr-star-pulpitis-k04_0",
		rubricatorId: "СтАР-К04.0",
		icd10Prefixes: ["K04.0", "K04.1", "K04.2"],
		titleRu: "Болезни пульпы зуба (пульпит) у взрослых пациентов",
		approvedBy: "Совет СтАР",
		approvedDateRu: "20.12.2024",
		qualityCriteriaRu: [
			"Определение витальности пульпы (ЭОД/термопроба) и диагностическая рентгенография до начала эндодонтического лечения",
			"Проведение местной анестезии и изоляции зуба коффердамом",
			"Инструментальная и медикаментозная обработка корневых каналов с определением рабочей длины",
			"Пломбирование корневых каналов до физиологической верхушки с контрольной рентгенограммой",
			"Восстановление герметичности коронковой части и выдача рекомендаций о возможной постпломбировочной чувствительности",
		],
		complicationWarningsRu: [
			"Обязательно наличие контрольной прицельной рентгенограммы после обтурации корневых каналов.",
		],
	},
	{
		id: "kr-star-periodontitis-apical-k04_5",
		rubricatorId: "СтАР-К04.5",
		icd10Prefixes: ["K04.4", "K04.5", "K04.6", "K04.7", "K04.8", "K04.9"],
		titleRu: "Болезни периапикальных тканей (периодонтит) у взрослых пациентов",
		approvedBy: "Совет СтАР",
		approvedDateRu: "20.12.2024",
		qualityCriteriaRu: [
			"Диагностическая прицельная рентгенография или КЛКТ для оценки периапикального очага деструкции",
			"Антисептическая обработка корневых каналов и временная внутриканальная лекарственная повязка по показаниям",
			"Контрольная рентгенография качества обтурации и динамическое наблюдение",
		],
		complicationWarningsRu: [
			"Оценка прогноза сохранения зуба и письменное предупреждение пациента о риске обострения хронического очага.",
		],
	},
	{
		id: "kr-star-periodontal-k05",
		rubricatorId: "СтАР-К05",
		icd10Prefixes: ["K05", "K05.0", "K05.1", "K05.2", "K05.3", "K05.4", "K05.5", "K05.6"],
		titleRu: "Гингивит и болезни пародонта (пародонтит)",
		approvedBy: "Совет СтАР",
		approvedDateRu: "20.12.2024",
		qualityCriteriaRu: [
			"Оценка глубины пародонтальных карманов, индекса кровоточивости (BOP) и гигиенического статуса",
			"Рентгенологическая оценка состояния костной ткани альвеолярного отростка",
			"Обоснование вмешательства на мягких тканях пародонта (включая лазерную коррекцию/гингивэктомию) и фиксация режима",
			"Назначение противовоспалительной/антисептической терапии и контрольного осмотра слизистой",
		],
		complicationWarningsRu: [
			"Перед гингивэктомией или лоскутным вмешательством требуется отдельное ИДС на инвазивную пародонтологическую манипуляцию и фиксация предупреждения о сроках эпителизации.",
		],
	},
	{
		id: "kr-star-tooth-loss-k08_1",
		rubricatorId: "СтАР-К08.1",
		icd10Prefixes: ["K08.1", "K08.2", "K08.3", "K08.4"],
		titleRu: "Потеря зубов (частичное или полное отсутствие зубов)",
		approvedBy: "Совет СтАР",
		approvedDateRu: "20.12.2024",
		qualityCriteriaRu: [
			"Анализ окклюзионных взаимоотношений, высоты прикуса и состояния опорных зубов/альвеолярного гребня",
			"Планирование ортопедического или имплантологического замещения дефекта зубного ряда с альтернативами",
			"Контроль адаптации и окклюзии после фиксации конструкции",
		],
		complicationWarningsRu: [
			"Пациенту должны быть разъяснены альтернативные методы протезирования и график профилактических осмотров.",
		],
	},
	{
		id: "kr-mz-surgery-alveolitis-k10",
		rubricatorId: "СтАР-К10",
		icd10Prefixes: ["K10", "K10.2", "K10.3", "K08.9"],
		titleRu: "Воспалительные заболевания челюстей и хирургические осложнения (альвеолит, остеомиелит)",
		approvedBy: "Совет СтАР",
		approvedDateRu: "20.12.2024",
		qualityCriteriaRu: [
			"Предоперационная лучевая диагностика (прицельная рентгенография, ОПТГ или КЛКТ)",
			"Адекватное обезболивание, атравматичное вмешательство и ревизия лунки / очага",
			"Назначение антибактериальной и антисептической терапии с контрольным осмотром",
		],
		complicationWarningsRu: [
			"Обязательно документальное подтверждение предоперационной КТ-анатомии и выдача памятки о послеоперационном режиме.",
		],
	},
	{
		id: "kr-star-pediatric-dental-k02_k04",
		rubricatorId: "СтАР-Дет",
		icd10Prefixes: ["K02", "K04", "K05"],
		titleRu: "Профилактика и лечение кариеса и пульпита у детей (молочный и сменный прикус)",
		approvedBy: "Совет СтАР (детская стоматология)",
		approvedDateRu: "20.12.2024",
		qualityCriteriaRu: [
			"Оформление информированного добровольного согласия законным представителем (до 15 лет) либо самим подростком (15–17 лет)",
			"Оценка групповой принадлежности зубов молочного или сменного прикуса и степени резорбции корней",
			"Выдача письменных рекомендаций законному представителю по гигиене и наблюдению",
		],
		complicationWarningsRu: [
			"При лечении пациентов до 15 лет отсутствие подписи законного представителя делает согласие юридически уязвимым.",
		],
	},
] as const;

const KNOWN_STATUTORY_ACTS = new Set<string>([
	"323-фз",
	"152-фз",
	"2300-1",
	"59-фз",
	"54-фз",
	"63-фз",
	"502н",
	"789н",
	"785н",
	"834н",
	"804н",
	"425н",
	"203н",
	"786н",
]);

function normalizeIcdCode(code: string): string {
	return code
		.trim()
		.toUpperCase()
		.replace(/\s+/g, "")
		.replace(/^К/, "K");
}

export function findClinicalGuidelinesForIcd10(
	icd10Codes: readonly string[],
): ClinicalGuidelineEntry[] {
	const normalized = icd10Codes.map(normalizeIcdCode).filter(Boolean);
	if (normalized.length === 0) return [];

	const matched: ClinicalGuidelineEntry[] = [];
	const seenIds = new Set<string>();

	for (const code of normalized) {
		for (const entry of CLINICAL_GUIDELINES_REGISTRY) {
			if (seenIds.has(entry.id)) continue;
			const isMatch = entry.icd10Prefixes.some((prefix) => {
				const normPrefix = prefix.toUpperCase();
				return (
					code === normPrefix ||
					code.startsWith(`${normPrefix}.`) ||
					normPrefix.startsWith(`${code}.`) ||
					(normPrefix.length === 3 && code.startsWith(normPrefix))
				);
			});
			if (isMatch) {
				seenIds.add(entry.id);
				matched.push(entry);
			}
		}
	}

	return matched;
}

/**
 * Анти-галлюцинационная проверка ссылок на Клинические рекомендации и приказы МЗ РФ.
 * Разрешает только подтверждённые ID/даты из CLINICAL_GUIDELINES_REGISTRY и базовых НПА.
 */
export function verifyClinicalGuidelineCitations(
	text: string,
	icd10Codes: readonly string[],
): ClinicalGuidelineVerificationResult {
	const relevantGuidelines = findClinicalGuidelinesForIcd10(icd10Codes);
	const allowedPool =
		relevantGuidelines.length > 0 ? relevantGuidelines : CLINICAL_GUIDELINES_REGISTRY;

	const allowedRubricatorIds = new Set(
		allowedPool.map((g) => g.rubricatorId.toLowerCase()),
	);
	const allRegistryRubricatorIds = new Set(
		CLINICAL_GUIDELINES_REGISTRY.map((g) => g.rubricatorId.toLowerCase()),
	);
	const allowedDates = new Set(allowedPool.map((g) => g.approvedDateRu));
	const allRegistryDates = new Set(
		CLINICAL_GUIDELINES_REGISTRY.map((g) => g.approvedDateRu),
	);

	const unknownCitations: string[] = [];
	const issues: CitationVerificationIssue[] = [];
	const matchedGuidelineIds = relevantGuidelines.map((g) => g.id);

	const pushUnknown = (citation: string, messageRu: string) => {
		if (!unknownCitations.includes(citation)) {
			unknownCitations.push(citation);
			issues.push({
				code: "UNKNOWN_REGULATORY_CITATION",
				citation,
				messageRu,
			});
		}
	};

	// 1. Проверка явных ID КР: "КР ID 1021_1", "КР № 9999_1", "Рубрикатор КР ID: ..."
	const krIdRegex =
		/(?:КР|клиническ(?:их|ие)\s+рекомендац(?:иях|ий|ии))[^.\n;]{0,60}?(?:ID|№)\s*[:№]?\s*([A-Za-zА-ЯЁа-яё0-9_.-]{2,24})/gi;
	for (const match of text.matchAll(krIdRegex)) {
		const rawId = (match[1] ?? "").trim();
		if (!rawId) continue;
		const normId = rawId.toLowerCase();
		if (!allRegistryRubricatorIds.has(normId)) {
			pushUnknown(
				match[0].trim(),
				`Ссылка на неизвестный идентификатор КР «${rawId}» отсутствует в утверждённом реестре.`,
			);
		} else if (!allowedRubricatorIds.has(normId) && relevantGuidelines.length > 0) {
			pushUnknown(
				match[0].trim(),
				`Идентификатор КР «${rawId}» не соответствует заявленным кодам МКБ-10 (${icd10Codes.join(", ")}).`,
			);
		}
	}

	// 2. Проверка дат утверждения КР: "КР ... от ДД.ММ.ГГГГ" / "КР ... утв. ДД.ММ.ГГГГ"
	const krDateRegex =
		/(?:КР|клиническ(?:их|ие)\s+рекомендац(?:иях|ий|ии))[^.\n;]{0,90}?(?:от|утв(?:\.|ержден[аыо]?)|размещен[аыо]?)\s*(\d{2}\.\d{2}\.\d{4})/gi;
	for (const match of text.matchAll(krDateRegex)) {
		const dateStr = (match[1] ?? "").trim();
		if (!dateStr) continue;
		if (!allRegistryDates.has(dateStr) || (relevantGuidelines.length > 0 && !allowedDates.has(dateStr))) {
			pushUnknown(
				match[0].trim(),
				`Дата утверждения КР (${dateStr}) не подтверждена локальным реестром для выбранных кодов МКБ-10.`,
			);
		}
	}

	// 3. Проверка приказов МЗ РФ: "Приказ МЗ № 999н"
	const decreeRegex =
		/Приказ(?:а|у|ом)?\s+(?:Минздрава|МЗ)\s*(?:РФ|России)?\s*(?:№|N)?\s*(\d{2,4}н?)/gi;
	for (const match of text.matchAll(decreeRegex)) {
		const num = (match[1] ?? "").trim().toLowerCase();
		if (!num) continue;
		if (!KNOWN_STATUTORY_ACTS.has(num)) {
			pushUnknown(
				match[0].trim(),
				`Упомянутый Приказ МЗ № ${match[1] ?? ""} отсутствует в проверенном перечне нормативных актов.`,
			);
		}
	}

	return {
		valid: issues.length === 0,
		matchedGuidelineIds,
		unknownCitations,
		issues,
	};
}
