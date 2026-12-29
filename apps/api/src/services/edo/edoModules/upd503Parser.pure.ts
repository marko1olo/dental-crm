import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { sumKopecksBigInt } from "../../../lib/moneyBigint.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	EdoDocumentError,
	type ParsedUpd503Document,
} from "./edoTypes.js";
import {
	assertSafeUpdXmlText,
	parseDecimalStrToKopecksBigInt,
} from "./upd503Xml.pure.js";

const MAX_XML_DEPTH = 64;
const logger = createApiLogger("upd503Parser");
const requireNode = createRequire(import.meta.url);

interface SaxAttrValue {
	readonly value: string;
}

type SaxAttrMap = Record<string, string | SaxAttrValue | undefined>;

interface SaxOpenTag {
	readonly name: string;
	readonly attributes: SaxAttrMap;
}

interface SaxParserInstance {
	onerror: ((err: Error) => void) | null;
	onopentag: ((node: SaxOpenTag) => void) | null;
	onclosetag: ((tagName: string) => void) | null;
	ontext: ((text: string) => void) | null;
	ondoctype: ((doctype: string) => void) | null;
	onsgmldeclaration: ((decl: string) => void) | null;
	write: (chunk: string) => SaxParserInstance;
	close: () => SaxParserInstance;
}

interface SaxModuleShape {
	parser: (
		strict?: boolean,
		opt?: { readonly trim?: boolean; readonly normalize?: boolean },
	) => SaxParserInstance;
}

function isSaxModuleShape(value: unknown): value is SaxModuleShape {
	return (
		typeof value === "object" &&
		value !== null &&
		"parser" in value &&
		typeof value.parser === "function"
	);
}

function createStrictSaxParser(): SaxParserInstance {
	const loaded: unknown = requireNode("sax");
	if (!isSaxModuleShape(loaded)) {
		throw new Error("SAX XML parser dependency ('sax') is unavailable");
	}
	return loaded.parser(true, { trim: true, normalize: true });
}

function getSaxAttr(attrs: SaxAttrMap, ...keys: string[]): string | undefined {
	for (const key of keys) {
		const raw = attrs[key];
		const str = typeof raw === "string" ? raw : raw?.value;
		if (typeof str === "string" && str.trim().length > 0) {
			return str.trim();
		}
	}
	return undefined;
}

/**
 * Strictly parses and validates an inbound UPD 5.03 XML document with full XXE rejection.
 */
