/**
 * DENTE Dental CRM — Minzdrav Order 804n Nomenclature Matcher
 * Layer 2: Statutory Catalogs & Canal-to-Code Matching Rules
 */

import type {
	AnatomicalCanalCount,
	EndodonticOrder804nPair,
	Order804nEndoItem,
	Order804nNomenclatureCategory,
} from "./types.js";
import { kopecksAdd, multiplyKopecks, toExactKopecks } from "../../money.js";
import {
	isOrder804nCode,
	ORDER_804N_CODE_RE,
	ORDER_804N_CODE_REGEX,
} from "../../pricelist/order804n/order804nCodeValidation.js";
import { getAnatomicalRootCanalCount } from "./toothCanalAnatomyMap.js";

function clampCanalCount(canalCount: number): AnatomicalCanalCount {
	const rounded = Math.round(canalCount);
	if (rounded <= 1) return 1;
	if (rounded === 2) return 2;
	if (rounded === 3) return 3;
	return 4;
}

/**
 * Standard Order 804n line items for root canal instrumentation and medication (A16.07.030.001, per-canal unit).
 * Multi-canal teeth emit quantity = canalCount instead of bogus .002/.003/.004 subcodes.
 */
export const ORDER_804N_INSTRUMENTATION: Record<AnatomicalCanalCount, Order804nEndoItem> = {
	1: {
		code: "A16.07.030.001",
		title: "Инструментальная и медикаментозная обработка хорошо проходимого корневого канала",
		category: "Эндодонтия",
		price: 3500,
		priceKopecks: toExactKopecks(350_000),
		canalCount: 1,
	},
	2: {
		code: "A16.07.030.001",
		title: "Инструментальная и медикаментозная обработка хорошо проходимого корневого канала",
		category: "Эндодонтия",
		price: 3500,
		priceKopecks: toExactKopecks(350_000),
		canalCount: 2,
	},
	3: {
		code: "A16.07.030.001",
		title: "Инструментальная и медикаментозная обработка хорошо проходимого корневого канала",
		category: "Эндодонтия",
		price: 3500,
		priceKopecks: toExactKopecks(350_000),
		canalCount: 3,
	},
	4: {
		code: "A16.07.030.001",
		title: "Инструментальная и медикаментозная обработка хорошо проходимого корневого канала",
		category: "Эндодонтия",
		price: 3500,
		priceKopecks: toExactKopecks(350_000),
		canalCount: 4,
	},
};

/**
 * Standard Order 804n line items for root canal obturation with gutta-percha pins (A16.07.008.002, per-canal unit).
 * A16.07.008.001 = paste filling, A16.07.008.003 = perforation closure; .004 does not exist in Order 804n.
 */
export const ORDER_804N_OBTURATIONS: Record<AnatomicalCanalCount, Order804nEndoItem> = {
	1: {
		code: "A16.07.008.002",
		title: "Пломбирование корневого канала зуба гуттаперчивыми штифтами",
		category: "Эндодонтия",
		price: 4000,
		priceKopecks: toExactKopecks(400_000),
		canalCount: 1,
	},
	2: {
		code: "A16.07.008.002",
		title: "Пломбирование корневого канала зуба гуттаперчивыми штифтами",
		category: "Эндодонтия",
		price: 4000,
		priceKopecks: toExactKopecks(400_000),
		canalCount: 2,
	},
	3: {
		code: "A16.07.008.002",
		title: "Пломбирование корневого канала зуба гуттаперчивыми штифтами",
		category: "Эндодонтия",
		price: 4000,
		priceKopecks: toExactKopecks(400_000),
		canalCount: 3,
	},
	4: {
		code: "A16.07.008.002",
		title: "Пломбирование корневого канала зуба гуттаперчивыми штифтами",
		category: "Эндодонтия",
		price: 4000,
		priceKopecks: toExactKopecks(400_000),
		canalCount: 4,
	},
};

/**
 * Combined single-package Order 804n line items for pulpitis / endodontics (per-canal unit A16.07.008.002).
 */
