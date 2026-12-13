/**
 * edoDocumentsAdapter.ts — EDO Kontur.Diadoc & SBIS (Tenzor) Adapter + UPD 5.03 Generator & XXE-Safe Validator (W51 / H-25).
 *
 * Implements:
 * - Formalized UPD 5.03 XML generation (FNS Order No. ED-7-26/970@) with pure BigInt kopecks math
 * - Strict XXE-hardened SAX parser/validator rejecting <!DOCTYPE>, <!ENTITY>, SYSTEM, PUBLIC before & during parse
 * - Kontur.Diadoc REST v3/v4 adapter (`PostMessage`, `GetDocuments`, `GetBox`)
 * - SBIS JSON-RPC 2.0 adapter (`СБИС.ЗаписатьДокумент`, `СБИС.СписокДокументов`, `healthProbe`)
 * - SSRF guard + OutboundCircuitBreaker + AbortSignal (zero open PG TX on HTTP)
 */

import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { formatDateKeyInTimeZone, resolveValidIanaTimeZone } from "@dental/shared";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { validateExternalHttpUrl } from "../../ai/c1c4/ssrfEgressGuard.js";
import type { TenantDb } from "../../db/client.js";
import { clinics } from "../../db/schema/auth.js";
import { clinicSettingsV2 } from "../../db/schema/settingsV2.js";
import {
	formatKopecksDecimalString,
	sumKopecksBigInt,
} from "../../lib/moneyBigint.js";
import {
	type OutboundCircuitBreakerOptions,
	outboundCircuitBreakerRegistry,
} from "../../lib/outboundCircuitBreaker.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { resolveOperationalVaultSecret } from "../settings/clinicSecretVaultService.js";

const logger = createApiLogger("edoDocumentsAdapter");

export const EDO_PROVIDER_CODES = ["diadoc", "sbis"] as const;
export const edoProviderCodeSchema = z.enum(EDO_PROVIDER_CODES);
export type EdoProviderCode = z.infer<typeof edoProviderCodeSchema>;

export const DIADOC_DEFAULT_BASE_URL = "https://diadoc-api.kontur.ru";
export const SBIS_DEFAULT_BASE_URL = "https://online.sbis.ru/service/?srv=1";

const DEFAULT_EDO_TIMEOUT_MS = 10_000;
const MAX_XML_BYTES = 12 * 1024 * 1024;
const MAX_XML_DEPTH = 64;
const FORBIDDEN_XML_CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;
const FORBIDDEN_XXE_DECL_RE = /<!(?:DOCTYPE|ENTITY|ELEMENT|ATTLIST|NOTATION)\b/i;
const FORBIDDEN_XXE_EXT_REF_RE = /<![^>]*\b(?:SYSTEM|PUBLIC)\b/i;
const FORBIDDEN_XXE_STYLESHEET_RE = /<\?xml-stylesheet\b/i;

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

export class EdoDocumentError extends Error {
	readonly code: string;
	readonly statusCode: number;

	constructor(code: string, message: string, statusCode = 400) {
		super(message);
		this.name = "EdoDocumentError";
		this.code = code;
		this.statusCode = statusCode;
	}
}

export interface Upd503Party {
	readonly kind: "legal" | "ip" | "individual";
	readonly name: string;
	readonly inn?: string | undefined;
	readonly kpp?: string | undefined;
	readonly regionCode?: string | undefined;
	readonly address?: string | undefined;
}

export interface Upd503LineInput {
	readonly lineNumber?: number | undefined;
	readonly name: string;
	readonly sku?: string | undefined;
	readonly unitCode?: string | undefined;
	readonly unitName?: string | undefined;
	readonly quantity: number;
	readonly unitPriceExclVatKopecks: bigint;
	readonly netExclVatKopecks: bigint;
	readonly vatRateLabel: "без НДС" | "0%" | "5%" | "7%" | "10%" | "20%" | "22%";
	readonly vatAmountKopecks: bigint;
	readonly totalWithVatKopecks: bigint;
	readonly kizCodes?: readonly string[] | undefined;
	readonly batchNumber?: string | undefined;
	readonly expiryDateIso?: string | undefined;
}

export interface GenerateUpd503Input {
	readonly fileId?: string | undefined;
	readonly documentFunction: "СЧФДОП" | "ДОП" | "СЧФ";
	readonly documentNumber: string;
	readonly documentDateIso: string;
	readonly clinicTimeZone?: string | undefined;
	readonly seller: Upd503Party;
	readonly buyer: Upd503Party;
	readonly signatoryName: string;
	readonly signatoryPosition?: string | undefined;
	readonly currencyCode?: string | undefined;
	readonly basisDocumentName?: string | undefined;
	readonly basisDocumentNumber?: string | undefined;
	readonly basisDocumentDateIso?: string | undefined;
	readonly lines: readonly Upd503LineInput[];
}

