/**
 * DENTE CRM — Patient Portal Dual Service Naming Engine
 * (DOMAIN: PATIENT PORTAL & CLINICAL TRANSPARENCY)
 *
 * Maps statutory Ministry of Health 804n nomenclature codes and dental jargon
 * into clear, honest Russian terms for patients (official 804n verified via zdravmedinform.ru).
 */

import { normalize804nCode } from "@dental/shared";

export interface DualServiceItem {
	readonly code804n: string;
	readonly humanTitleRu: string;
	readonly technicalTitleRu: string;
	readonly explanationRu?: string | undefined;
	readonly sensationRu?: string | undefined;
	readonly quantity: number;
	readonly priceRub: number;
	readonly totalRub: number;
	readonly toothFdi?: string | undefined;
	readonly isAllInclusive?: boolean | undefined;
}

export interface DualServiceFormatResult {
	readonly humanTitleRu: string;
	readonly statutoryCode804n: string;
	readonly explanationRu: string;
	readonly sensationRu: string;
	readonly defaultWarrantyRu: string;
}

function matches804nPrefix(normalizedCode: string, prefix: string): boolean {
	return normalizedCode === prefix || normalizedCode.startsWith(`${prefix}.`);
}

function isInlayKeyword(lower: string): boolean {
	return (
		lower.includes("вкладк") ||
		lower.includes("inlay") ||
		lower.includes("onlay") ||
		lower.includes("overlay") ||
		lower.includes("полукоронк")
	);
}

function buildFillingResult(code: string): DualServiceFormatResult {
	return {
		humanTitleRu: "Лечение кариеса и светоотверждаемая пломба",
		statutoryCode804n: code,
		explanationRu:
			"Бережное удаление кариеса, обработка полости и восстановление формы зуба светоотверждаемым композитом.",
		sensationRu:
			"Комфортно с обезболиванием: анестезия снимает боль, может ощущаться лёгкая вибрация без давления.",
		defaultWarrantyRu: "Гарантия 1–2 года",
	};
}

function buildEndoResult(code: string): DualServiceFormatResult {
	return {
		humanTitleRu: "Лечение корневых каналов под микроскопом",
		statutoryCode804n: code,
		explanationRu:
			"Очищение и герметичное пломбирование корневых каналов под дентальным микроскопом с рентген-контролем.",
		sensationRu:
			"С анестезией и изоляцией коффердамом: острой боли быть не должно, можно спокойно сглатывать и дышать.",
		defaultWarrantyRu: "Гарантийный контроль (1 год)",
	};
}

function buildCrownResult(code: string): DualServiceFormatResult {
	return {
		humanTitleRu: "Установка эстетической коронки (диоксид циркония / стеклокерамика)",
		statutoryCode804n: code,
		explanationRu:
			"Изготовление и постоянная фиксация монолитной коронки, которая повторяет цвет и форму естественного зуба.",
		sensationRu:
			"Во время примерки врач проверяет плотность прилегания коронки и удобство прикуса.",
		defaultWarrantyRu: "Гарантия 2–5 лет",
	};
}

function buildImplantProstheticsResult(code: string): DualServiceFormatResult {
	return {
		humanTitleRu: "Коронка с опорой на имплантат",
		statutoryCode804n: code,
		explanationRu:
			"Изготовление и фиксация коронки или протеза на установленный имплантат. Точные условия и срок службы указываются в договоре.",
		sensationRu:
			"Обычно проходит без острой боли: десна уже зажила, врач аккуратно фиксирует коронку и проверяет прикус.",
		defaultWarrantyRu: "Гарантия клиники по договору",
	};
}

function buildBridgeResult(code: string): DualServiceFormatResult {
	return {
		humanTitleRu: "Установка несъёмного мостовидного протеза",
		statutoryCode804n: code,
		explanationRu:
			"Восстановление одного или нескольких отсутствующих зубов мостовидной конструкцией с опорой на соседние зубы.",
		sensationRu:
			"Подготовка опорных зубов проходит с местной анестезией. На примерке врач проверяет посадку протеза и прикус.",
		defaultWarrantyRu: "Гарантия 2–5 лет",
	};
}

function buildCoreInlayResult(code: string): DualServiceFormatResult {
	return {
		humanTitleRu: "Культевая вкладка для восстановления зуба под коронку",
		statutoryCode804n: code,
		explanationRu:
			"Индивидуальная вкладка в корень зуба для укрепления сильно разрушенной коронки перед протезированием.",
		sensationRu:
			"Установка проходит с местной анестезией: острой боли быть не должно, врач проверяет посадку и прикус.",
		defaultWarrantyRu: "Гарантия 2 года",
	};
}

function buildInlayResult(code: string): DualServiceFormatResult {
	return {
		humanTitleRu: "Керамическая вкладка или накладка на зуб",
		statutoryCode804n: code,
		explanationRu:
			"Лабораторная керамическая вставка для восстановления разрушенной части зуба с сохранением здоровых стенок.",
		sensationRu:
			"Проводится с местной анестезией; после фиксации врач проверяет удобство смыкания зубов.",
		defaultWarrantyRu: "Гарантия 2 года",
	};
}

function buildVeneerResult(code: string): DualServiceFormatResult {
	return {
		humanTitleRu: "Керамический винир",
		statutoryCode804n: code,
		explanationRu:
			"Тонкая керамическая пластинка для коррекции формы, цвета и линии улыбки.",
		sensationRu:
			"Бережная обработка в пределах эмали с анестезией по необходимости; нерв зуба, как правило, сохраняется.",
		defaultWarrantyRu: "Гарантия 2–5 лет",
	};
}