export const ORDER_804N_ENDODONTIC_PACKAGES: Record<AnatomicalCanalCount, Order804nEndoItem> = {
	1: {
		code: "A16.07.008.002",
		title: "Пломбирование корневого канала зуба гуттаперчивыми штифтами (обработка и обтурация)",
		category: "Эндодонтия",
		price: 7500,
		priceKopecks: toExactKopecks(750_000),
		canalCount: 1,
	},
	2: {
		code: "A16.07.008.002",
		title: "Пломбирование корневого канала зуба гуттаперчивыми штифтами (обработка и обтурация)",
		category: "Эндодонтия",
		price: 7500,
		priceKopecks: toExactKopecks(750_000),
		canalCount: 2,
	},
	3: {
		code: "A16.07.008.002",
		title: "Пломбирование корневого канала зуба гуттаперчивыми штифтами (обработка и обтурация)",
		category: "Эндодонтия",
		price: 7500,
		priceKopecks: toExactKopecks(750_000),
		canalCount: 3,
	},
	4: {
		code: "A16.07.008.002",
		title: "Пломбирование корневого канала зуба гуттаперчивыми штифтами (обработка и обтурация)",
		category: "Эндодонтия",
		price: 7500,
		priceKopecks: toExactKopecks(750_000),
		canalCount: 4,
	},
};

/**
 * Additional standard Order 804n line items for endodontic care
 */
export const ORDER_804N_MEDICATION_CAOH2: Order804nEndoItem = {
	code: "A16.07.030.003",
	title: "Временное пломбирование лекарственным препаратом корневого канала (Ca(OH)2)",
	category: "Эндодонтия",
	price: 2000,
	priceKopecks: toExactKopecks(200_000),
	canalCount: 1,
};

export const ORDER_804N_UNSEALING: Order804nEndoItem = {
	code: "A16.07.082",
	title: "Распломбирование корневого канала зуба",
	category: "Эндодонтия",
	price: 2500,
	priceKopecks: toExactKopecks(250_000),
	canalCount: 1,
};

export const ORDER_804N_COFFERDAM_ISOLATION = {
	code: "CLINIC.COFFERDAM",
	title: "Изоляция рабочего поля коффердамом / раббердамом",
	category: "Терапевтическая стоматология",
	price: 800,
} as const;

export const ORDER_804N_THERAPY_CATALOG = {
	compositeFilling1Surface: {
		code: "A16.07.002.010",
		title: "Восстановление зуба пломбой I, V, VI класс по Блэку с использованием материалов из фотополимеров",
		category: "Терапевтическая стоматология",
		price: 4500,
	},
	compositeFillingMultiSurfaces: {
		code: "A16.07.002.011",
		title: "Восстановление зуба пломбой с нарушением контактного пункта II, III класс по Блэку с использованием фотополимеров",
		category: "Терапевтическая стоматология",
		price: 5500,
	},
	cariesPreparation: {
		code: "A16.07.002",
		title: "Препарирование твердых тканей зуба при лечении кариеса",
		category: "Терапевтическая стоматология",
		price: 1200,
	},
	deepFluoridation: {
		code: "A11.07.012",
		title: "Глубокое фторирование эмали зуба",
		category: "Профилактическая стоматология",
		price: 900,
	},
	selectivePolishing: {
		code: "A16.07.025",
		title: "Избирательное пришлифовывание и полирование твердых тканей зуба",
		category: "Терапевтическая стоматология",
		price: 600,
	},
	inlayVeneerRestoration: {
		code: "A16.07.003",
		title: "Восстановление зуба вкладками, виниром, полукоронкой",
		category: "Терапевтическая стоматология",
		price: 15000,
	},
} as const;

export const ORDER_804N_SURGERY_CATALOG = {
	temporaryExtraction: {
		code: "A16.07.001.001",
		title: "Удаление временного зуба",
		category: "Хирургическая стоматология",
		price: 2000,
	},
	simpleExtraction: {
		code: "A16.07.001.002",
		title: "Удаление постоянного зуба",
		category: "Хирургическая стоматология",
		price: 3500,
	},
	complexExtraction: {
		code: "A16.07.001.003",
		title: "Удаление зуба сложное с разъединением корней",
		category: "Хирургическая стоматология",
		price: 6000,
	},
	retractedExtraction: {
		code: "A16.07.024",
		title: "Удаление ретинированного, дистопированного или сверхкомплектного зуба",
		category: "Хирургическая стоматология",
		price: 8500,
	},
	sutureApplication: {
		code: "A16.07.097",
		title: "Наложение шва на слизистую оболочку рта",
		category: "Хирургическая стоматология",
		price: 1500,
	},
	periostotomy: {
		code: "A16.07.011",
		title: "Вскрытие подслизистого или поднадкостничного очага воспаления в полости рта (периостотомия)",
		category: "Хирургическая стоматология",
		price: 3000,
	},
	cystectomy: {
		code: "A16.07.016",
		title: "Цистотомия или цистэктомия в области челюсти",
		category: "Хирургическая стоматология",
		price: 7500,
	},
} as const;

