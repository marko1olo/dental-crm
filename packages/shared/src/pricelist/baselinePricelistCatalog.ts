/**
 * packages/shared/src/pricelist/baselinePricelistCatalog.ts
 * Single Source of Truth (SSOT) for the canonical 34-service baseline pricelist
 * used identically by API seeding (`seedBaseline804nServicesInDb`) and Web UI presets
 * (`BASELINE_PRICELIST_SERVICES` / `BASELINE_804N_PRICELIST_SERVICES`).
 *
 * Tax compliance: пп. 2 п. 2 ст. 149 НК РФ — medical services are VAT-exempt (0%).
 * Money invariant: integer kopecks (`basePriceKopecks === basePriceRub * 100`).
 *
 * Official Order 804n references verified via zdravmedinform.ru / consultant.ru:
 * - A16.07.003   — Восстановление зуба вкладками, виниром, полукоронкой
 * - A06.07.003   — Прицельная внутриротовая контактная рентгенография
 * - A16.07.001.001 — Удаление временного зуба
 * - A16.07.008.001 — Пломбирование корневого канала зуба пастой
 * - A16.07.053   — Снятие несъёмной ортопедической конструкции
 * - A16.07.091   — Снятие временной пломбы
 */

import type { DentalSpecialty, ServiceCategory } from "../schemas/aiAndEgiszSchemas.js";
import { rublesToKopecks } from "../money.js";

export type BaselineWebServiceCategory =
	| "therapy"
	| "surgery"
	| "orthopedics"
	| "orthodontics"
	| "pediatric"
	| "radiology"
	| "hygiene"
	| "periodontics"
	| "anesthesia"
	| "consultation"
	| "package"
	| "other";

export type BaselineWebDoctorSpecialty =
	| "therapist"
	| "surgeon"
	| "orthopedist"
	| "orthodontist"
	| "pediatric"
	| "hygienist"
	| "radiologist"
	| "anesthesiologist"
	| "general";

export interface BaselinePricelistServiceRecord {
	readonly id: string;
	readonly code: string;
	readonly title: string;
	readonly commercialTitle: string;
	readonly apiCategory: ServiceCategory;
	readonly apiSpecialty: DentalSpecialty;
	readonly webCategory: BaselineWebServiceCategory;
	readonly webSpecialty: BaselineWebDoctorSpecialty;
	readonly basePriceRub: number;
	readonly basePriceKopecks: number;
	readonly durationMinutes: number;
	readonly taxDeductible: boolean;
	readonly active: boolean;
	readonly icd10Indications: readonly string[];
	readonly tags: readonly string[];
}

export interface ApiBaselineServiceDefinition {
	readonly code: string;
	readonly title: string;
	readonly category: ServiceCategory;
	readonly specialty: DentalSpecialty;
	readonly basePriceRub: number;
	readonly basePriceKopecks: number;
	readonly durationMinutes: number;
	readonly taxDeductible: boolean;
	readonly active: boolean;
}

export interface WebBaselineServiceDefinition {
	readonly id: string;
	readonly code804n: string;
	readonly statutoryTitle804n: string;
	readonly commercialTitle: string;
	readonly category: BaselineWebServiceCategory;
	readonly specialty: BaselineWebDoctorSpecialty;
	readonly basePriceRub: number;
	readonly basePriceKopecks: number;
	readonly vatRate: 0;
	readonly vatExemptionArticle: string;
	readonly icd10Indications: readonly string[];
	readonly estimatedDurationMin: number;
	readonly isActive: boolean;
	readonly isArchived: boolean;
	readonly tags: readonly string[];
}

export const BASELINE_VAT_EXEMPTION_NOTE =
	"Без НДС (НДС не облагается, пп. 2 п. 2 ст. 149 НК РФ)";

function defineBaselineService(
	entry: Omit<BaselinePricelistServiceRecord, "basePriceKopecks" | "taxDeductible" | "active"> & {
		readonly taxDeductible?: boolean | undefined;
		readonly active?: boolean | undefined;
	},
): BaselinePricelistServiceRecord {
	return {
		...entry,
		basePriceKopecks: rublesToKopecks(entry.basePriceRub),
		taxDeductible: entry.taxDeductible ?? true,
		active: entry.active ?? true,
	};
}

/**
 * Canonical 34-service baseline catalog (0 duplicate IDs, 0 duplicate codes).
 * Order matches the clinical workflow sections used by reception and clinic onboarding.
 */
