/**
 * FNS Statutory XML Builder & Printable HTML Engine (Layer 3)
 * Compliance with Order of the FNS of Russia № ЕА-7-11/824@ (КНД 1184043 Версия 5.01 / КНД 1151156)
 */

import {
	calculatePercentDiscountKopecks,
	formatKopecksRu,
	kopecksToNumericString,
	kopecksToRubles,
	parseKopecks,
	rublesToKopecks,
	sumKopecks,
} from "../../money.js";
import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts } from "../../time/clinicTime.js";
import {
	calculateNdflRefundEstimateKopecks,
	FNS_KINSHIP_PRESETS,
	type FnsTaxPayload,
} from "../fnsSchema1151156.js";
import { isValidFnsIdentityDocTypeCode } from "../fnsIdentityDocument.js";
import {
	injectVisualSignatureStampIntoHtml,
	renderDigitalSignatureStampHtml,
} from "../../crypto/visualSignatureStamp.js";
import type {
	FnsNdflPrintSigningOptions,
	FnsNdflXmlResult,
} from "./types.js";
import {
	cleanDigits,
	escapeXmlAttr,
	formatFnsRuDate,
	generateFnsFileNameAndId,
	parseFio,
	preflightValidatePayload,
	rublesFromKopecks,
} from "./taxpayerValidator.js";

export type FnsXmlEncoding = "UTF-8" | "windows-1251";
export const FNS_XML_DEFAULT_SOFTWARE_VERSION = "Dente_FNS_Gateway_v1.0.0";
export const FNS_XML_FORMAT_VERSION = "5.01";

export interface BuildFnsKndXmlOptions {
	encoding?: FnsXmlEncoding | undefined;
}

const WINDOWS_1251_EXTRA_MAP = new Map<number, number>([
	[0x0402, 0x80], [0x0403, 0x81], [0x201a, 0x82], [0x0453, 0x83],
	[0x201e, 0x84], [0x2026, 0x85], [0x2020, 0x86], [0x2021, 0x87],
	[0x20ac, 0x88], [0x2030, 0x89], [0x0409, 0x8a], [0x2039, 0x8b],
	[0x040a, 0x8c], [0x040c, 0x8d], [0x040b, 0x8e], [0x040f, 0x8f],
	[0x0452, 0x90], [0x2018, 0x91], [0x2019, 0x92], [0x201c, 0x93],
	[0x201d, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97],
	[0x2122, 0x99], [0x0459, 0x9a], [0x203a, 0x9b], [0x045a, 0x9c],
	[0x045c, 0x9d], [0x045b, 0x9e], [0x045f, 0x9f], [0x00a0, 0xa0],
	[0x040e, 0xa1], [0x045e, 0xa2], [0x0408, 0xa3], [0x00a4, 0xa4],
	[0x0490, 0xa5], [0x00a6, 0xa6], [0x00a7, 0xa7], [0x0401, 0xa8],
	[0x00a9, 0xa9], [0x0404, 0xaa], [0x00ab, 0xab], [0x00ac, 0xac],
	[0x00ad, 0xad], [0x00ae, 0xae], [0x0407, 0xaf], [0x00b0, 0xb0],
	[0x00b1, 0xb1], [0x0406, 0xb2], [0x0456, 0xb3], [0x0491, 0xb4],
	[0x00b5, 0xb5], [0x00b6, 0xb6], [0x00b7, 0xb7], [0x0451, 0xb8],
	[0x2116, 0xb9], [0x0454, 0xba], [0x00bb, 0xbb], [0x0458, 0xbc],
	[0x0405, 0xbd], [0x0455, 0xbe], [0x0457, 0xbf],
]);

/** Кодирование XML-документа ФНС в однобайтовую кодировку Windows-1251 (CP1251). */
export function encodeFnsXmlWindows1251(xmlContent: string): Uint8Array {
	const bytes = new Uint8Array(xmlContent.length);
	for (let i = 0; i < xmlContent.length; i++) {
		const code = xmlContent.charCodeAt(i);
		if (code < 0x80) {
			bytes[i] = code;
		} else if (code >= 0x0410 && code <= 0x044f) {
			bytes[i] = code - 0x0350;
		} else {
			bytes[i] = WINDOWS_1251_EXTRA_MAP.get(code) ?? 0x3f;
		}
	}
	return bytes;
}

/**
 * Проверяет, что каждый символ XML представим в Windows-1251 без потерь ('?' — только если исходный символ '?').
 */
export function findUnencodableWindows1251Chars(xmlContent: string): string[] {
	const bad: string[] = [];
	for (let i = 0; i < xmlContent.length; i++) {
		const ch = xmlContent[i];
		if (!ch) continue;
		const code = ch.charCodeAt(0);
		if (code < 0x80) continue;
		if (code >= 0x0410 && code <= 0x044f) continue;
		if (WINDOWS_1251_EXTRA_MAP.has(code)) continue;
		if (!bad.includes(ch)) {
			bad.push(ch);
		}
	}
	return bad;
}

/**
 * Основной генератор XML по Приказу ФНС России № ЕА-7-11/824@ (КНД 1184043 Версия 5.01).
 * Полностью типизированный, с точным расчетом в целочисленных копейках.
 */