export const ORDER_804N_PERIO_CATALOG = {
	prophyHygieneFull: {
		code: "A16.07.051",
		title: "Профессиональная гигиена полости рта и зубов",
		category: "Пародонтология",
		price: 4500,
	},
	ultrasonicScaling: {
		code: "A16.07.020",
		title: "Удаление наддесневых и поддесневых зубных отложений ультразвуком",
		category: "Пародонтология",
		price: 2500,
	},
	closedCurettage: {
		code: "A16.07.039",
		title: "Закрытый кюретаж при заболеваниях пародонта в области зуба",
		category: "Пародонтология",
		price: 1800,
	},
	openCurettage: {
		code: "A16.07.038",
		title: "Открытый кюретаж при заболеваниях пародонта в области зуба",
		category: "Пародонтология",
		price: 3200,
	},
	perioPocketMedication: {
		code: "A11.07.010",
		title: "Введение лекарственных препаратов в пародонтальный карман",
		category: "Пародонтология",
		price: 1200,
	},
	perioSplinting: {
		code: "A16.07.019",
		title: "Временное шинирование при заболеваниях пародонта (1 единица)",
		category: "Пародонтология",
		price: 2200,
	},
} as const;

export const ORDER_804N_ORTHO_CATALOG = {
	crownRestoration: {
		code: "A16.07.004",
		title: "Восстановление зуба коронкой постоянной",
		category: "Ортопедическая стоматология",
		price: 18000,
	},
	crownPreparation: {
		code: "A16.07.004.001",
		title: "Препарирование зуба под искусственную коронку",
		category: "Ортопедическая стоматология",
		price: 3500,
	},
	provisionalCrown: {
		code: "A16.07.004.002",
		title: "Изготовление и фиксация временной провизорной коронки",
		category: "Ортопедическая стоматология",
		price: 2500,
	},
	jawImpression: {
		code: "A02.07.010.001",
		title: "Снятие оттиска с одной челюсти",
		category: "Ортопедическая стоматология",
		price: 1500,
	},
	ceramicZirconiaCrown: {
		code: "A16.07.004",
		title: "Восстановление зуба коронкой постоянной безметалловой (диоксид циркония / дисиликат лития)",
		category: "Ортопедическая стоматология",
		price: 24000,
	},
} as const;

export const ORDER_804N_ANESTHESIA_CATALOG = {
	infiltration: {
		code: "B01.003.004.005",
		title: "Инфильтрационная анестезия",
		category: "Анестезиология",
		price: 800,
	},
	conduction: {
		code: "B01.003.004.002",
		title: "Проводниковая анестезия",
		category: "Анестезиология",
		price: 950,
	},
	application: {
		code: "B01.003.004.004",
		title: "Аппликационная анестезия",
		category: "Анестезиология",
		price: 400,
	},
} as const;

export const ORDER_804N_DIAGNOSTICS_CATALOG = {
	rvgIntraoral: {
		code: "A06.07.003",
		title: "Прицельная внутриротовая контактная рентгенография",
		category: "Рентгенология",
		price: 750,
	},
	optgPanoramic: {
		code: "A06.07.004",
		title: "Ортопантомография (панорамная томография ОПТГ)",
		category: "Рентгенология",
		price: 1800,
	},
	cbct3d: {
		code: "A06.07.013",
		title: "Конусно-лучевая компьютерная томография (КЛКТ челюстно-лицевой области)",
		category: "Рентгенология",
		price: 3500,
	},
} as const;

/**
 * Returns the pair of Order 804n procedures (instrumentation + obturation) for a given canal count.
 */
export function getEndodonticOrder804nPair(canalCount: AnatomicalCanalCount): EndodonticOrder804nPair {
	const count = clampCanalCount(canalCount);
	const instrumentation = ORDER_804N_INSTRUMENTATION[count];
	const obturation = ORDER_804N_OBTURATIONS[count];
	const combinedPrice = (instrumentation.price + obturation.price) * count;
	const combinedPriceKopecks = multiplyKopecks(
		kopecksAdd(instrumentation.priceKopecks, obturation.priceKopecks),
		count,
	);
	return {
		canalCount: count,
		instrumentation,
		obturation,
		combinedPrice,
		combinedPriceKopecks,
	};
}

/**
 * Clean clinical aliases (Mandate 8x)
 */
export const CLINICAL_ENDO_INSTRUMENTATION = ORDER_804N_INSTRUMENTATION;
export const CLINICAL_ENDO_OBTURATIONS = ORDER_804N_OBTURATIONS;
export const CLINICAL_ENDO_PACKAGES = ORDER_804N_ENDODONTIC_PACKAGES;

/**
 * Returns the accurate Order 804n package procedure for a specific tooth number,
 * with support for explicit canal count overrides (e.g. from endo canal log).
 */
