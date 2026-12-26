/**
 * prescriptionMnnCatalog.ts — Minimal MNN catalog for documents/forms/PrescriptionOrderForm.
 * Extracted from legacy prescriptions/generator/ during ROT-061 Wave 3 detox.
 */

export interface DentalMnnDefinition {
	readonly id: string;
	readonly mnnRu: string;
	readonly mnnLatin: string;
	readonly category: "antibiotic" | "nsaid" | "antiseptic" | "dental_gel";
	readonly categoryLabelRu: string;
	readonly standardDosages: readonly string[];
	readonly maxDailyDoseRu: string;
	readonly standardSignaRussianTemplate: string;
}

export const DENTAL_STATUTORY_MNN_CATALOG: readonly DentalMnnDefinition[] = [
	{
		id: "amoxicillin",
		mnnRu: "Амоксициллин",
		mnnLatin: "Amoxicillinum",
		category: "antibiotic",
		categoryLabelRu: "Антибиотик пенициллинового ряда",
		standardDosages: ["250 мг", "500 мг", "875 мг", "1000 мг"],
		maxDailyDoseRu: "1500–2000 мг",
		standardSignaRussianTemplate: "Внутрь по 1 таблетке (500 мг) 3 раза в день через 8 ч, курс 5–7 дней.",
	},
	{
		id: "amoxicillin_clavulanate",
		mnnRu: "Амоксициллин + клавулановая кислота",
		mnnLatin: "Amoxicillinum et Acidum clavulanicum",
		category: "antibiotic",
		categoryLabelRu: "Антибиотик защищённый",
		standardDosages: ["500/125 мг", "875/125 мг"],
		maxDailyDoseRu: "1750/250 мг",
		standardSignaRussianTemplate: "Внутрь по 1 таб. (875/125 мг) 2 раза в день во время еды, курс 7 дней.",
	},
	{
		id: "ibuprofen",
		mnnRu: "Ибупрофен",
		mnnLatin: "Ibuprofenum",
		category: "nsaid",
		categoryLabelRu: "НПВП",
		standardDosages: ["200 мг", "400 мг"],
		maxDailyDoseRu: "1200 мг",
		standardSignaRussianTemplate: "Внутрь по 1 таблетке (400 мг) 2–3 раза в день после еды при боли (3–5 дней).",
	},
	{
		id: "nimesulide",
		mnnRu: "Нимесулид",
		mnnLatin: "Nimesulidum",
		category: "nsaid",
		categoryLabelRu: "НПВП",
		standardDosages: ["100 мг"],
		maxDailyDoseRu: "200 мг",
		standardSignaRussianTemplate: "Внутрь по 1 пакетику (100 мг) 2 раза в день после еды, растворив в 100 мл воды, курс до 5 дней.",
	},
	{
		id: "chlorhexidine",
		mnnRu: "Хлоргексидин",
		mnnLatin: "Chlorhexidinum",
		category: "antiseptic",
		categoryLabelRu: "Антисептик местный",
		standardDosages: ["0.05%", "0.12%", "0.2%"],
		maxDailyDoseRu: "Местно до 3–4 раз в день (курс до 10–14 дней)",
		standardSignaRussianTemplate: "Ротовые ванночки по 1 минуте 3 раза в день после еды, 7 дней (не полоскать активно).",
	},
];
