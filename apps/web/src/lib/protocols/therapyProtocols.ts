import type {
	DiaryState,
	ToothSurfaceKey,
	OdontogramFindingInput,
	ClinicalProtocolSoap,
	FastClinicalPreset,
} from "./protocolTypes.js";
import {
	getToothAnatomicalNameRu,
	formatSurfacesRu,
} from "./fdiAnatomy.js";
import {
	generateEndoCanalsTable043,
	formatEndoClinicalDiaryProtocol,
	type EndoCanalData,
	ENDO_SEALER_OPTIONS,
	OBTURATION_TECHNIQUE_OPTIONS,
} from "@dental/shared";

/** Конфигурация для расчета гарантийного срока реставрации */
export interface RestorationWarrantyConfig {
	readonly toothNumber?: number | string | undefined;
	readonly surfacesCount?: number | undefined;
	readonly surfaces?: readonly string[] | readonly ToothSurfaceKey[] | undefined;
	readonly material?: "composite" | "gic" | "ceramic" | "amalgam" | string | undefined;
	readonly cariesRisk?: "low" | "medium" | "high" | undefined;
	readonly months?: number | undefined;
	readonly serviceLifeMonths?: number | undefined;
}

/** Результат расчета гарантии на реставрацию */
export interface RestorationWarrantyResult {
	readonly warrantyMonths: number;
	readonly serviceLifeMonths: number;
	readonly warrantyTextRu: string;
	readonly formattedWarrantyNote: string;
}

/**
 * Расчет гарантийного срока на композитную реставрацию (12–24 мес)
 * согласно клиническим рекомендациям Стоматологической Ассоциации России (СтАР).
 */
export function calculateCompositeRestorationWarranty(
	config?: RestorationWarrantyConfig,
): RestorationWarrantyResult {
	const numSurfaces = config?.surfaces?.length ?? config?.surfacesCount ?? 1;
	const isHighRisk = config?.cariesRisk === "high";

	let warrantyMonths = 24;
	let serviceLifeMonths = 36;

	if (numSurfaces >= 3 || isHighRisk) {
		warrantyMonths = 12;
		serviceLifeMonths = 24;
	} else if (numSurfaces === 2) {
		warrantyMonths = 18;
		serviceLifeMonths = 36;
	}

	if (config?.months !== undefined) {
		warrantyMonths = config.months;
	}
	if (config?.serviceLifeMonths !== undefined) {
		serviceLifeMonths = config.serviceLifeMonths;
	}

	const validSurfaces = (config?.surfaces ?? [])
		.map((s) => (s ?? "").trim())
		.filter((s) => s.length > 0 && s.toLowerCase() !== "undefined" && s.toLowerCase() !== "null");
	const toothSuffix = config?.toothNumber ? ` на зуб ${config.toothNumber}` : "";
	const surfaceSuffix =
		validSurfaces.length > 0 ? ` (${validSurfaces.join(", ")})` : "";
	const warrantyTextRu = `Гарантийный срок на световую композитную реставрацию${toothSuffix}${surfaceSuffix}: ${warrantyMonths} мес. (срок службы: ${serviceLifeMonths} мес.).`;
	const formattedWarrantyNote = `Гарантийные обязательства:\n- ${warrantyTextRu}\n- Условия сохранения гарантии: соблюдение индивидуальной гигиены полости рта, контрольный профилактический осмотр не реже 1 раза в 6 месяцев.`;

	return {
		warrantyMonths,
		serviceLifeMonths,
		warrantyTextRu,
		formattedWarrantyNote,
	};
}

/** Неразрушающее добавление гарантийного срока в поле лечения дневника */
export function appendCompositeWarrantyToSoap(
	diary: DiaryState,
	warranty?: Partial<RestorationWarrantyConfig>,
): DiaryState {
	const cur = (diary.treatmentDescription ?? "").trim();
	const res = calculateCompositeRestorationWarranty(warranty);
	if (
		cur.includes("Гарантийный срок на") ||
		cur.includes("Гарантийные обязательства:")
	) {
		return diary;
	}
	const nextTreatment = cur
		? `${cur}\n\n${res.formattedWarrantyNote}`
		: res.formattedWarrantyNote;

	return {
		...diary,
		treatmentDescription: nextTreatment,
	};
}

// Canonical Endodontic Definitions from @dental/shared (Mandates 8e, 8x, 8ap)
export { ENDO_SEALER_OPTIONS, OBTURATION_TECHNIQUE_OPTIONS };

export interface EndoWorkingLengthEntry {
	readonly id?: string | undefined;
	readonly canalName: string;
	readonly referencePoint?: string | undefined;
	readonly workingLengthMm: number | string;
	readonly masterApicalFile?: string | undefined;
	readonly taper?: string | undefined;
	readonly obturationTechnique?: string | undefined;
	readonly sealer?: string | undefined;
	readonly notes?: string | undefined;
}

export interface EndoSealerOption {
	readonly id: string;
	readonly name: string;
	readonly brand: string;
	readonly category: "epoxy" | "bioceramic" | "calcium_hydroxide" | "zinc_oxide";
	readonly description: string;
}

export interface EndoObturationMethodOption {
	readonly id: string;
	readonly name: string;
	readonly shortLabel: string;
	readonly description: string;
}

