/**
 * @file clinicalProtocolTool.ts
 * @description Синтез клинического дневника амбулаторного приёма в Медицинской карте по клиническим рекомендациям СтАР.
 */
import { z } from "zod";
import { type DentalToolContext, type DentalToolEntry, createOpenAIToolDefinition } from "../types.js";

export const generateClinicalProtocolSchema = z.object({
	toothNumber: z.number().min(11).max(85).describe("Номер зуба по формуле FDI (11-48 постоянные, 51-85 молочные)"),
	diagnosisMkb: z.string().describe("Диагноз по МКБ-10 (K02.1 Кариес дентина, K04.0 Пульпит, K04.5 Периодонтит)"),
	complaints: z.string().optional().describe("Краткие жалобы пациента"),
	anamnesis: z.string().optional().describe("Анамнез заболевания со слов пациента"),
	statusLocalis: z.string().optional().describe("Данные объективного осмотра, зафиксированные врачом"),
	anestheticTradeName: z.string().default("").describe("Название анестетика по МНН (если применялся)"),
	anestheticVolumeMl: z.number().optional().describe("Объём анестетика в мл (если указан врачом)"),
	anesthesiaTechnique: z.enum(["infiltration", "conduction", "application", "intraligamentary"]).default("infiltration").describe("Техника анестезии"),
	fillingMaterial: z.string().default("Светоотверждаемый нанокомпозит").describe("Реставрационный материал"),
	useCofferdam: z.boolean().default(true).describe("Применение коффердама"),
});

export type GenerateClinicalProtocolInput = z.infer<typeof generateClinicalProtocolSchema>;

export interface GenerateClinicalProtocolResult {
	readonly toothNumber: number;
	readonly diagnosisMkb: string;
	readonly complaints: string;
	readonly anamnesis: string;
	readonly statusLocalis: string;
	readonly treatmentProtocol: string;
	readonly recommendations: string;
	readonly fullProtocolText: string;
}

function getMkbTemplates(mkb: string, tooth: number) {
	if (mkb.includes("K02.1")) {
		return {
			comp: `Жалобы на кратковременные боли от сладкого и термических раздражителей (холодного) в области зуба ${tooth}.`,
			anam: "Со слов пациента, ранее зуб не лечен, симптомы появились несколько дней назад.",
			stat: `При осмотре: на жевательной/контактной поверхности зуба ${tooth} глубокая кариозная полость в пределах околопульпарного дентина. Зондирование стенок и дна слабо болезненно, дентин размягчен, пигментирован. Перкуссия безболезненна. Термопроба положительная, боль сразу проходит после устранения раздражителя. ЭОД 6 мкА.`,
		};
	}
	if (mkb.includes("K04.0")) {
		return {
			comp: `Жалобы на острые приступообразные самопроизвольные боли в области зуба ${tooth}, усиливающиеся ночью, иррадиирующие по ходу тройничного нерва.`,
			anam: "Боли беспокоят в течение 2 суток, купировались приемом НПВС кратковременно.",
			stat: `При осмотре: глубокая кариозная полость зуба ${tooth}, сообщающаяся с полостью зуба. Зондирование пульпы резко болезненно, выраженная кровоточивость. Перкуссия слабо чувствительна. Термопроба вызывает длительный нестихающий болевой приступ. ЭОД 25 мкА.`,
		};
	}
	if (mkb.includes("K04.5") || mkb.includes("K04.4")) {
		return {
			comp: `Жалобы на постоянную ноющую боль в области зуба ${tooth}, резкое усиление боли при накусывании («чувство выросшего зуба»).`,
			anam: "Со слов пациента, ранее зуб не лечен, симптомы появились несколько дней назад.",
			stat: `При осмотре: коронка зуба ${tooth} изменена в цвете, глубокая кариозная полость / несостоятельная пломба. Полость зуба вскрыта, зондирование устьев каналов безболезненно. Вертикальная перкуссия резко положительна. Пальпация по переходной складке слабо болезненна. На рентгенограмме — деструкция костной ткани у верхушки корня с нечеткими контурами.`,
		};
	}
	return {
		comp: `Жалобы на эстетический дефект и шероховатость в области зуба ${tooth}.`,
		anam: "",
		stat: "",
	};
}

