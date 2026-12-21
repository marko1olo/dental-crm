/**
 * @file apps/web/src/helpers/dateHelpers.ts
 * @description Decomposed helper module extracted verbatim from AppHelpers.tsx
 */

import {
	type Appointment,
	type CreateAppointmentInput,
	type Dashboard,
	type UpdateAppointmentInput,
} from "@dental/shared";
import {
	addMinutesToClinicDateTimeLocal,
	fromDateTimeLocalValue,
} from "../utils/dateTimeUtils";
export {
	addMinutesToClinicDateTimeLocal,
	fromDateTimeLocalValue,
};
import {
	type UiPreferences,
	type UiPreferencesInput,
	defaultUiPreferences,
} from "../utils/preferencesUtils";
import {
	appointmentLabels,
} from "../workspaceUiLabels";
import {
	isRecordKey,
	isStringUnionValue,
} from "./guardUtils";
import {
	type AppointmentScheduleDraft,
	type OnboardingStep,
} from "./types";

export const onboardingStepValues: readonly OnboardingStep[] = [
	"intro",
	"role",
	"clinic",
	"legal",
	"team",
	"sources",
	"telegram",
	"done",
];

export function isAppointmentStatusFilterPreference(
	value: unknown,
): value is Appointment["status"] | "all" {
	return value === "all" || isRecordKey(value, appointmentLabels);
}

export function isOnboardingStepPreference(
	value: unknown,
): value is OnboardingStep {
	return isStringUnionValue(value, onboardingStepValues);
}

export function normalizedAppointmentStatus(
	value: unknown,
	fallback: Appointment["status"] = "planned",
): Appointment["status"] {
	return isRecordKey(value, appointmentLabels) ? value : fallback;
}

export function normalizedAppointmentStatusFilter(
	value: unknown,
): Appointment["status"] | "all" {
	return isAppointmentStatusFilterPreference(value)
		? value
		: defaultUiPreferences.scheduleStatusFilter;
}

export function withSavedUiPreferenceTimestamp(
	preferences: UiPreferencesInput,
): UiPreferences {
	return {
		version: 1,
		...preferences,
		savedAt: new Date().toISOString(),
	};
}

export const weekdayOptions = [
	{ value: 1, label: "Пн" },
	{ value: 2, label: "Вт" },
	{ value: 3, label: "Ср" },
	{ value: 4, label: "Чт" },
	{ value: 5, label: "Пт" },
	{ value: 6, label: "Сб" },
	{ value: 0, label: "Вс" },
];

export function appointmentScheduleDraftFromAppointment(
	appointment: Appointment,
): AppointmentScheduleDraft {
	return {
		patientId: appointment.patientId ?? "",
		doctorUserId: appointment.doctorUserId ?? "",
		assistantUserId: appointment.assistantUserId ?? "",
		chairId: appointment.chairId ?? "",
		status: appointment.status,
		startsAt: appointment.startsAt,
		endsAt: appointment.endsAt,
		reason: appointment.reason ?? "",
		comment: appointment.comment ?? "",
	};
}

export function nullableAppointmentDraftValue(value?: string | null): string | null {
	const trimmed = (value ?? "").trim();
	return trimmed ? trimmed : null;
}

export function appointmentUpdateInputFromDraft(
	draft: AppointmentScheduleDraft,
): UpdateAppointmentInput {
	return {
		patientId: draft.patientId || null,
		doctorUserId: draft.doctorUserId || null,
		assistantUserId: draft.assistantUserId || null,
		chairId: draft.chairId || null,
		status: draft.status,
		startsAt: draft.startsAt.trim(),
		endsAt: draft.endsAt.trim(),
		reason: nullableAppointmentDraftValue(draft.reason),
		comment: nullableAppointmentDraftValue(draft.comment),
	};
}

export function appointmentCreateInputFromDraft(
	draft: AppointmentScheduleDraft,
): CreateAppointmentInput {
	return {
		patientId: draft.patientId && draft.patientId.trim() !== "" ? draft.patientId.trim() : null,
		doctorUserId: draft.doctorUserId,
		assistantUserId: draft.assistantUserId || null,
		chairId: draft.chairId,
		status: draft.status,
		startsAt: draft.startsAt.trim(),
		endsAt: draft.endsAt.trim(),
		reason: nullableAppointmentDraftValue(draft.reason),
		comment: nullableAppointmentDraftValue(draft.comment),
	};
}

export function appointmentScheduleDraftSignature(
	draft: AppointmentScheduleDraft,
): string {
	return JSON.stringify(appointmentUpdateInputFromDraft(draft));
}

export function appointmentScheduleDateMissingSteps(
	draft: AppointmentScheduleDraft,
): string[] {
	const startsAt = (draft?.startsAt ?? "").trim();
	const endsAt = (draft?.endsAt ?? "").trim();
	const startsAtMs = Date.parse(startsAt);
	const endsAtMs = Date.parse(endsAt);
	return [
		!startsAt ? "укажите начало приема" : null,
		startsAt && !Number.isFinite(startsAtMs)
			? "проверьте дату начала приема"
			: null,
		!endsAt ? "укажите окончание приема" : null,
		endsAt && !Number.isFinite(endsAtMs)
			? "проверьте дату окончания приема"
			: null,
		Number.isFinite(startsAtMs) &&
		Number.isFinite(endsAtMs) &&
		endsAtMs <= startsAtMs
			? "окончание приема должно быть позже начала"
			: null,
	].filter((step): step is string => Boolean(step));
}

export function isTechnicalBreakAppointment(
	item: { reason?: string | null | undefined; comment?: string | null | undefined } | null | undefined,
): boolean {
	if (!item) return false;
	const r = String(item.reason || "").toLowerCase();
	const c = String(item.comment || "").toLowerCase();
	return (
		r.includes("служебный перерыв") ||
		r.includes("технический перерыв") ||
		r.includes("служебная бронь") ||
		r.includes("служебная блокировка") ||
		r.includes("санобработка") ||
		r.includes("обед") ||
		r.includes("перерыв") ||
		r.includes("отпуск") ||
		r.includes("учеба") ||
		r.includes("учёба") ||
		r.includes("отсутствует") ||
		r.includes("консилиум") ||
		r.includes("другое (блокировка)") ||
		r.includes("другое (служебное)") ||
		r.includes("блокировка") ||
		c.includes("служебная бронь") ||
		c.includes("служебная блокировка") ||
		c.includes("технический интервал") ||
		c.includes("блокировка")
	);
}

export {
	appointmentScheduleMissingFields,
	newAppointmentDraftFromDashboard,
} from "../appHelpers/appointmentHelpers";

export const appointmentReadinessLabels: Record<
	Dashboard["appointmentReadiness"][number]["state"],
	string
> = {
	ready: "готово",
	needs_attention: "проверить",
	blocked: "важно",
};