export const ENDO_OBTURATION_METHOD_OPTIONS: readonly EndoObturationMethodOption[] = [
	{
		id: "lateral_compaction",
		name: "Латеральная компакция холодной гуттаперчи",
		shortLabel: "Латеральная компакция",
		description: "Классический метод холодной латеральной конденсации",
	},
	{
		id: "vertical_condensation",
		name: "Вертикальная конденсация разогретой гуттаперчи",
		shortLabel: "Вертикальная конденсация",
		description: "Трёхмерная обтурация разогретой термопластифицированной гуттаперчей",
	},
	{
		id: "single_cone_bioceramic",
		name: "Метод одного калиброванного штифта + биокерамический силер",
		shortLabel: "Моноштифт + Биокерамика",
		description: "Гидравлическая обтурация биокерамическим силером",
	},
	{
		id: "continuous_wave",
		name: "Метод непрерывной волны (вертикальная конденсация)",
		shortLabel: "Непрерывная волна",
		description: "Горячая вертикальная конденсация непрерывной волной",
	},
	{
		id: "temporary_caoh2",
		name: "Временное пломбирование гидроксидом кальция",
		shortLabel: "Временная Ca(OH)2",
		description: "Межсеансовое антисептическое лечение деструктивных периодонтитов",
	},
];

