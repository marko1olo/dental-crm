import { clientLogger } from "../../../utils/logger";
import { isValidRussianPhone } from "../bookingUtils";
import type { BookingSlotItem } from "../contracts/bookingContracts";

export interface BookingFormValidationInput {
	readonly patientName: string;
	readonly patientPhone: string;
	readonly hasAgreedToPrivacy: boolean;
}

export type BookingFormValidationResult =
	| { readonly ok: true }
	| { readonly ok: false; readonly message: string };

export function validatePublicBookingForm(
	input: BookingFormValidationInput,
): BookingFormValidationResult {
	if (!input.patientName.trim()) {
		return { ok: false, message: "Пожалуйста, введите ваше имя" };
	}
	if (!isValidRussianPhone(input.patientPhone)) {
		return { ok: false, message: "Введите корректный номер телефона (11 цифр)" };
	}
	if (!input.hasAgreedToPrivacy) {
		return {
			ok: false,
			message: "Пожалуйста, подтвердите согласие на обработку персональных данных",
		};
	}
	return { ok: true };
}

export async function fetchDefaultClinicOrgId(
	apiBaseUrl: string,
	signal?: AbortSignal,
): Promise<string | null> {
	const res = await fetch(
		`${apiBaseUrl}/default-clinic?allowDefault=1`,
		signal ? { signal } : {},
	);
	if (!res.ok) {
		// Публичный портал без тостов: честный лог вместо молча пустого выбора клиники (мандат 8d/8zr).
		clientLogger.warn("[useBookingAvailability] Failed to resolve default clinic", { status: res.status });
		return null;
	}
	let raw: unknown = null;
	try {
		raw = await res.json();
	} catch (jsonErr: unknown) {
		clientLogger.warn("[useBookingAvailability] Invalid JSON response", jsonErr);
		return null;
	}
	const data =
		raw && typeof raw === "object" && "data" in raw
			? (raw as { data: unknown }).data
			: raw;
	const resolvedOrgId =
		data && typeof data === "object" && "organizationId" in data
			? (data as { organizationId?: unknown }).organizationId
			: undefined;
	return typeof resolvedOrgId === "string" && resolvedOrgId.length > 0
		? resolvedOrgId
		: null;
}

export function advanceFromBookingSlotsStep(params: {
	readonly selectedSlot: BookingSlotItem | null;
	readonly slots: readonly BookingSlotItem[];
	readonly setSelectedSlot: (slot: BookingSlotItem | null) => void;
	readonly goToStep: (step: number) => void;
}): BookingSlotItem | null {
	let chosen = params.selectedSlot;
	if (!chosen && params.slots.length > 0) {
		chosen = params.slots[0] || null;
		params.setSelectedSlot(chosen);
	}
	params.goToStep(4);
	return chosen;
}