function buildImplantSurgeryResult(code: string): DualServiceFormatResult {
	return {
		humanTitleRu: "Установка дентального имплантата",
		statutoryCode804n: code,
		explanationRu:
			"Установка титанового имплантата в костную ткань; условия гарантии производителя и клиники фиксируются в договоре.",
		sensationRu:
			"Комфортно с местной анестезией: острой боли быть не должно, могут ощущаться лёгкое давление и вибрация. Длительность зависит от клинической ситуации.",
		defaultWarrantyRu: "Гарантия производителя и клиники по договору",
	};
}

function buildHygieneResult(code: string): DualServiceFormatResult {
	return {
		humanTitleRu: "Комплексная гигиена (ультразвук, воздушно-абразивная чистка и реминерализация)",
		statutoryCode804n: code,
		explanationRu:
			"Удаление твёрдого зубного камня ультразвуком, снятие мягкого налёта воздушно-абразивной чисткой и укрепление эмали фторлаком.",
		sensationRu:
			"Обычно проходит без анестезии. Возможна кратковременная чувствительность к холодной воде; врач подберёт мягкий порошок.",
		defaultWarrantyRu: "Рекомендованный интервал 6 мес.",
	};
}

function buildExtractionResult(code: string): DualServiceFormatResult {
	return {
		humanTitleRu: "Атравматичное удаление зуба с сохранением костной ткани",
		statutoryCode804n: code,
		explanationRu:
			"Удаление зуба с бережным сохранением лунки и костных стенок для спокойного заживления.",
		sensationRu:
			"С местной анестезией: острой боли быть не должно, чувствуется только лёгкое давление и покачивание.",
		defaultWarrantyRu: "Плановый контрольный осмотр",
	};
}

/**
 * Maps statutory Ministry of Health 804n nomenclature codes (code-first with
 * dot-delimited prefix matching) and dental jargon into plain Russian terms.
 */
export function formatDualServiceName(code: string, rawTitle: string): DualServiceFormatResult {
	const rawCode = code.trim();
	const normalizedCode = normalize804nCode(rawCode);
	const lower = rawTitle.toLowerCase();

	// 1. Code-first statutory Order 804n mapping (cannot be overridden by misleading titles)
	if (matches804nPrefix(normalizedCode, "A16.07.002")) return buildFillingResult(rawCode);
	if (matches804nPrefix(normalizedCode, "A16.07.008") || matches804nPrefix(normalizedCode, "A16.07.030")) {
		return buildEndoResult(rawCode);
	}
	if (matches804nPrefix(normalizedCode, "A16.07.004")) return buildCrownResult(rawCode);
	if (matches804nPrefix(normalizedCode, "A16.07.006")) return buildImplantProstheticsResult(rawCode);
	if (matches804nPrefix(normalizedCode, "A16.07.005")) return buildBridgeResult(rawCode);
	if (matches804nPrefix(normalizedCode, "A16.07.033")) return buildCoreInlayResult(rawCode);
	if (matches804nPrefix(normalizedCode, "A16.07.003")) {
		if (lower.includes("культев")) return buildCoreInlayResult(rawCode);
		return isInlayKeyword(lower) ? buildInlayResult(rawCode) : buildVeneerResult(rawCode);
	}
	if (matches804nPrefix(normalizedCode, "A16.07.054")) return buildImplantSurgeryResult(rawCode);
	if (matches804nPrefix(normalizedCode, "A16.07.051")) return buildHygieneResult(rawCode);
	if (matches804nPrefix(normalizedCode, "A16.07.001")) return buildExtractionResult(rawCode);

	// 2. Keyword fallback for empty or clinic-custom codes (most specific first)
	if (lower.includes("мостовидн") || lower.includes("понтик") || lower.includes("фасетк")) {
		return buildBridgeResult(rawCode);
	}
	if (
		(lower.includes("коронк") || lower.includes("протезировани")) &&
		lower.includes("имплант")
	) {
		return buildImplantProstheticsResult(rawCode);
	}
	if (lower.includes("имплант")) {
		return buildImplantSurgeryResult(rawCode);
	}
	if (lower.includes("культев")) {
		return buildCoreInlayResult(rawCode);
	}
	if (isInlayKeyword(lower)) {
		return buildInlayResult(rawCode);
	}
	if (lower.includes("винир") || lower.includes("люминир") || lower.includes("накладк")) {
		return buildVeneerResult(rawCode);
	}
	if (
		lower.includes("канал") ||
		lower.includes("пульпит") ||
		lower.includes("периодонтит") ||
		lower.includes("эндодонт")
	) {
		return buildEndoResult(rawCode);
	}
	if (
		lower.includes("коронк") ||
		lower.includes("циркони") ||
		lower.includes("e.max") ||
		lower.includes("металлокерам")
	) {
		return buildCrownResult(rawCode);
	}
	if (lower.includes("пломб") || lower.includes("кариес") || lower.includes("реставрац")) {
		return buildFillingResult(rawCode);
	}
	if (
		lower.includes("гигиен") ||
		lower.includes("воздушно-абразив") ||
		lower.includes("чистк") ||
		lower.includes("ультразвук")
	) {
		return buildHygieneResult(rawCode);
	}
	if (lower.includes("удален") || lower.includes("экстракц") || lower.includes("мудрост")) {
		return buildExtractionResult(rawCode);
	}

	return {
		humanTitleRu: rawTitle,
		statutoryCode804n: rawCode,
		explanationRu: "Медицинская услуга по действующим клиническим рекомендациям.",
		sensationRu: "Объём и вид обезболивания врач подбирает индивидуально перед началом процедуры.",
		defaultWarrantyRu: "Гарантия клиники по договору",
	};
}