export function buildFnsKnd1151156Xml(
	payload: FnsTaxPayload,
	customUuid?: string,
	options?: BuildFnsKndXmlOptions,
): FnsNdflXmlResult {
	const preflightIssues = preflightValidatePayload(payload);
	const isValidForSubmission = !preflightIssues.some((issue) => issue.severity === "error");

	const rawTaxOffice = cleanDigits(payload.taxInspectionCode || "");
	const taxOffice = /^\d{4}$/.test(rawTaxOffice) ? rawTaxOffice : "";
	const docDateFormatted = formatFnsRuDate(payload.documentDate);
	const currentClinicYear = getClinicWallClockParts(new Date(), DEFAULT_CLINIC_TIMEZONE).year;
	const taxYear = String(payload.taxYear || currentClinicYear).slice(0, 4);
	const certKind = payload.certificateKind || "1";
	const corrNumber = payload.correctionNumber ?? (certKind === "1" ? 0 : 1);
	const progVersion = payload.softwareVersion || FNS_XML_DEFAULT_SOFTWARE_VERSION;

	const clinicInn = cleanDigits(payload.clinic.inn);
	const clinicKpp = payload.clinic.kpp ? cleanDigits(payload.clinic.kpp) : undefined;
	const clinicOgrn = cleanDigits(payload.clinic.ogrn);

	const { fileName, fileId } = generateFnsFileNameAndId(
		taxOffice,
		clinicInn,
		clinicKpp,
		docDateFormatted,
		customUuid,
		payload.filePrefix || "NO_MEDOPL",
	);

	// 1. Блок медицинской организации / ИП (<СвОргМ>)
	let orgBlockXml = "";
	if (payload.clinic.isIndividualEntrepreneur || clinicInn.length === 12) {
		if (
			!payload.clinic.ipFullName ||
			!payload.clinic.ipFullName.family?.trim() ||
			!payload.clinic.ipFullName.given?.trim()
		) {
			throw new Error(
				"Не указано ФИО индивидуального предпринимателя в реквизитах клиники для справки ФНС",
			);
		}
		const ipFio = payload.clinic.ipFullName;
		const patronymicAttr = ipFio.patronymic
			? ` Отчество="${escapeXmlAttr(ipFio.patronymic)}"`
			: "";
		const licenseIssuerAttr = payload.clinic.license?.issuer
			? ` КемВыд="${escapeXmlAttr(payload.clinic.license.issuer)}"`
			: "";
		const licenseXml = payload.clinic.license
			? `\n        <Лицензия НомЛиц="${escapeXmlAttr(payload.clinic.license.number)}" ДатаЛиц="${formatFnsRuDate(payload.clinic.license.date)}"${licenseIssuerAttr}/>`
			: "";

		orgBlockXml = `    <СвОргМ>
      <СвИП ИННФЛ="${clinicInn}" ОГРНИП="${clinicOgrn}">
        <ФИО Фамилия="${escapeXmlAttr(ipFio.family)}" Имя="${escapeXmlAttr(ipFio.given)}"${patronymicAttr}/>${licenseXml}
      </СвИП>
    </СвОргМ>`;
	} else {
		const licenseIssuerAttr = payload.clinic.license?.issuer
			? ` КемВыд="${escapeXmlAttr(payload.clinic.license.issuer)}"`
			: "";
		const licenseXml = payload.clinic.license
			? `\n        <Лицензия НомЛиц="${escapeXmlAttr(payload.clinic.license.number)}" ДатаЛиц="${formatFnsRuDate(payload.clinic.license.date)}"${licenseIssuerAttr}/>`
			: "";

		const kppAttr = clinicKpp ? `\n                КПП="${clinicKpp}"` : "";
		orgBlockXml = `    <СвОргМ>
      <СвОргЮЛ НаимОрг="${escapeXmlAttr(payload.clinic.name || payload.clinic.organizationName || "")}" 
                ИННЮЛ="${clinicInn}"${kppAttr}
                ОГРН="${clinicOgrn}">${licenseXml}
      </СвОргЮЛ>
    </СвОргМ>`;
	}

	// 2. Блок налогоплательщика (<СвФЛ>)
	const payer = payload.payer;
	const payerInnClean = cleanDigits(payer.inn);
	const payerSnilsClean = cleanDigits(payer.snils);
	const payerBirthFormatted = formatFnsRuDate(payer.birthDate);

	let payerAttrs = `ДатаРожд="${payerBirthFormatted}"`;
	if (payerInnClean && payerInnClean.length === 12) {
		payerAttrs = `ИННФЛ="${payerInnClean}" ${payerAttrs}`;
	}
	if (payerSnilsClean && payerSnilsClean.length === 11) {
		payerAttrs = `СНИЛС="${payerSnilsClean}" ${payerAttrs}`;
	}

	const payerPatronymicAttr = payer.fullName.patronymic
		? ` Отчество="${escapeXmlAttr(payer.fullName.patronymic)}"`
		: "";

	let payerDocXml = "";
	if (payer.identityDocument && payer.identityDocument.seriesAndNumber) {
		const payerDocCode = payer.identityDocument.docTypeCode?.trim() ?? "";
		if (!isValidFnsIdentityDocTypeCode(payerDocCode)) {
			throw new Error(
				"Для налогоплательщика указан документ личности без допустимого кода вида документа ФНС (21, 03, 07, 10, 12, 14 или 91).",
			);
		}
		const docDateAttr = payer.identityDocument.issueDate
			? ` ДатаДок="${formatFnsRuDate(payer.identityDocument.issueDate)}"`
			: "";
		const docIssuerAttr = payer.identityDocument.issuedBy
			? ` КемВыд="${escapeXmlAttr(payer.identityDocument.issuedBy)}"`
			: "";
		payerDocXml = `\n      <УдЛичнФЛ КодВидДок="${escapeXmlAttr(payerDocCode)}" СерНомДок="${escapeXmlAttr(payer.identityDocument.seriesAndNumber)}"${docDateAttr}${docIssuerAttr}/>`;
	}

	const payerBlockXml = `    <СвФЛ ${payerAttrs}>
      <ФИО Фамилия="${escapeXmlAttr(payer.fullName.family)}" Имя="${escapeXmlAttr(payer.fullName.given)}"${payerPatronymicAttr}/>${payerDocXml}
    </СвФЛ>`;

	// 3. Блок сведений о пациенте (<СвПациент>)
	const patient = payload.patient;
	let patientBlockXml = "";
	if (patient.patientKinshipCode === "1") {
		patientBlockXml = '    <СвПациент ПризнПац="1"/>';
	} else {
		let patientAttrs = `ПризнПац="${patient.patientKinshipCode}"`;
		const patInn = cleanDigits(patient.inn);
		const patSnils = cleanDigits(patient.snils);
		if (patInn && patInn.length === 12) patientAttrs += ` ИННФЛ="${patInn}"`;
		if (patSnils && patSnils.length === 11) patientAttrs += ` СНИЛС="${patSnils}"`;
		if (patient.birthDate) {
			patientAttrs += ` ДатаРожд="${formatFnsRuDate(patient.birthDate)}"`;
		}

		let patientFioXml = "";
		if (patient.fullName) {
			const patPatrAttr = patient.fullName.patronymic
				? ` Отчество="${escapeXmlAttr(patient.fullName.patronymic)}"`
				: "";
			patientFioXml = `\n      <ФИО Фамилия="${escapeXmlAttr(patient.fullName.family)}" Имя="${escapeXmlAttr(patient.fullName.given)}"${patPatrAttr}/>`;
		}

		let patientDocXml = "";
		if (patient.identityDocument && patient.identityDocument.seriesAndNumber) {
			const patientDocCode = patient.identityDocument.docTypeCode?.trim() ?? "";
			if (!isValidFnsIdentityDocTypeCode(patientDocCode)) {
				throw new Error(
					"Для пациента указан документ личности без допустимого кода вида документа ФНС (21, 03, 07, 10, 12, 14 или 91).",
				);
			}
			const docDateAttr = patient.identityDocument.issueDate
				? ` ДатаДок="${formatFnsRuDate(patient.identityDocument.issueDate)}"`
				: "";
			const docIssuerAttr = patient.identityDocument.issuedBy
				? ` КемВыд="${escapeXmlAttr(patient.identityDocument.issuedBy)}"`
				: "";
			patientDocXml = `\n      <УдЛичнФЛ КодВидДок="${escapeXmlAttr(patientDocCode)}" СерНомДок="${escapeXmlAttr(patient.identityDocument.seriesAndNumber)}"${docDateAttr}${docIssuerAttr}/>`;
		}

		patientBlockXml = `    <СвПациент ${patientAttrs}>${patientFioXml}${patientDocXml}
    </СвПациент>`;
	}

	// 4. Блок расходов (<СведРасхУсл>) — копеечный подсчет
	let code1Kopecks = 0;
	let code2Kopecks = 0;

	if (payload.receipts && payload.receipts.length > 0) {
		const code1Receipts = payload.receipts.filter((r) => r.deductionCode === "1");
		const code2Receipts = payload.receipts.filter((r) => r.deductionCode === "2");
		code1Kopecks = sumKopecks(
			code1Receipts.map((r) => r.amountKopecks ?? parseKopecks(r.amountRub)),
		);
		code2Kopecks = sumKopecks(
			code2Receipts.map((r) => r.amountKopecks ?? parseKopecks(r.amountRub)),
		);
	} else {
		code1Kopecks =
			payload.expenses.code1AmountKopecks ??
			(payload.expenses.code1AmountRub != null
				? parseKopecks(payload.expenses.code1AmountRub)
				: 0);
		code2Kopecks =
			payload.expenses.code2AmountKopecks ??
			(payload.expenses.code2AmountRub != null
				? parseKopecks(payload.expenses.code2AmountRub)
				: 0);
	}

	const totalKopecks = code1Kopecks + code2Kopecks;
	const expenseNodes: string[] = [];

	if (code1Kopecks > 0) {
		expenseNodes.push(
			`    <СведРасхУсл КодУслуг="1" СумОпл="${kopecksToNumericString(code1Kopecks)}"/>`,
		);
	}
	if (code2Kopecks > 0) {
		expenseNodes.push(
			`    <СведРасхУсл КодУслуг="2" СумОпл="${kopecksToNumericString(code2Kopecks)}"/>`,
		);
	}
	if (expenseNodes.length === 0) {
		expenseNodes.push('    <СведРасхУсл КодУслуг="1" СумОпл="0.00"/>');
	}

	// 5. Блок подписанта (<Подписант>)
	const rawSigner = payload.signatory || payload.signer;
	const rawSignatoryRole = rawSigner
		? "signatoryRole" in rawSigner && rawSigner.signatoryRole
			? rawSigner.signatoryRole
			: "signerType" in rawSigner && rawSigner.signerType
				? rawSigner.signerType
				: "1"
		: "1";
	const signatoryRole: "1" | "2" = rawSignatoryRole === "2" ? "2" : "1";
	const signatory = rawSigner
		? {
				signatoryRole,
				fullName: rawSigner.fullName,
				snils: rawSigner.snils || payload.clinic.directorSnils,
				powerOfAttorneyNumber: "powerOfAttorneyNumber" in rawSigner ? rawSigner.powerOfAttorneyNumber : undefined,
		  }
		: {
				signatoryRole: "1" as const,
				fullName: parseFio(payload.clinic.directorName || ""),
				snils: payload.clinic.directorSnils,
				powerOfAttorneyNumber: undefined,
		  };
	const signSnils = cleanDigits(signatory.snils);
	const signSnilsAttr = signSnils && signSnils.length === 11 ? ` СНИЛС="${signSnils}"` : "";
	const signPatronymicAttr = signatory.fullName.patronymic
		? ` Отчество="${escapeXmlAttr(signatory.fullName.patronymic)}"`
		: "";
	const signRepXml =
		signatory.signatoryRole === "2" && signatory.powerOfAttorneyNumber
			? `\n      <СвПред НомДовер="${escapeXmlAttr(signatory.powerOfAttorneyNumber)}"/>`
			: "";

	const signatoryBlockXml = `    <Подписант ПрПодп="${signatory.signatoryRole}"${signSnilsAttr}>
      <ФИО Фамилия="${escapeXmlAttr(signatory.fullName.family)}" Имя="${escapeXmlAttr(signatory.fullName.given)}"${signPatronymicAttr}/>${signRepXml}
    </Подписант>`;

	// Сборка XML
	const resolvedDocNumber = payload.documentNumber || payload.certificateNumber || "1";
	const xmlEncoding: FnsXmlEncoding = options?.encoding === "windows-1251" ? "windows-1251" : "UTF-8";
	const xmlContent = `<?xml version="1.0" encoding="${xmlEncoding}"?>
<Файл ИдФайл="${fileId}" 
      ВерсПрог="${escapeXmlAttr(progVersion)}" 
      ВерсФорм="${FNS_XML_FORMAT_VERSION}">
  <Документ КНД="1184043" 
            ДатаДок="${docDateFormatted}" 
            НомСпр="${escapeXmlAttr(resolvedDocNumber)}" 
            ГодУсл="${taxYear}" 
            ПризнСпр="${certKind}" 
            НомКорр="${corrNumber}">
${orgBlockXml}
${payerBlockXml}
${patientBlockXml}
${expenseNodes.join("\n")}
${signatoryBlockXml}
  </Документ>
</Файл>`;

	// Расчет 13% / 15% / 18% / 20% / 22% вычетов строго в целых копейках
	const code1Rub = rublesFromKopecks(code1Kopecks);
	const code2Rub = rublesFromKopecks(code2Kopecks);
	const totalRub = rublesFromKopecks(totalKopecks);

	const taxYearNum = Number(taxYear);
	const ndflCalc = calculateNdflRefundEstimateKopecks({
		code1Kopecks,
		code2Kopecks,
		taxYear: Number.isFinite(taxYearNum) ? taxYearNum : currentClinicYear,
	});
	const tier13 = ndflCalc.byRate.find((t) => t.ratePercent === 13);
	const tier15 = ndflCalc.byRate.find((t) => t.ratePercent === 15);
	const estimatedTaxRefundRub = kopecksToRubles(
		tier13?.totalRefundKopecks ?? ndflCalc.totalRefundKopecks,
	);
	const estimatedTaxRefund15Rub = kopecksToRubles(
		tier15?.totalRefundKopecks ?? ndflCalc.totalRefundKopecks,
	);

	return {
		xmlContent,
		fileName,
		fileId,
		code1Kopecks,
		code2Kopecks,
		totalKopecks,
		code1Rub,
		code2Rub,
		totalRub,
		estimatedTaxRefundRub,
		estimatedTaxRefund15Rub,
		preflightIssues,
		isValidForSubmission,
	};
}