/** Генерация таблицы учета рабочей длины корневых каналов для дневника приёма (без канцелярита, Zero-Clipping) */
export function generateEndoWorkingLengthTable(canals: readonly EndoWorkingLengthEntry[]): string {
	const header = [
		"Таблица учёта рабочей длины корневых каналов (протокол лечения):",
		"┌──────────────┬─────────────────────────────┬─────────────┬─────────────┬──────────────────────────────────────────┐",
		"│ Канал        │ Реперный ориентир           │ Длина (WL)  │ Мастер-файл │ Метод обтурации / Силер                  │",
		"├──────────────┼─────────────────────────────┼─────────────┼─────────────┼──────────────────────────────────────────┤",
	];

	const rows = canals.map((c) => {
		const mafMatch = String(c.masterApicalFile ?? "").match(/(?:ISO\s*\d+|#\d+|\d+)/i);
		const mafClean = mafMatch ? mafMatch[0] : (c.masterApicalFile ?? "ISO 25");
		const taperMatch = String(c.taper ?? "").match(/\.\d+/);
		const taperClean = taperMatch ? taperMatch[0] : (c.taper ?? ".06");
		const mafFormatted = `${mafClean}/${taperClean}`.trim();
		let lengthStr = "—";
		if (c.workingLengthMm !== undefined && c.workingLengthMm !== null && c.workingLengthMm !== "") {
			const num = typeof c.workingLengthMm === "number" ? c.workingLengthMm : parseFloat(String(c.workingLengthMm));
			lengthStr = !isNaN(num) ? `${num.toFixed(1)} мм` : `${c.workingLengthMm} мм`;
		}
		const obt = c.obturationTechnique
			? `${c.obturationTechnique}${c.sealer ? ` + ${c.sealer}` : ""}`
			: "Гуттаперча + эпоксидный полимерный силер";

		const colCanal = (c.canalName || "—").padEnd(12);
		const colRef = (c.referencePoint || "Щечный бугор").slice(0, 27).padEnd(27);
		const colWl = lengthStr.padEnd(11);
		const colMaf = mafFormatted.padEnd(11);
		const colObt = obt.slice(0, 40).padEnd(40);

		return `│ ${colCanal} │ ${colRef} │ ${colWl} │ ${colMaf} │ ${colObt} │`;
	});

	const footer = "└──────────────┴─────────────────────────────┴─────────────┴─────────────┴──────────────────────────────────────────┘";
	return [...header, ...rows, footer].join("\n");
}

/** Форматирование эндодонтического протокола с рабочей длиной каналов, апекслокатором и обтурацией */
export function formatEndoProtocolQuickSnippet(params: {
	readonly toothNumber?: number | string | undefined;
	readonly canals: readonly EndoWorkingLengthEntry[];
	readonly sealer?: string | undefined;
	readonly obturationTechnique?: string | undefined;
	readonly irrigation?: string | undefined;
	readonly radiology?: string | undefined;
}): string {
	const toothNum = Number(params.toothNumber) || 46;
	const sharedCanals: EndoCanalData[] = params.canals.map((c, i) => ({
		id: c.id || `c-${i}`,
		canalName: c.canalName,
		referencePoint: c.referencePoint || "Бугор",
		workingLengthMm: typeof c.workingLengthMm === "number" ? c.workingLengthMm : parseFloat(String(c.workingLengthMm)) || 21.0,
		masterApicalFile: c.masterApicalFile || "ISO 25",
		taper: c.taper || ".06",
		obturationTechnique: c.obturationTechnique || params.obturationTechnique || "Латеральная компакция",
		sealer: c.sealer || params.sealer || "Эпоксидный полимерный силер",
	}));
	return formatEndoClinicalDiaryProtocol({
		toothNumber: toothNum,
		canals: sharedCanals,
		...(params.irrigation ? { irrigation: params.irrigation } : {}),
		...(params.radiology ? { radiologyControl: params.radiology } : {}),
	});
}

/** Добавление эндодонтического протокола в поле лечения */
export function appendEndoProtocolToSoap(
	diary: DiaryState,
	endoSnippet: string,
): DiaryState {
	const cur = (diary.treatmentDescription ?? "").trim();
	const endoTrim = (endoSnippet ?? "").trim();
	if (!endoTrim) return diary;
	if (cur.includes(endoTrim)) return diary;

	const nextTreatment = cur ? `${cur}\n\n${endoTrim}` : endoTrim;
	return {
		...diary,
		treatmentDescription: nextTreatment,
	};
}

const THERAPY_STATE_DEFAULT_ICD10 = {
	defectiveRestoration: "K02.1",
	pulpitis: "K04.0",
	filled: "Z98.8",
} as const;

/** Генерация терапевтического протокола SOAP из находки одонтограммы */
export function generateTherapySoap(
	finding: OdontogramFindingInput,
): ClinicalProtocolSoap | null {
	const stateNorm = (finding.state || "").toLowerCase();
	const tooth = finding.toothNumber;
	const toothTitle = getToothAnatomicalNameRu(tooth);
	const validSurfaces = (finding.surfaces ?? [])
		.map((s) => (s ?? "").trim())
		.filter((s) => s.length > 0 && s.toLowerCase() !== "undefined" && s.toLowerCase() !== "null");
	const hasSurfaces = validSurfaces.length > 0;
	const surfacesStr = formatSurfacesRu(validSurfaces);

	// 1. КАРИЕС (K02 / K02.0 / K02.1 / K02.2)
	if (stateNorm === "caries" || stateNorm.startsWith("k02")) {
		const isDeep = finding.subType === "deep";
		const isInitial = finding.subType === "initial";
		const isRoot = finding.subType === "root" || stateNorm.startsWith("k02.2");
		const icd =
			finding.icd10Override ||
			(isInitial ? "K02.0" : isRoot ? "K02.2" : "K02.1");
		const icdLabel = isInitial
			? "Кариес эмали"
			: isRoot
				? "Кариес цемента / корня"
				: isDeep
					? "Кариес дентина (глубокий)"
					: "Кариес дентина (средний)";

		const anamnesis = isInitial
			? (hasSurfaces
				? `Жалобы на эстетический дефект эмали в области зуба ${toothTitle} (${surfacesStr}), шероховатость. Болевые ощущения отсутствуют.`
				: `Жалобы на эстетический дефект эмали в области зуба ${toothTitle}, шероховатость. Болевые ощущения отсутствуют.`)
			: isRoot
				? `Жалобы на повышенную чувствительность и болезненность при чистке зубов в пришеечной области зуба ${toothTitle}.`
				: isDeep
					? (hasSurfaces
						? `Жалобы на боли в области зуба ${toothTitle} от механических, температурных и химических раздражителей (холодное, сладкое), сохраняющиеся некоторое время после устранения причины, застревание пищи на ${surfacesStr} поверхности.`
						: `Жалобы на боли в области зуба ${toothTitle} от механических, температурных и химических раздражителей (холодное, сладкое), сохраняющиеся некоторое время после устранения причины, застревание пищи в кариозной полости зуба.`)
					: (hasSurfaces
						? `Жалобы на кратковременные боли в зубе ${toothTitle} от температурных и химических раздражителей (холодное, сладкое), быстро проходящие после прекращения действия фактора, застревание пищи в области ${surfacesStr} поверхности.`
						: `Жалобы на кратковременные боли в зубе ${toothTitle} от температурных и химических раздражителей (холодное, сладкое), быстро проходящие после прекращения действия фактора, застревание пищи в кариозной полости зуба.`);

		const statusLocalis = isInitial
			? (hasSurfaces
				? `Зуб ${toothTitle}: Кариозное поражение в стадии пятна на ${surfacesStr} поверхности. При осмотре: матовое меловидное пятно с потерей естественного блеска эмали. Зондирование безболезненно. Электровозбудимость пульпы в пределах физиологической нормы.`
				: `Зуб ${toothTitle}: Кариозное поражение в стадии пятна. При осмотре: матовое меловидное пятно с потерей естественного блеска эмали. Зондирование безболезненно. Электровозбудимость пульпы в пределах физиологической нормы.`)
			: isRoot
				? `Зуб ${toothTitle}: Кариозный дефект в пришеечной зоне и на поверхности корня. Зондирование болезненно, размягчение цемента корня. Десна гиперемирована.`
				: isDeep
					? (hasSurfaces
						? `Зуб ${toothTitle}: Кариозное поражение на ${surfacesStr} поверхности. При осмотре: глубокая кариозная полость в пределах околопульпарного дентина, выполненная размягчённым пигментированным дентином. Зондирование дна болезненно. Электровозбудимость пульпы сохранена, умеренно снижена.`
						: `Зуб ${toothTitle}: Кариозное поражение коронковой части зуба. При осмотре: глубокая кариозная полость в пределах околопульпарного дентина, выполненная размягчённым пигментированным дентином. Зондирование дна болезненно. Электровозбудимость пульпы сохранена, умеренно снижена.`)
					: (hasSurfaces
						? `Зуб ${toothTitle}: Кариозное поражение на ${surfacesStr} поверхности. При осмотре: кариозная полость средней глубины в пределах плащевого дентина. Дно и стенки плотные, пигментированные. Зондирование болезненно по эмалево-дентинной границе. Перкуссия безболезненна. Электровозбудимость пульпы в пределах нормы.`
						: `Зуб ${toothTitle}: Кариозное поражение коронковой части зуба. При осмотре: кариозная полость средней глубины в пределах плащевого дентина. Дно и стенки плотные, пигментированные. Зондирование болезненно по эмалево-дентинной границе. Перкуссия безболезненна. Электровозбудимость пульпы в пределах нормы.`);

		const numSurfaces = hasSurfaces ? validSurfaces.length : 1;
		const warranty = calculateCompositeRestorationWarranty({
			toothNumber: tooth,
			surfaces: hasSurfaces ? validSurfaces : undefined,
			surfacesCount: numSurfaces,
			cariesRisk: isDeep ? "high" : "medium",
		});

		const prepPrefixDeep = hasSurfaces
			? `Препарирование кариозной полости зуба ${tooth} на ${surfacesStr} поверхности, полная щадящая некрэктомия.`
			: `Препарирование кариозной полости зуба ${tooth}, полная щадящая некрэктомия.`;
		const prepPrefixMedium = hasSurfaces
			? `Препарирование кариозной полости зуба ${tooth} на ${surfacesStr} поверхности, полная некрэктомия, формирование эмалевого фальца.`
			: `Препарирование кариозной полости зуба ${tooth}, полная некрэктомия, формирование эмалевого фальца.`;

		const treatmentDescription = isInitial
			? `Зуб ${tooth}: Профессиональная гигиена и очищение поверхности. Медикаментозная антисептическая обработка. Аппликация реминерализующего препарата / глубокое фторирование эмали фторлаком. Полировка.`
			: isRoot
				? `Местная анестезия амидного ряда (артикаин 4% 1.7 мл). Препарирование пришеечной кариозной полости зуба ${tooth}, антисептическая обработка полости (хлоргексидин 2%). Реставрация светоотверждаемым стеклоиономерным цементом (СИЦ) / компомером с моделированием анатомической формы. Шлифовка, полировка, защитный лак.\n\n${warranty.formattedWarrantyNote}`
				: isDeep
					? `${prepPrefixDeep} Изоляция коффердамом. Антисептическая медикаментозная обработка полости 2% раствором хлоргексидина биглюконата. Лечебный препарат на основе гидроксида кальция точечно на дно, изолирующая прокладка СИЦ. Адгезивный протокол: кислотное травление 37% ортофосфорной кислотой (etching), нанесение адгезивной системы (adhesive: праймер + бонд), фотополимеризация 20 сек. Послойное моделирование (композитный светоотверждаемый материал) с восстановлением окклюзионной анатомии и контактного пункта. Окклюзионная пришлифовка по копирке, шлифовка и полировка (polishing: диски, полиры, паста) до сухого зеркального блеска.\n\n${warranty.formattedWarrantyNote}`
					: `${prepPrefixMedium} Изоляция рабочего поля коффердамом. Медикаментозная антисептическая обработка 2% раствором хлоргексидина биглюконата. Кислотное травление эмали и дентина 37% ортофосфорной кислотой (etching: эмаль 20 сек, дентин 10 сек), тщательное смывание водой, деликатное подсушивание воздухом. Нанесение адгезивной системы (adhesive: праймер + бонд), экспозиция и втирание 20 сек, раздувание, фотополимеризация 20 сек. Послойное моделирование (композитный светоотверждаемый материал) с восстановлением анатомических бугров, фиссур и контактного пункта. Окклюзионная коррекция по копирке, шлифовка и финишная полировка (polishing: алмазные боры, диски, силиконовые головки, полировочная паста) до сухого зеркального блеска.\n\n${warranty.formattedWarrantyNote}`;

		return {
			toothNumber: tooth,
			toothNameRu: toothTitle,
			diagnosisIcd10: icd,
			diagnosisIcd10Label: icdLabel,
			diagnosisTooth: String(tooth),
			anamnesis,
			statusLocalis,
			treatmentDescription,
			recommendations: `Не принимать пищу в течение 2 часов до окончания действия анестезии. Щадящая диета 2-3 дня. Гарантийный срок на реставрацию: ${warranty.warrantyMonths} мес. Контрольный осмотр и профгигиена через 6 месяцев.`,
		};
	}

	// 2. ДЕФЕКТ ПЛОМБЫ / РЕСТАВРАЦИИ (Defective_Restoration / K02.1)
	if (
		stateNorm === "defective_restoration" ||
		stateNorm === "defective" ||
		stateNorm === "defect"
	) {
		const icd = finding.icd10Override || THERAPY_STATE_DEFAULT_ICD10.defectiveRestoration;
		const icdLabel = "Кариес дентина (вторичный / дефект пломбы)";
		const surfSuffix = hasSurfaces ? ` (${surfacesStr})` : "";
		const anamnesis = `Жалобы на скол края пломбы в области зуба ${toothTitle}${surfSuffix}, застревание пищи, шероховатость языком, кратковременную чувствительность от температурных раздражителей.`;
		const statusLocalis = hasSurfaces
			? `Зуб ${toothTitle}: На ${surfacesStr} поверхности определяется несостоятельная реставрация с нарушением краевого прилегания, краевой пигментацией и дефектом по эмалево-дентинной границе (вторичный кариес). Зондирование по краю пломбы слабоболезненно. Перкуссия безболезненна. Реакция на температурные раздражители слабоположительная, быстро угасает.`
			: `Зуб ${toothTitle}: Определяется несостоятельная реставрация с нарушением краевого прилегания, краевой пигментацией и дефектом по эмалево-дентинной границе (вторичный кариес). Зондирование по краю пломбы слабоболезненно. Перкуссия безболезненна. Реакция на температурные раздражители слабоположительная, быстро угасает.`;

		const numSurfaces = hasSurfaces ? validSurfaces.length : 1;
		const warranty = calculateCompositeRestorationWarranty({
			toothNumber: tooth,
			surfaces: hasSurfaces ? validSurfaces : undefined,
			surfacesCount: numSurfaces,
			cariesRisk: "medium",
		});

		const prepSurf = hasSurfaces ? ` на ${surfacesStr} поверхности` : "";
		const treatmentDescription = `Инфильтрационная/проводниковая местная анестезия амидного ряда (артикаин 4% 1.7 мл). Снятие несостоятельной реставрации зуба ${tooth}${prepSurf}, щадящая некрэктомия вторичного кариеса до здорового дентина. Изоляция коффердамом. Антисептическая медикаментозная обработка полости 2% раствором хлоргексидина биглюконата. Тотальное кислотное травление 37% ортофосфорной кислотой (эмаль 20 сек, дентин 10 сек), нанесение адгезивной системы (праймер + бонд), фотополимеризация 20 сек. Послойное моделирование наногибридным светоотверждаемым композитным материалом с восстановлением анатомических бугров и контактного пункта. Окклюзионная пришлифовка по копирке, шлифование и полировка силиконовыми головками и полировочной пастой до сухого зеркального блеска.\n\n${warranty.formattedWarrantyNote}`;

		return {
			toothNumber: tooth,
			toothNameRu: toothTitle,
			diagnosisIcd10: icd,
			diagnosisIcd10Label: icdLabel,
			diagnosisTooth: String(tooth),
			anamnesis,
			statusLocalis,
			treatmentDescription,
			recommendations: `Не принимать пищу в течение 2 часов до окончания действия анестезии. Щадящая диета 2-3 дня. Гарантийный срок на реставрацию: ${warranty.warrantyMonths} мес. Контрольный осмотр через 6 месяцев.`,
		};
	}

	// 2. ПУЛЬПИТ (K04 / K04.0)
	if (
		stateNorm === "pulpitis" ||
		stateNorm.startsWith("k04.0") ||
		stateNorm === "k04"
	) {
		const icd = finding.icd10Override || THERAPY_STATE_DEFAULT_ICD10.pulpitis;
		const icdLabel = "Пульпит";

		const anamnesis = `Жалобы на самопроизвольные острые приступообразные боли в области зуба ${toothTitle}, значительно усиливающиеся в ночное время и от действия термических раздражителей (особенно холодного/горячего). Боль иррадиирует по ходу ветвей тройничного нерва. Болевой приступ длится более 15–30 минут после устранения раздражителя.`;

		const statusLocalis = hasSurfaces
			? `Зуб ${toothTitle}: Пульпит. На ${surfacesStr} поверхности определяется глубокая кариозная полость, заполненная размягчённым дентином, сообщающаяся с полостью зуба. Зондирование вскрытой точки рога пульпы резко болезненно, сопровождается кровоточивостью. Перкуссия зуба слабочувствительна. Термопроба резко положительна с длительным болевым последействием. Электровозбудимость пульпы снижена (соответствует воспалению коронковой пульпы). Рентгенограмма: глубокий дефект твердых тканей, периодонтальная щель без патологических изменений.`
			: `Зуб ${toothTitle}: Пульпит. Определяется глубокая кариозная полость, заполненная размягчённым дентином, сообщающаяся с полостью зуба. Зондирование вскрытой точки рога пульпы резко болезненно, сопровождается кровоточивостью. Перкуссия зуба слабочувствительна. Термопроба резко положительна с длительным болевым последействием. Электровозбудимость пульпы снижена (соответствует воспалению коронковой пульпы). Рентгенограмма: глубокий дефект твердых тканей, периодонтальная щель без патологических изменений.`;

		const treatmentDescription = `Зуб ${tooth}: Эндодонтическое лечение. Инфильтрационная/проводниковая местная анестезия амидного ряда (артикаин 4% с эпинефрином 1:100 000 / 1:200 000, 1.7 мл). Препарирование кариозной полости, раскрытие полости зуба, создание прямолинейного эндодонтического доступа. Изоляция коффердамом. Витальная экстирпация пульпы / девитализация. Определение рабочей длины корневых каналов электронным апекслокатором и контрольной визиографией. Механическая инструментальная обработка каналов NiTi ротационными файлами (canal instrumentation) по методике Crown-Down с обильной медикаментозной ирригацией 3% гипохлоритом натрия (NaOCl) и 17% ЭДТА с ультразвуковой активацией. Высушивание стерильными бумажными штифтами. Временный препарат на основе гидроксида кальция под герметичный временный пломбировочный материал / трехмерная обтурация каналов гуттаперчей с эпоксидным силером (gutta-percha obturation) методом латеральной/вертикальной конденсации. Рентген-контроль обтурации. Восстановление коронковой части зуба (композитный светоотверждаемый материал).`;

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
				"При болях — НПВС (нимесулид 100 мг / ибупрофен 400 мг) по 1 таб. после еды. Не жевать на причинную сторону 2-3 дня. Контрольный осмотр через 7-14 дней.",
		};
	}

	// 3. ПЕРИОДОНТИТ (K04.5 / K04.4)
	if (
		stateNorm === "periodontitis" ||
		stateNorm.startsWith("k04.4") ||
		stateNorm.startsWith("k04.5")
	) {
		const isAcute =
			finding.subType === "acute" || stateNorm.startsWith("k04.4");
		const icd = finding.icd10Override || (isAcute ? "K04.4" : "K04.5");
		const icdLabel = isAcute
			? "Острый апикальный периодонтит"
			: "Хронический апикальный периодонтит";

		const anamnesis = isAcute
			? `Жалобы на постоянную локализованную ноющую и пульсирующую боль в зубе ${toothTitle}, резко усиливающуюся при малейшем накусывании и прикосновении. Ощущение «выросшего зуба», отёчность прилежащей десны.`
			: `Жалобы на незначительный дискомфорт или чувство тяжести в области зуба ${toothTitle} при накусывании и жевании твёрдой пищи, изменение цвета коронки. В анамнезе зуб ранее лечен или подвергался травме.`;

		const statusLocalis = isAcute
			? `Коронка зуба ${toothTitle} изменена в цвете / глубокая кариозная полость / пломба. Полость зуба вскрыта, зондирование устьев каналов безболезненно. Вертикальная и горизонтальная перкуссия резко болезненна. Пальпация по переходной складке в области верхушки корня болезненна, слизистая гиперемирована, отечна. Реакция на температурные раздражители отсутствует. Электровозбудимость пульпы отсутствует (пульпа некротизирована). Рентгенологически: расширение периодонтальной щели в области верхушки корня.`
			: `Коронка зуба ${toothTitle} девитализирована, серый оттенок / дефект пломбы. Зондирование безболезненно. Перкуссия слабочувствительна или безболезненна. Пальпация по переходной складке безболезненна. Электровозбудимость пульпы отсутствует. Рентгенограмма: у верхушки корня определяется очаг деструкции костной ткани с четкими/нечеткими контурами (периапикальный очаг).`;

		const treatmentDescription = isAcute
			? `Инфильтрационная/проводниковая местная анестезия амидного ряда (артикаин 4% с эпинефрином 1:100 000 / 1:200 000, 1.7 мл). Создание эндодонтического доступа зуба ${tooth}, раскрытие полости, эвакуация распада из корневых каналов для создания оттока экссудата. Изоляция коффердамом. Определение рабочей длины. Инструментальная обработка каналов, обильная антисептическая ирригация (antiseptic irrigation: 0.05% хлоргексидин, теплый физраствор). Временное введение противовоспалительного препарата под герметичный временный пломбировочный материал. Назначены НПВС, щадящая диета. Повторный прием через 3–5 дней.`
			: `Инфильтрационная/проводниковая местная анестезия амидного ряда (артикаин 4% с эпинефрином 1:100 000 / 1:200 000, 1.7 мл). Раскрытие полости зуба ${tooth}, удаление старого пломбировочного материала / распломбировка и ревизия корневых каналов (canal desobturation). Прохождение каналов до физиологического апекса под контролем апекслокатора. Механическая и медикаментозная антисептическая обработка (NaOCl 3%, 2% хлоргексидин, ЭДТА 17%, УЗ-активация — antiseptic irrigation). Временная обтурация корневых каналов препаратом на основе гидроксида кальция с целью антисептического воздействия и стимуляции остеогенеза. Постановка герметичного временного пломбировочного материала. Контрольный визит через 10-14 дней для постоянного пломбирования.`;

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
				"Щадящая диета, НПВС при боли (нимесулид 100 мг), ротовые ванночки с 0.05% хлоргексидином. Явка на контрольный прием через 10-14 дней.",
		};
	}

	// 4. ПЛОМБА / РАНЕЕ ЛЕЧЕННЫЙ ЗУБ (Filled)
	if (stateNorm === "filled") {
		const icd = finding.icd10Override || THERAPY_STATE_DEFAULT_ICD10.filled;
		const icdLabel = "Состояние после терапевтического лечения (ранее наложенная пломба)";

		return {
			toothNumber: tooth,
			toothNameRu: toothTitle,
			diagnosisIcd10: icd,
			diagnosisIcd10Label: icdLabel,
			diagnosisTooth: String(tooth),
			anamnesis: hasSurfaces
				? `Жалоб со стороны зуба ${toothTitle} не предъявляет. Ранее проведено лечение, установлена пломба на ${surfacesStr} поверхности.`
				: `Жалоб со стороны зуба ${toothTitle} не предъявляет. Ранее проведено терапевтическое лечение с постановкой пломбы.`,
			statusLocalis: hasSurfaces
				? `Зуб ${toothTitle}: На ${surfacesStr} поверхности композитная пломба, краевое прилегание сохранено, признаков вторичного кариеса нет. Перкуссия безболезненна.`
				: `Зуб ${toothTitle}: Композитная пломба, краевое прилегание сохранено, признаков вторичного кариеса нет. Перкуссия безболезненна.`,
			treatmentDescription: `Зуб ${tooth}: Контрольный осмотр ранее выполненной реставрации, оценка краевого прилегания и окклюзионных контактов, при необходимости полировка пломбы.`,
			recommendations:
				"Регулярная индивидуальная гигиена, профилактический осмотр через 6 месяцев.",
		};
	}

	// 5. РАНЕЕ ЛЕЧЕННЫЕ КОРНЕВЫЕ КАНАЛЫ (Root_Canal_Treated / Z98.8 / K04.9)
	if (
		stateNorm === "root_canal_treated" ||
		stateNorm === "root_canal" ||
		stateNorm === "endo_treated"
	) {
		const icd = finding.icd10Override || "Z98.8";
		const icdLabel = "Состояние после эндодонтического лечения (ранее леченные каналы)";

		return {
			toothNumber: tooth,
			toothNameRu: toothTitle,
			diagnosisIcd10: icd,
			diagnosisIcd10Label: icdLabel,
			diagnosisTooth: String(tooth),
			anamnesis: `Жалоб на момент осмотра со стороны зуба ${toothTitle} не предъявляет. Зуб ранее девитализирован и эндодонтически лечен. Профилактический осмотр.`,
			statusLocalis: `Зуб ${toothTitle}: Коронковая часть девитализирована, изменена в цвете, восстановлена терапевтической пломбой / вкладкой. Зондирование безболезненно. Перкуссия зуба безболезненна, переходная складка в области проекции верхушек корней спокойна. По данным рентгенографии/визиографии: корневые каналы равномерно обтурированы рентгеноконтрастным материалом до физиологического верхушечного отверстия, периапикальных деструктивных изменений не определяется.`,
			treatmentDescription: `Зуб ${tooth}: Рентген-контроль и рентгенологическая ревизия ранее леченного зуба. Оценка качества герметизации коронковой реставрации и стабильности корневой обтурации. Консультация по дальнейшей защите коронки: при разрушении твердых тканей более 50% рекомендовано покрытие зуба искусственной коронкой для профилактики скола и раскола корня.`,
			recommendations:
				"Контрольная визиография через 6-12 месяцев. Консультация стоматолога-ортопеда для ортопедической защиты зуба.",
		};
	}

	return null;
}

