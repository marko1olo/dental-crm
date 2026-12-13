/**
 * enterpriseData1cExporter.ts — 1C:Accounting 3.0 EnterpriseData XML 1.15+ Exporter & Validator (W51 / H-25).
 *
 * Implements:
 * - Pure BigInt kopeck accounting math (`formatKopecksDecimalString`, zero IEEE-754 float math)
 * - Balanced double-entry postings (`Дт === Кт`, `balanceDeltaKopecks === 0n`)
 * - Documents: ПКО, РКО, ОперацияПоПлатежнойКарте (Эквайринг/СБП), ОтчетОРозничныхПродажах (Реализация),
 *   ОтражениеЗарплатыВБухучете (Зарплата), ПоступлениеТоваровУслуг (Поставщики/ЗТЛ), Контрагенты (обезличенные/ЮЛ)
 * - Strict XXE-safe SAX XML validator (`parseAndValidateEnterpriseDataXml`) banning DOCTYPE/ENTITY/SYSTEM/PUBLIC
 * - PG18 data loader respecting `clinicTimeZone` and `isNotSandbox*Sql()` isolation
 */

import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { formatDateKeyInTimeZone, resolveValidIanaTimeZone } from "@dental/shared";
import { and, eq, gte, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";
import { z } from "zod";
import type { TenantDb } from "../../db/client.js";
import {
	cashBoxes,
	cashOperations,
	clinics,
	dentalLabPartners,
	doctorPayrollStatements,
	inventorySupplierInvoices,
	labSettlementActs,
	organizations,
	payments,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import {
	formatKopecksDecimalString,
	sumKopecksBigInt,
	toBigIntKopecks,
} from "../../lib/moneyBigint.js";
import { resolvePeriodDateBoundsInTimeZone } from "../../routes/payrollModules/payrollTypesAndQueries.js";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";
import {
	isNotSandboxPaymentSql,
	isNotSandboxTreatmentItemSql,
} from "./trainingSandboxIsolation.js";

export const ENTERPRISE_DATA_FORMAT_URI =
	"http://v8.1c.ru/edi/edi_stnd/EnterpriseData/1.15";
export const EXCHANGE_MESSAGE_NS =
	"http://www.1c.ru/1cEnterprise/ExchangeMessage";
export const ENTERPRISE_DATA_VERSION = "1.15";

const FORBIDDEN_XML_CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;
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

export class EnterpriseData1cError extends Error {
	readonly code: string;
	readonly statusCode: number;

	constructor(code: string, message: string, statusCode = 400) {
		super(message);
		this.name = "EnterpriseData1cError";
		this.code = code;
		this.statusCode = statusCode;
	}
}

export const enterpriseDataExportRequestSchema = z
	.object({
		startDateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		endDateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		anonymizePatients: z.boolean().default(true),
		includeCashOrders: z.boolean().default(true),
		includeAcquiring: z.boolean().default(true),
		includeRetailSales: z.boolean().default(true),
		includePayroll: z.boolean().default(true),
		includeReceipts: z.boolean().default(true),
	})
	.strict();

export type EnterpriseDataExportOptions = z.infer<
	typeof enterpriseDataExportRequestSchema
>;

export interface EnterpriseDataCounterparty {
	readonly refId: string;
	readonly name: string;
	readonly kind: "ФизическоеЛицо" | "ЮридическоеЛицо" | "ИндивидуальныйПредприниматель";
	readonly inn?: string | undefined;
	readonly kpp?: string | undefined;
	readonly anonymized: boolean;
}

export interface EnterpriseDataCashOrder {
	readonly kind: "PKO" | "RKO";
	readonly refId: string;
	readonly docNumber: string;
	readonly dateIso: string;
	readonly counterpartyRefId: string;
	readonly amountKopecks: bigint;
	readonly operationType: "ОплатаПокупателя" | "ВозвратПокупателю" | "ВыплатаЗарплаты" | "ПрочийРасход";
	readonly debitAccount: string;
	readonly creditAccount: string;
	readonly purpose: string;
}

export interface EnterpriseDataAcquiringOp {
	readonly refId: string;
	readonly docNumber: string;
	readonly dateIso: string;
	readonly counterpartyRefId: string;
	readonly grossAmountKopecks: bigint;
	readonly commissionKopecks: bigint;
	readonly channel: "card" | "sbp";
	readonly debitAccount: string;
	readonly creditAccount: string;
}

export interface EnterpriseDataSalesLine {
	readonly lineId: string;
	readonly nomenclatureName: string;
	readonly quantity: number;
	readonly unitCode: string;
	readonly netAmountKopecks: bigint;
	readonly vatRateLabel: "БезНДС" | "НДС0" | "НДС5" | "НДС7" | "НДС10" | "НДС20" | "НДС22";
	readonly vatAmountKopecks: bigint;
}

export interface EnterpriseDataRetailSalesDoc {
	readonly refId: string;
	readonly docNumber: string;
	readonly dateIso: string;
	readonly counterpartyRefId: string;
	readonly lines: readonly EnterpriseDataSalesLine[];
	readonly totalAmountKopecks: bigint;
	readonly totalVatKopecks: bigint;
}

export interface EnterpriseDataPayrollEmployee {
	readonly employeeRefId: string;
	readonly fullName: string;
	readonly role: string;
	readonly accruedKopecks: bigint;
	readonly ndflKopecks: bigint;
	readonly socialTaxesKopecks: bigint;
	readonly netPayoutKopecks: bigint;
}

export interface EnterpriseDataPayrollDoc {
	readonly refId: string;
	readonly docNumber: string;
	readonly dateIso: string;
	readonly periodMonth: string;
	readonly employees: readonly EnterpriseDataPayrollEmployee[];
	readonly totalAccruedKopecks: bigint;
	readonly totalNdflKopecks: bigint;
	readonly totalSocialTaxesKopecks: bigint;
	readonly totalNetPayoutKopecks: bigint;
}

export interface EnterpriseDataSupplierReceiptDoc {
	readonly refId: string;
	readonly docNumber: string;
	readonly dateIso: string;
	readonly counterpartyRefId: string;
	readonly kind: "supplier_invoice" | "lab_act";
	readonly netAmountKopecks: bigint;
	readonly vatAmountKopecks: bigint;
	readonly totalAmountKopecks: bigint;
	readonly debitAccount: string;
	readonly creditAccount: string;
}

export interface EnterpriseDataJournalEntry {
	readonly documentRefId: string;
	readonly dateIso: string;
	readonly debitAccount: string;
	readonly creditAccount: string;
	readonly debitKopecks: bigint;
	readonly creditKopecks: bigint;
	readonly description: string;
}

export interface EnterpriseData1cPackageInput {
	readonly organizationId: string;
	readonly organizationName: string;
	readonly organizationInn: string;
	readonly organizationKpp?: string | undefined;
	readonly periodStartIso: string;
	readonly periodEndIso: string;
	readonly createdAtIso: string;
	readonly messageNo?: number | undefined;
	readonly counterparties: readonly EnterpriseDataCounterparty[];
	readonly cashOrders: readonly EnterpriseDataCashOrder[];
	readonly acquiringOps: readonly EnterpriseDataAcquiringOp[];
	readonly retailSalesDocs: readonly EnterpriseDataRetailSalesDoc[];
	readonly payrollDocs: readonly EnterpriseDataPayrollDoc[];
	readonly supplierReceipts: readonly EnterpriseDataSupplierReceiptDoc[];
}

export interface EnterpriseData1cExportResult {
	readonly formatVersion: typeof ENTERPRISE_DATA_VERSION;
	readonly xml: string;
	readonly sha256: string;
	readonly summary: {
		readonly documentsCount: number;
		readonly counterpartiesCount: number;
		readonly postingsCount: number;
		readonly debitTotalKopecks: bigint;
		readonly creditTotalKopecks: bigint;
		readonly balanceDeltaKopecks: 0n;
		readonly countsByType: {
			readonly pko: number;
			readonly rko: number;
			readonly acquiring: number;
			readonly retailSales: number;
			readonly payroll: number;
			readonly supplierReceipts: number;
		};
	};
}

export interface ParsedEnterpriseDataValidationResult {
	readonly valid: boolean;
	readonly formatUri: string;
	readonly messageNo: number;
	readonly postingsCount: number;
	readonly debitTotalKopecks: bigint;
	readonly creditTotalKopecks: bigint;
	readonly balanceDeltaKopecks: bigint;
	readonly documentsCount: number;
}

export function escapeXmlValue(raw: string): string {
	const cleaned = raw.replace(FORBIDDEN_XML_CONTROL_CHARS_RE, "");
	return cleaned
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

function parseDecimalStrToKopecksBigInt(raw: string): bigint {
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

function buildPostingsForPackage(
	input: EnterpriseData1cPackageInput,
): EnterpriseDataJournalEntry[] {
	const entries: EnterpriseDataJournalEntry[] = [];

	for (const order of input.cashOrders) {
		if (order.amountKopecks <= 0n) continue;
		entries.push({
			documentRefId: order.refId,
			dateIso: order.dateIso,
			debitAccount: order.debitAccount,
			creditAccount: order.creditAccount,
			debitKopecks: order.amountKopecks,
			creditKopecks: order.amountKopecks,
			description: order.purpose,
		});
	}

	for (const acq of input.acquiringOps) {
		if (acq.grossAmountKopecks <= 0n) continue;
		entries.push({
			documentRefId: acq.refId,
			dateIso: acq.dateIso,
			debitAccount: acq.debitAccount,
			creditAccount: acq.creditAccount,
			debitKopecks: acq.grossAmountKopecks,
			creditKopecks: acq.grossAmountKopecks,
			description: `Эквайринг (${acq.channel}) ${acq.docNumber}`,
		});
		if (acq.commissionKopecks > 0n) {
			entries.push({
				documentRefId: acq.refId,
				dateIso: acq.dateIso,
				debitAccount: "91.02",
				creditAccount: acq.debitAccount,
				debitKopecks: acq.commissionKopecks,
				creditKopecks: acq.commissionKopecks,
				description: `Комиссия эквайринга ${acq.docNumber}`,
			});
		}
	}

	for (const sale of input.retailSalesDocs) {
		if (sale.totalAmountKopecks <= 0n) continue;
		entries.push({
			documentRefId: sale.refId,
			dateIso: sale.dateIso,
			debitAccount: "62.01",
			creditAccount: "90.01.1",
			debitKopecks: sale.totalAmountKopecks,
			creditKopecks: sale.totalAmountKopecks,
			description: `Выручка от реализации ${sale.docNumber}`,
		});
		if (sale.totalVatKopecks > 0n) {
			entries.push({
				documentRefId: sale.refId,
				dateIso: sale.dateIso,
				debitAccount: "90.03",
				creditAccount: "68.02",
				debitKopecks: sale.totalVatKopecks,
				creditKopecks: sale.totalVatKopecks,
				description: `НДС с реализации ${sale.docNumber}`,
			});
		}
	}

	for (const payroll of input.payrollDocs) {
		if (payroll.totalAccruedKopecks > 0n) {
			entries.push({
				documentRefId: payroll.refId,
				dateIso: payroll.dateIso,
				debitAccount: "20.01",
				creditAccount: "70",
				debitKopecks: payroll.totalAccruedKopecks,
				creditKopecks: payroll.totalAccruedKopecks,
				description: `Начисление ФОТ ${payroll.docNumber}`,
			});
		}
		if (payroll.totalNdflKopecks > 0n) {
			entries.push({
				documentRefId: payroll.refId,
				dateIso: payroll.dateIso,
				debitAccount: "70",
				creditAccount: "68.01",
				debitKopecks: payroll.totalNdflKopecks,
				creditKopecks: payroll.totalNdflKopecks,
				description: `Удержание НДФЛ ${payroll.docNumber}`,
			});
		}
		if (payroll.totalSocialTaxesKopecks > 0n) {
			entries.push({
				documentRefId: payroll.refId,
				dateIso: payroll.dateIso,
				debitAccount: "20.01",
				creditAccount: "69.09",
				debitKopecks: payroll.totalSocialTaxesKopecks,
				creditKopecks: payroll.totalSocialTaxesKopecks,
				description: `Страховые взносы ${payroll.docNumber}`,
			});
		}
	}

	for (const rcpt of input.supplierReceipts) {
		if (rcpt.netAmountKopecks > 0n) {
			entries.push({
				documentRefId: rcpt.refId,
				dateIso: rcpt.dateIso,
				debitAccount: rcpt.debitAccount,
				creditAccount: rcpt.creditAccount,
				debitKopecks: rcpt.netAmountKopecks,
				creditKopecks: rcpt.netAmountKopecks,
				description: `Поступление ${rcpt.docNumber}`,
			});
		}
		if (rcpt.vatAmountKopecks > 0n) {
			entries.push({
				documentRefId: rcpt.refId,
				dateIso: rcpt.dateIso,
				debitAccount: "19.03",
				creditAccount: rcpt.creditAccount,
				debitKopecks: rcpt.vatAmountKopecks,
				creditKopecks: rcpt.vatAmountKopecks,
				description: `Входной НДС ${rcpt.docNumber}`,
			});
		}
	}

	return entries;
}

/**
 * Generates deterministic 1C EnterpriseData 1.15+ XML from structured financial documents.
 * Guarantees exact BigInt money formatting and strict Debit === Credit balance invariant.
 */
export function generateEnterpriseData1cXml(
	input: EnterpriseData1cPackageInput,
): EnterpriseData1cExportResult {
	const postings = buildPostingsForPackage(input);
	const debitTotalKopecks = sumKopecksBigInt(postings.map((p) => p.debitKopecks));
	const creditTotalKopecks = sumKopecksBigInt(postings.map((p) => p.creditKopecks));
	if (debitTotalKopecks !== creditTotalKopecks) {
		throw new EnterpriseData1cError(
			"ACCOUNTING_IMBALANCE",
			`Нарушен баланс Дт=${debitTotalKopecks.toString()} !== Кт=${creditTotalKopecks.toString()}`,
			422,
		);
	}

	for (const sale of input.retailSalesDocs) {
		const linesSum = sumKopecksBigInt(sale.lines.map((l) => l.netAmountKopecks));
		if (linesSum !== sale.totalAmountKopecks) {
			throw new EnterpriseData1cError(
				"SALES_DOC_TOTAL_MISMATCH",
				`Сумма строк реализации ${sale.docNumber} (${linesSum.toString()}) !== итог (${sale.totalAmountKopecks.toString()})`,
				422,
			);
		}
	}

	const lines: string[] = [];
	lines.push('<?xml version="1.0" encoding="UTF-8"?>');
	lines.push(
		`<xDTO:ExchangeMessage xmlns:xDTO="${EXCHANGE_MESSAGE_NS}" xmlns:ed="${ENTERPRISE_DATA_FORMAT_URI}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`,
	);
	lines.push("  <xDTO:Header>");
	lines.push(`    <xDTO:Format>${ENTERPRISE_DATA_FORMAT_URI}</xDTO:Format>`);
	lines.push(`    <xDTO:CreationDate>${escapeXmlValue(input.createdAtIso)}</xDTO:CreationDate>`);
	lines.push("    <xDTO:Sender>DENTE_CRM</xDTO:Sender>");
	lines.push("    <xDTO:Receiver>1C_Accounting_3_0</xDTO:Receiver>");
	lines.push(`    <xDTO:MessageNo>${String(input.messageNo ?? 1)}</xDTO:MessageNo>`);
	lines.push("  </xDTO:Header>");
	lines.push("  <xDTO:Body>");
	lines.push("    <ed:КлючевыеСвойстваОрганизации>");
	lines.push(`      <ed:Ссылка>${escapeXmlValue(input.organizationId)}</ed:Ссылка>`);
	lines.push(`      <ed:Наименование>${escapeXmlValue(input.organizationName)}</ed:Наименование>`);
	lines.push(`      <ed:ИНН>${escapeXmlValue(input.organizationInn)}</ed:ИНН>`);
	if (input.organizationKpp) {
		lines.push(`      <ed:КПП>${escapeXmlValue(input.organizationKpp)}</ed:КПП>`);
	}
	lines.push(`      <ed:ПериодНачало>${escapeXmlValue(input.periodStartIso)}</ed:ПериодНачало>`);
	lines.push(`      <ed:ПериодКонец>${escapeXmlValue(input.periodEndIso)}</ed:ПериодКонец>`);
	lines.push("    </ed:КлючевыеСвойстваОрганизации>");

	for (const cp of input.counterparties) {
		lines.push("    <ed:Справочник.Контрагенты>");
		lines.push(`      <ed:Ссылка>${escapeXmlValue(cp.refId)}</ed:Ссылка>`);
		lines.push(`      <ed:Наименование>${escapeXmlValue(cp.name)}</ed:Наименование>`);
		lines.push(`      <ed:ВидКонтрагента>${escapeXmlValue(cp.kind)}</ed:ВидКонтрагента>`);
		lines.push(`      <ed:Обезличен>${cp.anonymized ? "true" : "false"}</ed:Обезличен>`);
		if (cp.inn) lines.push(`      <ed:ИНН>${escapeXmlValue(cp.inn)}</ed:ИНН>`);
		if (cp.kpp) lines.push(`      <ed:КПП>${escapeXmlValue(cp.kpp)}</ed:КПП>`);
		lines.push("    </ed:Справочник.Контрагенты>");
	}

	let pkoCount = 0;
	let rkoCount = 0;
	for (const order of input.cashOrders) {
		const tag = order.kind === "PKO" ? "ed:Документ.ПКО" : "ed:Документ.РКО";
		if (order.kind === "PKO") pkoCount += 1;
		else rkoCount += 1;
		lines.push(`    <${tag}>`);
		lines.push(`      <ed:Ссылка>${escapeXmlValue(order.refId)}</ed:Ссылка>`);
		lines.push(`      <ed:Дата>${escapeXmlValue(order.dateIso)}T12:00:00</ed:Дата>`);
		lines.push(`      <ed:Номер>${escapeXmlValue(order.docNumber)}</ed:Номер>`);
		lines.push(`      <ed:ВидОперации>${escapeXmlValue(order.operationType)}</ed:ВидОперации>`);
		lines.push(`      <ed:Контрагент>${escapeXmlValue(order.counterpartyRefId)}</ed:Контрагент>`);
		lines.push(`      <ed:СуммаДокумента>${formatKopecksDecimalString(order.amountKopecks)}</ed:СуммаДокумента>`);
		lines.push(`      <ed:СчетДт>${escapeXmlValue(order.debitAccount)}</ed:СчетДт>`);
		lines.push(`      <ed:СчетКт>${escapeXmlValue(order.creditAccount)}</ed:СчетКт>`);
		lines.push(`      <ed:НазначениеПлатежа>${escapeXmlValue(order.purpose)}</ed:НазначениеПлатежа>`);
		lines.push(`    </${tag}>`);
	}

	for (const acq of input.acquiringOps) {
		lines.push("    <ed:Документ.ОперацияПоПлатежнойКарте>");
		lines.push(`      <ed:Ссылка>${escapeXmlValue(acq.refId)}</ed:Ссылка>`);
		lines.push(`      <ed:Дата>${escapeXmlValue(acq.dateIso)}T12:00:00</ed:Дата>`);
		lines.push(`      <ed:Номер>${escapeXmlValue(acq.docNumber)}</ed:Номер>`);
		lines.push(`      <ed:ВидОперации>${acq.channel === "sbp" ? "ОплатаСБП" : "ОплатаОтПокупателя"}</ed:ВидОперации>`);
		lines.push(`      <ed:Контрагент>${escapeXmlValue(acq.counterpartyRefId)}</ed:Контрагент>`);
		lines.push(`      <ed:СуммаДокумента>${formatKopecksDecimalString(acq.grossAmountKopecks)}</ed:СуммаДокумента>`);
		lines.push(`      <ed:СуммаКомиссии>${formatKopecksDecimalString(acq.commissionKopecks)}</ed:СуммаКомиссии>`);
		lines.push(`      <ed:СчетДт>${escapeXmlValue(acq.debitAccount)}</ed:СчетДт>`);
		lines.push(`      <ed:СчетКт>${escapeXmlValue(acq.creditAccount)}</ed:СчетКт>`);
		lines.push("    </ed:Документ.ОперацияПоПлатежнойКарте>");
	}

	for (const sale of input.retailSalesDocs) {
		lines.push("    <ed:Документ.ОтчетОРозничныхПродажах>");
		lines.push(`      <ed:Ссылка>${escapeXmlValue(sale.refId)}</ed:Ссылка>`);
		lines.push(`      <ed:Дата>${escapeXmlValue(sale.dateIso)}T20:00:00</ed:Дата>`);
		lines.push(`      <ed:Номер>${escapeXmlValue(sale.docNumber)}</ed:Номер>`);
		lines.push(`      <ed:Контрагент>${escapeXmlValue(sale.counterpartyRefId)}</ed:Контрагент>`);
		lines.push(`      <ed:СуммаДокумента>${formatKopecksDecimalString(sale.totalAmountKopecks)}</ed:СуммаДокумента>`);
		lines.push(`      <ed:СуммаНДС>${formatKopecksDecimalString(sale.totalVatKopecks)}</ed:СуммаНДС>`);
		lines.push("      <ed:ТоварыИУслуги>");
		for (const item of sale.lines) {
			lines.push("        <ed:Строка>");
			lines.push(`          <ed:Номенклатура>${escapeXmlValue(item.nomenclatureName)}</ed:Номенклатура>`);
			lines.push(`          <ed:Количество>${String(item.quantity)}</ed:Количество>`);
			lines.push(`          <ed:КодОКЕИ>${escapeXmlValue(item.unitCode)}</ed:КодОКЕИ>`);
			lines.push(`          <ed:Сумма>${formatKopecksDecimalString(item.netAmountKopecks)}</ed:Сумма>`);
			lines.push(`          <ed:СтавкаНДС>${escapeXmlValue(item.vatRateLabel)}</ed:СтавкаНДС>`);
			lines.push(`          <ed:СуммаНДС>${formatKopecksDecimalString(item.vatAmountKopecks)}</ed:СуммаНДС>`);
			lines.push("        </ed:Строка>");
		}
		lines.push("      </ed:ТоварыИУслуги>");
		lines.push("    </ed:Документ.ОтчетОРозничныхПродажах>");
	}

	for (const payroll of input.payrollDocs) {
		lines.push("    <ed:Документ.ОтражениеЗарплатыВБухучете>");
		lines.push(`      <ed:Ссылка>${escapeXmlValue(payroll.refId)}</ed:Ссылка>`);
		lines.push(`      <ed:Дата>${escapeXmlValue(payroll.dateIso)}T21:00:00</ed:Дата>`);
		lines.push(`      <ed:Номер>${escapeXmlValue(payroll.docNumber)}</ed:Номер>`);
		lines.push(`      <ed:ПериодРегистрации>${escapeXmlValue(payroll.periodMonth)}-01</ed:ПериодРегистрации>`);
		lines.push(`      <ed:СуммаНачислено>${formatKopecksDecimalString(payroll.totalAccruedKopecks)}</ed:СуммаНачислено>`);
		lines.push(`      <ed:СуммаНДФЛ>${formatKopecksDecimalString(payroll.totalNdflKopecks)}</ed:СуммаНДФЛ>`);
		lines.push(`      <ed:СуммаВзносов>${formatKopecksDecimalString(payroll.totalSocialTaxesKopecks)}</ed:СуммаВзносов>`);
		lines.push(`      <ed:СуммаКВыплате>${formatKopecksDecimalString(payroll.totalNetPayoutKopecks)}</ed:СуммаКВыплате>`);
		lines.push("      <ed:Начисления>");
		for (const emp of payroll.employees) {
			lines.push("        <ed:Сотрудник>");
			lines.push(`          <ed:Ссылка>${escapeXmlValue(emp.employeeRefId)}</ed:Ссылка>`);
			lines.push(`          <ed:ФИО>${escapeXmlValue(emp.fullName)}</ed:ФИО>`);
			lines.push(`          <ed:Должность>${escapeXmlValue(emp.role)}</ed:Должность>`);
			lines.push(`          <ed:Начислено>${formatKopecksDecimalString(emp.accruedKopecks)}</ed:Начислено>`);
			lines.push(`          <ed:НДФЛ>${formatKopecksDecimalString(emp.ndflKopecks)}</ed:НДФЛ>`);
			lines.push(`          <ed:Взносы>${formatKopecksDecimalString(emp.socialTaxesKopecks)}</ed:Взносы>`);
			lines.push(`          <ed:КВыплате>${formatKopecksDecimalString(emp.netPayoutKopecks)}</ed:КВыплате>`);
			lines.push("        </ed:Сотрудник>");
		}
		lines.push("      </ed:Начисления>");
		lines.push("    </ed:Документ.ОтражениеЗарплатыВБухучете>");
	}

	for (const rcpt of input.supplierReceipts) {
		lines.push("    <ed:Документ.ПоступлениеТоваровУслуг>");
		lines.push(`      <ed:Ссылка>${escapeXmlValue(rcpt.refId)}</ed:Ссылка>`);
		lines.push(`      <ed:Дата>${escapeXmlValue(rcpt.dateIso)}T18:00:00</ed:Дата>`);
		lines.push(`      <ed:Номер>${escapeXmlValue(rcpt.docNumber)}</ed:Номер>`);
		lines.push(`      <ed:ВидПоступления>${rcpt.kind === "lab_act" ? "УслугиЗТЛ" : "ТоварыМатериалы"}</ed:ВидПоступления>`);
		lines.push(`      <ed:Контрагент>${escapeXmlValue(rcpt.counterpartyRefId)}</ed:Контрагент>`);
		lines.push(`      <ed:СуммаБезНДС>${formatKopecksDecimalString(rcpt.netAmountKopecks)}</ed:СуммаБезНДС>`);
		lines.push(`      <ed:СуммаНДС>${formatKopecksDecimalString(rcpt.vatAmountKopecks)}</ed:СуммаНДС>`);
		lines.push(`      <ed:СуммаДокумента>${formatKopecksDecimalString(rcpt.totalAmountKopecks)}</ed:СуммаДокумента>`);
		lines.push(`      <ed:СчетДт>${escapeXmlValue(rcpt.debitAccount)}</ed:СчетДт>`);
		lines.push(`      <ed:СчетКт>${escapeXmlValue(rcpt.creditAccount)}</ed:СчетКт>`);
		lines.push("    </ed:Документ.ПоступлениеТоваровУслуг>");
	}

	lines.push("    <ed:РегистрБухгалтерии.Хозрасчетный>");
	for (const entry of postings) {
		lines.push("      <ed:Проводка>");
		lines.push(`        <ed:ДокументОснование>${escapeXmlValue(entry.documentRefId)}</ed:ДокументОснование>`);
		lines.push(`        <ed:Дата>${escapeXmlValue(entry.dateIso)}</ed:Дата>`);
		lines.push(`        <ed:СчетДт>${escapeXmlValue(entry.debitAccount)}</ed:СчетДт>`);
		lines.push(`        <ed:СчетКт>${escapeXmlValue(entry.creditAccount)}</ed:СчетКт>`);
		lines.push(`        <ed:СуммаДт>${formatKopecksDecimalString(entry.debitKopecks)}</ed:СуммаДт>`);
		lines.push(`        <ed:СуммаКт>${formatKopecksDecimalString(entry.creditKopecks)}</ed:СуммаКт>`);
		lines.push(`        <ed:Содержание>${escapeXmlValue(entry.description)}</ed:Содержание>`);
		lines.push("      </ed:Проводка>");
	}
	lines.push("    </ed:РегистрБухгалтерии.Хозрасчетный>");
	lines.push("  </xDTO:Body>");
	lines.push("</xDTO:ExchangeMessage>");

	const xml = `${lines.join("\n")}\n`;
	const sha256 = createHash("sha256").update(xml, "utf8").digest("hex");
	const documentsCount =
		input.cashOrders.length +
		input.acquiringOps.length +
		input.retailSalesDocs.length +
		input.payrollDocs.length +
		input.supplierReceipts.length;

	return {
		formatVersion: ENTERPRISE_DATA_VERSION,
		xml,
		sha256,
		summary: {
			documentsCount,
			counterpartiesCount: input.counterparties.length,
			postingsCount: postings.length,
			debitTotalKopecks,
			creditTotalKopecks,
			balanceDeltaKopecks: 0n,
			countsByType: {
				pko: pkoCount,
				rko: rkoCount,
				acquiring: input.acquiringOps.length,
				retailSales: input.retailSalesDocs.length,
				payroll: input.payrollDocs.length,
				supplierReceipts: input.supplierReceipts.length,
			},
		},
	};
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

/**
 * Loads PG18 accounting facts inside a `READ ONLY` TX and generates EnterpriseData 1.15+ XML.
 */
export async function exportEnterpriseData1cInTx(
	tx: TenantDb,
	organizationId: string,
	options: EnterpriseDataExportOptions,
): Promise<EnterpriseData1cExportResult> {
	const [orgRow] = await tx
		.select({
			name: organizations.name,
			inn: organizations.inn,
			kpp: organizations.kpp,
		})
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	const [clinicRow] = await tx
		.select({ timezone: clinics.timezone })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.limit(1);

	const tz = resolveValidIanaTimeZone(
		clinicRow?.timezone?.trim() || (await clinicTimeZone(organizationId, tx)),
	);
	const { fromDate: startTs, toDate: endTs } = resolvePeriodDateBoundsInTimeZone(
		options.startDateIso,
		options.endDateIso,
		tz,
	);

	const retailCounterpartyRef = `cp-retail-${organizationId}`;
	const counterparties: EnterpriseDataCounterparty[] = [
		{
			refId: retailCounterpartyRef,
			name: options.anonymizePatients ? "Розничный покупатель (обезличен)" : "Пациенты клиники",
			kind: "ФизическоеЛицо",
			anonymized: options.anonymizePatients,
		},
	];
	const counterpartySet = new Set<string>([retailCounterpartyRef]);

	const cashOrders: EnterpriseDataCashOrder[] = [];
	const acquiringOps: EnterpriseDataAcquiringOp[] = [];
	const retailSalesDocs: EnterpriseDataRetailSalesDoc[] = [];
	const payrollDocs: EnterpriseDataPayrollDoc[] = [];
	const supplierReceipts: EnterpriseDataSupplierReceiptDoc[] = [];

	const paymentRows =
		options.includeCashOrders || options.includeAcquiring
			? await tx
					.select({
						id: payments.id,
						method: payments.method,
						status: payments.status,
						amountKopecks: payments.amountKopecks,
						paidAt: payments.paidAt,
						note: payments.note,
					})
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, organizationId),
							inArray(payments.status, ["paid", "refunded"]),
							gte(payments.paidAt, startTs),
							lte(payments.paidAt, endTs),
							isNotSandboxPaymentSql(),
						),
					)
			: [];

	let pkoSeq = 1;
	let rkoSeq = 1;
	let acqSeq = 1;
	for (const p of paymentRows) {
		const amountKop = toBigIntKopecks(p.amountKopecks ?? 0);
		if (amountKop <= 0n) continue;
		const dateIso = formatDateKeyInTimeZone(p.paidAt, tz);
		const isRefund = p.status === "refunded";
		if (p.method === "cash" && options.includeCashOrders) {
			if (isRefund) {
				cashOrders.push({
					kind: "RKO",
					refId: `rko-${p.id}`,
					docNumber: `РКО-${String(rkoSeq++).padStart(4, "0")}`,
					dateIso,
					counterpartyRefId: retailCounterpartyRef,
					amountKopecks: amountKop,
					operationType: "ВозвратПокупателю",
					debitAccount: "62.01",
					creditAccount: "50.01",
					purpose: p.note || "Возврат денежных средств покупателю",
				});
			} else {
				cashOrders.push({
					kind: "PKO",
					refId: `pko-${p.id}`,
					docNumber: `ПКО-${String(pkoSeq++).padStart(4, "0")}`,
					dateIso,
					counterpartyRefId: retailCounterpartyRef,
					amountKopecks: amountKop,
					operationType: "ОплатаПокупателя",
					debitAccount: "50.01",
					creditAccount: "62.01",
					purpose: p.note || "Розничная выручка (наличные)",
				});
			}
		} else if (
			(p.method === "card" || p.method === "online" || p.method === "bank_transfer") &&
			options.includeAcquiring &&
			!isRefund
		) {
			acquiringOps.push({
				refId: `acq-${p.id}`,
				docNumber: `ЭКВ-${String(acqSeq++).padStart(4, "0")}`,
				dateIso,
				counterpartyRefId: retailCounterpartyRef,
				grossAmountKopecks: amountKop,
				commissionKopecks: 0n,
				channel: p.method === "card" ? "card" : "sbp",
				debitAccount: p.method === "card" ? "57.03" : "51",
				creditAccount: "62.01",
			});
		}
	}

	if (options.includeCashOrders) {
		const cashOpRows = await tx
			.select({
				id: cashOperations.id,
				operationType: cashOperations.operationType,
				amountKopecks: cashOperations.amountKopecks,
				reasonText: cashOperations.reasonText,
				createdAt: cashOperations.createdAt,
				boxType: cashBoxes.type,
			})
			.from(cashOperations)
			.innerJoin(cashBoxes, eq(cashBoxes.id, cashOperations.cashBoxId))
			.where(
				and(
					eq(cashOperations.organizationId, organizationId),
					gte(cashOperations.createdAt, startTs),
					lte(cashOperations.createdAt, endTs),
					eq(cashOperations.operationType, "expense"),
				),
			);

		for (const op of cashOpRows) {
			if (op.boxType === "cashless") continue;
			const amountKop = toBigIntKopecks(op.amountKopecks ?? 0);
			if (amountKop <= 0n) continue;
			cashOrders.push({
				kind: "RKO",
				refId: `rko-op-${op.id}`,
				docNumber: `РКО-${String(rkoSeq++).padStart(4, "0")}`,
				dateIso: formatDateKeyInTimeZone(op.createdAt, tz),
				counterpartyRefId: retailCounterpartyRef,
				amountKopecks: amountKop,
				operationType: "ПрочийРасход",
				debitAccount: "26",
				creditAccount: "50.01",
				purpose: op.reasonText || "Расход из кассы клиники",
			});
		}
	}

	if (options.includeRetailSales) {
		const dateFilter = or(
			isNull(treatmentItems.visitId),
			and(isNotNull(visits.signedAt), gte(visits.signedAt, startTs), lte(visits.signedAt, endTs)),
			and(isNull(visits.signedAt), isNotNull(visits.createdAt), gte(visits.createdAt, startTs), lte(visits.createdAt, endTs)),
		);
		const treatmentRows = await tx
			.select({
				id: treatmentItems.id,
				title: treatmentItems.title,
				quantity: treatmentItems.quantity,
				priceKopecks: treatmentItems.priceKopecks,
				discountKopecks: treatmentItems.discountKopecks,
			})
			.from(treatmentItems)
			.leftJoin(visits, eq(visits.id, treatmentItems.visitId))
			.where(
				and(
					eq(treatmentItems.organizationId, organizationId),
					eq(treatmentItems.status, "completed"),
					dateFilter,
					isNotSandboxTreatmentItemSql(),
				),
			);

		const salesLines: EnterpriseDataSalesLine[] = [];
		for (const tr of treatmentRows) {
			const qty = Math.max(1, Number(tr.quantity) || 1);
			const priceKop = toBigIntKopecks(tr.priceKopecks ?? 0);
			const discKop = toBigIntKopecks(tr.discountKopecks ?? 0);
			const netKop = priceKop * BigInt(qty) - discKop;
			if (netKop <= 0n) continue;
			salesLines.push({
				lineId: tr.id,
				nomenclatureName: tr.title,
				quantity: qty,
				unitCode: "796",
				netAmountKopecks: netKop,
				vatRateLabel: "БезНДС",
				vatAmountKopecks: 0n,
			});
		}

		if (salesLines.length > 0) {
			const totalSaleKop = sumKopecksBigInt(salesLines.map((l) => l.netAmountKopecks));
			retailSalesDocs.push({
				refId: `sales-${options.startDateIso}-${options.endDateIso}`,
				docNumber: `РОЗН-${options.startDateIso.replace(/-/g, "")}`,
				dateIso: options.endDateIso,
				counterpartyRefId: retailCounterpartyRef,
				lines: salesLines,
				totalAmountKopecks: totalSaleKop,
				totalVatKopecks: 0n,
			});
		}
	}

	if (options.includePayroll) {
		const startMonth = options.startDateIso.slice(0, 7);
		const endMonth = options.endDateIso.slice(0, 7);
		const payrollRows = await tx
			.select({
				id: doctorPayrollStatements.id,
				doctorId: doctorPayrollStatements.doctorId,
				period: doctorPayrollStatements.period,
				totalAccruedKopecks: doctorPayrollStatements.totalAccruedKopecks,
				ndfl13Kopecks: doctorPayrollStatements.ndfl13Kopecks,
				netPayoutKopecks: doctorPayrollStatements.netPayoutKopecks,
				fullName: users.fullName,
				role: users.role,
			})
			.from(doctorPayrollStatements)
			.innerJoin(users, eq(users.id, doctorPayrollStatements.doctorId))
			.where(eq(doctorPayrollStatements.organizationId, organizationId));

		const matchingPayroll = payrollRows.filter(
			(r) => r.period === startMonth || r.period === endMonth,
		);
		if (matchingPayroll.length > 0) {
			const employees: EnterpriseDataPayrollEmployee[] = matchingPayroll.map((r) => {
				const accrued = toBigIntKopecks(r.totalAccruedKopecks ?? 0);
				const ndfl = toBigIntKopecks(r.ndfl13Kopecks ?? 0);
				const netPayout = toBigIntKopecks(r.netPayoutKopecks ?? 0);
				return {
					employeeRefId: r.doctorId,
					fullName: r.fullName,
					role: r.role || "Врач",
					accruedKopecks: accrued,
					ndflKopecks: ndfl,
					socialTaxesKopecks: 0n,
					netPayoutKopecks: netPayout,
				};
			});
			payrollDocs.push({
				refId: `payroll-${startMonth}`,
				docNumber: `ФОТ-${startMonth}`,
				dateIso: options.endDateIso,
				periodMonth: startMonth,
				employees,
				totalAccruedKopecks: sumKopecksBigInt(employees.map((e) => e.accruedKopecks)),
				totalNdflKopecks: sumKopecksBigInt(employees.map((e) => e.ndflKopecks)),
				totalSocialTaxesKopecks: sumKopecksBigInt(employees.map((e) => e.socialTaxesKopecks)),
				totalNetPayoutKopecks: sumKopecksBigInt(employees.map((e) => e.netPayoutKopecks)),
			});
		}
	}

	if (options.includeReceipts) {
		const [supInvoices, labActs] = await Promise.all([
			tx
				.select()
				.from(inventorySupplierInvoices)
				.where(
					and(
						eq(inventorySupplierInvoices.organizationId, organizationId),
						gte(inventorySupplierInvoices.invoiceDate, options.startDateIso),
						lte(inventorySupplierInvoices.invoiceDate, options.endDateIso),
					),
				),
			tx
				.select({
					id: labSettlementActs.id,
					actNumber: labSettlementActs.actNumber,
					periodYm: labSettlementActs.periodYm,
					netPayableKopecks: labSettlementActs.netPayableKopecks,
					partnerId: dentalLabPartners.id,
					partnerName: dentalLabPartners.name,
					partnerInn: dentalLabPartners.inn,
				})
				.from(labSettlementActs)
				.innerJoin(dentalLabPartners, eq(dentalLabPartners.id, labSettlementActs.labPartnerId))
				.where(eq(labSettlementActs.organizationId, organizationId)),
		]);

		for (const inv of supInvoices) {
			const totalKop = toBigIntKopecks(inv.totalAmountKopecks ?? 0);
			const vatKop = toBigIntKopecks(inv.vatAmountKopecks ?? 0);
			const netKop = totalKop > vatKop ? totalKop - vatKop : 0n;
			const cpRef = `cp-sup-${inv.supplierInn || inv.supplierName}`;
			if (!counterpartySet.has(cpRef)) {
				counterpartySet.add(cpRef);
				counterparties.push({
					refId: cpRef,
					name: inv.supplierName,
					kind: "ЮридическоеЛицо",
					...(inv.supplierInn ? { inn: inv.supplierInn } : {}),
					anonymized: false,
				});
			}
			supplierReceipts.push({
				refId: `sup-inv-${inv.id}`,
				docNumber: inv.invoiceNumber,
				dateIso: inv.invoiceDate,
				counterpartyRefId: cpRef,
				kind: "supplier_invoice",
				netAmountKopecks: netKop,
				vatAmountKopecks: vatKop,
				totalAmountKopecks: totalKop,
				debitAccount: "10.01",
				creditAccount: "60.01",
			});
		}

		const startYm = options.startDateIso.slice(0, 7);
		const endYm = options.endDateIso.slice(0, 7);
		for (const act of labActs) {
			if (act.periodYm < startYm || act.periodYm > endYm) continue;
			const netKop = toBigIntKopecks(act.netPayableKopecks ?? 0);
			if (netKop <= 0n) continue;
			const cpRef = `cp-lab-${act.partnerId}`;
			if (!counterpartySet.has(cpRef)) {
				counterpartySet.add(cpRef);
				counterparties.push({
					refId: cpRef,
					name: act.partnerName,
					kind: "ЮридическоеЛицо",
					...(act.partnerInn ? { inn: act.partnerInn } : {}),
					anonymized: false,
				});
			}
			supplierReceipts.push({
				refId: `lab-act-${act.id}`,
				docNumber: act.actNumber,
				dateIso: options.endDateIso,
				counterpartyRefId: cpRef,
				kind: "lab_act",
				netAmountKopecks: netKop,
				vatAmountKopecks: 0n,
				totalAmountKopecks: netKop,
				debitAccount: "20.01",
				creditAccount: "60.01",
			});
		}
	}

	return generateEnterpriseData1cXml({
		organizationId,
		organizationName: orgRow?.name ?? "Стоматологическая клиника",
		organizationInn: orgRow?.inn ?? "0000000000",
		...(orgRow?.kpp ? { organizationKpp: orgRow.kpp } : {}),
		periodStartIso: options.startDateIso,
		periodEndIso: options.endDateIso,
		createdAtIso: new Date().toISOString(),
		counterparties,
		cashOrders,
		acquiringOps,
		retailSalesDocs,
		payrollDocs,
		supplierReceipts,
	});
}