/** Алиас для совместимости с существующими компонентами */
export const generateFnsNdflXml = buildFnsKnd1151156Xml;

/**
 * Валидация сформированного XML по базовым инвариантам XSD ФНС (5.01).
 */
export function validateFnsNdflXmlStructure(xmlContent: string): {
	isValid: boolean;
	errors: string[];
} {
	const errors: string[] = [];
	if (!xmlContent || !xmlContent.trim()) {
		return { isValid: false, errors: ["XML контент пуст"] };
	}

	const hasValidProlog =
		xmlContent.includes('<?xml version="1.0" encoding="UTF-8"?>') ||
		xmlContent.includes('<?xml version="1.0" encoding="windows-1251"?>');
	if (!hasValidProlog) {
		errors.push("Отсутствует стандартный XML-пролог (UTF-8 или windows-1251)");
	}
	if (!xmlContent.includes("<Файл") || !xmlContent.includes("</Файл>")) {
		errors.push("Отсутствует корневой тег <Файл>");
	}
	if (!xmlContent.includes('ВерсФорм="5.01"')) {
		errors.push("Версия формата должна быть 5.01");
	}
	if (!xmlContent.includes("<Документ") || !xmlContent.includes("</Документ>")) {
		errors.push("Отсутствует секция <Документ>");
	}
	if (!xmlContent.includes('КНД="1184043"')) {
		errors.push('Отсутствует атрибут КНД="1184043"');
	}
	if (!xmlContent.includes("<СвОргМ>") || (!xmlContent.includes("<СвОргЮЛ") && !xmlContent.includes("<СвИП"))) {
		errors.push("Отсутствует блок медицинской организации (<СвОргМ> / <СвОргЮЛ> / <СвИП>)");
	}
	if (!xmlContent.includes("<СвФЛ")) {
		errors.push("Отсутствует блок сведений о налогоплательщике (<СвФЛ>)");
	}
	if (!xmlContent.includes("<СвПациент")) {
		errors.push("Отсутствует блок сведений о пациенте (<СвПациент>)");
	}
	if (!xmlContent.includes("<СведРасхУсл")) {
		errors.push("Отсутствует блок сведений о расходах (<СведРасхУсл>)");
	}
	if (!xmlContent.includes("<Подписант")) {
		errors.push("Отсутствует блок сведений о подписанте (<Подписант>)");
	}

	const orderedTags = ["<СвОргМ>", "<СвФЛ", "<СвПациент", "<СведРасхУсл", "<Подписант"];
	let lastIdx = -1;
	for (const tag of orderedTags) {
		const idx = xmlContent.indexOf(tag);
		if (idx !== -1) {
			if (idx < lastIdx) {
				errors.push(`Нарушен порядок следования тегов XSD 5.01 вокруг ${tag}`);
			}
			lastIdx = idx;
		}
	}

	for (const token of ["undefined", "NaN", "Infinity", "[object Object]"]) {
		if (xmlContent.includes(token)) {
			errors.push(`XML содержит некорректное техническое значение "${token}"`);
		}
	}

	// XSD 5.01: проверка профиля организации (<СвОргЮЛ> для ООО vs <СвИП> для ИП)
	const hasUlBlock = xmlContent.includes("<СвОргЮЛ");
	const hasIpBlock = xmlContent.includes("<СвИП");
	if (hasUlBlock) {
		if (!/ИННЮЛ="\d{10}"/.test(xmlContent)) {
			errors.push("XSD 5.01: блок <СвОргЮЛ> обязан содержать 10-значный ИННЮЛ");
		}
		if (!/ОГРН="\d{13}"/.test(xmlContent)) {
			errors.push("XSD 5.01: блок <СвОргЮЛ> обязан содержать 13-значный ОГРН");
		}
		if (/КПП="[^"]*"/.test(xmlContent) && !/КПП="\d{9}"/.test(xmlContent)) {
			errors.push("XSD 5.01: КПП юридического лица обязан состоять из 9 цифр");
		}
	}
	if (hasIpBlock) {
		if (!/ИННФЛ="\d{12}"/.test(xmlContent)) {
			errors.push("XSD 5.01: блок <СвИП> обязан содержать 12-значный ИННФЛ");
		}
		if (!/ОГРНИП="\d{15}"/.test(xmlContent)) {
			errors.push("XSD 5.01: блок <СвИП> обязан содержать 15-значный ОГРНИП");
		}
		if (!/<СвИП[\s\S]*?<ФИО\s+[^>]*Фамилия="[^"]+"[^>]*Имя="[^"]+"/.test(xmlContent)) {
			errors.push("XSD 5.01: блок <СвИП> обязан содержать <ФИО Фамилия=... Имя=...>");
		}
	}

	// XSD 5.01: проверка форматов сумм N(14.2) и НомКорр
	const amountMatches = [...xmlContent.matchAll(/СумОпл="([^"]*)"/g)];
	for (const m of amountMatches) {
		if (!/^\d+\.\d{2}$/.test(m[1] ?? "")) {
			errors.push(`XSD 5.01: некорректный формат суммы СумОпл="${m[1]}" (ожидается N.NN)`);
		}
	}
	const corrMatch = /НомКорр="(\d+)"/.exec(xmlContent);
	const kindMatch = /ПризнСпр="([123])"/.exec(xmlContent);
	if (corrMatch && kindMatch) {
		const corr = Number(corrMatch[1]);
		const kind = kindMatch[1];
		if (kind === "1" && corr !== 0) {
			errors.push("XSD 5.01: первичная справка (ПризнСпр=\"1\") обязана иметь НомКорр=\"0\"");
		}
		if (kind === "2" && (corr < 1 || corr > 998)) {
			errors.push("XSD 5.01: корректирующая справка (ПризнСпр=\"2\") обязана иметь НомКорр от 1 до 998");
		}
		if (kind === "3" && corr !== 999) {
			errors.push("XSD 5.01: аннулирующая справка (ПризнСпр=\"3\") обязана иметь НомКорр=\"999\"");
		}
	}

	if (xmlContent.includes('encoding="windows-1251"')) {
		const unencodable = findUnencodableWindows1251Chars(xmlContent);
		if (unencodable.length > 0) {
			errors.push(
				`XML содержит символы вне кодировки windows-1251 (риск замены на '?'): ${unencodable.join(", ")}`,
			);
		}
	}

	return {
		isValid: errors.length === 0,
		errors,
	};
}