/** Быстрые клинические шаблоны терапии */
export const THERAPY_FAST_PRESETS: readonly FastClinicalPreset[] = [
	{
		id: "caries_dentin",
		label: "Кариес дентина",
		badge: "K02.1",
		description:
			"Анестезия, препарирование, медобработка, травление, адгезив, пломба композитом светового отверждения, полировка, гарантия 12–24 мес.",
		defaultIcd10: "K02.1",
		anamnesis:
			"Жалобы на кратковременные боли от температурных (холодное, горячее) и химических (сладкое, кислое) раздражителей, застревание пищи в межзубном промежутке.",
		statusLocalis:
			"При осмотре: кариозная полость средней глубины в пределах дентина. Зондирование слабоболезненно по эмалево-дентинной границе, дно и стенки плотные, пигментированные. Перкуссия безболезненна. Холодовая проба слабоположительная, быстропроходящая. Электровозбудимость пульпы в пределах нормы.",
		treatmentDescription:
			"Инфильтрационная/проводниковая местная анестезия амидного ряда (артикаин 4% 1.7 мл). Препарирование кариозной полости, полная некрэктомия, формирование эмалевого фальца. Изоляция рабочего поля коффердамом. Медикаментозная обработка 2% раствором хлоргексидина биглюконата. Кислотное травление эмали и дентина 37% ортофосфорной кислотой (etching: эмаль 20 сек, дентин 10 сек), смывание водой, деликатное подсушивание воздухом без пересушивания. Нанесение адгезивной системы (adhesive: праймер + бонд), экспозиция 20 сек, раздувание, фотополимеризация 20 сек. Послойное моделирование (композитный светоотверждаемый материал) с восстановлением анатомической формы бугров, фиссур и контактного пункта. Окклюзионная коррекция по копирке, шлифовка и полировка (polishing: диски, полиры, полировочная паста) до сухого зеркального блеска.\n\nГарантийные обязательства:\n- Гарантийный срок на световую композитную реставрацию: 24 мес. (срок службы: 36 мес.).\n- Условия сохранения гарантии: соблюдение индивидуальной гигиены полости рта, контрольный профилактический осмотр не реже 1 раза в 6 месяцев.",
		recommendations:
			"Не принимать пищу в течение 2 часов до окончания действия анестезии. Щадящая диета 2-3 дня. Гарантийный срок на реставрацию: 24 мес. Контрольный осмотр и профгигиена через 6 месяцев.",
	},
	{
		id: "pulpitis",
		label: "Пульпит острый / хронический",
		badge: "K04.0",
		description:
			"Анестезия, экстирпация пульпы, мех/мед обработка каналов, временный препарат гидроксида кальция / обтурация гуттаперчей.",
		defaultIcd10: "K04.0",
		anamnesis:
			"Жалобы на острые приступообразные самопроизвольные боли, значительно усиливающиеся в ночное время, иррадиирующие по ходу ветвей тройничного нерва. Длительная болевая реакция на температурные раздражители (холодное, горячее).",
		statusLocalis:
			"Глубокая кариозная полость, сообщающаяся с полостью зуба. Зондирование вскрытой точки рога пульпы резко болезненно, сопровождается кровоточивостью. Перкуссия слабочувствительна. Термопроба резко положительна с длительным последействием. Электровозбудимость пульпы снижена (соответствует воспалению коронковой пульпы). Рентгенологически: глубокий дефект твердых тканей, периодонтальная щель без деструктивных изменений.",
		treatmentDescription:
			"Инфильтрационная/проводниковая местная анестезия амидного ряда (артикаин 4% с эпинефрином 1:100 000 / 1:200 000, 1.7 мл). Препарирование, раскрытие полости зуба, создание прямого эндодонтического доступа. Изоляция коффердамом. Витальная экстирпация пульпы из корневых каналов / девитализация. Определение рабочей длины корневых каналов апекслокатором и контрольной рентгенографией. Механическая инструментальная обработка каналов NiTi ротационными файлами (canal instrumentation) с обильной ирригацией 3% гипохлоритом натрия (NaOCl) и 17% ЭДТА с ультразвуковой активацией. Высушивание стерильными бумажными штифтами. Временный препарат на основе гидроксида кальция под герметичный временный пломбировочный материал / трехмерная обтурация каналов гуттаперчей с эпоксидным силером (gutta-percha obturation) методом латеральной/вертикальной конденсации. Рентген-контроль обтурации. Восстановление коронковой части зуба (композитный светоотверждаемый материал).",
		recommendations:
			"При болях — НПВС (нимесулид 100 мг / ибупрофен 400 мг) по 1 таб. после еды. Не жевать на причинную сторону 2-3 дня. Контрольный осмотр через 7-14 дней.",
	},
	{
		id: "periodontitis",
		label: "Периодонтит хронический",
		badge: "K04.5",
		description:
			"Ревизия, распломбировка, антисептическая обработка, временный препарат гидроксида кальция.",
		defaultIcd10: "K04.5",
		anamnesis:
			"Жалобы на чувство тяжести или ноющую боль при накусывании на зуб, изменение цвета коронки. В анамнезе зуб ранее лечен.",
		statusLocalis:
			"Зуб девитализирован, серый оттенок коронки / дефект пломбы. Полость зуба вскрыта, зондирование устьев каналов безболезненно. Перкуссия слабочувствительна. Пальпация по переходной складке безболезненна. Электровозбудимость пульпы отсутствует (пульпа некротизирована). Рентгенограмма: очаг деструкции костной ткани в периапикальной области у верхушки корня (периапикальный очаг).",
		treatmentDescription:
			"Инфильтрационная/проводниковая местная анестезия амидного ряда (артикаин 4% с эпинефрином 1:100 000 / 1:200 000, 1.7 мл). Раскрытие полости зуба, удаление старого пломбировочного материала, распломбировка и ревизия корневых каналов (canal desobturation). Прохождение каналов до апекса под контролем апекслокатора. Механическая и медикаментозная антисептическая обработка (antiseptic irrigation: NaOCl 3%, 2% хлоргексидин, ЭДТА 17%, УЗ-активация). Временная обтурация корневых каналов препаратом на основе гидроксида кальция для антисептического воздействия и стимуляции остеогенеза. Наложение герметичного временного пломбировочного материала. Контрольный визит через 10–14 дней.",
		recommendations:
			"Щадящая диета, НПВС при боли (нимесулид 100 мг), ротовые ванночки с 0.05% хлоргексидином. Явка на контрольный прием через 10-14 дней.",
	},
	{
		id: "enamel_wear_erosion",
		label: "Клиновидный дефект / Патологическая стираемость",
		badge: "K03.1",
		description:
			"Препарирование эмалевых краев, адгезивная подготовка, пломбирование микрогибридным светоотверждаемым композитом с повышенной эластичностью.",
		defaultIcd10: "K03.1",
		anamnesis:
			"Жалобы на дефект твердых тканей у шейки зуба, гиперестезию от температурных и механических раздражителей (чистка зубов, холодная вода).",
		statusLocalis:
			"В пришеечной области вестибулярной поверхности зуба V-образный дефект твердых тканей с гладкими плотными стенками (клиновидный дефект). Зондирование дна дефекта слабоболезненно. Десна у шейки без признаков воспаления.",
		treatmentDescription:
			"Аппликационная / инфильтрационная анестезия (артикаин 4% 1.7 мл). Деликатное освежение эмалевых краев дефекта мелкозернистым бором, дезинфекция 2% хлоргексидином. Наложение ретракционной нити #000 для защиты десневого края. Тотальное/самопротравливание (адгезив 7-го поколения / универсальный адгезив). Послойное пломбирование эластичным микрогибридным светоотверждаемым композитом (flowable/packable composite) с высоким модулем упругости. Окклюзионная проверка, удаление ретракционной нити, шлифовка и полировка поверхности силиконовыми головками до зеркального блеска. Нанесение десенситайзера / фторлака.",
		recommendations:
			"Использование мягкой зубной щетки (Soft/Ultrasoft), чистка без горизонтальных пилящих движений. Зубная паста для чувствительных зубов с гидроксиапатитом/кальцием.",
	},
];
