import { createRequire } from "node:module";
import {
	EnterpriseData1cError,
	type ParsedEnterpriseDataValidationResult,
} from "./enterpriseData1cTypes.js";

const FORBIDDEN_XXE_DECL_RE = /<!(?:DOCTYPE|ENTITY|ELEMENT|ATTLIST|NOTATION)\b/i;
const FORBIDDEN_XXE_EXTERNAL_RE = /<![^>]*\b(?:SYSTEM|PUBLIC)\b/i;
const MAX_XML_BYTES = 16 * 1024 * 1024;
const MAX_XML_DEPTH = 64;

const requireNode = createRequire(import.meta.url);

interface SaxOpenTag {
	readonly name: string;
	readonly attributes: Record<string, string>;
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

export function parseDecimalStrToKopecksBigInt(raw: string): bigint {
	const cleaned = raw.trim().replace(/\s+/g, "").replace(",", ".");
	const match = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
	if (!match) {
		throw new EnterpriseData1cError(
			"INVALID_XML_AMOUNT",
			`Некорректная денежная сумма в EnterpriseData XML: "${raw}"`,
			400,
		);
	}
	const sign = match[1] ? -1n : 1n;
	const whole = BigInt(match[2] ?? "0");
	const frac = BigInt((match[3] ?? "").padEnd(2, "0"));
	return sign * (whole * 100n + frac);
}

function localName(raw: string): string {
	const idx = raw.indexOf(":");
	return idx >= 0 ? raw.slice(idx + 1) : raw;
}

/**
 * XXE-safe strict SAX validator for 1C EnterpriseData 1.15+ XML packages.
 * Rejects any DOCTYPE, ENTITY, SYSTEM, PUBLIC declarations before parsing and verifies Debit === Credit balance.
 */
export function parseAndValidateEnterpriseDataXml(
	xmlText: string,
): ParsedEnterpriseDataValidationResult {
	const bytes = Buffer.byteLength(xmlText, "utf8");
	if (bytes === 0 || bytes > MAX_XML_BYTES) {
		throw new EnterpriseData1cError(
			"INVALID_XML_SIZE",
			"Недопустимый размер XML-пакета EnterpriseData.",
			400,
		);
	}
	if (
		FORBIDDEN_XXE_DECL_RE.test(xmlText) ||
		FORBIDDEN_XXE_EXTERNAL_RE.test(xmlText)
	) {
		throw new EnterpriseData1cError(
			"XXE_FORBIDDEN",
			"Запрещены XML-конструкции DOCTYPE / ENTITY / SYSTEM / PUBLIC.",
			400,
		);
	}

	const parser = createStrictSaxParser();
	const stack: string[] = [];
	let formatUri = "";
	let messageNo = 0;
	let documentsCount = 0;
	let postingsCount = 0;
	let debitTotalKopecks = 0n;
	let creditTotalKopecks = 0n;
	let currentText = "";
	let currentPostingDebit: bigint | null = null;
	let currentPostingCredit: bigint | null = null;
	let inPosting = false;

	parser.ondoctype = () => {
		throw new EnterpriseData1cError("XXE_FORBIDDEN", "Запрещён DOCTYPE в XML.", 400);
	};
	parser.onsgmldeclaration = () => {
		throw new EnterpriseData1cError("XXE_FORBIDDEN", "Запрещена SGML-декларация в XML.", 400);
	};
	parser.onerror = (err: Error) => {
		throw new EnterpriseData1cError(
			"INVALID_XML_SYNTAX",
			`Ошибка разбора XML EnterpriseData: ${err.message}`,
			400,
		);
	};
	parser.onopentag = (node: SaxOpenTag) => {
		const name = localName(node.name);
		stack.push(name);
		if (stack.length > MAX_XML_DEPTH) {
			throw new EnterpriseData1cError(
				"XML_DEPTH_EXCEEDED",
				"Превышена допустимая глубина XML.",
				400,
			);
		}
		currentText = "";
		if (name.startsWith("Документ.")) {
			documentsCount += 1;
		} else if (name === "Проводка") {
			inPosting = true;
			currentPostingDebit = null;
			currentPostingCredit = null;
		}
	};
	parser.ontext = (text: string) => {
		currentText += text;
	};
	parser.onclosetag = (rawName: string) => {
		const name = localName(rawName);
		const trimmed = currentText.trim();
		if (name === "Format" && trimmed) {
			formatUri = trimmed;
		} else if (name === "MessageNo" && trimmed) {
			const parsedNo = Number.parseInt(trimmed, 10);
			if (Number.isInteger(parsedNo)) {
				messageNo = parsedNo;
			}
		} else if (inPosting && name === "СуммаДт" && trimmed) {
			currentPostingDebit = parseDecimalStrToKopecksBigInt(trimmed);
		} else if (inPosting && name === "СуммаКт" && trimmed) {
			currentPostingCredit = parseDecimalStrToKopecksBigInt(trimmed);
		} else if (name === "Проводка") {
			if (currentPostingDebit !== null && currentPostingCredit !== null) {
				debitTotalKopecks += currentPostingDebit;
				creditTotalKopecks += currentPostingCredit;
				postingsCount += 1;
			}
			inPosting = false;
			currentPostingDebit = null;
			currentPostingCredit = null;
		}
		currentText = "";
		stack.pop();
	};

	parser.write(xmlText).close();

	if (!formatUri.includes("EnterpriseData/1.15")) {
		throw new EnterpriseData1cError(
			"UNSUPPORTED_ENTERPRISE_DATA_FORMAT",
			`Неподдерживаемый формат EnterpriseData: "${formatUri || "отсутствует"}"`,
			400,
		);
	}
	const balanceDeltaKopecks = debitTotalKopecks - creditTotalKopecks;
	if (balanceDeltaKopecks !== 0n) {
		throw new EnterpriseData1cError(
			"ACCOUNTING_IMBALANCE",
			`Нарушен баланс проводок в XML: Дт=${debitTotalKopecks.toString()} !== Кт=${creditTotalKopecks.toString()}`,
			422,
		);
	}

	return {
		valid: true,
		formatUri,
		messageNo,
		postingsCount,
		debitTotalKopecks,
		creditTotalKopecks,
		balanceDeltaKopecks,
		documentsCount,
	};
}