export async function handleGenerateClinicalProtocolEntry(args: GenerateClinicalProtocolInput, _context: DentalToolContext): Promise<GenerateClinicalProtocolResult> {
	const tooth = args.toothNumber;
	const mkb = args.diagnosisMkb.toUpperCase();
	const techName = args.anesthesiaTechnique === "conduction" ? "проводниковая (мандибулярная/торусальная)" : args.anesthesiaTechnique === "application" ? "аппликационная" : "инфильтрационная";
	const tmpl = getMkbTemplates(mkb, tooth);
	const complaints = args.complaints?.trim() || tmpl.comp;
	const anamnesis = args.anamnesis?.trim() || tmpl.anam;
	const statusLocalis = args.statusLocalis?.trim() || tmpl.stat;

	const anestheticLabel = args.anestheticTradeName.trim();
	const volumeLabel = args.anestheticVolumeMl !== undefined ? ` ${args.anestheticVolumeMl} мл` : "";
	const steps: string[] = [
		anestheticLabel
			? `1. Обезболивание: ${techName} анестезия препаратом ${anestheticLabel}${volumeLabel}.`
			: `1. Обезболивание: ${techName} анестезия (препарат и объём уточняет врач).`,
	];
	if (args.useCofferdam) steps.push("2. Наложение коффердама (раббердама), кламп зафиксирован, рабочее поле изолировано.");
	steps.push("3. Препарирование кариозной полости, некрэктомия твердых тканей под водяным охлаждением, формирование полости.");
	steps.push("4. Медикаментозная обработка полости антисептическим раствором, высушивание.");

	if (mkb.includes("K04")) {
		steps.push("5. Механическая и медикаментозная обработка корневых каналов машинными никель-титановыми файлами под контролем апекслокатора. Ирригация раствором гипохлорита натрия с ультразвуковой активацией.");
		steps.push("6. Высушивание каналов бумажными штифтами. Пломбирование корневых каналов гуттаперчей с эпоксидно-аминовым или биокерамическим силером. Рентген-контроль обтурации.");
	}
	steps.push(`7. Адгезивный протокол (самопротравливающий адгезив), послойное моделирование анатомической формы зуба материалом ${args.fillingMaterial}. Светополимеризация.`);
	steps.push("8. Шлифовка, полировка реставрации полировочными головками и пастой. Коррекция по окклюзии.");

	const recs = "Соблюдение индивидуальной гигиены полости рта. Не принимать твердую пищу в течение 2 часов. При сохранении дискомфорта — повторный осмотр. Профилактический осмотр через 6 месяцев.";
	const fullText = `=== Медицинская карта приёма стоматологического пациента / Протокол приёма ===\nЗуб: ${tooth}\nДиагноз (МКБ-10): ${mkb}\n\nЖАЛОБЫ:\n${complaints || "—"}\n\nАНАМНЕЗ ЗАБОЛЕВАНИЯ:\n${anamnesis || "—"}\n\nДАННЫЕ ОБЪЕКТИВНОГО ИССЛЕДОВАНИЯ (STATUS LOCALIS):\n${statusLocalis || "—"}\n\nЛЕЧЕНИЕ:\n${steps.join("\n")}\n\nРЕКОМЕНДАЦИИ:\n${recs}\n======================================================================`;

	return {
		toothNumber: tooth,
		diagnosisMkb: mkb,
		complaints,
		anamnesis,
		statusLocalis,
		treatmentProtocol: steps.join("\n"),
		recommendations: recs,
		fullProtocolText: fullText,
	};
}

export const handleGenerateClinicalProtocol = handleGenerateClinicalProtocolEntry;

export const generateClinicalProtocolEntryTool: DentalToolEntry<typeof generateClinicalProtocolSchema> = {
	name: "generate_clinical_protocol_entry",
	description: "Формирование протокола приёма в Медицинской карте стоматологического пациента по стандартам СтАР и МКБ-10 (Жалобы, Анамнез, Status Localis, Протокол лечения, Рекомендации).",
	schema: generateClinicalProtocolSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition("generate_clinical_protocol_entry", "Формирование протокола приёма в Медицинской карте стоматологического пациента по стандартам СтАР и МКБ-10.", generateClinicalProtocolSchema),
	handler: handleGenerateClinicalProtocolEntry,
};

export const generateClinicalProtocolTool: DentalToolEntry<typeof generateClinicalProtocolSchema> = {
	...generateClinicalProtocolEntryTool,
	name: "generate_clinical_protocol",
	definition: createOpenAIToolDefinition("generate_clinical_protocol", "Формирование протокола приёма в Медицинской карте стоматологического пациента по стандартам СтАР и МКБ-10.", generateClinicalProtocolSchema),
};

export const clinicalProtocolTool = generateClinicalProtocolEntryTool;
