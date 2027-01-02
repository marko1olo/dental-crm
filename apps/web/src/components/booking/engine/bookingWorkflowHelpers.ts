import { isValidPhoneForLocale } from "../../../i18n/phoneSample";
import { unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../utils/logger";
import type { BookingSlotItem } from "../contracts/bookingContracts";

export interface BookingFormValidationInput {
	readonly patientName: string;
	readonly patientPhone: string;
	readonly hasAgreedToPrivacy: boolean;
	readonly countryCode?: string | null | undefined;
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
	if (!isValidPhoneForLocale(input.patientPhone, input.countryCode)) {
		const trimmedPhone = input.patientPhone.trim();
		const isNonRu =
			Boolean(input.countryCode && input.countryCode.trim().toUpperCase() !== "RU") ||
			(trimmedPhone.startsWith("+") && !trimmedPhone.startsWith("+7")) ||
			trimmedPhone.startsWith("00");
		return {
			ok: false,
			message: isNonRu
				? "Введите корректный номер телефона в международном формате"
				: "Введите корректный номер телефона (11 цифр)",
		};
	}
	if (!input.hasAgreedToPrivacy) {
		return {
			ok: false,
			message: "Пожалуйста, подтвердите согласие на обработку персональных данных",
		};
	}
	return { ok: true };
}

export interface PublicClinicBootstrapInfo {
	readonly organizationId: string | null;
	readonly countryCode: string | null;
}

function readPublicClinicBootstrapPayload(data: unknown): PublicClinicBootstrapInfo {
	const resolvedOrgId =
		data && typeof data === "object" ? Reflect.get(data, "organizationId") : undefined;
	const resolvedCountry =
		data && typeof data === "object" ? Reflect.get(data, "countryCode") : undefined;
	return {
		organizationId:
			typeof resolvedOrgId === "string" && resolvedOrgId.trim().length > 0
				? resolvedOrgId.trim()
				: null,
		countryCode:
			typeof resolvedCountry === "string" && resolvedCountry.trim().length > 0
				? resolvedCountry.trim().toUpperCase()
				: null,
	};
}

export async function fetchDefaultClinicInfo(
	apiBaseUrl: string,
	signal?: AbortSignal,
): Promise<PublicClinicBootstrapInfo> {
	const res = await fetch(
		`${apiBaseUrl}/default-clinic?allowDefault=1`,
		signal ? { signal } : {},
	);
	if (!res.ok) return { organizationId: null, countryCode: null };
	let raw: unknown = null;
	try {
		raw = await res.json();
	} catch (jsonErr: unknown) {
		clientLogger.warn("[useBookingAvailability] Invalid JSON response", jsonErr);
		return { organizationId: null, countryCode: null };
	}
	return readPublicClinicBootstrapPayload(unwrapApiEnvelope(raw));
}

export async function fetchPublicClinicInfoBootstrap(
	apiBaseUrl: string,
	organizationId: string,
	signal?: AbortSignal,
): Promise<PublicClinicBootstrapInfo> {
	const res = await fetch(
		`${apiBaseUrl}/${encodeURIComponent(organizationId)}/clinic-info`,
		signal ? { signal } : {},
	);
	if (!res.ok) return { organizationId: null, countryCode: null };
	let raw: unknown = null;
	try {
		raw = await res.json();
	} catch (jsonErr: unknown) {
		clientLogger.warn("[useBookingAvailability] Invalid JSON response from clinic-info", jsonErr);
		return { organizationId: null, countryCode: null };
	}
	return readPublicClinicBootstrapPayload(unwrapApiEnvelope(raw));
}

export async function fetchDefaultClinicOrgId(
	apiBaseUrl: string,
	signal?: AbortSignal,
): Promise<string | null> {
	const info = await fetchDefaultClinicInfo(apiBaseUrl, signal);
	return info.organizationId;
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