export interface GeneratedUpd503Result {
	readonly formatVersion: "5.03";
	readonly fileId: string;
	readonly xml: string;
	readonly sha256: string;
	readonly totalExclVatKopecks: bigint;
	readonly totalVatKopecks: bigint;
	readonly totalWithVatKopecks: bigint;
}

export interface ParsedUpd503Line {
	readonly lineNumber: number;
	readonly name: string;
	readonly sku: string | null;
	readonly unitCode: string | null;
	readonly unitName: string | null;
	readonly quantity: number;
	readonly unitPriceExclVatKopecks: bigint;
	readonly netExclVatKopecks: bigint;
	readonly vatRateLabel: string;
	readonly vatAmountKopecks: bigint;
	readonly totalWithVatKopecks: bigint;
	readonly kizCodes: readonly string[];
}

export interface ParsedUpd503Document {
	readonly formatVersion: string;
	readonly fileId: string | null;
	readonly knd: string | null;
	readonly documentFunction: string | null;
	readonly documentNumber: string;
	readonly documentDateRu: string;
	readonly sellerName: string;
	readonly sellerInn: string | null;
	readonly buyerName: string;
	readonly buyerInn: string | null;
	readonly totalExclVatKopecks: bigint;
	readonly totalVatKopecks: bigint;
	readonly totalWithVatKopecks: bigint;
	readonly xmlSha256: string;
	readonly lines: readonly ParsedUpd503Line[];
}

export interface EdoHttpTransportOptions {
	readonly fetchFn?: typeof fetch | undefined;
	readonly timeoutMs?: number | undefined;
	readonly allowTestLoopback?: boolean | undefined;
	readonly explicitAllowedHosts?: readonly string[] | undefined;
	readonly circuitBreakerOptions?: OutboundCircuitBreakerOptions | undefined;
}

export interface EdoSendUpdInput {
	readonly organizationId: string;
	readonly counterpartyBoxId: string;
	readonly updXml: string;
	readonly fileName?: string | undefined;
	readonly comment?: string | undefined;
	readonly idempotencyKey?: string | undefined;
}

export interface EdoSendUpdResult {
	readonly providerCode: EdoProviderCode;
	readonly messageId: string;
	readonly documentId: string;
	readonly sha256: string;
	readonly status: "sent" | "queued";
}

export interface EdoInboundDocumentItem {
	readonly providerCode: EdoProviderCode;
	readonly externalDocumentId: string;
	readonly title: string;
	readonly parsedUpd: ParsedUpd503Document;
}

export interface EdoHealthProbeResult {
	readonly providerCode: EdoProviderCode;
	readonly ok: boolean;
	readonly latencyMs: number;
	readonly humanMessageRu: string;
	readonly errorCode?: string | undefined;
}

export interface IEdoDocumentAdapter {
	readonly providerCode: EdoProviderCode;
	sendUpd503(input: EdoSendUpdInput): Promise<EdoSendUpdResult>;
	fetchInboundUpd503(params: {
		readonly organizationId: string;
		readonly limit?: number | undefined;
	}): Promise<readonly EdoInboundDocumentItem[]>;
	healthProbe(organizationId: string): Promise<EdoHealthProbeResult>;
}

