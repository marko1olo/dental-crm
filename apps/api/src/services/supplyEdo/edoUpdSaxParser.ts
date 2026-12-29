import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { formatDateKeyInTimeZone } from "@dental/shared";
import sax from "sax";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { DEFAULT_CLINIC_TIME_ZONE } from "../reports/managerReports/timezone.js";
import { SupplyEdoDomainError } from "./supplyEdoErrors.js";

const logger = createApiLogger("edoUpdSaxParser");

const MAX_XML_BYTES = 12 * 1024 * 1024;
const MAX_XML_DEPTH = 64;
const STREAM_CHUNK_BYTES = 64 * 1024;
const XXE_CHUNK_OVERLAP_CHARS = 32;
const FORBIDDEN_XXE_PATTERN = /<!(?:DOCTYPE|ENTITY)\b|\b(?:SYSTEM|PUBLIC)\s+["']/i;

export interface RawSaxUpdLine {
	lineNumber: number;
	supplierSku: string;
	supplierItemName: string;
	unitCode: string | null;
	unitName: string | null;
	docQuantity: number;
	unitPriceExclVatKopecks: number;
	vatRatePercent: number;
	vatAmountKopecks: number;
	lineTotalWithVatKopecks: number;
	batchNumber: string | null;
	expiryDate: string | null;
	gtin: string | null;
	kizCodes: string[];
}

export interface RawSaxUpdDocument {
	formatVersion: string;
	fileId: string | null;
	updNumber: string;
	updDate: string;
	edoXmlSha256: string;
	supplierName: string;
	supplierInn: string | null;
	supplierKpp: string | null;
	totalWithVatKopecks: number;
	totalVatKopecks: number;
	lines: RawSaxUpdLine[];
}

interface SaxAttributeValue {
	value: string;
}

type SaxAttributeMap = Record<string, string | SaxAttributeValue | undefined>;

function getAttr(attrs: SaxAttributeMap, ...keys: string[]): string | undefined {
	for (const key of keys) {
		const raw = attrs[key];
		const str = typeof raw === "string" ? raw : raw?.value;
		if (typeof str === "string" && str.trim().length > 0) {
			return str.trim();
		}
	}
	return undefined;
}

export function parseDecimalStringToKopecks(raw: string | undefined): number {
	if (!raw) return 0;
	const cleaned = raw.trim().replace(/\s+/g, "").replace(",", ".");
	if (!cleaned) return 0;
	const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(cleaned);
	if (!match) return 0;
	const sign = match[1] === "-" ? -1 : 1;
	const whole = Number.parseInt(match[2] ?? "0", 10);
	const fracRaw = match[3] ?? "";
	const fracPadded = `${fracRaw}000`.slice(0, 3);
	let kop = Number.parseInt(fracPadded.slice(0, 2), 10);
	const thirdDigit = Number.parseInt(fracPadded.slice(2, 3), 10);
	if (thirdDigit >= 5) {
		kop += 1;
	}
	return sign * (whole * 100 + kop);
}

function parsePositiveNumber(raw: string | undefined, fallback: number): number {
	if (!raw) return fallback;
	const cleaned = raw.trim().replace(/\s+/g, "").replace(",", ".");
	const num = Number.parseFloat(cleaned);
	if (!Number.isFinite(num) || num <= 0) return fallback;
	return num;
}

function parseVatRatePercent(raw: string | undefined): number {
	if (!raw) return 0;
	const lower = raw.trim().toLowerCase();
	if (lower.includes("без") || lower === "0" || lower === "0%") return 0;
	const match = /(\d+(?:[.,]\d+)?)/.exec(lower);
	if (!match?.[1]) return 0;
	const num = Number.parseFloat(match[1].replace(",", "."));
	return Number.isFinite(num) && num >= 0 ? num : 0;
}

function normalizeRussianDateToIso(
	raw: string | undefined,
	timeZone: string = DEFAULT_CLINIC_TIME_ZONE,
): string {
	if (!raw) return formatDateKeyInTimeZone(new Date(), timeZone);
	const trimmed = raw.trim();
	const dotMatch = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(trimmed);
	if (dotMatch) {
		return `${dotMatch[3]}-${dotMatch[2]}-${dotMatch[1]}`;
	}
	const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
	if (isoMatch) {
		return trimmed;
	}
	return formatDateKeyInTimeZone(new Date(), timeZone);
}

function detectXmlEncodingFromPrefix(prefixBytes: Buffer): "utf-8" | "windows-1251" {
	const ascii = prefixBytes.subarray(0, 512).toString("latin1").toLowerCase();
	if (ascii.includes("windows-1251") || ascii.includes("cp1251")) {
		return "windows-1251";
	}
	return "utf-8";
}

function extractGtinFromKiz(kiz: string): string | null {
	const clean = kiz.trim();
	const ai01Match = /^01(\d{14})/.exec(clean);
	if (ai01Match?.[1]) return ai01Match[1];
	const parenMatch = /^\(01\)(\d{14})/.exec(clean);
	if (parenMatch?.[1]) return parenMatch[1];
	return null;
}

export function stringToChunkedStream(xmlText: string): Readable {
	let offset = 0;
	const utf8Bytes = Buffer.from(xmlText, "utf8");
	return new Readable({
		read() {
			if (offset >= utf8Bytes.length) {
				this.push(null);
				return;
			}
			const nextEnd = Math.min(offset + STREAM_CHUNK_BYTES, utf8Bytes.length);
			const slice = utf8Bytes.subarray(offset, nextEnd);
			offset = nextEnd;
			this.push(slice);
		},
	});
}

export async function parseEdoUpdXmlStream(
	source: AsyncIterable<Buffer | string> | string,
): Promise<RawSaxUpdDocument> {
	const stream: AsyncIterable<Buffer | string> =
		typeof source === "string" ? stringToChunkedStream(source) : source;

	const sha256 = createHash("sha256");
	const saxParser = sax.parser(true, { trim: true, normalize: true });

	let totalBytes = 0;
	let encoding: "utf-8" | "windows-1251" | null = null;
	let textDecoder: TextDecoder | null = null;
	let currentDepth = 0;

	const stack: string[] = [];
	let formatVersion = "5.03";
	let fileId: string | null = null;
	let updNumber = "";
	let updDate = formatDateKeyInTimeZone(new Date(), DEFAULT_CLINIC_TIME_ZONE);
	let supplierName = "";
	let supplierInn: string | null = null;
	let supplierKpp: string | null = null;
	let totalWithVatKopecks = 0;
	let totalVatKopecks = 0;

	const lines: RawSaxUpdLine[] = [];
	let currentLine: RawSaxUpdLine | null = null;
	let currentTextBuffer = "";
	let lastInfoFieldId = "";

	saxParser.onerror = (err: Error) => {
		logger.warn(
			{ err: safeLogError(err) },
			"Failed to parse inbound supply EDO UPD XML",
		);
		throw new SupplyEdoDomainError(
			400,
			"InvalidUpdXml",
			"Не удалось прочитать XML-файл УПД — накладная не проведена, остатки склада не изменены. Проверьте кодировку (UTF-8 или Windows-1251) и выгрузите файл из ЭДО повторно.",
		);
	};
	saxParser.ondoctype = () => {
		throw new SupplyEdoDomainError(
			400,
			"ForbiddenXmlEntity",
			"Обнаружены запрещённые XML-конструкции DOCTYPE или ENTITY.",
		);
	};
	saxParser.onsgmldeclaration = () => {
		throw new SupplyEdoDomainError(
			400,
			"ForbiddenXmlEntity",
			"Обнаружены запрещённые XML-конструкции DOCTYPE или ENTITY.",
		);
	};

	saxParser.onopentag = (node) => {
		currentDepth += 1;
		if (currentDepth > MAX_XML_DEPTH) {
			throw new SupplyEdoDomainError(
				400,
				"InvalidUpdXmlDepth",
				"Превышена допустимая глубина вложенности XML.",
			);
		}
		const name = node.name;
		stack.push(name);
		currentTextBuffer = "";
		const attrs: SaxAttributeMap = node.attributes;

		if (name === "Файл") {
			formatVersion = getAttr(attrs, "ВерсФорм") ?? formatVersion;
			fileId = getAttr(attrs, "ИдФайл") ?? fileId;
		} else if (name === "Документ") {
			const docNum = getAttr(attrs, "НомерДок");
			const docDate = getAttr(attrs, "ДатаДок");
			if (docNum && !updNumber) updNumber = docNum;
			if (docDate) updDate = normalizeRussianDateToIso(docDate);
		} else if (name === "СвСчФ" || name === "СвСчФакт") {
			updNumber = getAttr(attrs, "НомерСчФ", "НомерДок") ?? updNumber;
			const rawDate = getAttr(attrs, "ДатаСчФ", "ДатаДок");
			if (rawDate) updDate = normalizeRussianDateToIso(rawDate);
		} else if (stack.includes("СвПрод")) {
			if (name === "СвЮЛ") {
				supplierName = getAttr(attrs, "НаимОрг") ?? supplierName;
				supplierInn = getAttr(attrs, "ИННЮЛ") ?? supplierInn;
				supplierKpp = getAttr(attrs, "КПП") ?? supplierKpp;
			} else if (name === "СвИП") {
				const f = getAttr(attrs, "Фамилия") ?? "";
				const i = getAttr(attrs, "Имя") ?? "";
				const o = getAttr(attrs, "Отчество") ?? "";
				const fio = [f, i, o].filter(Boolean).join(" ").trim();
				if (fio) supplierName = `ИП ${fio}`;
				supplierInn = getAttr(attrs, "ИННФЛ") ?? supplierInn;
			}
		} else if (name === "ВсегоОпл") {
			const totalStr = getAttr(attrs, "СтТовУчНалВсего");
			if (totalStr) {
				totalWithVatKopecks = parseDecimalStringToKopecks(totalStr);
			}
			const vatStr = getAttr(attrs, "СумНалВсего");
			if (vatStr) {
				totalVatKopecks = parseDecimalStringToKopecks(vatStr);
			}
		} else if (name === "СведТов") {
			const lineNumRaw = getAttr(attrs, "НомСтр");
			const lineNumber = lineNumRaw
				? Number.parseInt(lineNumRaw, 10) || lines.length + 1
				: lines.length + 1;
			const itemName = getAttr(attrs, "НаимТов") ?? `Позиция #${lineNumber}`;
			const unitCode = getAttr(attrs, "ОКЕИ_Тов") ?? null;
			const unitName = getAttr(attrs, "НаимЕдИзм") ?? null;
			const docQuantity = parsePositiveNumber(getAttr(attrs, "КолТов"), 1);
			const unitPriceExclVatKopecks = parseDecimalStringToKopecks(
				getAttr(attrs, "ЦенаТов"),
			);
			const vatRatePercent = parseVatRatePercent(getAttr(attrs, "НалСт"));
			const totalStr = getAttr(attrs, "СтТовУчНал", "СтТовБезНДС");
			const lineTotalWithVatKopecks = totalStr
				? parseDecimalStringToKopecks(totalStr)
				: Math.round(unitPriceExclVatKopecks * docQuantity);
			const directSku = getAttr(attrs, "АртикулТов", "КодТов");
			const directGtin = getAttr(attrs, "GTIN") ?? null;
			currentLine = {
				lineNumber,
				supplierSku: directSku ?? `LINE-${lineNumber}`,
				supplierItemName: itemName,
				unitCode,
				unitName,
				docQuantity,
				unitPriceExclVatKopecks,
				vatRatePercent,
				vatAmountKopecks: 0,
				lineTotalWithVatKopecks,
				batchNumber: getAttr(attrs, "НомерПарт", "Серия") ?? null,
				expiryDate: getAttr(attrs, "СрокГодн")
					? normalizeRussianDateToIso(getAttr(attrs, "СрокГодн"))
					: null,
				gtin: directGtin,
				kizCodes: [],
			};
		} else if (currentLine && name === "ДопСведТов") {
			const extraSku = getAttr(attrs, "АртикулТов", "КодТов");
			if (extraSku) {
				currentLine.supplierSku = extraSku;
			}
			const extraUnit = getAttr(attrs, "НаимЕдИзм");
			if (extraUnit && !currentLine.unitName) {
				currentLine.unitName = extraUnit;
			}
			const extraGtin = getAttr(attrs, "GTIN");
			if (extraGtin && !currentLine.gtin) {
				currentLine.gtin = extraGtin;
			}
			const batchAttr = getAttr(attrs, "НомерПарт", "Серия", "Партия");
			if (batchAttr && !currentLine.batchNumber) {
				currentLine.batchNumber = batchAttr;
			}
			const expAttr = getAttr(attrs, "СрокГодн", "ДатаГодн");
			if (expAttr && !currentLine.expiryDate) {
				currentLine.expiryDate = normalizeRussianDateToIso(expAttr);
			}
		} else if (currentLine && name === "НомСредИдентТов") {
			const kizAttr = getAttr(attrs, "КИЗ", "НомУпак", "ИдентТрансУпак");
			if (kizAttr) {
				currentLine.kizCodes.push(kizAttr);
				const gtin = extractGtinFromKiz(kizAttr);
				if (gtin && !currentLine.gtin) {
					currentLine.gtin = gtin;
				}
			}
		} else if (currentLine && name === "ИнфПолФХЖ2") {
			const ident = (getAttr(attrs, "Идентиф") ?? "").toLowerCase();
			const val = getAttr(attrs, "Значен");
			if (val) {
				if (ident.includes("серия") || ident.includes("партия") || ident === "lot") {
					currentLine.batchNumber = val;
				} else if (ident.includes("срок") || ident.includes("годен")) {
					currentLine.expiryDate = normalizeRussianDateToIso(val);
				} else if (ident === "gtin" && !currentLine.gtin) {
					currentLine.gtin = val;
				}
			}
			lastInfoFieldId = ident;
		}
	};

	saxParser.ontext = (text: string) => {
		if (!text) return;
		currentTextBuffer += text;
	};

	saxParser.onclosetag = (name: string) => {
		currentDepth = Math.max(0, currentDepth - 1);
		const trimmed = currentTextBuffer.trim();

		if (name === "СумНал" && trimmed && stack.includes("ВсегоОпл")) {
			totalVatKopecks = parseDecimalStringToKopecks(trimmed);
		} else if (currentLine) {
			if (name === "СумНал" && trimmed) {
				currentLine.vatAmountKopecks = parseDecimalStringToKopecks(trimmed);
			} else if (
				(name === "КИЗ" || name === "НомУпак" || name === "ИдентТрансУпак") &&
				trimmed
			) {
				currentLine.kizCodes.push(trimmed);
				const gtin = extractGtinFromKiz(trimmed);
				if (gtin && !currentLine.gtin) {
					currentLine.gtin = gtin;
				}
			} else if (name === "ИнфПолФХЖ2" && trimmed && lastInfoFieldId) {
				if (lastInfoFieldId.includes("серия") || lastInfoFieldId.includes("партия")) {
					currentLine.batchNumber = trimmed;
				} else if (lastInfoFieldId.includes("срок") || lastInfoFieldId.includes("годен")) {
					currentLine.expiryDate = normalizeRussianDateToIso(trimmed);
				}
				lastInfoFieldId = "";
			} else if (name === "СведТов") {
				if (
					currentLine.supplierSku.startsWith("LINE-") &&
					currentLine.gtin
				) {
					currentLine.supplierSku = currentLine.gtin;
				}
				lines.push(currentLine);
				currentLine = null;
			}
		}

		currentTextBuffer = "";
		stack.pop();
	};

	let xxeScanTail = "";
	for await (const rawChunk of stream) {
		const buf =
			typeof rawChunk === "string"
				? Buffer.from(rawChunk, "utf8")
				: rawChunk;
		totalBytes += buf.length;
		if (totalBytes > MAX_XML_BYTES) {
			throw new SupplyEdoDomainError(
				413,
				"UpdXmlTooLarge",
				"Размер XML-файла УПД превышает допустимый лимит 12 МБ.",
			);
		}
		sha256.update(buf);

		if (encoding === null) {
			encoding = detectXmlEncodingFromPrefix(buf);
			textDecoder = new TextDecoder(encoding);
		}
		const decoded = textDecoder
			? textDecoder.decode(buf, { stream: true })
			: buf.toString("utf8");

		const combinedForXxe = xxeScanTail + decoded;
		if (FORBIDDEN_XXE_PATTERN.test(combinedForXxe)) {
			throw new SupplyEdoDomainError(
				400,
				"ForbiddenXmlEntity",
				"Обнаружены запрещённые XML-конструкции DOCTYPE или ENTITY.",
			);
		}
		xxeScanTail = combinedForXxe.slice(-XXE_CHUNK_OVERLAP_CHARS);
		if (decoded.length > 0) {
			saxParser.write(decoded);
		}
	}

	if (textDecoder) {
		const tail = textDecoder.decode();
		if (tail.length > 0) {
			saxParser.write(tail);
		}
	}
	saxParser.close();

	if (lines.length === 0) {
		throw new SupplyEdoDomainError(
			422,
			"EmptyUpdLines",
			"В документе УПД не найдено ни одной товарной позиции (СведТов).",
		);
	}

	if (totalWithVatKopecks === 0) {
		totalWithVatKopecks = lines.reduce(
			(sum, line) => sum + line.lineTotalWithVatKopecks,
			0,
		);
	}
	if (totalVatKopecks === 0) {
		totalVatKopecks = lines.reduce(
			(sum, line) => sum + line.vatAmountKopecks,
			0,
		);
	}

	return {
		formatVersion,
		fileId,
		updNumber: updNumber || "Б/Н",
		updDate,
		edoXmlSha256: sha256.digest("hex"),
		supplierName: supplierName || "Поставщик (из УПД)",
		supplierInn,
		supplierKpp,
		totalWithVatKopecks,
		totalVatKopecks,
		lines,
	};
}
