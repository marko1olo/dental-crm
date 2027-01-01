/**
 * @file fioMatcher.ts
 * @description Fuzzy matching algorithms, Levenshtein distance, token overlap heuristics,
 * and birth date disambiguation for radiology and DICOM patient identification.
 */

import {
	isGenericPlaceholderPatientName,
	isValidCalendarYmd,
	normalizeInternationalPhoneToE164,
} from "@dental/shared";
import type { BindingStatus, ScoredMatch } from "./types.js";
import {
	canonicalizeTranslit,
	tokenizeName,
	transliterateEnToRu,
	transliterateRuToEn,
} from "./translitUtils.js";

/** MANDATE.md §4 canonical binding thresholds & conflict penalty. */
export const FIO_AUTO_BIND_MIN_CONFIDENCE = 92;
export const FIO_PENDING_REVIEW_MIN_CONFIDENCE = 60;
export const FIO_BIRTH_YEAR_CONFLICT_PENALTY = -45;
export const FIO_BIRTH_YEAR_CONFLICT_MAX_SCORE = 50;
export const CHAIR_ACTIVE_VISIT_GENERIC_CONFIDENCE = 94;
export const PHONE_AND_FIO_CONFIDENCE = 93;

export interface MatchScoreContext {
	readonly activeChairPatientCount?: number | undefined;
	readonly isPatientInActiveChair?: boolean | undefined;
	readonly isGenericIdentity?: boolean | undefined;
	readonly filenamePatientName?: string | null | undefined;
	readonly filenameBirthDate?: string | null | undefined;
	readonly filenamePhoneE164?: string | null | undefined;
	readonly filenamePhoneLast10?: string | null | undefined;
	readonly patientPhone?: string | null | undefined;
	readonly defaultCountryCode?: string | null | undefined;
}

/**
 * Вычисление расстояния Левенштейна
 */
export function levenshteinDistance(s1: string, s2: string): number {
	const len1 = s1.length;
	const len2 = s2.length;
	if (len1 === 0) return len2;
	if (len2 === 0) return len1;

	const matrix: number[][] = [];
	for (let i = 0; i <= len1; i++) {
		matrix[i] = [i];
	}
	const row0 = matrix[0];
	if (row0) {
		for (let j = 0; j <= len2; j++) {
			row0[j] = j;
		}
	}

	for (let i = 1; i <= len1; i++) {
		const prevRow = matrix[i - 1];
		const currRow = matrix[i];
		if (!prevRow || !currRow) continue;
		for (let j = 1; j <= len2; j++) {
			const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
			currRow[j] = Math.min(
				(prevRow[j] ?? 0) + 1,
				(currRow[j - 1] ?? 0) + 1,
				(prevRow[j - 1] ?? 0) + cost,
			);
		}
	}

	return matrix[len1]?.[len2] ?? 0;
}

/**
 * Нормализованная схожесть двух строк (0.0 .. 1.0)
 */
export function stringSimilarity(s1: string, s2: string): number {
	const a = s1.trim().toLowerCase();
	const b = s2.trim().toLowerCase();
	if (a === b) return 1.0;
	if (a.length === 0 || b.length === 0) return 0.0;
	const dist = levenshteinDistance(a, b);
	const maxLen = Math.max(a.length, b.length);
	return Math.max(0, 1 - dist / maxLen);
}

/**
 * Сопоставление двух токенов с учетом транслитерации
 */
export function matchSingleWord(w1: string, w2: string): number {
	if (w1 === w2) return 1.0;

	// Сравнение напрямую
	const simDirect = stringSimilarity(w1, w2);
	if (simDirect > 0.85) return simDirect;

	// Сравнение через латиницу
	const en1 = transliterateRuToEn(w1);
	const en2 = transliterateRuToEn(w2);
	const simEn = stringSimilarity(en1, en2);
	if (simEn > 0.85) return simEn;

	// Сравнение через каноническую фонетическую нормализацию
	const can1 = canonicalizeTranslit(en1);
	const can2 = canonicalizeTranslit(en2);
	const simCan = stringSimilarity(can1, can2);
	if (simCan > 0.85) return simCan;

	// Сравнение через кириллицу
	const ru1 = transliterateEnToRu(w1);
	const ru2 = transliterateEnToRu(w2);
	const simRu = stringSimilarity(ru1, ru2);

	return Math.max(simDirect, simEn, simCan, simRu);
}