function escapeXml(raw: string): string {
	const cleaned = raw.replace(FORBIDDEN_XML_CONTROL_CHARS_RE, "");
	return cleaned
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

function isoDateToRuDot(isoDate: string): string {
	const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
	if (!match) return isoDate.trim();
	return `${match[3]}.${match[2]}.${match[1]}`;
}

function parseDecimalStrToKopecksBigInt(raw: string | undefined): bigint {
	if (!raw) return 0n;
	const cleaned = raw.trim().replace(/\s+/g, "").replace(",", ".");
	if (!cleaned) return 0n;
	const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(cleaned);
	if (!match) {
		throw new EdoDocumentError(
			"INVALID_UPD_AMOUNT",
			`Некорректное числовое значение суммы в УПД: "${raw}"`,
			400,
		);
	}
	const sign = match[1] ? -1n : 1n;
	const whole = BigInt(match[2] ?? "0");
	const fracPadded = `${match[3] ?? ""}000`.slice(0, 3);
	let kop = BigInt(fracPadded.slice(0, 2));
	const thirdDigit = Number.parseInt(fracPadded.slice(2, 3), 10);
	if (thirdDigit >= 5) {
		kop += 1n;
	}
	return sign * (whole * 100n + kop);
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
 * Rejects XXE / DTD / external entity / stylesheet constructs BEFORE XML parsing.
 */
export function assertSafeUpdXmlText(xmlText: string): void {
	const byteLen = Buffer.byteLength(xmlText, "utf8");
	if (byteLen === 0) {
		throw new EdoDocumentError("EMPTY_UPD_XML", "Передан пустой XML-документ УПД.", 400);
	}
	if (byteLen > MAX_XML_BYTES) {
		throw new EdoDocumentError(
			"UPD_XML_TOO_LARGE",
			"Размер XML УПД превышает лимит 12 МБ.",
			413,
		);
	}
	if (
		FORBIDDEN_XXE_DECL_RE.test(xmlText) ||
		FORBIDDEN_XXE_EXT_REF_RE.test(xmlText) ||
		FORBIDDEN_XXE_STYLESHEET_RE.test(xmlText)
	) {
		throw new EdoDocumentError(
			"XXE_FORBIDDEN",
			"Обнаружены запрещённые XML-конструкции DOCTYPE / ENTITY / SYSTEM / PUBLIC.",
			400,
		);
	}
}

function buildPartyXml(
	tagName: "СвПрод" | "СвПокуп",
	party: Upd503Party,
): string {
	const out: string[] = [];
	out.push(`      <${tagName}>`);
	out.push("        <ИдСв>");
	if (party.kind === "legal") {
		const innAttr = party.inn ? ` ИННЮЛ="${escapeXml(party.inn)}"` : "";
		const kppAttr = party.kpp ? ` КПП="${escapeXml(party.kpp)}"` : "";
		out.push(`          <СвЮЛ НаимОрг="${escapeXml(party.name)}"${innAttr}${kppAttr}/>`);
	} else {
		const parts = party.name.trim().split(/\s+/);
		const fam = parts[0] || party.name;
		const im = parts[1] || "-";
		const ot = parts.slice(2).join(" ");
		const innAttr = party.inn ? ` ИННФЛ="${escapeXml(party.inn)}"` : "";
		const tag = party.kind === "ip" ? "СвИП" : "СвФЛ";
		const otAttr = ot ? ` Отчество="${escapeXml(ot)}"` : "";
		out.push(
			`          <${tag}${innAttr} Фамилия="${escapeXml(fam)}" Имя="${escapeXml(im)}"${otAttr}/>`,
		);
	}
	out.push("        </ИдСв>");
	if (party.address) {
		out.push("        <Адрес>");
		out.push(
			`          <АдрРФ КодРегион="${escapeXml(party.regionCode || "77")}" НаимРегион="РФ" Индекс="101000" Город="${escapeXml(party.address)}"/>`,
		);
		out.push("        </Адрес>");
	}
	out.push(`      </${tagName}>`);
	return out.join("\n");
}

/**
 * Generates formalized FNS UPD 5.03 XML (Order No. ED-7-26/970@) with exact BigInt sums.
 */
export function generateUpd503Xml(input: GenerateUpd503Input): GeneratedUpd503Result {
	if (input.lines.length === 0) {
		throw new EdoDocumentError(
			"EMPTY_UPD_LINES",
			"УПД 5.03 должен содержать минимум одну позицию.",
			400,
		);
	}

	const tz = resolveValidIanaTimeZone(input.clinicTimeZone ?? "Europe/Moscow");
	const todayIso = formatDateKeyInTimeZone(new Date(), tz);
	const docDateRu = isoDateToRuDot(input.documentDateIso);
	const infoDateRu = isoDateToRuDot(todayIso);
	const dateCompact = input.documentDateIso.replace(/-/g, "");
	const fileId =
		input.fileId ||
		`ON_NSCHFDOPPR_${input.buyer.inn || "0000000000"}_${input.seller.inn || "0000000000"}_${dateCompact}_${input.documentNumber.replace(/[^A-Za-z0-9_-]/g, "")}`;

	const totalExclVatKopecks = sumKopecksBigInt(
		input.lines.map((l) => l.netExclVatKopecks),
	);
	const totalVatKopecks = sumKopecksBigInt(
		input.lines.map((l) => l.vatAmountKopecks),
	);
	const totalWithVatKopecks = sumKopecksBigInt(
		input.lines.map((l) => l.totalWithVatKopecks),
	);

	if (totalExclVatKopecks + totalVatKopecks !== totalWithVatKopecks) {
		throw new EdoDocumentError(
			"UPD_TOTAL_MISMATCH",
			`Сумма без НДС (${totalExclVatKopecks.toString()}) + НДС (${totalVatKopecks.toString()}) !== Всего (${totalWithVatKopecks.toString()})`,
			422,
		);
	}

	const xmlLines: string[] = [];
	xmlLines.push('<?xml version="1.0" encoding="UTF-8"?>');
	xmlLines.push(
		`<Файл ИдФайл="${escapeXml(fileId)}" ВерсФорм="5.03" ВерсПрог="DENTE-CRM-5.03">`,
	);
	xmlLines.push(
		`  <Документ КНД="1115131" Функция="${escapeXml(input.documentFunction)}" ПоФактХЖ="Документ об отгрузке товаров (выполнении работ), передаче имущественных прав (документ об оказании услуг)" НаимДокОпр="Универсальный передаточный документ" ДатаИнфПр="${escapeXml(infoDateRu)}" ВремИнфПр="12.00.00" НаимЭконСубСост="${escapeXml(input.seller.name)}">`,
	);
	xmlLines.push(
		`    <СвСчФакт НомерДок="${escapeXml(input.documentNumber)}" ДатаДок="${escapeXml(docDateRu)}">`,
	);
	xmlLines.push(buildPartyXml("СвПрод", input.seller));
	xmlLines.push(buildPartyXml("СвПокуп", input.buyer));
	xmlLines.push(
		`      <ДенИзм КодОКВ="${escapeXml(input.currencyCode || "643")}" НаимОКВ="Российский рубль"/>`,
	);
	xmlLines.push("    </СвСчФакт>");
	xmlLines.push("    <ТаблСчФакт>");

	input.lines.forEach((line, idx) => {
		const lineNo = line.lineNumber ?? idx + 1;
		const unitCode = line.unitCode || "796";
		const unitName = line.unitName || "шт";
		xmlLines.push(
			`      <СведТов НомСтр="${String(lineNo)}" НаимТов="${escapeXml(line.name)}" ОКЕИ_Тов="${escapeXml(unitCode)}" НаимЕдИзм="${escapeXml(unitName)}" КолТов="${String(line.quantity)}" ЦенаТов="${formatKopecksDecimalString(line.unitPriceExclVatKopecks)}" СтТовБезНДС="${formatKopecksDecimalString(line.netExclVatKopecks)}" НалСт="${escapeXml(line.vatRateLabel)}" СтТовУчНал="${formatKopecksDecimalString(line.totalWithVatKopecks)}">`,
		);
		if (line.sku || line.batchNumber || line.expiryDateIso) {
			const skuAttr = line.sku ? ` КодТов="${escapeXml(line.sku)}" АртикулТов="${escapeXml(line.sku)}"` : "";
			const batchAttr = line.batchNumber ? ` НомерПарт="${escapeXml(line.batchNumber)}"` : "";
			const expAttr = line.expiryDateIso ? ` СрокГодн="${escapeXml(isoDateToRuDot(line.expiryDateIso))}"` : "";
			xmlLines.push(`        <ДопСведТов${skuAttr}${batchAttr}${expAttr}/>`);
		}
		if (line.kizCodes && line.kizCodes.length > 0) {
			xmlLines.push("        <НомСредИдентТов>");
			for (const kiz of line.kizCodes) {
				xmlLines.push(`          <КИЗ>${escapeXml(kiz)}</КИЗ>`);
			}
			xmlLines.push("        </НомСредИдентТов>");
		}
		xmlLines.push("        <Акциз><БезАкциз>без акциза</БезАкциз></Акциз>");
		xmlLines.push(
			`        <СумНал><СумНал>${line.vatRateLabel === "без НДС" ? "без НДС" : formatKopecksDecimalString(line.vatAmountKopecks)}</СумНал></СумНал>`,
		);
		xmlLines.push("      </СведТов>");
	});

	xmlLines.push(
		`      <ВсегоОпл СтТовБезНДСВсего="${formatKopecksDecimalString(totalExclVatKopecks)}" СтТовУчНалВсего="${formatKopecksDecimalString(totalWithVatKopecks)}">`,
	);
	xmlLines.push(
		`        <СумНалВсего><СумНал>${formatKopecksDecimalString(totalVatKopecks)}</СумНал></СумНалВсего>`,
	);
	xmlLines.push("      </ВсегоОпл>");
	xmlLines.push("    </ТаблСчФакт>");
	xmlLines.push("    <СвПродПер>");
	xmlLines.push(
		`      <СвПер СодОпер="Передача результатов выполненных работ / услуг"${input.basisDocumentName ? ` ОснПер="${escapeXml(input.basisDocumentName)}"` : ""}>`,
	);
	if (input.basisDocumentNumber && input.basisDocumentDateIso) {
		xmlLines.push(
			`        <ОснПер НомОсн="${escapeXml(input.basisDocumentNumber)}" ДатаОсн="${escapeXml(isoDateToRuDot(input.basisDocumentDateIso))}"/>`,
		);
	}
	xmlLines.push("      </СвПер>");
	xmlLines.push("    </СвПродПер>");
	xmlLines.push("    <Подписант>");
	xmlLines.push(
		`      <ФИО Фамилия="${escapeXml(input.signatoryName.split(" ")[0] || input.signatoryName)}" Имя="${escapeXml(input.signatoryName.split(" ")[1] || "-")}"/>`,
	);
	xmlLines.push("    </Подписант>");
	xmlLines.push("  </Документ>");
	xmlLines.push("</Файл>");

	const xml = `${xmlLines.join("\n")}\n`;
	const sha256 = createHash("sha256").update(xml, "utf8").digest("hex");

	return {
		formatVersion: "5.03",
		fileId,
		xml,
		sha256,
		totalExclVatKopecks,
		totalVatKopecks,
		totalWithVatKopecks,
	};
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
		throw new EdoDocumentError(
			"INVALID_UPD_XML",
			`Ошибка разбора XML УПД 5.03: ${err.message}`,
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
		if (tagName === "СумНал" && trimmed) {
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
		throw new EdoDocumentError(
			"UNSUPPORTED_UPD_FORMAT",
			`Ожидается УПД версии 5.03 (или 5.01), получено "${formatVersion || "не указано"}".`,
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

function isPlainRecord(val: unknown): val is Record<string, unknown> {
	return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

function readStr(rec: Record<string, unknown>, key: string): string | undefined {
	const v = rec[key];
	return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
}

async function ssrfSafeEdoFetch(
	providerCode: EdoProviderCode,
	circuitKey: string,
	rawUrl: string,
	init: Omit<RequestInit, "signal" | "redirect">,
	transport: EdoHttpTransportOptions = {},
): Promise<{ ok: boolean; status: number; data: Record<string, unknown>; rawText: string }> {
	const urlCheck = await validateExternalHttpUrl(rawUrl, {
		allowPrivateLan: transport.allowTestLoopback === true,
		explicitAllowedHosts: transport.explicitAllowedHosts,
	});
	if (!urlCheck.valid || !urlCheck.normalizedUrl) {
		throw new EdoDocumentError(
			"EDO_SSRF_BLOCKED",
			urlCheck.error ?? "Адрес ЭДО-шлюза заблокирован политикой SSRF.",
			403,
		);
	}
	const fetchImpl = transport.fetchFn ?? globalThis.fetch;
	const timeoutMs = Math.max(500, transport.timeoutMs ?? DEFAULT_EDO_TIMEOUT_MS);

	const response = await outboundCircuitBreakerRegistry.execute<Response>(
		circuitKey,
		async (breakerSignal) => {
			const timeoutController = new AbortController();
			const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
			const combinedSignal =
				typeof AbortSignal.any === "function"
					? AbortSignal.any([breakerSignal, timeoutController.signal])
					: timeoutController.signal;
			try {
				return await fetchImpl(urlCheck.normalizedUrl ?? rawUrl, {
					...init,
					redirect: "error",
					signal: combinedSignal,
				});
			} finally {
				clearTimeout(timer);
			}
		},
		{
			requestTimeoutMs: timeoutMs,
			...transport.circuitBreakerOptions,
			classifyResultFailure: (res) =>
				res.status >= 500 || res.status === 429
					? {
							failed: true,
							reason: `EDO HTTP ${res.status}`,
							statusCode: res.status,
						}
					: null,
		},
	);

	const rawText = await response.text();
	let data: Record<string, unknown> = {};
	if (rawText.trim().startsWith("{")) {
		try {
			const parsed: unknown = JSON.parse(rawText);
			if (isPlainRecord(parsed)) {
				data = parsed;
			}
		} catch (err: unknown) {
			logger.warn(
				{ providerCode, status: response.status, err: safeLogError(err) },
				"Non-JSON response from EDO gateway",
			);
		}
	}

	return {
		ok: response.ok,
		status: response.status,
		data,
		rawText,
	};
}

export interface DiadocAdapterConfig {
	readonly apiClientId: string;
	readonly authToken: string;
	readonly boxId: string;
	readonly baseUrl?: string | undefined;
	readonly transport?: EdoHttpTransportOptions | undefined;
}

export class DiadocEdoAdapter implements IEdoDocumentAdapter {
	readonly providerCode = "diadoc" as const;
	private readonly baseUrl: string;
	private readonly authHeader: string;

	constructor(private readonly config: DiadocAdapterConfig) {
		if (!config.apiClientId.trim() || !config.authToken.trim() || !config.boxId.trim()) {
			throw new EdoDocumentError(
				"DIADOC_NOT_CONFIGURED",
				"Диадок требует apiClientId, authToken и boxId.",
				501,
			);
		}
		this.baseUrl = (config.baseUrl || DIADOC_DEFAULT_BASE_URL).replace(/\/+$/, "");
		this.authHeader = `DiadocAuth ddauth_api_client_id=${config.apiClientId.trim()},ddauth_token=${config.authToken.trim()}`;
	}

	async sendUpd503(input: EdoSendUpdInput): Promise<EdoSendUpdResult> {
		// Validate generated/incoming XML strictly before outbound dispatch
		validateAndParseInboundUpd503(input.updXml);
		const sha256 = createHash("sha256").update(input.updXml, "utf8").digest("hex");

		const body = {
			FromBoxId: this.config.boxId.trim(),
			ToBoxId: input.counterpartyBoxId,
			IsDraft: false,
			UniversalTransferDocument: [
				{
					SignedContent: {
						Content: Buffer.from(input.updXml, "utf8").toString("base64"),
					},
					FileName: input.fileName || `UPD_503_${sha256.slice(0, 10)}.xml`,
					Comment: input.comment ?? "УПД 5.03 из DENTE CRM",
				},
			],
		};

		const res = await ssrfSafeEdoFetch(
			this.providerCode,
			`edo:${input.organizationId}:diadoc`,
			`${this.baseUrl}/V3/PostMessage`,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Accept: "application/json",
					Authorization: this.authHeader,
					...(input.idempotencyKey ? { "X-Request-ID": input.idempotencyKey } : {}),
				},
				body: JSON.stringify(body),
			},
			this.config.transport,
		);

		if (!res.ok) {
			throw new EdoDocumentError(
				`DIADOC_HTTP_${res.status}`,
				`Ошибка отправки УПД в Диадок (HTTP ${res.status}).`,
				502,
			);
		}

		const entities = Array.isArray(res.data.Entities) ? res.data.Entities : [];
		const firstEntity = isPlainRecord(entities[0]) ? entities[0] : {};
		return {
			providerCode: this.providerCode,
			messageId: readStr(res.data, "MessageId") ?? sha256.slice(0, 16),
			documentId: readStr(firstEntity, "EntityId") ?? sha256.slice(0, 16),
			sha256,
			status: "sent",
		};
	}

	async fetchInboundUpd503(params: {
		readonly organizationId: string;
		readonly limit?: number | undefined;
	}): Promise<readonly EdoInboundDocumentItem[]> {
		const res = await ssrfSafeEdoFetch(
			this.providerCode,
			`edo:${params.organizationId}:diadoc`,
			`${this.baseUrl}/V3/GetDocuments?boxId=${encodeURIComponent(this.config.boxId.trim())}&filterCategory=Any.Inbound&count=${String(params.limit ?? 20)}`,
			{
				method: "GET",
				headers: {
					Accept: "application/json",
					Authorization: this.authHeader,
				},
			},
			this.config.transport,
		);
		if (!res.ok) {
			throw new EdoDocumentError(
				`DIADOC_HTTP_${res.status}`,
				`Ошибка получения входящих УПД из Диадок (HTTP ${res.status}).`,
				502,
			);
		}

		const docs = Array.isArray(res.data.Documents) ? res.data.Documents : [];
		const out: EdoInboundDocumentItem[] = [];
		for (const doc of docs) {
			if (!isPlainRecord(doc)) continue;
			const entityId = readStr(doc, "EntityId") ?? readStr(doc, "DocumentId");
			const messageId = readStr(doc, "MessageId");
			const inlineXml = readStr(doc, "XmlContent");
			let xmlPayload = inlineXml;

			if (!xmlPayload && entityId && messageId) {
				const contentRes = await ssrfSafeEdoFetch(
					this.providerCode,
					`edo:${params.organizationId}:diadoc`,
					`${this.baseUrl}/V4/GetEntityContent?boxId=${encodeURIComponent(this.config.boxId.trim())}&messageId=${encodeURIComponent(messageId)}&entityId=${encodeURIComponent(entityId)}`,
					{
						method: "GET",
						headers: {
							Accept: "application/xml, application/json",
							Authorization: this.authHeader,
						},
					},
					this.config.transport,
				);
				if (contentRes.ok) {
					xmlPayload =
						readStr(contentRes.data, "ContentBase64")
							? Buffer.from(
									readStr(contentRes.data, "ContentBase64") ?? "",
									"base64",
								).toString("utf8")
							: contentRes.rawText;
				}
			}
			if (!xmlPayload || !entityId) continue;
			const parsedUpd = validateAndParseInboundUpd503(xmlPayload);
			out.push({
				providerCode: this.providerCode,
				externalDocumentId: entityId,
				title: readStr(doc, "Title") ?? `УПД ${parsedUpd.documentNumber}`,
				parsedUpd,
			});
		}
		return out;
	}

	async healthProbe(organizationId: string): Promise<EdoHealthProbeResult> {
		const startedAt = Date.now();
		try {
			const res = await ssrfSafeEdoFetch(
				this.providerCode,
				`edo:${organizationId}:diadoc:probe`,
				`${this.baseUrl}/GetBox?boxId=${encodeURIComponent(this.config.boxId.trim())}`,
				{
					method: "GET",
					headers: {
						Accept: "application/json",
						Authorization: this.authHeader,
					},
				},
				this.config.transport,
			);
			return {
				providerCode: this.providerCode,
				ok: res.ok,
				latencyMs: Date.now() - startedAt,
				humanMessageRu: res.ok
					? "Связь с ЭДО Контур.Диадок работает."
					: `Диадок отклонил запрос (HTTP ${res.status}).`,
				...(res.ok ? {} : { errorCode: `HTTP_${res.status}` }),
			};
		} catch (err: unknown) {
			return {
				providerCode: this.providerCode,
				ok: false,
				latencyMs: Date.now() - startedAt,
				humanMessageRu: "Нет связи с ЭДО Контур.Диадок.",
				errorCode: err instanceof Error ? err.message : "PROBE_FAILED",
			};
		}
	}
}

export interface SbisAdapterConfig {
	readonly sessionId: string;
	readonly ourOrgInn: string;
	readonly baseUrl?: string | undefined;
	readonly transport?: EdoHttpTransportOptions | undefined;
}

export class SbisEdoAdapter implements IEdoDocumentAdapter {
	readonly providerCode = "sbis" as const;
	private readonly baseUrl: string;

	constructor(private readonly config: SbisAdapterConfig) {
		if (!config.sessionId.trim() || !config.ourOrgInn.trim()) {
			throw new EdoDocumentError(
				"SBIS_NOT_CONFIGURED",
				"СБИС ЭДО требует sessionId и ИНН организации.",
				501,
			);
		}
		this.baseUrl = (config.baseUrl || SBIS_DEFAULT_BASE_URL).trim();
	}

	async sendUpd503(input: EdoSendUpdInput): Promise<EdoSendUpdResult> {
		validateAndParseInboundUpd503(input.updXml);
		const sha256 = createHash("sha256").update(input.updXml, "utf8").digest("hex");

		const rpcBody = {
			jsonrpc: "2.0",
			protocol: 6,
			id: 1,
			method: "СБИС.ЗаписатьДокумент",
			params: {
				Документ: {
					Тип: "ДокОтгрИсх",
					Контрагент: {
						СвЮЛ: { ИНН: input.counterpartyBoxId },
					},
					Вложение: [
						{
							Файл: {
								Имя: input.fileName || `UPD_503_${sha256.slice(0, 10)}.xml`,
								ДвоичныеДанные: Buffer.from(input.updXml, "utf8").toString("base64"),
							},
						},
					],
				},
			},
		};

		const res = await ssrfSafeEdoFetch(
			this.providerCode,
			`edo:${input.organizationId}:sbis`,
			this.baseUrl,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json; charset=utf-8",
					Accept: "application/json",
					"X-SBISSessionID": this.config.sessionId.trim(),
				},
				body: JSON.stringify(rpcBody),
			},
			this.config.transport,
		);

		if (!res.ok || res.data.error) {
			throw new EdoDocumentError(
				`SBIS_HTTP_${res.status}`,
				`Ошибка отправки УПД в СБИС (HTTP ${res.status}).`,
				502,
			);
		}
		const resultObj = isPlainRecord(res.data.result) ? res.data.result : res.data;
		const docId = readStr(resultObj, "Идентификатор") ?? sha256.slice(0, 16);

		return {
			providerCode: this.providerCode,
			messageId: docId,
			documentId: docId,
			sha256,
			status: "sent",
		};
	}

	async fetchInboundUpd503(params: {
		readonly organizationId: string;
		readonly limit?: number | undefined;
	}): Promise<readonly EdoInboundDocumentItem[]> {
		const rpcBody = {
			jsonrpc: "2.0",
			protocol: 6,
			id: 1,
			method: "СБИС.СписокДокументов",
			params: {
				Фильтр: {
					Тип: "ДокОтгрВх",
					НашаОрганизация: { СвЮЛ: { ИНН: this.config.ourOrgInn.trim() } },
					Навигация: { РазмерСтраницы: params.limit ?? 20 },
				},
			},
		};

		const res = await ssrfSafeEdoFetch(
			this.providerCode,
			`edo:${params.organizationId}:sbis`,
			this.baseUrl,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json; charset=utf-8",
					Accept: "application/json",
					"X-SBISSessionID": this.config.sessionId.trim(),
				},
				body: JSON.stringify(rpcBody),
			},
			this.config.transport,
		);

		if (!res.ok || res.data.error) {
			throw new EdoDocumentError(
				`SBIS_HTTP_${res.status}`,
				`Ошибка получения входящих УПД из СБИС (HTTP ${res.status}).`,
				502,
			);
		}

		const resultObj = isPlainRecord(res.data.result) ? res.data.result : res.data;
		const docs = Array.isArray(resultObj.Документ) ? resultObj.Документ : [];
		const out: EdoInboundDocumentItem[] = [];
		for (const doc of docs) {
			if (!isPlainRecord(doc)) continue;
			const docId = readStr(doc, "Идентификатор") ?? "sbis-doc";
			const attachments = Array.isArray(doc.Вложение) ? doc.Вложение : [];
			for (const att of attachments) {
				if (!isPlainRecord(att)) continue;
				const fileObj = isPlainRecord(att.Файл) ? att.Файл : att;
				const b64 = readStr(fileObj, "ДвоичныеДанные");
				const rawXml =
					readStr(fileObj, "XmlContent") ??
					(b64 ? Buffer.from(b64, "base64").toString("utf8") : undefined);
				if (!rawXml) continue;
				const parsedUpd = validateAndParseInboundUpd503(rawXml);
				out.push({
					providerCode: this.providerCode,
					externalDocumentId: docId,
					title: readStr(doc, "Название") ?? `УПД ${parsedUpd.documentNumber}`,
					parsedUpd,
				});
				break;
			}
		}
		return out;
	}

	async healthProbe(organizationId: string): Promise<EdoHealthProbeResult> {
		const startedAt = Date.now();
		try {
			const res = await ssrfSafeEdoFetch(
				this.providerCode,
				`edo:${organizationId}:sbis:probe`,
				this.baseUrl,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/json; charset=utf-8",
						Accept: "application/json",
						"X-SBISSessionID": this.config.sessionId.trim(),
					},
					body: JSON.stringify({
						jsonrpc: "2.0",
						protocol: 6,
						id: 1,
						method: "СБИС.СписокНашихОрганизаций",
						params: {},
					}),
				},
				this.config.transport,
			);
			const ok = res.ok && !res.data.error;
			return {
				providerCode: this.providerCode,
				ok,
				latencyMs: Date.now() - startedAt,
				humanMessageRu: ok
					? "Связь с ЭДО СБИС работает."
					: `СБИС ЭДО отклонил запрос (HTTP ${res.status}).`,
				...(ok ? {} : { errorCode: `HTTP_${res.status}` }),
			};
		} catch (err: unknown) {
			return {
				providerCode: this.providerCode,
				ok: false,
				latencyMs: Date.now() - startedAt,
				humanMessageRu: "Нет связи с ЭДО СБИС.",
				errorCode: err instanceof Error ? err.message : "PROBE_FAILED",
			};
		}
	}
}