export function getOrder804nEndoProcedureForTooth(
	fdiNumber: number,
	explicitCanalCount?: number,
): Order804nEndoItem {
	const count = clampCanalCount(
		explicitCanalCount !== undefined && explicitCanalCount >= 1 && explicitCanalCount <= 4
			? explicitCanalCount
			: getAnatomicalRootCanalCount(fdiNumber),
	);

	return ORDER_804N_ENDODONTIC_PACKAGES[count];
}

/**
 * Сопоставляет количество корневых каналов с номенклатурным кодом Минздрава 804н
 */
export function mapCanalsTo804nCode(
	canalCount: number,
	procedureType: "instrumentation" | "obturation" | "package" = "obturation",
): string {
	const clamped = clampCanalCount(canalCount);
	switch (procedureType) {
		case "instrumentation":
			return ORDER_804N_INSTRUMENTATION[clamped].code;
		case "package":
			return ORDER_804N_ENDODONTIC_PACKAGES[clamped].code;
		case "obturation":
		default:
			return ORDER_804N_OBTURATIONS[clamped].code;
	}
}

/**
 * Реэкспорт SSOT регулярного выражения Номенклатуры Минздрава РФ (Приказ № 804н)
 * из order804nCodeValidation.ts (без дублирования и с поддержкой кириллических А/В).
 */
export { ORDER_804N_CODE_REGEX, ORDER_804N_CODE_RE };

/**
 * Проверяет, является ли переданная строка валидным кодом Номенклатуры Минздрава РФ 804н.
 */
export function isValidOrder804nCode(code: string): boolean {
	if (!code || typeof code !== "string") return false;
	return isOrder804nCode(code);
}

/**
 * Автоматически определяет клиническую категорию услуги по префиксу кода 804н или названию.
 */
export function detectOrder804nCategory(code: string, title?: string): Order804nNomenclatureCategory {
	const trimmed = (code || "").trim().toUpperCase();
	const titleLower = (title || "").toLowerCase();

	if (
		trimmed.startsWith("PKG") ||
		trimmed.startsWith("CLINIC.") ||
		titleLower.includes("пакет") ||
		titleLower.includes("комплекс") ||
		titleLower.includes("сертификат") ||
		titleLower.includes("капа")
	) {
		return "package";
	}

	if (trimmed.startsWith("B01.065") || trimmed.startsWith("B01.066")) {
		return "consultation";
	}
	if (trimmed.startsWith("B01.003")) {
		return "anesthesia";
	}
	if (trimmed.startsWith("A06.07") || trimmed.startsWith("A02.07")) {
		return "radiology";
	}
	if (trimmed.startsWith("A16.07.051") || trimmed.startsWith("A11.07.012") || trimmed.startsWith("A16.07.050")) {
		return "hygiene";
	}
	if (
		trimmed.startsWith("A16.07.038") ||
		trimmed.startsWith("A16.07.039") ||
		trimmed.startsWith("A16.07.040") ||
		trimmed.startsWith("A16.07.019") ||
		trimmed.startsWith("A16.07.020") ||
		trimmed.startsWith("A11.07.010")
	) {
		return "periodontics";
	}
	if (trimmed.startsWith("A16.07.047") || trimmed.startsWith("A16.07.048") || trimmed.startsWith("A16.07.046")) {
		return "orthodontics";
	}
	if (
		trimmed.startsWith("A16.07.006") ||
		trimmed.startsWith("A16.07.035") ||
		trimmed.startsWith("A16.07.036") ||
		trimmed.startsWith("A16.07.037") ||
		trimmed.startsWith("A16.07.049") ||
		trimmed.startsWith("A16.07.053")
	) {
		return "orthopedics";
	}
	if (
		trimmed.startsWith("A16.07.001") ||
		trimmed.startsWith("A16.07.024") ||
		trimmed.startsWith("A16.07.054") ||
		trimmed.startsWith("A16.07.055") ||
		trimmed.startsWith("A16.07.007") ||
		trimmed.startsWith("A16.07.041") ||
		trimmed.startsWith("A16.07.017") ||
		trimmed.startsWith("A16.07.016") ||
		trimmed.startsWith("A16.07.011") ||
		trimmed.startsWith("A16.07.012")
	) {
		return "surgery";
	}
	if (
		trimmed.startsWith("A16.07.002") ||
		trimmed.startsWith("A16.07.008") ||
		trimmed.startsWith("A16.07.030") ||
		trimmed.startsWith("A16.07.082") ||
		trimmed.startsWith("A16.07.091") ||
		trimmed.startsWith("A16.07.003") ||
		trimmed.startsWith("A16.07.031")
	) {
		return "therapy";
	}
	return "other";
}