function hasConflictingSurnameEnding(
	tokensA: readonly string[],
	tokensB: readonly string[],
): boolean {
	// Compare token pairs by shared prefix (never by sorted array index across different lengths)
	// and canonicalize transliteration so "Sergey" vs "Sergei" / "Dmitry" vs "Dmitri" never false-positive.
	const ruGenderSuffixPair = (x: string, y: string): boolean => {
		const lx = x.toLowerCase();
		const ly = y.toLowerCase();
		if (lx.length === ly.length + 1 && lx.startsWith(ly)) {
			const tail = lx.slice(-1);
			return (tail === "а" || tail === "я" || tail === "a") && ly.length >= 4;
		}
		if (ly.length === lx.length + 1 && ly.startsWith(lx)) {
			const tail = ly.slice(-1);
			return (tail === "а" || tail === "я" || tail === "a") && lx.length >= 4;
		}
		// Handle 2-char Russian adjectival surname gender endings: -ский/-ская, -цкий/-цкая, -ый/-ая, -ой/-ая, -ий/-ая, -ий/-яя
		if (lx.length >= 5 && ly.length >= 5 && lx.slice(0, -2) === ly.slice(0, -2)) {
			const ex = lx.slice(-2);
			const ey = ly.slice(-2);
			const adjPairs = new Set([
				"ий|ая", "ая|ий",
				"ий|яя", "яя|ий",
				"ый|ая", "ая|ый",
				"ой|ая", "ая|ой",
				"iy|ya", "ya|iy",
				"yy|ya", "ya|yy",
				"oy|ya", "ya|oy",
				"ii|ya", "ya|ii",
			]);
			if (adjPairs.has(`${ex}|${ey}`)) return true;
		}
		if (lx.length >= 5 && lx.length === ly.length && lx.slice(0, -1) === ly.slice(0, -1)) {
			const ex = lx.slice(-1);
			const ey = ly.slice(-1);
			// Distinguish real masculine/feminine ending diffs (e.g. й/я, ь/а), not translit y/i variants.
			return new Set(["й", "я", "а", "о", "е"]).has(ex) && new Set(["й", "я", "а", "о", "е"]).has(ey) && ex !== ey;
		}
		return false;
	};

	for (const a of tokensA) {
		if (!a || a.length < 4) continue;
		const canA = canonicalizeTranslit(transliterateRuToEn(a));
		for (const b of tokensB) {
			if (!b || b.length < 4 || a === b) continue;
			const canB = canonicalizeTranslit(transliterateRuToEn(b));
			if (canA === canB) continue;
			// Only compare tokens sharing a long identical prefix (>= 4 chars) to avoid unrelated token pairs
			const minLen = Math.min(canA.length, canB.length);
			if (minLen < 5 || canA.slice(0, minLen - 2) !== canB.slice(0, minLen - 2)) continue;
			if (ruGenderSuffixPair(a, b) || ruGenderSuffixPair(canA, canB)) {
				return true;
			}
		}
	}
	return false;
}

/**
 * Сравнение наборов токенов ФИО (независимо от порядка слов)
 */