/**
 * Генерация официальной печатной формы A4 "Справка об оплате медицинских услуг"
 * (Приложение № 1 к приказу ФНС России от 08.11.2023 № ЕА-7-11/824@ / форма по КНД 1151156).
 */
export function generateFnsNdflPrintHtml(
	payload: FnsTaxPayload,
	signingOptions?: FnsNdflPrintSigningOptions | boolean | undefined,
): string {
	const calculation = buildFnsKnd1151156Xml(payload);
	const docDate = formatFnsRuDate(payload.documentDate);
	const payer = payload.payer;
	const patient = payload.patient;
	const clinic = payload.clinic;

	const payerFio = `${payer.fullName.family} ${payer.fullName.given} ${payer.fullName.patronymic || ""}`.trim();
	const patientFio =
		patient.patientKinshipCode === "1"
			? payerFio
			: `${patient.fullName?.family || ""} ${patient.fullName?.given || ""} ${patient.fullName?.patronymic || ""}`.trim();

	const kinshipLabel =
		FNS_KINSHIP_PRESETS[patient.patientKinshipCode]?.label || "Лично (пациент)";

	const receiptsRows = (payload.receipts || [])
		.map(
			(r, idx) => `
      <tr>
        <td style="text-align: center; padding: 5px; border: 1px solid #000000;">${idx + 1}</td>
        <td style="padding: 5px; border: 1px solid #000000;">${formatFnsRuDate(r.receiptDate)}</td>
        <td style="padding: 5px; border: 1px solid #000000;">${escapeXmlAttr(r.receiptNumber)}${r.fiscalDocumentNumber ? ` (ФД ${escapeXmlAttr(r.fiscalDocumentNumber)})` : ""}</td>
        <td style="padding: 5px; border: 1px solid #000000;">${escapeXmlAttr(r.serviceName)}</td>
        <td style="text-align: center; font-weight: bold; padding: 5px; border: 1px solid #000000;">${r.deductionCode}</td>
        <td style="text-align: right; font-weight: bold; padding: 5px; border: 1px solid #000000;">${formatKopecksRu(parseKopecks(r.amountRub))}</td>
      </tr>`,
		)
		.join("");

	const taxYearNumber = Number(payload.taxYear);
	const taxScaleHint =
		taxYearNumber >= 2025
			? "по ставке НДФЛ 13% (прогрессивная шкала с 2025 г.: 13% / 15% / 18% / 20% / 22% по ст. 224 НК РФ)"
			: "по ставке НДФЛ 13% (15% при доходе свыше 5 млн ₽)";
	const directorCaption = clinic.directorName?.trim() || "____________________";
	const clinicDisplayName = clinic.name?.trim() || clinic.organizationName?.trim() || "________________________________________";
	const corrNum = payload.correctionNumber ?? (payload.certificateKind === "1" || !payload.certificateKind ? 0 : 1);

	let html = `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <title>Справка об оплате медицинских услуг (КНД 1151156) — ${escapeXmlAttr(payload.documentNumber)}</title>
  <style>
    @page { size: A4 portrait; margin: 15mm 15mm 15mm 20mm; }
    * { box-sizing: border-box; }
    body { font-family: "PT Astra Serif", "Times New Roman", Times, serif; font-size: 11pt; line-height: 1.3; color: #000000; background: #ffffff; margin: 0; padding: 16px; }
    .knd-page { background: #ffffff; color: #000000; }
    .page-2 { page-break-before: always; break-before: page; padding-top: 8px; }
    .header-bar { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 10px; border-bottom: 1.5px solid #000000; padding-bottom: 8px; }
    .knd-badge { font-family: "Courier New", Courier, monospace; font-size: 12pt; font-weight: bold; background: #ffffff; color: #000000; padding: 3px 8px; border: 1px solid #000000; }
    .title-box { text-align: center; margin: 12px 0; }
    .title-box h1 { font-size: 13pt; font-weight: bold; margin: 0 0 4px 0; color: #000000; }
    .title-box h2 { font-size: 10pt; font-weight: normal; margin: 0; color: #000000; }
    .section-title { font-size: 10pt; font-weight: bold; background: #ffffff; color: #000000; padding: 4px 6px; border: 1px solid #000000; margin-top: 12px; margin-bottom: 6px; }
    .grid-table { width: 100%; border-collapse: collapse; margin-bottom: 8px; font-size: 10pt; }
    .grid-table td { padding: 4px 6px; vertical-align: top; border: 1px solid #000000; color: #000000; }
    .grid-table td.label { width: 38%; font-weight: normal; }
    .grid-table td.value { width: 62%; font-weight: bold; }
    .receipts-table { width: 100%; border-collapse: collapse; margin-top: 6px; margin-bottom: 12px; font-size: 9pt; }
    .receipts-table th { background: #ffffff; color: #000000; border: 1px solid #000000; padding: 5px; text-align: left; font-weight: bold; }
    .summary-card { background: #ffffff; border: 1.5px solid #000000; padding: 8px 12px; margin: 10px 0; display: flex; justify-content: space-between; align-items: center; color: #000000; }
    .summary-card .sum-num { font-size: 12pt; font-weight: bold; color: #000000; }
    .signatures { display: flex; justify-content: space-between; margin-top: 24px; padding-top: 10px; page-break-inside: avoid; }
    .sign-col { width: 45%; }
    .sign-line { border-bottom: 1px solid #000000; height: 28px; margin-bottom: 4px; }
    .sign-caption { font-size: 8.5pt; color: #000000; text-align: center; }
    .page-meta-bar { display: flex; justify-content: space-between; border-bottom: 1px solid #000000; padding-bottom: 4px; margin-bottom: 10px; font-size: 9pt; }
    @media print {
      body { padding: 0; }
      .no-print { display: none; }
    }
  </style>
</head>
<body>
  <div class="knd-page page-1">
    <div class="header-bar">
      <div>
        <div style="font-weight: bold; font-size: 11pt;">${escapeXmlAttr(clinicDisplayName)}</div>
        <div style="font-size: 9pt;">${clinic.license?.number ? `Лицензия: № ${escapeXmlAttr(clinic.license.number)}${clinic.license?.date ? ` от ${formatFnsRuDate(clinic.license.date)}` : ""}` : "Лицензия: ________________________"}</div>
      </div>
      <div style="text-align: right;">
        <div style="font-size: 8pt; margin-bottom: 2px;">Приложение № 1 к приказу ФНС России от 08.11.2023 № ЕА-7-11/824@</div>
        <div class="knd-badge">Форма по КНД 1151156</div>
        <div style="font-size: 8pt; margin-top: 2px;">Приказ ФНС № ЕА-7-11/824@ • Стр. 001</div>
      </div>
    </div>

    <div class="title-box">
      <h1>СПРАВКА ОБ ОПЛАТЕ МЕДИЦИНСКИХ УСЛУГ</h1>
      <h2>для представления в налоговые органы Российской Федерации</h2>
      <div style="margin-top: 6px; font-weight: bold; font-size: 10.5pt;">
        Номер справки: ${escapeXmlAttr(payload.documentNumber || "1")} | Номер корректировки: ${corrNum} | Отчетный год: ${payload.taxYear} | Дата составления: ${docDate} г.
      </div>
    </div>

    <div class="section-title">1. Сведения о медицинской организации / индивидуальном предпринимателе</div>
    <table class="grid-table">
      <tr>
        <td class="label">Полное наименование:</td>
        <td class="value">${escapeXmlAttr(clinicDisplayName)}</td>
      </tr>
      <tr>
        <td class="label">ИНН / КПП:</td>
        <td class="value">${clinic.inn || "____________"}${clinic.kpp ? ` / ${clinic.kpp}` : ""}</td>
      </tr>
      <tr>
        <td class="label">ОГРН / ОГРНИП:</td>
        <td class="value">${clinic.ogrn || "_______________"}</td>
      </tr>
    </table>

    <div class="section-title">2. Сведения о физическом лице, оплатившем медицинские услуги (налогоплательщике)</div>
    <table class="grid-table">
      <tr>
        <td class="label">ФИО налогоплательщика:</td>
        <td class="value">${escapeXmlAttr(payerFio || "________________________________________")}</td>
      </tr>
      <tr>
        <td class="label">ИНН / СНИЛС налогоплательщика:</td>
        <td class="value">${payer.inn || "Не указан (идентификация по документу)"}${payer.snils ? ` / СНИЛС: ${escapeXmlAttr(payer.snils)}` : ""}</td>
      </tr>
      <tr>
        <td class="label">Дата рождения:</td>
        <td class="value">${payer.birthDate ? formatFnsRuDate(payer.birthDate) : "__.__.____"}</td>
      </tr>
      ${
			payer.identityDocument
				? `<tr>
        <td class="label">Документ, удостоверяющий личность${payer.identityDocument.docTypeCode?.trim() ? ` (код ${escapeXmlAttr(payer.identityDocument.docTypeCode.trim())})` : ""}:</td>
        <td class="value">Серия и номер: ${escapeXmlAttr(payer.identityDocument.seriesAndNumber)}${payer.identityDocument.issueDate ? `, выдан ${formatFnsRuDate(payer.identityDocument.issueDate)}` : ""}</td>
      </tr>`
				: ""
		}
    </table>

    <div class="section-title">3. Сумма расходов по оказанным медицинским услугам</div>
    <table class="grid-table">
      <tr>
        <td class="label">Код услуги «1» (обычное лечение):</td>
        <td class="value">${formatKopecksRu(calculation.code1Kopecks)}</td>
      </tr>
      <tr>
        <td class="label">Код услуги «2» (дорогостоящее лечение):</td>
        <td class="value">${formatKopecksRu(calculation.code2Kopecks)}</td>
      </tr>
      <tr>
        <td class="label">ИТОГО ОПЛАЧЕНО:</td>
        <td class="value">${formatKopecksRu(calculation.totalKopecks)}</td>
      </tr>
    </table>

    <div class="summary-card">
      <div>
        <div style="font-weight: bold; font-size: 10pt;">Справочный расчет налогового вычета (${escapeXmlAttr(taxScaleHint)}):</div>
        <div style="font-size: 8.5pt;">По ст. 219 Налогового кодекса РФ (лимит 150 000 ₽ по коду «1», без лимита по коду «2»)</div>
      </div>
      <div class="sum-num">${formatKopecksRu(parseKopecks(calculation.estimatedTaxRefundRub))}</div>
    </div>

    <div class="signatures">
      <div class="sign-col">
        <div>Руководитель организации / уполномоченное лицо:</div>
        <div class="sign-line"></div>
        <div class="sign-caption">(подпись, расшифровка: ${escapeXmlAttr(directorCaption)})</div>
      </div>
      <div class="sign-col">
        <div style="text-align: right;">М.П. (при наличии печати)</div>
        <div class="sign-line"></div>
        <div class="sign-caption">Дата выдачи: ${docDate} г.</div>
      </div>
    </div>
  </div>

  <div class="knd-page page-2">
    <div class="page-meta-bar">
      <div>Стр. 002 | Форма по КНД 1151156</div>
      <div>Справка № ${escapeXmlAttr(payload.documentNumber || "1")} от ${docDate} г. (за ${payload.taxYear} год)</div>
    </div>

    <div class="section-title">4. Сведения о физическом лице, которому оказаны медицинские услуги (пациенте)</div>
    <table class="grid-table">
      <tr>
        <td class="label">Налогоплательщик и пациент являются одним лицом:</td>
        <td class="value">${patient.patientKinshipCode === "1" ? "1 (Да)" : `0 (Нет, ${escapeXmlAttr(kinshipLabel)})`}</td>
      </tr>
      <tr>
        <td class="label">ФИО пациента:</td>
        <td class="value">${escapeXmlAttr(patientFio || "________________________________________")}</td>
      </tr>
      <tr>
        <td class="label">Дата рождения пациента:</td>
        <td class="value">${patient.patientKinshipCode === "1" ? (payer.birthDate ? formatFnsRuDate(payer.birthDate) : "__.__.____") : patient.birthDate ? formatFnsRuDate(patient.birthDate) : "__.__.____"}</td>
      </tr>
      ${
			patient.patientKinshipCode !== "1" && patient.identityDocument
				? `<tr>
        <td class="label">Документ пациента${patient.identityDocument.docTypeCode?.trim() ? ` (код ${escapeXmlAttr(patient.identityDocument.docTypeCode.trim())})` : ""}:</td>
        <td class="value">${escapeXmlAttr(patient.identityDocument.seriesAndNumber)}</td>
      </tr>`
				: ""
		}
    </table>

    <div class="section-title">5. Реестр фискальных чеков и оказанных услуг</div>
    <table class="receipts-table">
      <thead>
        <tr>
          <th style="width: 28px; text-align: center;">№</th>
          <th style="width: 82px;">Дата</th>
          <th style="width: 140px;">Чек / ФД</th>
          <th>Наименование медицинской услуги</th>
          <th style="width: 48px; text-align: center;">Код</th>
          <th style="width: 100px; text-align: right;">Сумма</th>
        </tr>
      </thead>
      <tbody>
        ${receiptsRows || '<tr><td colspan="6" style="text-align: center; padding: 10px;">Чеки за период не приложены</td></tr>'}
      </tbody>
    </table>

    <div class="signatures">
      <div class="sign-col">
        <div>Достоверность и полноту сведений на странице 2 подтверждаю:</div>
        <div class="sign-line"></div>
        <div class="sign-caption">(подпись уполномоченного лица: ${escapeXmlAttr(directorCaption)})</div>
      </div>
      <div class="sign-col">
        <div style="text-align: right;">Дата: ${docDate} г.</div>
        <div class="sign-line"></div>
        <div class="sign-caption">Страница 2 из 2</div>
      </div>
    </div>
  </div>
</body>
</html>`;

	if (signingOptions) {
		const opts: FnsNdflPrintSigningOptions =
			typeof signingOptions === "object" && signingOptions !== null
				? signingOptions
				: {};

		if (opts.certificateSerialNumber) {
			const certSerial = opts.certificateSerialNumber;
			const certSubject =
				opts.certificateSubject ||
				clinic.name ||
				clinic.directorName ||
				"Медицинская организация";
			const certIssuer = opts.certificateIssuer?.trim() || "";
			const validFrom = opts.validFrom?.trim() || "";
			const validTo = opts.validTo?.trim() || "";
			const signedAt = opts.signedAt?.trim() || "";

			const stampHtml = renderDigitalSignatureStampHtml({
				certificateSerialNumber: certSerial,
				certificateSubject: certSubject,
				...(certIssuer ? { certificateIssuer: certIssuer } : {}),
				...(validFrom ? { validFrom } : {}),
				...(validTo ? { validTo } : {}),
				...(signedAt ? { signedAt } : {}),
				signatureType: opts.signatureType || "ukep",
				documentId: payload.documentNumber || undefined,
			});

			html = injectVisualSignatureStampIntoHtml(html, stampHtml);
		}
	}

	return html;
}
