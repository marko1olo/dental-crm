import { createHash } from "node:crypto";
import {
	formatKopecksDecimalString,
	sumKopecksBigInt,
} from "../../../lib/moneyBigint.js";
import { buildPostingsForPackage } from "./enterpriseData1cPostings.pure.js";
import {
	ENTERPRISE_DATA_FORMAT_URI,
	ENTERPRISE_DATA_VERSION,
	EnterpriseData1cError,
	type EnterpriseData1cExportResult,
	type EnterpriseData1cPackageInput,
	EXCHANGE_MESSAGE_NS,
} from "./enterpriseData1cTypes.js";

const FORBIDDEN_XML_CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;

export function escapeXmlValue(raw: string): string {
	const cleaned = raw.replace(FORBIDDEN_XML_CONTROL_CHARS_RE, "");
	return cleaned
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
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