export function compareFioTokens(dicomRaw: string, patientRaw: string): number {
	const dicomTokens = tokenizeName(dicomRaw);
	const patientTokens = tokenizeName(patientRaw);

	if (dicomTokens.length === 0 || patientTokens.length === 0) {
		return 0;
	}

	const sortedDicomTokens = [...dicomTokens].sort();
	const sortedPatientTokens = [...patientTokens].sort();
	const hasSurnameEndingConflict = hasConflictingSurnameEnding(
		sortedDicomTokens,
		sortedPatientTokens,
	);

	// 1. Прямая точная нормализация строк
	const directSim = stringSimilarity(
		transliterateRuToEn(dicomTokens.join(" ")),
		transliterateRuToEn(patientTokens.join(" ")),
	);
	if (hasSurnameEndingConflict) {
		return Math.min(88, Math.round(directSim * 100));
	}
	if (directSim >= 0.9999) return 100;
	if (directSim >= 0.95 && !hasSurnameEndingConflict) return 100;

	// 1b. Сравнение с сортировкой токенов (независимость от порядка Фамилия Имя vs Имя Фамилия)
	const sortedDicom = sortedDicomTokens.join(" ");
	const sortedPatient = sortedPatientTokens.join(" ");
	const sortedSim = stringSimilarity(
		canonicalizeTranslit(transliterateRuToEn(sortedDicom)),
		canonicalizeTranslit(transliterateRuToEn(sortedPatient)),
	);
	if (sortedSim >= 0.9999) return 100;
	if (sortedSim >= 0.95 && !hasSurnameEndingConflict) return 100;

	// 2. Если в DICOM только одно слово (например "Amirova" или "Захаров")
	const [singleWord] = dicomTokens;
	if (dicomTokens.length === 1 && singleWord !== undefined) {
		let bestWordScore = 0;
		for (const pToken of patientTokens) {
			const score = matchSingleWord(singleWord, pToken);
			if (score > bestWordScore) bestWordScore = score;
		}
		// Одно слово дает максимум 80% уверенности, если нет даты рождения
		return Math.round(bestWordScore * 80);
	}

	// 3. Жадное сопоставление каждого токена DICOM с лучшим токеном пациента
	let matchedSum = 0;
	const usedPatientIndices = new Set<number>();

	for (const dToken of dicomTokens) {
		let bestScore = 0;
		let bestIdx = -1;

		for (let pIdx = 0; pIdx < patientTokens.length; pIdx++) {
			if (usedPatientIndices.has(pIdx)) continue;
			const pToken = patientTokens[pIdx];
			if (pToken === undefined) continue;

			// Проверка на инициал: если токен DICOM длиной 1 символ (например "I")
			const pFirstChar = pToken[0];
			if (dToken.length === 1 && pToken.length > 1 && pFirstChar !== undefined) {
				const dChar = transliterateRuToEn(dToken);
				const pChar = transliterateRuToEn(pFirstChar);
				if (dChar === pChar) {
					if (bestScore < 0.9) {
						bestScore = 0.9;
						bestIdx = pIdx;
					}
					continue;
				}
			}

			const score = matchSingleWord(dToken, pToken);
			if (score > bestScore) {
				bestScore = score;
				bestIdx = pIdx;
			}
		}

		if (bestIdx !== -1 && bestScore >= 0.6) {
			matchedSum += bestScore;
			usedPatientIndices.add(bestIdx);
		}
	}

	const requiredTokens = Math.min(dicomTokens.length, patientTokens.length);
	if (requiredTokens === 0) return 0;

	const tokenOverlapRatio = matchedSum / requiredTokens;
	const computedScore = Math.min(100, Math.round(tokenOverlapRatio * 100));
	// Keep gender/ending mismatches (e.g. Александров vs Александрова) below auto_bound threshold
	if (hasSurnameEndingConflict && computedScore >= 90) {
		return 88;
	}
	return computedScore;
}

/**
 * Нормализация строки даты к виду { fullIso: "YYYY-MM-DD" | null, year: number | null }
 */