export const CANONICAL_BASELINE_PRICELIST_CATALOG: readonly BaselinePricelistServiceRecord[] = [
	// ─── 1. ТЕРАПИЯ И АНЕСТЕЗИЯ (srv-base-01..11, 31, 32) ────────────────
	defineBaselineService({
		id: "srv-base-01",
		code: "B01.003.004.005",
		title: "Инфильтрационная анестезия",
		commercialTitle: "Инфильтрационная анестезия (Артикаин 4%)",
		apiCategory: "therapy",
		apiSpecialty: "therapist",
		webCategory: "therapy",
		webSpecialty: "therapist",
		basePriceRub: 950,
		durationMinutes: 15,
		icd10Indications: ["K02.1", "K04.0"],
		tags: ["анестезия", "инфильтрационная", "укол", "обезболивание"],
	}),
	defineBaselineService({
		id: "srv-base-02",
		code: "B01.003.004.002",
		title: "Проводниковая анестезия",
		commercialTitle: "Проводниковая анестезия (Торусальная / Мандибулярная)",
		apiCategory: "therapy",
		apiSpecialty: "therapist",
		webCategory: "therapy",
		webSpecialty: "therapist",
		basePriceRub: 1100,
		durationMinutes: 15,
		icd10Indications: ["K02.1", "K04.0"],
		tags: ["анестезия", "проводниковая", "мандибулярная"],
	}),
	defineBaselineService({
		id: "srv-base-03",
		code: "A16.07.002.009",
		title: "Наложение временной пломбы",
		commercialTitle: "Наложение временной пломбы",
		apiCategory: "therapy",
		apiSpecialty: "therapist",
		webCategory: "therapy",
		webSpecialty: "therapist",
		basePriceRub: 650,
		durationMinutes: 15,
		icd10Indications: ["K02.1", "K04.0"],
		tags: ["временная пломба", "изоляция"],
	}),
	defineBaselineService({
		id: "srv-base-04",
		code: "A16.07.002.010",
		title: "Восстановление зуба пломбой I, V, VI класс по Блэку с использованием материалов из фотополимеров",
		commercialTitle: "Восстановление зуба пломбой I, V, VI класс по Блэку (фотополимер)",
		apiCategory: "therapy",
		apiSpecialty: "therapist",
		webCategory: "therapy",
		webSpecialty: "therapist",
		basePriceRub: 3500,
		durationMinutes: 30,
		icd10Indications: ["K02.0", "K02.1"],
		tags: ["кариес", "пломба", "поверхностный кариес", "I класс", "V класс"],
	}),
	defineBaselineService({
		id: "srv-base-05",
		code: "A16.07.002.011",
		title: "Восстановление зуба пломбой с нарушением контактного пункта II, III класс по Блэку с использованием материалов из фотополимеров",
		commercialTitle: "Восстановление зуба пломбой II, III класс по Блэку с контактным пунктом (фотополимер)",
		apiCategory: "therapy",
		apiSpecialty: "therapist",
		webCategory: "therapy",
		webSpecialty: "therapist",
		basePriceRub: 4200,
		durationMinutes: 45,
		icd10Indications: ["K02.1"],
		tags: ["кариес", "пломба", "средний кариес", "контактный пункт", "композит"],
	}),
	defineBaselineService({
		id: "srv-base-06",
		code: "A16.07.002.012",
		title: "Восстановление зуба пломбой IV класс по Блэку с использованием материалов из фотополимеров",
		commercialTitle: "Восстановление зуба пломбой IV класс по Блэку (фотополимер)",
		apiCategory: "therapy",
		apiSpecialty: "therapist",
		webCategory: "therapy",
		webSpecialty: "therapist",
		basePriceRub: 4800,
		durationMinutes: 45,
		icd10Indications: ["K02.1", "K02.2"],
		tags: ["реставрация", "IV класс", "пломба", "глубокий кариес"],
	}),
	defineBaselineService({
		id: "srv-base-07",
		code: "A16.07.030.001",
		title: "Инструментальная и медикаментозная обработка хорошо проходимого корневого канала",
		commercialTitle: "Эндодонтическая обработка хорошо проходимого корневого канала (машинные Ni-Ti файлы)",
		apiCategory: "therapy",
		apiSpecialty: "therapist",
		webCategory: "therapy",
		webSpecialty: "therapist",
		basePriceRub: 2100,
		durationMinutes: 30,
		icd10Indications: ["K04.0", "K04.1"],
		tags: ["эндодонтия", "канал", "обработка канала"],
	}),
	defineBaselineService({
		id: "srv-base-08",
		code: "A16.07.030.002",
		title: "Инструментальная и медикаментозная обработка плохо проходимого корневого канала",
		commercialTitle: "Эндодонтическая обработка плохо проходимого корневого канала",
		apiCategory: "therapy",
		apiSpecialty: "therapist",
		webCategory: "therapy",
		webSpecialty: "therapist",
		basePriceRub: 3800,
		durationMinutes: 45,
		icd10Indications: ["K04.0", "K04.1"],
		tags: ["эндодонтия", "сложный канал"],
	}),
	defineBaselineService({
		id: "srv-base-09",
		code: "A16.07.030.003",
		title: "Временное пломбирование лекарственным препаратом корневого канала",
		commercialTitle: "Временное пломбирование корневого канала лечебной пастой",
		apiCategory: "therapy",
		apiSpecialty: "therapist",
		webCategory: "therapy",
		webSpecialty: "therapist",
		basePriceRub: 2000,
		durationMinutes: 25,
		icd10Indications: ["K04.4", "K04.5"],
		tags: ["эндодонтия", "гидроксид кальция", "временное пломбирование"],
	}),
	defineBaselineService({
		id: "srv-base-32",
		code: "A16.07.091",
		title: "Снятие временной пломбы",
		commercialTitle: "Снятие временной пломбы",
		apiCategory: "therapy",
		apiSpecialty: "therapist",
		webCategory: "therapy",
		webSpecialty: "therapist",
		basePriceRub: 500,
		durationMinutes: 10,
		icd10Indications: ["K02.1", "K04.0"],
		tags: ["временная пломба", "снятие пломбы", "эндодонтия"],
	}),
	defineBaselineService({
		id: "srv-base-10",
		code: "A16.07.008.001",
		title: "Пломбирование корневого канала зуба пастой",
		commercialTitle: "Пломбирование корневого канала пастой (1 канал)",
		apiCategory: "therapy",
		apiSpecialty: "therapist",
		webCategory: "therapy",
		webSpecialty: "therapist",
		basePriceRub: 2200,
		durationMinutes: 30,
		icd10Indications: ["K04.0", "K04.1"],
		tags: ["эндодонтия", "пломбирование пастой"],
	}),
	defineBaselineService({
		id: "srv-base-11",
		code: "A16.07.008.002",
		title: "Пломбирование корневого канала зуба гуттаперчивыми штифтами",
		commercialTitle: "Пломбирование корневого канала гуттаперчей и силером (1 канал)",
		apiCategory: "therapy",
		apiSpecialty: "therapist",
		webCategory: "therapy",
		webSpecialty: "therapist",
		basePriceRub: 2400,
		durationMinutes: 30,
		icd10Indications: ["K04.0", "K04.1"],
		tags: ["гуттаперча", "пломбирование канала"],
	}),
	defineBaselineService({
		id: "srv-base-31",
		code: "A16.07.008.003",
		title: "Закрытие перфорации стенки корневого канала зуба",
		commercialTitle: "Закрытие перфорации стенки корневого канала биокерамическим цементом",
		apiCategory: "therapy",
		apiSpecialty: "therapist",
		webCategory: "therapy",
		webSpecialty: "therapist",
		basePriceRub: 4500,
		durationMinutes: 45,
		icd10Indications: ["K04.5"],
		tags: ["перфорация", "биокерамика", "эндодонтия"],
	}),

	// ─── 2. ОРТОПЕДИЯ И ПРОТЕЗИРОВАНИЕ (srv-base-12..16, 33) ─────────────
	defineBaselineService({
		id: "srv-base-12",
		code: "A16.07.006.004",
		title: "Восстановление зуба коронкой из диоксида циркония с винтовой фиксацией на имплантате",
		commercialTitle: "Коронка из цельного диоксида циркония на имплантате",
		apiCategory: "prosthetics",
		apiSpecialty: "orthopedist",
		webCategory: "orthopedics",
		webSpecialty: "orthopedist",
		basePriceRub: 26000,
		durationMinutes: 60,
		icd10Indications: ["K08.1", "K08.2"],
		tags: ["коронка", "цирконий", "диоксид циркония", "имплантат"],
	}),
	defineBaselineService({
		id: "srv-base-13",
		code: "A16.07.004.001",
		title: "Восстановление зуба коронкой металлокерамической",
		commercialTitle: "Коронка металлокерамическая",
		apiCategory: "prosthetics",
		apiSpecialty: "orthopedist",
		webCategory: "orthopedics",
		webSpecialty: "orthopedist",
		basePriceRub: 14500,
		durationMinutes: 60,
		icd10Indications: ["K08.1"],
		tags: ["коронка", "металлокерамика"],
	}),
	defineBaselineService({
		id: "srv-base-14",
		code: "A16.07.003",
		title: "Восстановление зуба вкладками, виниром, полукоронкой",
		commercialTitle: "Керамическая вкладка / винир из дисиликата лития",
		apiCategory: "prosthetics",
		apiSpecialty: "orthopedist",
		webCategory: "orthopedics",
		webSpecialty: "orthopedist",
		basePriceRub: 24000,
		durationMinutes: 60,
		icd10Indications: ["K02.1", "K03.0"],
		tags: ["винир", "керамика", "дисиликат лития", "вкладка"],
	}),
	defineBaselineService({
		id: "srv-base-15",
		code: "A02.07.010.001",
		title: "Снятие оттиска с одной челюсти эластомерным материалом (А-силикон)",
		commercialTitle: "Снятие двухслойного прецизионного слепка А-силиконом",
		apiCategory: "prosthetics",
		apiSpecialty: "orthopedist",
		webCategory: "orthopedics",
		webSpecialty: "orthopedist",
		basePriceRub: 2500,
		durationMinutes: 20,
		icd10Indications: ["Z01.2"],
		tags: ["слепок", "оттиск", "а-силикон"],
	}),
	defineBaselineService({
		id: "srv-base-16",
		code: "A16.07.049",
		title: "Повторная фиксация на постоянный цемент несъёмных ортопедических конструкций (1 единица)",
		commercialTitle: "Повторная фиксация коронки на постоянный цемент / СИЦ",
		apiCategory: "prosthetics",
		apiSpecialty: "orthopedist",
		webCategory: "orthopedics",
		webSpecialty: "orthopedist",
		basePriceRub: 1500,
		durationMinutes: 20,
		icd10Indications: ["Z01.2"],
		tags: ["фиксация", "цемент", "коронка"],
	}),
	defineBaselineService({
		id: "srv-base-33",
		code: "A16.07.053",
		title: "Снятие несъёмной ортопедической конструкции",
		commercialTitle: "Снятие несъёмной коронки / мостовидного протеза",
		apiCategory: "prosthetics",
		apiSpecialty: "orthopedist",
		webCategory: "orthopedics",
		webSpecialty: "orthopedist",
		basePriceRub: 1800,
		durationMinutes: 20,
		icd10Indications: ["K08.1", "Z01.2"],
		tags: ["снятие коронки", "ортопедия", "несъёмная конструкция"],
	}),

	// ─── 3. ХИРУРГИЯ (srv-base-34, 17..20) ────────────────────────────────
	defineBaselineService({
		id: "srv-base-34",
		code: "A16.07.001.001",
		title: "Удаление временного зуба",
		commercialTitle: "Удаление временного (молочного) зуба",
		apiCategory: "surgery",
		apiSpecialty: "surgeon",
		webCategory: "surgery",
		webSpecialty: "surgeon",
		basePriceRub: 1800,
		durationMinutes: 20,
		icd10Indications: ["K00.6", "K04.7"],
		tags: ["удаление", "молочный зуб", "временный зуб", "хирургия"],
	}),
	defineBaselineService({
		id: "srv-base-17",
		code: "A16.07.001.002",
		title: "Удаление постоянного зуба простое",
		commercialTitle: "Простое удаление однокорневого постоянного зуба с гемостазом",
		apiCategory: "surgery",
		apiSpecialty: "surgeon",
		webCategory: "surgery",
		webSpecialty: "surgeon",
		basePriceRub: 3200,
		durationMinutes: 30,
		icd10Indications: ["K04.7", "K08.1"],
		tags: ["удаление", "хирургия", "зуб"],
	}),
	defineBaselineService({
		id: "srv-base-18",
		code: "A16.07.001.003",
		title: "Удаление зуба сложное с разъединением корней",
		commercialTitle: "Сложное атравматичное удаление многокорневого зуба с фрагментацией корней",
		apiCategory: "surgery",
		apiSpecialty: "surgeon",
		webCategory: "surgery",
		webSpecialty: "surgeon",
		basePriceRub: 5500,
		durationMinutes: 45,
		icd10Indications: ["K04.7", "K08.1"],
		tags: ["удаление сложное", "фрагментация", "хирургия"],
	}),
	defineBaselineService({
		id: "srv-base-19",
		code: "A16.07.024",
		title: "Операция удаления ретинированного, дистопированного зуба",
		commercialTitle: "Атипичное удаление ретинированного / дистопированного зуба мудрости",
		apiCategory: "surgery",
		apiSpecialty: "surgeon",
		webCategory: "surgery",
		webSpecialty: "surgeon",
		basePriceRub: 8500,
		durationMinutes: 60,
		icd10Indications: ["K01.1"],
		tags: ["зуб мудрости", "ретинированный", "восьмерка", "хирургия"],
	}),
	defineBaselineService({
		id: "srv-base-20",
		code: "A16.07.097",
		title: "Наложение шва на слизистую оболочку рта при хирургических операциях",
		commercialTitle: "Наложение хирургического шва (рассасывающаяся нить / монофиламент)",
		apiCategory: "surgery",
		apiSpecialty: "surgeon",
		webCategory: "surgery",
		webSpecialty: "surgeon",
		basePriceRub: 900,
		durationMinutes: 15,
		icd10Indications: ["K08.1"],
		tags: ["шов", "ушивание", "слизистая"],
	}),

	// ─── 4. ПРОФГИГИЕНА И ПРОФИЛАКТИКА (srv-base-21..23) ─────────────────
	defineBaselineService({
		id: "srv-base-21",
		code: "A22.07.002",
		title: "Ультразвуковое удаление наддесневых и поддесневых зубных отложений",
		commercialTitle: "Ультразвуковое удаление зубных отложений и поддесневого камня",
		apiCategory: "hygiene",
		apiSpecialty: "hygienist",
		webCategory: "hygiene",
		webSpecialty: "hygienist",
		basePriceRub: 3500,
		durationMinutes: 30,
		icd10Indications: ["K03.6", "K05.1"],
		tags: ["гигиена", "уз-чистка", "скейлинг", "зубной камень"],
	}),
	defineBaselineService({
		id: "srv-base-22",
		code: "A16.07.051",
		title: "Профессиональная гигиена полости рта и зубов",
		commercialTitle: "Профессиональная гигиена полости рта и снятие налёта",
		apiCategory: "hygiene",
		apiSpecialty: "hygienist",
		webCategory: "hygiene",
		webSpecialty: "hygienist",
		basePriceRub: 4500,
		durationMinutes: 30,
		icd10Indications: ["K03.6"],
		tags: ["воздушно-абразивная чистка", "чистка", "налет курильщика", "полировка"],
	}),
	defineBaselineService({
		id: "srv-base-23",
		code: "A11.07.012",
		title: "Глубокое фторирование эмали зуба",
		commercialTitle: "Глубокое фторирование эмали и дентина",
		apiCategory: "hygiene",
		apiSpecialty: "hygienist",
		webCategory: "hygiene",
		webSpecialty: "hygienist",
		basePriceRub: 1200,
		durationMinutes: 20,
		icd10Indications: ["K02.0", "K03.1"],
		tags: ["фторирование", "реминерализация", "эмаль"],
	}),

	// ─── 5. ИМПЛАНТАЦИЯ (srv-base-24..26) ─────────────────────────────────
	defineBaselineService({
		id: "srv-base-24",
		code: "A16.07.054",
		title: "Внутрикостная дентальная имплантация (установка дентального имплантата)",
		commercialTitle: "Установка дентального имплантата премиум-класса",
		apiCategory: "surgery",
		apiSpecialty: "implantologist",
		webCategory: "surgery",
		webSpecialty: "surgeon",
		basePriceRub: 35000,
		durationMinutes: 60,
		icd10Indications: ["K08.1"],
		tags: ["имплантация", "имплант", "хирургия"],
	}),
	defineBaselineService({
		id: "srv-base-25",
		code: "A16.07.055",
		title: "Синус-лифтинг (костная пластика, остеопластика)",
		commercialTitle: "Синус-лифтинг (костная пластика дна верхнечелюстной пазухи)",
		apiCategory: "surgery",
		apiSpecialty: "implantologist",
		webCategory: "surgery",
		webSpecialty: "surgeon",
		basePriceRub: 32000,
		durationMinutes: 60,
		icd10Indications: ["K08.2"],
		tags: ["синус-лифтинг", "костная пластика", "имплантация"],
	}),
	defineBaselineService({
		id: "srv-base-26",
		code: "A16.07.006.007",
		title: "Протезирование с использованием индивидуального циркониевого абатмента",
		commercialTitle: "Индивидуальный абатмент из диоксида циркония на титановом основании",
		apiCategory: "prosthetics",
		apiSpecialty: "orthopedist",
		webCategory: "orthopedics",
		webSpecialty: "orthopedist",
		basePriceRub: 12000,
		durationMinutes: 45,
		icd10Indications: ["K08.1"],
		tags: ["абатмент", "цирконий", "титан", "протезирование"],
	}),

	// ─── 6. КОНСУЛЬТАЦИИ, ДИАГНОСТИКА И МАНИПУЛЯЦИИ (srv-base-27..30) ───
	defineBaselineService({
		id: "srv-base-27",
		code: "B01.065.001",
		title: "Прием (осмотр, консультация) врача-стоматолога-терапевта первичный",
		commercialTitle: "Первичный прием врача-стоматолога с осмотром и составлением плана лечения",
		apiCategory: "consultation",
		apiSpecialty: "therapist",
		webCategory: "consultation",
		webSpecialty: "therapist",
		basePriceRub: 1000,
		durationMinutes: 30,
		icd10Indications: ["Z01.2"],
		tags: ["консультация", "осмотр", "первичный прием"],
	}),
	defineBaselineService({
		id: "srv-base-28",
		code: "A06.07.003",
		title: "Прицельная внутриротовая контактная рентгенография",
		commercialTitle: "Прицельная внутриротовая контактная рентгенография зуба",
		apiCategory: "imaging",
		apiSpecialty: "radiologist",
		webCategory: "radiology",
		webSpecialty: "radiologist",
		basePriceRub: 650,
		durationMinutes: 10,
		icd10Indications: ["Z01.2"],
		tags: ["снимок", "визиограф", "рентген", "прицельный снимок"],
	}),
	defineBaselineService({
		id: "srv-base-29",
		code: "A06.07.004",
		title: "Ортопантомография челюстей (панорамный снимок ОПТГ)",
		commercialTitle: "Панорамный снимок зубных рядов (ОПТГ)",
		apiCategory: "imaging",
		apiSpecialty: "radiologist",
		webCategory: "radiology",
		webSpecialty: "radiologist",
		basePriceRub: 1400,
		durationMinutes: 15,
		icd10Indications: ["Z01.2"],
		tags: ["оптг", "панорама", "рентген"],
	}),
	defineBaselineService({
		id: "srv-base-30",
		code: "A16.30.069",
		title: "Снятие послеоперационных швов (лигатур)",
		commercialTitle: "Снятие послеоперационных швов с антисептической обработкой",
		apiCategory: "surgery",
		apiSpecialty: "surgeon",
		webCategory: "surgery",
		webSpecialty: "surgeon",
		basePriceRub: 500,
		durationMinutes: 15,
		icd10Indications: ["Z01.2"],
		tags: ["снятие швов", "швы", "лигатуры"],
	}),
];