export function validateAndParseInboundUpd503(xmlText: string): ParsedUpd503Document {
	assertSafeUpdXmlText(xmlText);

	const parser = createStrictSaxParser();
	const stack: string[] = [];
	let formatVersion = "";
	let fileId: string | null = null;
	let knd: string | null = null;
	let documentFunction: string | null = null;
	let documentNumber = "";
	let documentDateRu = "";
	let sellerName = "";
	let sellerInn: string | null = null;
	let buyerName = "";
	let buyerInn: string | null = null;
	let totalExclVatKopecks = 0n;
	let totalVatKopecks = 0n;
	let totalWithVatKopecks = 0n;

	interface MutableUpdLine {
		lineNumber: number;
		name: string;
		sku: string | null;
		unitCode: string | null;
		unitName: string | null;
		quantity: number;
		unitPriceExclVatKopecks: bigint;
		netExclVatKopecks: bigint;
		vatRateLabel: string;
		vatAmountKopecks: bigint;
		totalWithVatKopecks: bigint;
		kizCodes: string[];
	}

	const lines: MutableUpdLine[] = [];
	let currentLine: MutableUpdLine | null = null;
	let textBuf = "";

	parser.ondoctype = () => {
		throw new EdoDocumentError("XXE_FORBIDDEN", "Запрещён DOCTYPE в входящем УПД.", 400);
	};
	parser.onsgmldeclaration = () => {
		throw new EdoDocumentError("XXE_FORBIDDEN", "Запрещена SGML-декларация в входящем УПД.", 400);
	};
	parser.onerror = (err: Error) => {
		logger.warn(
			{ err: safeLogError(err) },
			"Failed to parse inbound UPD 5.03 XML",
		);
		throw new EdoDocumentError(
			"INVALID_UPD_XML",
			"Не удалось прочитать XML-файл УПД 5.03 — документ не загружен, данные склада не изменены. Проверьте кодировку (UTF-8 или Windows-1251) и выгрузите файл из ЭДО повторно.",
			400,
		);
	};

	parser.onopentag = (node: SaxOpenTag) => {
		if (stack.length + 1 > MAX_XML_DEPTH) {
			throw new EdoDocumentError(
				"XML_DEPTH_EXCEEDED",
				"Превышена максимальная глубина XML УПД.",
				400,
			);
		}
		stack.push(node.name);
		textBuf = "";
		const attrs = node.attributes;

		if (node.name === "Файл") {
			formatVersion = getSaxAttr(attrs, "ВерсФорм") ?? "";
			fileId = getSaxAttr(attrs, "ИдФайл") ?? null;
		} else if (node.name === "Документ") {
			knd = getSaxAttr(attrs, "КНД") ?? null;
			documentFunction = getSaxAttr(attrs, "Функция") ?? null;
			documentNumber = getSaxAttr(attrs, "НомерДок") ?? documentNumber;
			documentDateRu = getSaxAttr(attrs, "ДатаДок") ?? documentDateRu;
		} else if (node.name === "СвСчФакт" || node.name === "СвСчФ") {
			documentNumber = getSaxAttr(attrs, "НомерДок", "НомерСчФ") ?? documentNumber;
			documentDateRu = getSaxAttr(attrs, "ДатаДок", "ДатаСчФ") ?? documentDateRu;
		} else if (stack.includes("СвПрод")) {
			if (node.name === "СвЮЛ") {
				sellerName = getSaxAttr(attrs, "НаимОрг") ?? sellerName;
				sellerInn = getSaxAttr(attrs, "ИННЮЛ") ?? sellerInn;
			} else if (node.name === "СвИП") {
				sellerName =
					[getSaxAttr(attrs, "Фамилия"), getSaxAttr(attrs, "Имя")]
						.filter(Boolean)
						.join(" ") || sellerName;
				sellerInn = getSaxAttr(attrs, "ИННФЛ") ?? sellerInn;
			}
		} else if (stack.includes("СвПокуп")) {
			if (node.name === "СвЮЛ") {
				buyerName = getSaxAttr(attrs, "НаимОрг") ?? buyerName;
				buyerInn = getSaxAttr(attrs, "ИННЮЛ") ?? buyerInn;
			} else if (node.name === "СвИП" || node.name === "СвФЛ") {
				buyerName =
					[getSaxAttr(attrs, "Фамилия"), getSaxAttr(attrs, "Имя")]
						.filter(Boolean)
						.join(" ") || buyerName;
				buyerInn = getSaxAttr(attrs, "ИННФЛ") ?? buyerInn;
			}
		} else if (node.name === "ВсегоОпл") {
			const excl = getSaxAttr(attrs, "СтТовБезНДСВсего");
			const incl = getSaxAttr(attrs, "СтТовУчНалВсего");
			if (excl) totalExclVatKopecks = parseDecimalStrToKopecksBigInt(excl);
			if (incl) totalWithVatKopecks = parseDecimalStrToKopecksBigInt(incl);
		} else if (node.name === "СведТов") {
			const lineNoRaw = getSaxAttr(attrs, "НомСтр");
			const lineNumber = lineNoRaw
				? Number.parseInt(lineNoRaw, 10) || lines.length + 1
				: lines.length + 1;
			const qtyRaw = Number.parseFloat((getSaxAttr(attrs, "КолТов") ?? "1").replace(",", "."));
			const quantity = Number.isFinite(qtyRaw) && qtyRaw > 0 ? qtyRaw : 1;
			const unitPriceExclVatKopecks = parseDecimalStrToKopecksBigInt(
				getSaxAttr(attrs, "ЦенаТов"),
			);
			const netExclVatKopecks = parseDecimalStrToKopecksBigInt(
				getSaxAttr(attrs, "СтТовБезНДС"),
			);
			const totalLineKop = parseDecimalStrToKopecksBigInt(
				getSaxAttr(attrs, "СтТовУчНал", "СтТовБезНДС"),
			);
			currentLine = {
				lineNumber,
				name: getSaxAttr(attrs, "НаимТов") ?? `Позиция #${lineNumber}`,
				sku: getSaxAttr(attrs, "АртикулТов", "КодТов") ?? null,
				unitCode: getSaxAttr(attrs, "ОКЕИ_Тов") ?? null,
				unitName: getSaxAttr(attrs, "НаимЕдИзм") ?? null,
				quantity,
				unitPriceExclVatKopecks,
				netExclVatKopecks,
				vatRateLabel: getSaxAttr(attrs, "НалСт") ?? "без НДС",
				vatAmountKopecks: 0n,
				totalWithVatKopecks: totalLineKop,
				kizCodes: [],
			};
		} else if (currentLine && node.name === "ДопСведТов") {
			const sku = getSaxAttr(attrs, "АртикулТов", "КодТов");
			if (sku) currentLine.sku = sku;
			const extraUnitName = getSaxAttr(attrs, "НаимЕдИзм");
			if (extraUnitName) currentLine.unitName = extraUnitName;
		} else if (currentLine && node.name === "НомСредИдентТов") {
			const kiz = getSaxAttr(attrs, "КИЗ", "НомУпак");
			if (kiz) currentLine.kizCodes.push(kiz);
		}
	};

	parser.ontext = (text: string) => {
		textBuf += text;
	};

	parser.onclosetag = (tagName: string) => {
		const trimmed = textBuf.trim();
		if (tagName === "БезНДС") {
			if (stack.includes("ВсегоОпл")) {
				totalVatKopecks = 0n;
			} else if (currentLine) {
				currentLine.vatAmountKopecks = 0n;
			}
		} else if (tagName === "СумНал" && trimmed) {
			if (stack.includes("ВсегоОпл")) {
				if (!trimmed.toLowerCase().includes("без")) {
					totalVatKopecks = parseDecimalStrToKopecksBigInt(trimmed);
				}
			} else if (currentLine && !trimmed.toLowerCase().includes("без")) {
				currentLine.vatAmountKopecks = parseDecimalStrToKopecksBigInt(trimmed);
			}
		} else if (
			currentLine &&
			(tagName === "КИЗ" || tagName === "НомУпак") &&
			trimmed
		) {
			currentLine.kizCodes.push(trimmed);
		} else if (tagName === "СведТов" && currentLine) {
			lines.push(currentLine);
			currentLine = null;
		}
		textBuf = "";
		stack.pop();
	};

	parser.write(xmlText).close();

	if (formatVersion !== "5.03" && formatVersion !== "5.01") {
		const safeVersion = /^[0-9.]{1,12}$/.test(formatVersion)
			? formatVersion
			: "неизвестный формат";
		throw new EdoDocumentError(
			"UNSUPPORTED_UPD_FORMAT",
			`Ожидается УПД версии 5.03 (или 5.01), получено "${formatVersion ? safeVersion : "не указано"}".`,
			400,
		);
	}
	if (lines.length === 0) {
		throw new EdoDocumentError(
			"EMPTY_UPD_LINES",
			"В документе УПД не найдено товарных позиций (<СведТов>).",
			422,
		);
	}

	if (totalWithVatKopecks === 0n) {
		totalWithVatKopecks = sumKopecksBigInt(lines.map((l) => l.totalWithVatKopecks));
	}
	if (totalExclVatKopecks === 0n) {
		totalExclVatKopecks = sumKopecksBigInt(lines.map((l) => l.netExclVatKopecks));
	}

	return {
		formatVersion,
		fileId,
		knd,
		documentFunction,
		documentNumber: documentNumber || "Б/Н",
		documentDateRu,
		sellerName: sellerName || "Поставщик",
		sellerInn,
		buyerName: buyerName || "Покупатель",
		buyerInn,
		totalExclVatKopecks,
		totalVatKopecks,
		totalWithVatKopecks,
		xmlSha256: createHash("sha256").update(xmlText, "utf8").digest("hex"),
		lines,
	};
}
