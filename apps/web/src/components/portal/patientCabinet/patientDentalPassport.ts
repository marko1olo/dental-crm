/**
 * patientDentalPassport.ts
 *
 * Расчет налогового вычета 13% НДФЛ и интерактивный «Зубной паспорт пациента»:
 * - Расчет возврата 13% с учетом лимитов ст. 219 НК РФ (Код 01: до 150 000 ₽, Код 02: без лимита)
 * - Анатомический перевод FDI номеров зубов (11-48) на понятный русский язык («верхний правый центральный резец»)
 * - Интерактивный зубной паспорт с историей лечения, материалами, оттенками VITA и активными гарантиями
 */

import { calculatePercentDiscountKopecks, kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing.js";
import type {
	PatientInvoiceItem,
	PatientPersonalCabinetData,
} from "./patientCabinetEngine.js";
import {
	formatRussianDateIso,
	getPortalClinicTodayYmd,
	getPortalClinicYear,
	resolvePortalClinicTimeZone,
} from "./patientCabinetEngine.js";

// ============================================================================
// TAX DEDUCTION 13% (NDFL REFUND) & DENTAL PASSPORT ENGINES
// ============================================================================

export interface TaxDeductionGuideStep {
	readonly stepNumber: number;
	readonly titleRu: string;
	readonly descriptionRu: string;
	readonly icon: string;
}

export interface PatientTaxDeductionCalculation {
	readonly taxYear: number;
	readonly totalSpentRub: number;
	readonly code01SpentRub: number;
	readonly code01EligibleRub: number;
	readonly code01RefundRub: number;
	readonly code02SpentRub: number;
	readonly code02RefundRub: number;
	readonly totalRefundRub: number;
	readonly maxCode01LimitRub: number;
	readonly maxCode01RefundLimitRub: number;
	readonly isCode01Capped: boolean;
	readonly formattedTotalSpentRu: string;
	readonly formattedTotalRefundRu: string;
	readonly headerBannerTextRu: string;
	readonly guideSteps: readonly TaxDeductionGuideStep[];
}

export const NDFL_CODE01_LIMIT_KOPECKS = 15_000_000;
export const NDFL_CODE01_LIMIT_RUB = 150_000;
export const NDFL_CODE01_MAX_REFUND_RUB = 19_500;
export const NDFL_RATE_PERCENT = 13;

export function isExpensiveTaxDeductionService(
	code: string | undefined,
	title: string | undefined,
): boolean {
	const safeCode = code || "";
	const safeTitle = (title || "").toLowerCase();
	return (
		safeCode.startsWith("A16.07.054") ||
		safeCode.startsWith("A16.07.041") ||
		safeCode.startsWith("A16.07.055") ||
		safeTitle.includes("имплант") ||
		safeTitle.includes("синус-лифтинг") ||
		safeTitle.includes("синуслифтинг") ||
		safeTitle.includes("костная пластика") ||
		safeTitle.includes("остеопластик") ||
		safeTitle.includes("аугментация")
	);
}

export function computeNdflRefundSplitKopecks(
	code01Kop: number,
	code02Kop: number,
): {
	readonly code01EligibleKop: number;
	readonly code01RefundKop: number;
	readonly code02RefundKop: number;
	readonly totalRefundKop: number;
	readonly isCode01Capped: boolean;
} {
	const safe01 = Math.max(0, Math.round(code01Kop));
	const safe02 = Math.max(0, Math.round(code02Kop));
	const code01EligibleKop = Math.min(safe01, NDFL_CODE01_LIMIT_KOPECKS);
	const code01RefundKop = calculatePercentDiscountKopecks(code01EligibleKop, NDFL_RATE_PERCENT);
	const code02RefundKop = calculatePercentDiscountKopecks(safe02, NDFL_RATE_PERCENT);
	return {
		code01EligibleKop,
		code01RefundKop,
		code02RefundKop,
		totalRefundKop: code01RefundKop + code02RefundKop,
		isCode01Capped: safe01 > NDFL_CODE01_LIMIT_KOPECKS,
	};
}

/**
 * Рассчитывает сумму возврата 13% НДФЛ от государства с учетом лимитов ст. 219 НК РФ:
 * - Код 01 (обычное лечение): лимит 150 000 ₽ / год (макс. возврат 19 500 ₽).
 * - Код 02 (дорогостоящее лечение: имплантация, синус-лифтинг, костная пластика): БЕЗ ЛИМИТА (13% от всей суммы).
 */
export function calculatePatientTaxDeduction(
	invoices: readonly PatientInvoiceItem[],
	targetYear?: number | undefined,
	clinicTimezone?: string | undefined,
): PatientTaxDeductionCalculation {
	const currentYear = getPortalClinicYear(clinicTimezone);
	const year = targetYear || currentYear;

	const paidInvoices = invoices.filter((inv) => {
		if (inv.status !== "paid") return false;
		if (year) {
			const invYear = parseInt(inv.issueDateIso.slice(0, 4), 10);
			return invYear === year;
		}
		return true;
	});

	let code01Kop = 0;
	let code02Kop = 0;

	for (const inv of paidInvoices) {
		for (const item of inv.items) {
			const itemKop = rublesToKopecks(item.totalRub || 0);
			if (isExpensiveTaxDeductionService(item.code, item.titleRu)) {
				code02Kop += itemKop;
			} else {
				code01Kop += itemKop;
			}
		}
	}

	const code01SpentRub = kopecksToRubles(code01Kop);
	const code02SpentRub = kopecksToRubles(code02Kop);
	const totalSpentRub = code01SpentRub + code02SpentRub;

	// Возврат 13% считаем в целых копейках: eligibleKop * 13 / 100 с округлением
	// до копейки — без float-рублей (для целых рублей результат тот же).
	const split = computeNdflRefundSplitKopecks(code01Kop, code02Kop);
	const maxCode01LimitRub = NDFL_CODE01_LIMIT_RUB;
	const code01EligibleRub = kopecksToRubles(split.code01EligibleKop);
	const code01RefundRub = kopecksToRubles(split.code01RefundKop);
	const code02RefundRub = kopecksToRubles(split.code02RefundKop);
	const totalRefundRub = code01RefundRub + code02RefundRub;
	const isCode01Capped = split.isCode01Capped;

	const formattedTotalSpentRu = totalSpentRub.toLocaleString("ru-RU") + " ₽";
	const formattedTotalRefundRu = totalRefundRub.toLocaleString("ru-RU") + " ₽";
	const headerBannerTextRu = `Потрачено на лечение: ${formattedTotalSpentRu} • Возврат от налоговой: ${formattedTotalRefundRu}`;

	const guideSteps: readonly TaxDeductionGuideStep[] = [
		{
			stepNumber: 1,
			titleRu: "Шаг 1: Скачайте готовую справку у нас",
			descriptionRu: "Официальная справка для налогового вычета (13% НДФЛ) с реквизитами медицинской лицензии и печатью формируется мгновенно.",
			icon: "FileText",
		},
		{
			stepNumber: 2,
			titleRu: "Шаг 2: Подайте в личном кабинете налоговой",
			descriptionRu: "Загрузите файл справки в личном кабинете налогоплательщика или на Госуслугах без заполнения 3-НДФЛ.",
			icon: "Building2",
		},
		{
			stepNumber: 3,
			titleRu: "Шаг 3: Получите деньги на карту",
			descriptionRu: "ФНС проверит электронную справку за 15–30 дней и перечислит 13% напрямую на ваш банковский счёт.",
			icon: "CreditCard",
		},
	];

	return {
		taxYear: year,
		totalSpentRub,
		code01SpentRub,
		code01EligibleRub,
		code01RefundRub,
		code02SpentRub,
		code02RefundRub,
		totalRefundRub,
		maxCode01LimitRub,
		maxCode01RefundLimitRub: 19500,
		isCode01Capped,
		formattedTotalSpentRu,
		formattedTotalRefundRu,
		headerBannerTextRu,
		guideSteps,
	};
}

/**
 * Преобразует номер зуба по FDI (11–48) в понятное анатомическое описание на русском языке.
 */
export function formatFdiToothPlainRussian(toothFdi: string): {
	readonly toothFdi: string;
	readonly quadrantRu: string;
	readonly toothTypeRu: string;
	readonly anatomyRu: string;
} {
	const clean = toothFdi.replace(/\D/g, "");
	if (clean.length < 2) {
		return {
			toothFdi,
			quadrantRu: "Челюсть",
			toothTypeRu: "Зуб",
			anatomyRu: `Зуб №${toothFdi}`,
		};
	}

	const quad = Number.parseInt(clean.charAt(0), 10);
	const pos = Number.parseInt(clean.charAt(1), 10);

	let quadRu = "";
	if (quad === 1) quadRu = "верхний правый";
	else if (quad === 2) quadRu = "верхний левый";
	else if (quad === 3) quadRu = "нижний левый";
	else if (quad === 4) quadRu = "нижний правый";
	else quadRu = "зубной ряд";

	let typeRu = "";
	if (pos === 1) typeRu = "центральный резец";
	else if (pos === 2) typeRu = "боковой резец";
	else if (pos === 3) typeRu = "клык";
	else if (pos === 4 || pos === 5) typeRu = "премоляр";
	else if (pos === 6 || pos === 7) typeRu = "жевательный";
	else if (pos === 8) typeRu = "зуб мудрости";
	else typeRu = "зуб";

	const anatomyRu = `${quadRu} ${typeRu}`;

	return {
		toothFdi: clean,
		quadrantRu: quadRu,
		toothTypeRu: typeRu,
		anatomyRu,
	};
}

export interface PatientDentalPassportEntry {
	readonly toothFdi: string;
	readonly anatomyRu: string;
	readonly procedureTitleRu: string;
	readonly materialName: string;
	readonly doctorName: string;
	readonly treatmentDateRu: string;
	readonly warrantyMonths: number;
	readonly warrantyValidUntilRu: string;
	readonly isWarrantyActive: boolean;
	readonly lotNumber?: string | undefined;
	readonly vitaShade?: string | undefined;
	readonly plainSummaryRu: string;
}

export interface PatientDentalPassport {
	readonly patientName: string;
	readonly cardNumber: string;
	readonly totalTreatedTeethCount: number;
	readonly activeGuaranteesCount: number;
	readonly entries: readonly PatientDentalPassportEntry[];
}

/**
 * Генерирует интерактивный «Зубной паспорт пациента» с понятными карточками на русском языке.
 */
export function generatePatientDentalPassport(
	data: PatientPersonalCabinetData,
): PatientDentalPassport {
	const entries: PatientDentalPassportEntry[] = [];
	const seenTeeth = new Set<string>();

	const clinicTz = resolvePortalClinicTimeZone(data.clinicInfo?.timezone);
	const todayIso = getPortalClinicTodayYmd(clinicTz);

	// 1. Проверяем гарантийные сертификаты
	if (data.warranties && data.warranties.length > 0) {
		for (const war of data.warranties) {
			const dateStr = formatRussianDateIso(war.issueDateIso);
			const expParts = getClinicWallClockParts(war.expirationDateIso, clinicTz);
			const expYear = expParts.year;
			const expMonthName = new Date(Date.UTC(expParts.year, expParts.month - 1, 15, 12, 0, 0)).toLocaleDateString("ru-RU", {
				month: "long",
				timeZone: clinicTz,
			});
			const validUntil = `${expMonthName} ${expYear} г.`;
			const isWarrantyActive = war.status === "active" && war.expirationDateIso.slice(0, 10) >= todayIso;

			for (const item of war.items) {
				const teethList = item.toothFdi.split(",").map((t) => t.trim()).filter(Boolean);
				for (const toothStr of teethList) {
					const cleanFdi = toothStr.replace(/\D/g, "");
					const anatomyInfo = formatFdiToothPlainRussian(cleanFdi || toothStr);

					let shortProcedure = "установлена пломба";
					const workLower = item.workTitleRu.toLowerCase();
					if (workLower.includes("имплант")) {
						shortProcedure = "установлен имплантат";
					} else if (workLower.includes("коронк")) {
						shortProcedure = "установлена коронка";
					} else if (workLower.includes("винил") || workLower.includes("винир")) {
						shortProcedure = "установлен керамический винир";
					} else if (workLower.includes("пломб") || workLower.includes("реставрац")) {
						shortProcedure = "установлена пломба";
					}

					const matShort = item.materialName.split("(")[0]?.trim() || item.materialName;
					const plainSummaryRu = `Зуб ${cleanFdi || toothStr}: ${anatomyInfo.anatomyRu} — ${shortProcedure} ${matShort}, гарантия ${war.adjustedWarrantyMonths} мес. до ${expYear} г.`;

					entries.push({
						toothFdi: cleanFdi || toothStr,
						anatomyRu: anatomyInfo.anatomyRu,
						procedureTitleRu: item.workTitleRu,
						materialName: item.materialName,
						doctorName: war.doctorName,
						treatmentDateRu: dateStr,
						warrantyMonths: war.adjustedWarrantyMonths,
						warrantyValidUntilRu: validUntil,
						isWarrantyActive,
						lotNumber: item.lotNumber,
						vitaShade: item.vitaShade,
						plainSummaryRu,
					});

					seenTeeth.add(cleanFdi || toothStr);
				}
			}
		}
	}

	// 2. Дополняем из оплаченных счетов, если зубы не вошли в гарантийные карточки
	if (data.invoices) {
		for (const inv of data.invoices) {
			if (inv.status !== "paid") continue;
			const dateStr = formatRussianDateIso(inv.paidAtIso?.slice(0, 10) || inv.issueDateIso);
			for (const item of inv.items) {
				if (!item.toothFdi) continue;
				const teethList = item.toothFdi.split(",").map((t) => t.trim()).filter(Boolean);
				for (const toothStr of teethList) {
					const cleanFdi = toothStr.replace(/\D/g, "");
					if (seenTeeth.has(cleanFdi || toothStr)) continue;

					const anatomyInfo = formatFdiToothPlainRussian(cleanFdi || toothStr);
					const plainSummaryRu = `Зуб ${cleanFdi || toothStr}: ${anatomyInfo.anatomyRu} — ${item.titleRu}, лечение выполнено ${dateStr}.`;

					entries.push({
						toothFdi: cleanFdi || toothStr,
						anatomyRu: anatomyInfo.anatomyRu,
						procedureTitleRu: item.titleRu,
						materialName: "Сертифицированный стоматологический материал",
						doctorName: data.curatingDoctor,
						treatmentDateRu: dateStr,
						warrantyMonths: 12,
						warrantyValidUntilRu: "12 месяцев",
						isWarrantyActive: true,
						plainSummaryRu,
					});

					seenTeeth.add(cleanFdi || toothStr);
				}
			}
		}
	}

	// Сортируем зубы по порядку FDI; нечисловые подписи уходят в конец списка без обнуления в «зуб 0»
	entries.sort((a, b) => {
		const numA = parseStrictFiniteNumber(a.toothFdi.replace(/\D/g, "")) ?? Number.MAX_SAFE_INTEGER;
		const numB = parseStrictFiniteNumber(b.toothFdi.replace(/\D/g, "")) ?? Number.MAX_SAFE_INTEGER;
		if (numA !== numB) return numA - numB;
		return a.toothFdi.localeCompare(b.toothFdi, "ru");
	});

	const activeGuaranteesCount = entries.filter((e) => e.isWarrantyActive).length;

	return {
		patientName: data.fullName,
		cardNumber: data.cardNumber || "—",
		totalTreatedTeethCount: entries.length,
		activeGuaranteesCount,
		entries,
	};
}
