import { generateUuidV7, parseUtmFromUrl } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { isDemoShowcaseMode } from "../../../lib/demoMode.js";
import { createCombinedAbortSignal } from "../../../lib/query/combinedAbortSignal";
import { clientLogger } from "../../../utils/logger";
import type { BookingConfirmationData, BookingDoctorData, BookingSlotItem, ClinicBranch } from "../contracts/bookingContracts";

const BOOKING_SUBMIT_TIMEOUT_MS = 15_000;

export class BookingSlotConflictError extends Error {
	readonly nearestAlternativeSlots: BookingSlotItem[];

	constructor(message: string, nearestAlternativeSlots: BookingSlotItem[] = []) {
		super(message);
		this.name = "BookingSlotConflictError";
		this.nearestAlternativeSlots = nearestAlternativeSlots;
	}
}

function resolveSlotPeriod(time: string): "morning" | "afternoon" | "evening" {
	const hour = Number.parseInt(time.split(":")[0] ?? "", 10);
	if (!Number.isFinite(hour) || hour < 12) return "morning";
	if (hour < 17) return "afternoon";
	return "evening";
}

function parseNearestAlternativeSlots(raw: unknown): BookingSlotItem[] {
	if (!raw || typeof raw !== "object" || !("nearestAlternativeSlots" in raw)) {
		return [];
	}
	const list = (raw as { nearestAlternativeSlots?: unknown }).nearestAlternativeSlots;
	if (!Array.isArray(list)) return [];
	const out: BookingSlotItem[] = [];
	for (const item of list) {
		if (!item || typeof item !== "object") continue;
		const rec = item as Record<string, unknown>;
		const time = typeof rec.time === "string" ? rec.time : "";
		const startsAt = typeof rec.startsAt === "string" ? rec.startsAt : "";
		const endsAt = typeof rec.endsAt === "string" ? rec.endsAt : "";
		if (!time || !startsAt || !endsAt) continue;
		const availableDoctorIds = Array.isArray(rec.availableDoctorIds)
			? rec.availableDoctorIds.filter((id): id is string => typeof id === "string")
			: undefined;
		out.push({
			time,
			startsAt,
			endsAt,
			period: resolveSlotPeriod(time),
			...(availableDoctorIds ? { availableDoctorIds } : {}),
		});
	}
	return out;
}

function formatBookingFailureMessage(prefix: string, phone: string | undefined): string {
	const trimmedPhone = phone?.trim() ?? "";
	return trimmedPhone
		? `${prefix}. Позвоните: ${trimmedPhone}`
		: `${prefix}. Повторите попытку позже или обратитесь в клинику.`;
}

async function parseJsonWithLog(response: Response, context: string): Promise<unknown> {
	try {
		return await response.json();
	} catch (jsonErr: unknown) {
		clientLogger.warn(`[bookingSubmissionEngine] Invalid JSON on ${context}`, jsonErr);
		return null;
	}
}

export interface BookingSubmissionParams {
	organizationId: string | null;
	apiBaseUrl: string;
	patientName: string;
	patientPhone: string;
	patientComment?: string | undefined;
	patientId?: string | undefined;
	selectedDate: string;
	selectedSlot: BookingSlotItem;
	selectedDoctor: BookingDoctorData;
	selectedBranch: ClinicBranch;
	bookingStatus: "confirmed" | "unconfirmed";
	isPreBookingMode: boolean;
	referenceNumber: string;
	verificationCode?: string | undefined;
	bookingOtpProofToken?: string | undefined;
	hasAgreedToPrivacy: boolean;
	serviceCategory?: string | undefined;
	website?: string | undefined;
}