/**
 * Projection for server-side catalog seeding (`apps/api`).
 */
export const SHARED_BASELINE_API_SERVICES: readonly ApiBaselineServiceDefinition[] =
	CANONICAL_BASELINE_PRICELIST_CATALOG.map((item) => ({
		code: item.code,
		title: item.title,
		category: item.apiCategory,
		specialty: item.apiSpecialty,
		basePriceRub: item.basePriceRub,
		basePriceKopecks: item.basePriceKopecks,
		durationMinutes: item.durationMinutes,
		taxDeductible: item.taxDeductible,
		active: item.active,
	}));

/**
 * Projection for client-side baseline presets (`apps/web`).
 */
export const SHARED_BASELINE_WEB_SERVICES: readonly WebBaselineServiceDefinition[] =
	CANONICAL_BASELINE_PRICELIST_CATALOG.map((item) => ({
		id: item.id,
		code804n: item.code,
		statutoryTitle804n: item.title,
		commercialTitle: item.commercialTitle,
		category: item.webCategory,
		specialty: item.webSpecialty,
		basePriceRub: item.basePriceRub,
		basePriceKopecks: item.basePriceKopecks,
		vatRate: 0 as const,
		vatExemptionArticle: BASELINE_VAT_EXEMPTION_NOTE,
		icd10Indications: item.icd10Indications,
		estimatedDurationMin: item.durationMinutes,
		isActive: item.active,
		isArchived: !item.active,
		tags: item.tags,
	}));

export function getBaselineWebServicesByCategory(
	category: BaselineWebServiceCategory,
): readonly WebBaselineServiceDefinition[] {
	return SHARED_BASELINE_WEB_SERVICES.filter((item) => item.category === category);
}