export function normalizeBirthDate(
	dateStr: string | null | undefined,
): { fullIso: string | null; year: number | null } {
	if (!dateStr || typeof dateStr !== "string") {
		return { fullIso: null, year: null };
	}

	const digitsOnly = dateStr.replace(/\D/g, "");

	// Формат DICOM: YYYYMMDD (например 19850412) или DDMMYYYY (12.04.1985) со строгой проверкой календаря
	if (digitsOnly.length === 8) {
		const year = Number.parseInt(digitsOnly.slice(0, 4), 10);
		const month = Number.parseInt(digitsOnly.slice(4, 6), 10);
		const day = Number.parseInt(digitsOnly.slice(6, 8), 10);

		if (year >= 1900 && year <= 2030 && isValidCalendarYmd(year, month, day)) {
			const mStr = month.toString().padStart(2, "0");
			const dStr = day.toString().padStart(2, "0");
			return { fullIso: `${year}-${mStr}-${dStr}`, year };
		}

		// Формат DDMMYYYY
		const altDay = Number.parseInt(digitsOnly.slice(0, 2), 10);
		const altMonth = Number.parseInt(digitsOnly.slice(2, 4), 10);
		const altYear = Number.parseInt(digitsOnly.slice(4, 8), 10);
		if (altYear >= 1900 && altYear <= 2030 && isValidCalendarYmd(altYear, altMonth, altDay)) {
			const mStr = altMonth.toString().padStart(2, "0");
			const dStr = altDay.toString().padStart(2, "0");
			return { fullIso: `${altYear}-${mStr}-${dStr}`, year: altYear };
		}

		return { fullIso: null, year: null };
	}

	// Попытка извлечь 4-значный год
	const yearMatch = dateStr.match(/\b(19\d{2}|20\d{2})\b/);
	if (yearMatch && yearMatch[1]) {
		const year = Number.parseInt(yearMatch[1], 10);
		return { fullIso: null, year };
	}

	return { fullIso: null, year: null };
}

/**
 * Оценка совпадения даты рождения
 */
export function evaluateBirthDateScore(
	dicomBirthDate: string | null | undefined,
	patientBirthDate: string | null | undefined,
): { bonus: number; conflict: boolean; explanation: string } {
	const dNorm = normalizeBirthDate(dicomBirthDate);
	const pNorm = normalizeBirthDate(patientBirthDate);

	if (!dNorm.year || !pNorm.year) {
		return {
			bonus: 0,
			conflict: false,
			explanation: "Дата рождения не указана в одном из источников",
		};
	}

	// Точное совпадение полной даты (день, месяц, год)
	if (dNorm.fullIso && pNorm.fullIso && dNorm.fullIso === pNorm.fullIso) {
		return {
			bonus: 30,
			conflict: false,
			explanation: `Точное совпадение даты рождения (${dNorm.fullIso})`,
		};
	}

	// Совпадение года рождения (день/месяц отличаются или не указаны в одном из источников)
	if (dNorm.year === pNorm.year) {
		return {
			bonus: 15,
			conflict: false,
			explanation: `Совпадение года рождения (${dNorm.year}), день/месяц отличаются или не указаны`,
		};
	}

	// Конфликт дат рождения (разные годы, даже 1 год разницы -> защита от склейки чужих снимков)
	if (dNorm.year !== pNorm.year) {
		return {
			bonus: FIO_BIRTH_YEAR_CONFLICT_PENALTY,
			conflict: true,
			explanation: `Конфликт года рождения: DICOM ${dNorm.year} vs Пациент ${pNorm.year}`,
		};
	}

	return { bonus: 0, conflict: false, explanation: "Близкие даты" };
}

function normalizeFioPhoneE164(
	raw: string | null | undefined,
	defaultCountryCode = "RU",
): string | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	if (!trimmed || !/^\+?[\d\s().-]+$/.test(trimmed)) return null;
	if (trimmed.startsWith("+") && trimmed.indexOf("+", 1) !== -1) return null;
	const digits = trimmed.replace(/\D/g, "");
	if (trimmed.startsWith("+")) {
		return digits.length >= 7 && digits.length <= 15 ? `+${digits}` : null;
	}
	if (digits.startsWith("00") && digits.length >= 9 && digits.length <= 17) {
		const intlDigits = digits.slice(2);
		return intlDigits.length >= 7 && intlDigits.length <= 15 && !intlDigits.startsWith("0")
			? `+${intlDigits}`
			: null;
	}
	return normalizeInternationalPhoneToE164(trimmed, defaultCountryCode);
}