export async function submitBookingRequest(params: BookingSubmissionParams): Promise<BookingConfirmationData> {
	const {
		organizationId,
		apiBaseUrl,
		patientName,
		patientPhone,
		patientComment,
		selectedDate,
		selectedSlot,
		selectedDoctor,
		selectedBranch,
		bookingStatus,
		isPreBookingMode,
		referenceNumber,
	} = params;

	const finalConfirmation: BookingConfirmationData = {
		referenceNumber,
		branch: selectedBranch,
		doctor: selectedDoctor,
		date: selectedDate,
		time: selectedSlot.time,
		startsAt: selectedSlot.startsAt,
		endsAt: selectedSlot.endsAt,
		patientName: patientName.trim(),
		patientPhone,
		cabinetNumber: undefined,
		comment: patientComment || undefined,
		status: bookingStatus,
		isPreBooking: isPreBookingMode,
		createdAt: new Date().toISOString(),
	};

	// 6Г: демо-шорткат только по явному флагу isDemoShowcaseMode() —
	// никакого env-сниффинга: демо-режим только по явному флагу isDemoShowcaseMode(), тесты включают его тем же флагом.
	if (!organizationId && isDemoShowcaseMode()) {
		return finalConfirmation;
	}

	const currentUrl = typeof window !== "undefined" ? window.location.href : "";
	const parsedUtm = parseUtmFromUrl(currentUrl);
	const idempotencyKey = generateUuidV7();

	const bookingPayload = {
		organizationId: organizationId || undefined,
		doctorId: selectedDoctor.id,
		startsAt: selectedSlot.startsAt,
		endsAt: selectedSlot.endsAt,
		patientName: patientName.trim(),
		patientPhone: patientPhone.trim(),
		comment: patientComment || undefined,
		...(params.bookingOtpProofToken
			? { bookingOtpProofToken: params.bookingOtpProofToken }
			: params.verificationCode
				? { verificationCode: params.verificationCode }
				: {}),
		status: bookingStatus,
		hasAgreedToPrivacy: params.hasAgreedToPrivacy,
		...(params.serviceCategory ? { serviceCategory: params.serviceCategory } : {}),
		...(params.website ? { website: params.website } : {}),
		idempotencyKey,
		utm_source: parsedUtm.utm_source || undefined,
		utm_medium: parsedUtm.utm_medium || undefined,
		utm_campaign: parsedUtm.utm_campaign || undefined,
		utm_content: parsedUtm.utm_content || undefined,
		utm_term: parsedUtm.utm_term || undefined,
		referrer: parsedUtm.referrer || (typeof document !== "undefined" ? document.referrer : undefined),
	};

	const requestHeaders: Record<string, string> = {
		"Content-Type": "application/json",
		"Idempotency-Key": idempotencyKey,
		"X-Idempotency-Key": idempotencyKey,
	};

	const targetUrl = organizationId
		? `${apiBaseUrl}/${organizationId}/book`
		: `${apiBaseUrl}/create`;

	let response: Response | null = null;
	const { signal, cleanup } = createCombinedAbortSignal(undefined, BOOKING_SUBMIT_TIMEOUT_MS);
	try {
		response = await fetch(targetUrl, {
			method: "POST",
			headers: requestHeaders,
			body: JSON.stringify(bookingPayload),
			signal,
		});
	} catch (netErr: unknown) {
		clientLogger.warn("[bookingSubmissionEngine] Network error on submitBookingRequest", netErr);
	} finally {
		cleanup();
	}

	if (!response || !response.ok) {
		const errData = response ? await parseJsonWithLog(response, "submitBookingRequest:error") : null;
		const errObj = (errData && typeof errData === "object" ? errData : null) as { message?: string; error?: string; nearestAlternativeSlots?: unknown } | null;
		if (response?.status === 409) {
			const alternatives = parseNearestAlternativeSlots(errData);
			throw new BookingSlotConflictError(
				errObj?.message || "Выбранное время только что заняли. Выберите другой свободный слот.",
				alternatives,
			);
		}
		throw new Error(
			errObj?.message ||
				errObj?.error ||
				formatBookingFailureMessage("Не удалось завершить запись", selectedBranch.phone),
		);
	}

	const rawResponse = await parseJsonWithLog(response, "submitBookingRequest");
	const responseData = (
		rawResponse && typeof rawResponse === "object" && "data" in rawResponse
			? (rawResponse as { data: Record<string, unknown> }).data
			: rawResponse
	) as {
		referenceNumber?: string;
		booking?: { referenceNumber?: string };
		bookingId?: string;
		appointment?: { id?: string };
		cabinetNumber?: string;
		cabinet?: string;
	} | null;
	if (
		responseData?.referenceNumber ||
		responseData?.booking?.referenceNumber ||
		responseData?.bookingId ||
		responseData?.appointment?.id
	) {
		finalConfirmation.referenceNumber =
			responseData.referenceNumber ||
			responseData.booking?.referenceNumber ||
			responseData.bookingId ||
			responseData.appointment?.id ||
			finalConfirmation.referenceNumber;
	}
	if (responseData?.cabinetNumber || responseData?.cabinet) {
		finalConfirmation.cabinetNumber = responseData.cabinetNumber || responseData.cabinet;
	}

	return finalConfirmation;
}

