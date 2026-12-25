/**
 * DENTE Dental CRM — Tax Deduction Engine (QR Generators & Date Formatters)
 * Compliant with FNS Russia Order EA-7-11/824@ (КНД 1151156).
 * Generates official verification QR codes and localized dates for printable forms.
 */

import type { TaxDeductionCertificateParams } from "./types.js";
import { calculateTaxDeductionSummary } from "./calculation.js";
import { kopecksToNumericString } from "../../money.js";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "../../time/clinicTime.js";
import {
	generateQrCodeSvg,
	generateQrCodeDataUri,
	type QrErrorCorrectionLevel,
	type QrSvgOptions,
} from "../../fiscal/qrGenerator.js";

const ISO_YMD_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const RU_DMY_ONLY_RE = /^\d{2}\.\d{2}\.\d{4}$/;
const EMBEDDED_CERT_NUMBER_RE = /(?:№|#)\s*([A-Za-zА-Яа-яЁё0-9/_-]{1,40})/;

/**
 * Exact maximum UTF-8 byte payload for ISO/IEC 18004 QR Version 14
 * (matches VERSION_TABLE[14][ecLevel].totalDataBytes - 3 header bytes in fiscal/qrGenerator.ts).
 */
const QR_V14_MAX_PAYLOAD_BYTES: Readonly<Record<QrErrorCorrectionLevel, number>> = {
	L: 458,
	M: 362,
	Q: 258,
	H: 194,
};

export interface TaxCertificateQrPayloadOptions {
	readonly errorCorrectionLevel?: QrErrorCorrectionLevel | undefined;
	readonly maxPayloadBytes?: number | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

function resolveClinicTz(clinicTimezone?: string | null): string {
	const candidate = typeof clinicTimezone === "string" ? clinicTimezone.trim() : "";
	return candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
}

function utf8ByteLength(text: string): number {
	return new TextEncoder().encode(text).length;
}

function isValidCalendarYmd(year: number, month: number, day: number): boolean {
	const probe = new Date(Date.UTC(year, month - 1, day));
	return (
		probe.getUTCFullYear() === year &&
		probe.getUTCMonth() === month - 1 &&
		probe.getUTCDate() === day
	);
}

function encodeCertWithinByteBudget(rawCert: string, maxEncodedBytes: number): string {
	const normalized = rawCert.trim().replace(/\s+/g, " ");
	if (maxEncodedBytes <= 0 || normalized.length === 0) {
		return "";
	}

	const fullEncoded = encodeURIComponent(normalized);
	if (utf8ByteLength(fullEncoded) <= maxEncodedBytes) {
		return fullEncoded;
	}

	// If a full Russian document title was passed instead of a short number, extract "№ <code/num>" first.
	const numMatch = EMBEDDED_CERT_NUMBER_RE.exec(normalized);
	if (numMatch?.[1]) {
		const compactEncoded = encodeURIComponent(numMatch[1]);
		if (utf8ByteLength(compactEncoded) <= maxEncodedBytes) {
			return compactEncoded;
		}
	}

	// Safe code-point truncation so percent-encoding and UTF-16 surrogate pairs are never split mid-sequence.
	let acc = "";
	let usedBytes = 0;
	for (const ch of normalized) {
		const encodedChar = encodeURIComponent(ch);
		const charBytes = utf8ByteLength(encodedChar);
		if (usedBytes + charBytes > maxEncodedBytes) {
			break;
		}
		acc += encodedChar;
		usedBytes += charBytes;
	}
	return acc;
}

function resolveIssueDateYmd(issueDateIso: string, clinicTimezone?: string | null): string {
	const trimmed = issueDateIso.trim();
	const ymdMatch = ISO_YMD_ONLY_RE.exec(trimmed);
	if (ymdMatch) {
		const year = Number.parseInt(ymdMatch[1] ?? "", 10);
		const month = Number.parseInt(ymdMatch[2] ?? "", 10);
		const day = Number.parseInt(ymdMatch[3] ?? "", 10);
		if (isValidCalendarYmd(year, month, day)) {
			return trimmed;
		}
	}
	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) {
		return trimmed.slice(0, 10);
	}
	return formatDateIsoInTimeZone(parsed, resolveClinicTz(clinicTimezone));
}

export function formatDateToRussian(
	isoString: string,
	clinicTimezone?: string | null,
): string {
	const trimmed = isoString.trim();
	if (RU_DMY_ONLY_RE.test(trimmed)) {
		return trimmed;
	}
	const ymdMatch = ISO_YMD_ONLY_RE.exec(trimmed);
	if (ymdMatch) {
		const yearStr = ymdMatch[1] ?? "";
		const monthStr = ymdMatch[2] ?? "";
		const dayStr = ymdMatch[3] ?? "";
		if (
			isValidCalendarYmd(
				Number.parseInt(yearStr, 10),
				Number.parseInt(monthStr, 10),
				Number.parseInt(dayStr, 10),
			)
		) {
			return `${dayStr}.${monthStr}.${yearStr}`;
		}
	}
	const d = new Date(trimmed);
	if (Number.isNaN(d.getTime())) return trimmed.slice(0, 10);
	return formatInClinicTz(d, resolveClinicTz(clinicTimezone), "DD.MM.YYYY");
}

/**
 * Генерация верификационного QR-кода для справки КНД 1151156 (Приказ 824@).
 * Содержит верификационный URL для проверки налоговым инспектором в ЛК ФНС.
 * Гарантирует соблюдение лимита байт QR-матрицы даже при длинном кириллическом названии в `certificateNumber`.
 */
export function generateTaxCertificateQrPayload(
	params: TaxDeductionCertificateParams,
	options: TaxCertificateQrPayloadOptions = {},
): string {
	const summary = calculateTaxDeductionSummary(
		params.payments,
		options.clinicTimezone ?? params.clinicTimezone,
	);
	const targetYear = summary.yearsSummary.find((y) => y.taxYear === params.taxYear) || {
		code01Kopecks: 0,
		code02Kopecks: 0,
		totalKopecks: 0,
	};

	const code01Str = kopecksToNumericString(targetYear.code01Kopecks);
	const code02Str = kopecksToNumericString(targetYear.code02Kopecks);
	const totalStr = kopecksToNumericString(targetYear.totalKopecks);
	const issueDate = resolveIssueDateYmd(params.issueDateIso, options.clinicTimezone);

	const ecLevel: QrErrorCorrectionLevel = options.errorCorrectionLevel ?? "M";
	const maxBytes = options.maxPayloadBytes ?? QR_V14_MAX_PAYLOAD_BYTES[ecLevel];

	const prefix = `https://lkfl2.nalog.ru/lkfl/deduction/verify?knd=1151156&inn=${encodeURIComponent(params.clinic.inn.trim())}&cert=`;
	const suffix = `&date=${encodeURIComponent(issueDate)}&year=${params.taxYear}&payerInn=${encodeURIComponent((params.payer.inn || "").trim())}&c1=${code01Str}&c2=${code02Str}&sum=${totalStr}`;

	const fixedBytes = utf8ByteLength(prefix) + utf8ByteLength(suffix);
	const certBudget = Math.max(0, maxBytes - fixedBytes);
	const encodedCert = encodeCertWithinByteBudget(params.certificateNumber, certBudget);

	// Официальный верификационный URI для налогового инспектора и ЛК ФНС
	return `${prefix}${encodedCert}${suffix}`;
}

/**
 * Генерация SVG строки QR-кода верификации справки КНД 1151156.
 */
export function generateTaxCertificateQrSvg(
	params: TaxDeductionCertificateParams,
	options: QrSvgOptions = {}
): string {
	const payload = generateTaxCertificateQrPayload(params, {
		errorCorrectionLevel: options.errorCorrectionLevel,
	});
	return generateQrCodeSvg(payload, {
		size: options.size ?? 120,
		margin: options.margin ?? 2,
		title: options.title ?? `Справка КНД 1151156 № ${params.certificateNumber}`,
		...options,
	});
}

/**
 * Генерация base64 Data-URI QR-кода верификации справки КНД 1151156.
 */
export function generateTaxCertificateQrDataUri(
	params: TaxDeductionCertificateParams,
	options: QrSvgOptions = {}
): string {
	const payload = generateTaxCertificateQrPayload(params, {
		errorCorrectionLevel: options.errorCorrectionLevel,
	});
	return generateQrCodeDataUri(payload, {
		size: options.size ?? 120,
		margin: options.margin ?? 2,
		...options,
	});
}
