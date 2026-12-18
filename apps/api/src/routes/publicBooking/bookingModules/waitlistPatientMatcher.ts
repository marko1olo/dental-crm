import { normalizePhoneDigits } from "../slotAvailabilityEngine.js";

/**
 * Кандидат в карточки пациента для прикрепления публичной заявки листа ожидания.
 */
export interface WaitlistPhoneCandidate {
	id: string;
	phone: string | null;
}

/**
 * Строгое сопоставление карточки пациента по телефону для публичного листа ожидания.
 *
 * Карточка принимается ТОЛЬКО при точном совпадении телефона (сырое/нормализованное
 * значение) или строгом совпадении последних 10 цифр. Совпадение по подстроке
 * («цифры в середине номера») не считается — публичная заявка (имя, телефон,
 * комментарий) не имеет права прикрепляться к чужой карточке пациента.
 *
 * Возвращает undefined, если строгого совпадения нет: вызывающий код обязан
 * создать новую карточку пациента, а не брать первого попавшегося кандидата.
 */
export function matchWaitlistPatientPhone(
	candidates: readonly WaitlistPhoneCandidate[],
	rawPhone: string,
	normalizedPhone: string,
	phoneDigits: string,
): WaitlistPhoneCandidate | undefined {
	const last10 = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : "";
	return candidates.find((c) => {
		const cDigits = normalizePhoneDigits(c.phone ?? "");
		return last10 && cDigits.length >= 10
			? cDigits.slice(-10) === last10
			: c.phone === rawPhone || c.phone === normalizedPhone;
	});
}