export async function loadClinicEdoAdapterInTx(
	tx: TenantDb,
	organizationId: string,
	providerCode: EdoProviderCode,
	transport?: EdoHttpTransportOptions,
): Promise<IEdoDocumentAdapter> {
	const [settingRows, clinicRows] = await Promise.all([
		tx
			.select({
				scopeType: clinicSettingsV2.scopeType,
				settingKey: clinicSettingsV2.settingKey,
				valueJson: clinicSettingsV2.valueJson,
			})
			.from(clinicSettingsV2)
			.where(
				and(
					eq(clinicSettingsV2.organizationId, organizationId),
					inArray(clinicSettingsV2.settingKey, [
						"integrations.edo.diadoc.api_client_id",
						"integrations.edo.diadoc.box_id",
						"integrations.edo.diadoc.base_url",
						"integrations.edo.sbis.inn",
						"integrations.edo.sbis.base_url",
					]),
				),
			),
		tx
			.select({ legalInn: clinics.legalInn })
			.from(clinics)
			.where(eq(clinics.organizationId, organizationId))
			.limit(1),
	]);

	const map = new Map<string, string>();
	for (const row of settingRows) {
		if (typeof row.valueJson === "string" && row.valueJson.trim().length > 0) {
			map.set(row.settingKey, row.valueJson.trim());
		}
	}

	const readVault = async (key: string): Promise<string | undefined> => {
		try {
			const res = await resolveOperationalVaultSecret(organizationId, key, { tx });
			return res?.plaintext?.trim() || undefined;
		} catch (err: unknown) {
			logger.warn(
				{ organizationId, key, err: safeLogError(err) },
				"Failed to resolve EDO secret from vault",
			);
			return undefined;
		}
	};

	if (providerCode === "diadoc") {
		const apiClientId =
			map.get("integrations.edo.diadoc.api_client_id") ??
			(await readVault("edo.diadoc.api_client_id")) ??
			process.env.DIADOC_API_CLIENT_ID?.trim() ??
			"";
		const authToken =
			(await readVault("edo.diadoc.auth_token")) ??
			process.env.DIADOC_AUTH_TOKEN?.trim() ??
			"";
		const boxId =
			map.get("integrations.edo.diadoc.box_id") ??
			process.env.DIADOC_BOX_ID?.trim() ??
			"";
		const baseUrl =
			map.get("integrations.edo.diadoc.base_url") ??
			process.env.DIADOC_BASE_URL?.trim();
		return new DiadocEdoAdapter({
			apiClientId,
			authToken,
			boxId,
			...(baseUrl ? { baseUrl } : {}),
			...(transport ? { transport } : {}),
		});
	}

	const sessionId =
		(await readVault("edo.sbis.session_id")) ??
		process.env.SBIS_SESSION_ID?.trim() ??
		"";
	const ourOrgInn =
		map.get("integrations.edo.sbis.inn") ??
		clinicRows[0]?.legalInn?.trim() ??
		process.env.SBIS_ORG_INN?.trim() ??
		"";
	const baseUrl =
		map.get("integrations.edo.sbis.base_url") ??
		process.env.SBIS_BASE_URL?.trim();

	return new SbisEdoAdapter({
		sessionId,
		ourOrgInn,
		...(baseUrl ? { baseUrl } : {}),
		...(transport ? { transport } : {}),
	});
}
