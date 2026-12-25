/**
 * patientSearchEngine.ts — Layer 2: Движок быстрого поиска пациентов с ранжированием и нормализацией.
 */

import type { Patient } from "@dental/shared/patients";
import type { PatientSearchResultItem, PatientSearchScoredResult } from "./types";
import { scorePatientSearch, highlightSearchMatches } from "./fuzzyScoring";
import {
	extractPatientCardNumbers,
	extractPatientPhones,
	normalizeCardQuery,
	normalizeCyrillicText,
	normalizePhoneToNational,
} from "./stringNormalizers";

export {
	extractPatientCardNumbers,
	extractPatientPhones,
	normalizeCardQuery,
} from "./stringNormalizers";

function pickDisplayPhone(
	patient: Patient,
	query: string,
	matchedBy: PatientSearchScoredResult["matchedBy"],
): string | undefined {
	const phones = extractPatientPhones(patient);
	if (matchedBy === "phone" && phones.length > 1) {
		const queryDigits = query.replace(/\D/g, "");
		const queryNational = normalizePhoneToNational(query);
		if (queryDigits.length >= 3) {
			const matched = phones.find((phone) => {
				const digits = phone.replace(/\D/g, "");
				const national = normalizePhoneToNational(phone);
				return (
					(queryDigits.length >= 10 && national === queryNational) ||
					(queryDigits.length >= 4 && digits.endsWith(queryDigits)) ||
					digits.includes(queryDigits) ||
					(queryNational.length >= 3 && national.includes(queryNational))
				);
			});
			if (matched) return matched;
		}
	}
	return phones[0] ?? patient.phone ?? undefined;
}

function pickDisplayCardNumber(
	cardNumbers: readonly string[],
	query: string,
	matchedBy: PatientSearchScoredResult["matchedBy"],
): string | undefined {
	if (matchedBy === "card" && cardNumbers.length > 1) {
		const normalizedQuery = normalizeCyrillicText(query);
		const queryDigits = query.replace(/\D/g, "");
		const cardQuery = normalizeCardQuery(query);
		const matched = cardNumbers.find((card) => {
			const normCard = normalizeCyrillicText(card);
			const cardDigits = card.replace(/\D/g, "");
			return (
				(normalizedQuery && normCard.includes(normalizedQuery)) ||
				(cardQuery.cleanCardToken && normCard.includes(cardQuery.cleanCardToken)) ||
				(queryDigits.length >= 2 && cardDigits.includes(queryDigits)) ||
				(cardQuery.isCardExplicit && cardQuery.cardDigits.length >= 1 && cardDigits.endsWith(cardQuery.cardDigits))
			);
		});
		if (matched) return matched;
	}
	return cardNumbers[0] ?? undefined;
}

// ============================================================================
// БЫСТРЫЙ ПОИСК ПАЦИЕНТОВ С РАНЖИРОВАНИЕМ
// ============================================================================

export function searchPatientsQuick(
	patients: readonly Patient[],
	rawQuery: string,
	limit: number = 20,
): PatientSearchResultItem[] {
	const query = rawQuery.trim();
	if (!query) {
		return patients.slice(0, limit).map((patient) => ({
			patient,
			score: 0,
			fullNameHighlights: [
				{
					text: patient.fullName?.trim() || extractPatientPhones(patient)[0] || "ФИО не заполнено",
					isMatch: false,
				},
			],
			phoneHighlights: [{ text: patient.phone || "—", isMatch: false }],
			matchedBy: "name",
			isFuzzy: false,
		}));
	}

	const results: PatientSearchResultItem[] = [];

	for (const patient of patients) {
		const scored = scorePatientSearch(patient, query);
		if (!scored.isMatch) {
			continue;
		}

		const cardNumbers = extractPatientCardNumbers(patient);
		const cardNumber = pickDisplayCardNumber(cardNumbers, query, scored.matchedBy);
		const displayPhone = pickDisplayPhone(patient, query, scored.matchedBy);

		results.push({
			patient,
			score: scored.score,
			fullNameHighlights: highlightSearchMatches(patient.fullName, query),
			phoneHighlights: highlightSearchMatches(displayPhone, query),
			cardHighlights: cardNumber ? highlightSearchMatches(cardNumber, query) : undefined,
			matchedBy: scored.matchedBy,
			isFuzzy: scored.isFuzzy,
			suggestedName: scored.suggestedName,
		});
	}

	return results
		.sort(
			(a, b) =>
				b.score - a.score ||
				(a.patient.fullName || "").localeCompare(b.patient.fullName || "", "ru"),
		)
		.slice(0, limit);
}