function phonesMatchForFioBinding(
	context: MatchScoreContext | undefined,
	patientPhoneRaw: string | null | undefined,
): boolean {
	const rawPatient = (context?.patientPhone ?? patientPhoneRaw ?? "").trim();
	if (!rawPatient) return false;
	const defaultCountry = context?.defaultCountryCode?.trim() || "";

	const hintE164 = context?.filenamePhoneE164?.trim()
		? context.filenamePhoneE164.trim().startsWith("+")
			? normalizeFioPhoneE164(context.filenamePhoneE164, defaultCountry || "RU")
			: defaultCountry
				? normalizeFioPhoneE164(context.filenamePhoneE164, defaultCountry)
				: null
		: null;
	if (hintE164) {
		const patientE164 = rawPatient.startsWith("+")
			? normalizeFioPhoneE164(rawPatient, defaultCountry || "RU")
			: defaultCountry
				? normalizeFioPhoneE164(rawPatient, defaultCountry)
				: null;
		return patientE164 !== null && patientE164 === hintE164;
	}

	const hintLast10 = context?.filenamePhoneLast10?.replace(/\D/g, "") ?? "";
	if (hintLast10.length !== 10) return false;
	// Without an explicit E.164 hint, allow bare 10-digit tail match strictly when clinic country is RU/KZ
	// and patient phone is not a foreign +<non-7> number.
	if (defaultCountry !== "RU" && defaultCountry !== "KZ") {
		return false;
	}
	if (rawPatient.startsWith("+") && !rawPatient.startsWith("+7")) {
		return false;
	}
	const patientDigits = rawPatient.replace(/\D/g, "");
	return patientDigits.length >= 10 && patientDigits.slice(-10) === hintLast10;
}

/**
 * Расчет доверительного скоринга для конкретного пациента
 */