export interface WaitlistSubmissionParams {
	organizationId: string | null;
	apiBaseUrl: string;
	patientName: string;
	patientPhone: string;
	patientComment?: string | undefined;
	patientId?: string | undefined;
	selectedDate?: string | undefined;
	selectedDoctor?: BookingDoctorData | null | undefined;
	selectedBranch: ClinicBranch;
	referenceNumber: string;
	hasAgreedToPrivacy: boolean;
	clinicTimezone?: string | undefined;
	referenceDate?: Date | string | number | undefined;
	website?: string | undefined;
}

export async function submitWaitlistRequest(params: WaitlistSubmissionParams): Promise<BookingConfirmationData> {
	const {
		organizationId,
		apiBaseUrl,
		patientName,
		patientPhone,
		patientComment,
		patientId,
		selectedDate,
		selectedDoctor,
		selectedBranch,
		referenceNumber,
		hasAgreedToPrivacy,
		clinicTimezone,
		referenceDate,
	} = params;

	const candidateTz = clinicTimezone?.trim();
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const dateStr = selectedDate || getClinicTodayYmd(resolvedTz, referenceDate);
	const finalConfirmation: BookingConfirmationData = {
		referenceNumber,
		branch: selectedBranch,
		doctor: selectedDoctor || {
			id: "waitlist-coordinator",
			fullName: "Координатор клиники",
			specialties: ["Лист ожидания"],
			experienceYears: 0,
			rating: 5,
			reviewsCount: 0,
			categoryIds: ["all"],
		},
		date: dateStr,
		time: "По согласованию",
		startsAt: `${dateStr}T09:00:00.000Z`,
		endsAt: `${dateStr}T10:00:00.000Z`,
		patientName: patientName.trim(),
		patientPhone,
		cabinetNumber: undefined,
		comment: [patientComment, "[Заявка в лист ожидания]"].filter(Boolean).join(" "),
		status: "unconfirmed",
		isPreBooking: true,
		createdAt: new Date().toISOString(),
	};

	// 6Г: демо-шорткат только по явному флагу isDemoShowcaseMode() —
	// никакого env-сниффинга: демо-режим только по явному флагу isDemoShowcaseMode(), тесты включают его тем же флагом.
	if (!organizationId && isDemoShowcaseMode()) {
		return finalConfirmation;
	}

	const idempotencyKey = generateUuidV7();
	const payload = {
		organizationId: organizationId || undefined,
		patientId: patientId || undefined,
		patientName: patientName.trim(),
		patientPhone: patientPhone.trim(),
		doctorId: selectedDoctor?.id || undefined,
		preferredDoctorId: selectedDoctor?.id || undefined,
		date: dateStr,
		comment: patientComment || undefined,
		notes: patientComment || undefined,
		hasAgreedToPrivacy,
		...(params.website ? { website: params.website } : {}),
		idempotencyKey,
	};

	const targetUrl = organizationId
		? `${apiBaseUrl}/${organizationId}/waitlist`
		: `${apiBaseUrl}/waitlist`;

	let response: Response | null = null;
	const { signal, cleanup } = createCombinedAbortSignal(undefined, BOOKING_SUBMIT_TIMEOUT_MS);
	try {
		response = await fetch(targetUrl, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Idempotency-Key": idempotencyKey,
				"X-Idempotency-Key": idempotencyKey,
			},
			body: JSON.stringify(payload),
			signal,
		});
	} catch (netErr: unknown) {
		clientLogger.warn("[bookingSubmissionEngine] Network error on submitWaitlistRequest", netErr);
	} finally {
		cleanup();
	}

	if (!response || !response.ok) {
		const errData = response ? await parseJsonWithLog(response, "submitWaitlistRequest:error") : null;
		const errObj = (errData && typeof errData === "object" ? errData : null) as { message?: string; error?: string } | null;
		throw new Error(
			errObj?.message ||
				errObj?.error ||
				formatBookingFailureMessage("Не удалось отправить заявку в лист ожидания", selectedBranch.phone),
		);
	}

	const rawResponse = await parseJsonWithLog(response, "submitBookingRequest");
	const responseData = (
		rawResponse && typeof rawResponse === "object" && "data" in rawResponse
			? (rawResponse as { data: Record<string, unknown> }).data
			: rawResponse
	) as { waitlistId?: string; id?: string } | null;
	if (responseData?.waitlistId || responseData?.id) {
		finalConfirmation.referenceNumber = responseData.waitlistId || responseData.id || finalConfirmation.referenceNumber;
	}

	return finalConfirmation;
}
