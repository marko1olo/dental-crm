/**
 * quickPatientPrefill.ts — Parses a patient search query into name/phone prefill fields
 * for fast inline patient creation without losing what the receptionist already typed.
 */

import { formatPhoneDisplay } from "@dental/shared";
import type { QuickPatientPrefill } from "./types";

function formatPhoneForInput(raw: string, digits: string): string {
	if (
		digits.length === 10 ||
		(digits.length === 11 && (digits.startsWith("7") || digits.startsWith("8")))
	) {
		return formatPhoneDisplay(digits);
	}
	return raw.startsWith("+") ? raw : `+7 ${raw}`;
}

export function parseSearchQueryForQuickPatient(rawQuery: string): QuickPatientPrefill {
	const query = rawQuery.trim();
	if (!query) {
		return { fullName: "", phone: "" };
	}

	const digits = query.replace(/\D/g, "");
	const hasLetters = /[a-zA-Zа-яА-ЯёЁ]/.test(query);

	// 1. Pure phone numbers or digit fragments (no letters)
	if (!hasLetters && digits.length >= 3) {
		return {
			fullName: "",
			phone: formatPhoneForInput(query, digits),
		};
	}

	// 2. Combined query: name + phone (e.g. "Иванов +79161234567" or "Иван 89260001122")
	if (hasLetters && digits.length >= 7) {
		const phoneMatch =
			query.match(/(?:\+?7|8)?[\s\-(]*\d{3}[\s\-)]*\d{3}[\s\-]*\d{2}[\s\-]*\d{2}/) ||
			query.match(/\+?\d{7,11}/);

		if (phoneMatch) {
			const phonePart = phoneMatch[0];
			const namePart = query.replace(phonePart, "").replace(/[+,;]/g, " ").trim();
			const phoneDigits = phonePart.replace(/\D/g, "");
			return {
				fullName: namePart,
				phone: formatPhoneForInput(phonePart, phoneDigits),
			};
		}
	}

	// 3. Primarily letters / name
	return {
		fullName: query,
		phone: "",
	};
}