export function calculateMatchScore(
	dicom: {
		dicomPatientName?: string | null | undefined;
		dicomPatientId?: string | null | undefined;
		dicomBirthDate?: string | null | undefined;
	},
	patient: {
		id: string;
		fullName: string;
		birthDate?: string | null | undefined;
		phone?: string | null | undefined;
	},
	context?: MatchScoreContext | undefined,
): ScoredMatch {
	const rawDicomName = dicom.dicomPatientName?.trim() ?? "";
	const rawFilenameName = context?.filenamePatientName?.trim() ?? "";
	const effectiveBirthDate =
		dicom.dicomBirthDate?.trim() || context?.filenameBirthDate?.trim() || null;

	// 1. Проверка по DICOM PatientID (0010,0020) со сверкой конфликта года рождения
	if (dicom.dicomPatientId) {
		const trimmedPid = dicom.dicomPatientId.trim().toLowerCase();
		if (trimmedPid === patient.id.toLowerCase()) {
			const idBirthDateEval = evaluateBirthDateScore(
				effectiveBirthDate,
				patient.birthDate,
			);
			if (idBirthDateEval.conflict) {
				return {
					patientId: patient.id,
					patientFullName: patient.fullName,
					confidence: FIO_BIRTH_YEAR_CONFLICT_MAX_SCORE,
					rawScore: 100 + idBirthDateEval.bonus,
					exactBirthDateMatch: false,
					status: "pending_review",
					matchMethod: "dicom_patient_id_birth_year_conflict_pending_review",
					matchDetails: `UUID карты совпал с ${patient.fullName}, но обнаружен конфликт даты рождения. ${idBirthDateEval.explanation}. Требуется проверка.`,
				};
			}
			return {
				patientId: patient.id,
				patientFullName: patient.fullName,
				confidence: 100,
				rawScore: 100,
				exactBirthDateMatch: idBirthDateEval.bonus === 30,
				status: "auto_bound",
				matchMethod: "dicom_patient_id_exact",
				matchDetails: "Точное совпадение PatientID с UUID карты пациента в CRM",
			};
		}
	}

	const dicomNameIsGeneric = isGenericPlaceholderPatientName(rawDicomName);
	const filenameNameIsGeneric = isGenericPlaceholderPatientName(rawFilenameName);
	const effectiveName = !dicomNameIsGeneric
		? rawDicomName
		: !filenameNameIsGeneric
			? rawFilenameName
			: "";
	const isGenericIdentity =
		context?.isGenericIdentity ?? effectiveName.length === 0;

	// 2. Расчет сходства по ФИО (0 при пустом / generic-placeholder имени)
	const fioScore = isGenericIdentity
		? 0
		: compareFioTokens(effectiveName, patient.fullName);

	// 3. Анализ даты рождения (включая проверку конфликта при захвате с датчика кресла)
	const birthDateEval = evaluateBirthDateScore(
		effectiveBirthDate,
		patient.birthDate,
	);
	const exactBirthDateMatch = birthDateEval.bonus === 30 && !birthDateEval.conflict;

	// 3b. Захват у кресла: ровно 1 активный пациент в указанном chair_id
	const isSingleActiveChairMatch =
		context?.isPatientInActiveChair === true &&
		context?.activeChairPatientCount === 1;
	if (isSingleActiveChairMatch) {
		if (birthDateEval.conflict) {
			const cappedScore = Math.max(
				0,
				Math.min(fioScore + birthDateEval.bonus, FIO_BIRTH_YEAR_CONFLICT_MAX_SCORE),
			);
			return {
				patientId: patient.id,
				patientFullName: patient.fullName,
				confidence: cappedScore,
				rawScore: fioScore + birthDateEval.bonus,
				exactBirthDateMatch: false,
				status: "pending_review",
				matchMethod: "chair_birth_year_conflict_pending_review",
				matchDetails: `Активный пациент в кресле, но есть конфликт года рождения. ${birthDateEval.explanation}. Требуется проверка.`,
			};
		}
		if (isGenericIdentity) {
			return {
				patientId: patient.id,
				patientFullName: patient.fullName,
				confidence: CHAIR_ACTIVE_VISIT_GENERIC_CONFIDENCE,
				rawScore: CHAIR_ACTIVE_VISIT_GENERIC_CONFIDENCE,
				exactBirthDateMatch,
				status: "auto_bound",
				matchMethod: "chair_active_visit_generic_name",
				matchDetails:
					"Единственный активный пациент в кресле при отсутствии или шаблонном имени в снимке (+94%).",
			};
		}
		if (fioScore < 70) {
			const conflictConfidence = Math.min(Math.max(fioScore, FIO_PENDING_REVIEW_MIN_CONFIDENCE), 80);
			return {
				patientId: patient.id,
				patientFullName: patient.fullName,
				confidence: conflictConfidence,
				rawScore: fioScore,
				exactBirthDateMatch,
				status: "pending_review",
				matchMethod: "chair_fio_conflict_pending_review",
				matchDetails: `Снимок выполнен у кресла пациента ${patient.fullName}, но в файле указано другое имя («${effectiveName}», сходство ${fioScore}%). Требуется проверка.`,
			};
		}
	}

	// Generic placeholder без однозначного активного кресла -> 0 (unassigned)
	if (isGenericIdentity) {
		if (
			phonesMatchForFioBinding(context, patient.phone) &&
			!birthDateEval.conflict
		) {
			return {
				patientId: patient.id,
				patientFullName: patient.fullName,
				confidence: 82,
				rawScore: 82,
				exactBirthDateMatch,
				status: "pending_review",
				matchMethod: "filename_phone_only_pending_review",
				matchDetails:
					"Совпадение номера телефона из имени файла без подтверждающего ФИО. Требуется проверка.",
			};
		}
		return {
			patientId: patient.id,
			patientFullName: patient.fullName,
			confidence: 0,
			rawScore: 0,
			exactBirthDateMatch: false,
			status: "unassigned",
			matchMethod: "generic_placeholder_identity",
			matchDetails: "В снимке и имени файла нет персонального ФИО пациента.",
		};
	}

	let totalScore = fioScore + birthDateEval.bonus;
	let matchedPhone = false;
	let phoneWeakFioPendingReview = false;
	if (
		!birthDateEval.conflict &&
		phonesMatchForFioBinding(context, patient.phone) &&
		fioScore >= 70
	) {
		matchedPhone = true;
		if (fioScore >= 90) {
			totalScore = Math.max(totalScore, PHONE_AND_FIO_CONFIDENCE);
		} else {
			// Common family phone + weak FIO (70%..89%) must never auto-bind a foreign CBCT silently.
			phoneWeakFioPendingReview = true;
			totalScore = Math.min(Math.max(totalScore, 85), 89);
		}
	}

	// При конфликте даты рождения блокируем автопривязку
	if (birthDateEval.conflict) {
		totalScore = Math.min(totalScore, FIO_BIRTH_YEAR_CONFLICT_MAX_SCORE);
	}

	// Для 2-токенного ФИО требуем полную дату рождения (bonus === 30) или сильное совпадение телефона+ФИО (>=90%);
	// одного только совпадения года (+15) недостаточно для автопривязки тёзок одного года рождения.
	const dicomTokens = tokenizeName(effectiveName);
	const patientTokens = tokenizeName(patient.fullName);
	const hasIncompleteFioWithoutExactDob =
		!(matchedPhone && !phoneWeakFioPendingReview) &&
		!exactBirthDateMatch &&
		!birthDateEval.conflict &&
		(dicomTokens.length < 3 || patientTokens.length < 3);
	if (hasIncompleteFioWithoutExactDob && totalScore >= FIO_AUTO_BIND_MIN_CONFIDENCE) {
		totalScore = 85;
	}

	// При конфликте окончания фамилии (пол/падеж: Александров vs Александрова) автопривязка запрещена даже при совпадении полной даты рождения.
	if (hasConflictingSurnameEnding([...dicomTokens].sort(), [...patientTokens].sort()) && totalScore >= FIO_AUTO_BIND_MIN_CONFIDENCE) {
		totalScore = 88;
	}

	// Ограничиваем диапазон 0..100
	totalScore = Math.max(0, Math.min(100, totalScore));

	let status: BindingStatus = "unassigned";
	let matchMethod = "fio_similarity";

	if (phoneWeakFioPendingReview) {
		status = "pending_review";
		matchMethod = "phone_and_weak_fio_pending_review";
	} else if (totalScore >= FIO_AUTO_BIND_MIN_CONFIDENCE) {
		status = "auto_bound";
		matchMethod = matchedPhone
			? "phone_and_fio_match"
			: birthDateEval.bonus > 0
				? "fio_and_birthdate_exact"
				: "fio_high_confidence";
	} else if (totalScore >= FIO_PENDING_REVIEW_MIN_CONFIDENCE) {
		status = "pending_review";
		matchMethod = hasIncompleteFioWithoutExactDob
			? "fio_incomplete_without_dob"
			: "fio_partial_match";
	} else {
		status = "unassigned";
		matchMethod = "low_similarity";
	}

	const usedFilenameFallback = dicomNameIsGeneric && !filenameNameIsGeneric;
	const sourceLabel = usedFilenameFallback ? "имени файла" : "ФИО";
	const details = `${sourceLabel} схожесть: ${fioScore}%. ${birthDateEval.explanation}. Итоговый скор: ${totalScore}%`;

	return {
		patientId: patient.id,
		patientFullName: patient.fullName,
		confidence: totalScore,
		rawScore:
			matchedPhone && !phoneWeakFioPendingReview
				? Math.max(fioScore + birthDateEval.bonus, PHONE_AND_FIO_CONFIDENCE)
				: phoneWeakFioPendingReview
					? Math.min(Math.max(fioScore + birthDateEval.bonus, totalScore), 89)
					: fioScore + birthDateEval.bonus,
		exactBirthDateMatch,
		status,
		matchMethod,
		matchDetails: details,
	};
}
