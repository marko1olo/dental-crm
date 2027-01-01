import { createHash } from "node:crypto";
import { formatDateKeyInTimeZone, resolveValidIanaTimeZone } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import {
	formatKopecksDecimalString,
	sumKopecksBigInt,
} from "../../../lib/moneyBigint.js";
import {
	EdoDocumentError,
	type GeneratedUpd503Result,
	type GenerateUpd503Input,
	type Upd503Party,
} from "./edoTypes.js";

const MAX_XML_BYTES = 12 * 1024 * 1024;
const FORBIDDEN_XML_CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;
const FORBIDDEN_XXE_DECL_RE = /<!(?:DOCTYPE|ENTITY|ELEMENT|ATTLIST|NOTATION)\b/i;
const FORBIDDEN_XXE_EXT_REF_RE = /<![^>]*\b(?:SYSTEM|PUBLIC)\b/i;
const FORBIDDEN_XXE_STYLESHEET_RE = /<\?xml-stylesheet\b/i;

export function escapeXml(raw: string): string {
	const cleaned = raw.replace(FORBIDDEN_XML_CONTROL_CHARS_RE, "");
	return cleaned
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

export function isoDateToRuDot(isoDate: string): string {
	const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
	if (!match) return isoDate.trim();
	return `${match[3]}.${match[2]}.${match[1]}`;
}

export function parseDecimalStrToKopecksBigInt(raw: string | undefined): bigint {
	if (!raw) return 0n;
	const cleaned = raw.trim().replace(/\s+/g, "").replace(",", ".");
	if (!cleaned) return 0n;
	const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(cleaned);
	if (!match) {
		throw new EdoDocumentError(
			"INVALID_UPD_AMOUNT",
			"Некорректное числовое значение суммы в УПД.",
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

	const tz = resolveValidIanaTimeZone(input.clinicTimeZone ?? DEFAULT_CLINIC_TIMEZONE);
	const todayIso = formatDateKeyInTimeZone(new Date(), tz);
	const docDateRu = isoDateToRuDot(input.documentDateIso);
	const infoDateRu = isoDateToRuDot(todayIso);
	const dateCompact = input.documentDateIso.replace(/-/g, "");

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

	const buyerInn = input.buyer.inn?.trim() ?? "";
	const sellerInn = input.seller.inn?.trim() ?? "";
	if (!input.fileId && (!buyerInn || !sellerInn)) {
		throw new EdoDocumentError(
			"MISSING_UPD_PARTY_INN",
			"Для формирования УПД 5.03 требуется ИНН продавца и покупателя (или явный идентификатор fileId).",
			400,
		);
	}

	const fileId =
		input.fileId ||
		`ON_NSCHFDOPPR_${buyerInn}_${sellerInn}_${dateCompact}_${input.documentNumber.replace(/[^A-Za-z0-9_-]/g, "")}`;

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

	// FNS Order No. ED-7-26/970@ (UPD 5.03): НаимЕдИзм and ПрТовРаб belong on <ДопСведТов>,
	// and when all lines are "без НДС", <СумНал>/<СумНалВсего> must emit <БезНДС>без НДС</БезНДС>.
	const allLinesVatExempt = input.lines.every((l) => l.vatRateLabel === "без НДС");
	input.lines.forEach((line, idx) => {
		const lineNo = line.lineNumber ?? idx + 1;
		const unitCode = line.unitCode || "796";
		const unitName = line.unitName || "шт";
		const itemTypeCode = line.itemTypeCode ?? "1";
		xmlLines.push(
			`      <СведТов НомСтр="${String(lineNo)}" НаимТов="${escapeXml(line.name)}" ОКЕИ_Тов="${escapeXml(unitCode)}" КолТов="${String(line.quantity)}" ЦенаТов="${formatKopecksDecimalString(line.unitPriceExclVatKopecks)}" СтТовБезНДС="${formatKopecksDecimalString(line.netExclVatKopecks)}" НалСт="${escapeXml(line.vatRateLabel)}" СтТовУчНал="${formatKopecksDecimalString(line.totalWithVatKopecks)}">`,
		);
		const skuAttr = line.sku ? ` КодТов="${escapeXml(line.sku)}" АртикулТов="${escapeXml(line.sku)}"` : "";
		const batchAttr = line.batchNumber ? ` НомерПарт="${escapeXml(line.batchNumber)}"` : "";
		const expAttr = line.expiryDateIso ? ` СрокГодн="${escapeXml(isoDateToRuDot(line.expiryDateIso))}"` : "";
		xmlLines.push(
			`        <ДопСведТов ПрТовРаб="${escapeXml(itemTypeCode)}" НаимЕдИзм="${escapeXml(unitName)}"${skuAttr}${batchAttr}${expAttr}/>`,
		);
		if (line.kizCodes && line.kizCodes.length > 0) {
			xmlLines.push("        <НомСредИдентТов>");
			for (const kiz of line.kizCodes) {
				xmlLines.push(`          <КИЗ>${escapeXml(kiz)}</КИЗ>`);
			}
			xmlLines.push("        </НомСредИдентТов>");
		}
		xmlLines.push("        <Акциз><БезАкциз>без акциза</БезАкциз></Акциз>");
		xmlLines.push(
			line.vatRateLabel === "без НДС"
				? "        <СумНал><БезНДС>без НДС</БезНДС></СумНал>"
				: `        <СумНал><СумНал>${formatKopecksDecimalString(line.vatAmountKopecks)}</СумНал></СумНал>`,
		);
		xmlLines.push("      </СведТов>");
	});

	xmlLines.push(
		`      <ВсегоОпл СтТовБезНДСВсего="${formatKopecksDecimalString(totalExclVatKopecks)}" СтТовУчНалВсего="${formatKopecksDecimalString(totalWithVatKopecks)}">`,
	);
	xmlLines.push(
		allLinesVatExempt && totalVatKopecks === 0n
			? "        <СумНалВсего><БезНДС>без НДС</БезНДС></СумНалВсего>"
			: `        <СумНалВсего><СумНал>${formatKopecksDecimalString(totalVatKopecks)}</СумНал></СумНалВсего>`,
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
