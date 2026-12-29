import { type Appointment, type Dashboard, areIntervalsOverlapping } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	getClinicDayBoundsUtc,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { formatTime } from "./dateTimeUtils";

function shiftIsoCalendarDay(dateYmd: string, days: number): string {
	const [yearStr, monthStr, dayStr] = dateYmd.split("-");
	const year = Number.parseInt(yearStr ?? "", 10);
	const month = Number.parseInt(monthStr ?? "", 10);
	const day = Number.parseInt(dayStr ?? "", 10);
	if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
		return dateYmd;
	}
	return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export type SuggestedSlot = {
	timeDisplay: string;
	label: string;
	startsAt: string;
	endsAt: string;
};

export type ResourceCollisionResult = {
	hasCollision: boolean;
	conflictType: "doctor" | "chair" | "assistant" | "patient" | null;
	conflictingAppointment: Appointment | null;
	message: string | null;
	isCitoOverbooking?: boolean;
	suggestedSlot?: SuggestedSlot | null;
};

export function isCitoAppointment(
	appt:
		| Partial<Appointment>
		| {
				reason?: string | null;
				isCito?: boolean;
				cito?: boolean;
				isEmergency?: boolean;
		  }
		| null
		| undefined,
): boolean {
	if (!appt) return false;
	const candidate = appt as {
		readonly reason?: string | null | undefined;
		readonly isCito?: boolean | undefined;
		readonly cito?: boolean | undefined;
		readonly isEmergency?: boolean | undefined;
	};
	const reason = (candidate.reason ?? "").toLowerCase();
	return Boolean(
		candidate.isCito ||
			candidate.cito ||
			candidate.isEmergency ||
			reason.includes("cito") ||
			reason.includes("острая боль") ||
			reason.includes("срочн"),
	);
}

export type ChairMaintenanceBlock = {
	id: string;
	chairId: string;
	startsAt: string;
	endsAt: string;
	reason: "sanitation" | "maintenance" | "disinfection" | "tech_break" | string;
	note?: string;
	isReservation?: boolean | undefined;
	reservationId?: string | undefined;
	hatchingStyle?: string | undefined;
};

export type ResourceCollisionOptions = {
	excludeAppointmentId?: string | null | undefined;
	staff?: Dashboard["clinicSettings"]["staff"] | undefined;
	chairs?: Dashboard["clinicSettings"]["chairs"] | undefined;
	patients?: Dashboard["patients"] | undefined;
	chairMaintenanceBlocks?: readonly ChairMaintenanceBlock[] | undefined;
	formatTimeFn?: ((iso: string) => string) | undefined;
	allowCitoOverbooking?: boolean | undefined;
	isCito?: boolean | undefined;
	clinicTimezone?: string | undefined;
};

export function findNearestAvailableSlot(
	draft: {
		startsAt?: string | null;
		endsAt?: string | null;
		doctorUserId?: string | null;
		chairId?: string | null;
		assistantUserId?: string | null;
		patientId?: string | null;
	},
	appointments: readonly Appointment[] | null | undefined,
	options: ResourceCollisionOptions = {},
): SuggestedSlot | null {
	if (!draft.startsAt || !draft.endsAt) return null;
	const draftStart = Date.parse(draft.startsAt);
	const draftEnd = Date.parse(draft.endsAt);
	if (
		!Number.isFinite(draftStart) ||
		!Number.isFinite(draftEnd) ||
		draftEnd <= draftStart
	) {
		return null;
	}

	const durationMs = draftEnd - draftStart;
	const candidateTz = options.clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz)
			? candidateTz
			: DEFAULT_CLINIC_TIMEZONE;
	const format = options.formatTimeFn ?? ((iso: string) => formatTime(iso, resolvedTz));

	const activeAppointments = (appointments ?? []).filter((a) => {
		if (options.excludeAppointmentId && a.id === options.excludeAppointmentId)
			return false;
		return a.status !== "cancelled" && a.status !== "no_show";
	});

	const isIntervalFree = (startMs: number, endMs: number): boolean => {
		// Active appointments check (clinical autonomy: maintenance/sanitation never block clinical visits)
		for (const a of activeAppointments) {
			const aStart = Date.parse(a.startsAt);
			const aEnd = Date.parse(a.endsAt);
			if (!Number.isFinite(aStart) || !Number.isFinite(aEnd)) continue;
			if (areIntervalsOverlapping(startMs, endMs, aStart, aEnd)) {
				if (draft.patientId && a.patientId === draft.patientId) return false;
				if (draft.doctorUserId && a.doctorUserId === draft.doctorUserId)
					return false;
				if (draft.chairId && a.chairId === draft.chairId) return false;
				if (
					draft.assistantUserId &&
					a.assistantUserId === draft.assistantUserId
				)
					return false;
			}
		}
		return true;
	};

	const stepMs = 15 * 60_000;

	// Priority 1: Check endsAt of any overlapping appointments (natural free boundary)
	const overlappingAppts = activeAppointments.filter((a) => {
		const aStart = Date.parse(a.startsAt);
		const aEnd = Date.parse(a.endsAt);
		const timeOverlaps = areIntervalsOverlapping(draftStart, draftEnd, aStart, aEnd);
		if (!timeOverlaps) return false;
		return (
			(draft.doctorUserId && a.doctorUserId === draft.doctorUserId) ||
			(draft.chairId && a.chairId === draft.chairId) ||
			(draft.patientId && a.patientId === draft.patientId) ||
			(draft.assistantUserId && a.assistantUserId === draft.assistantUserId)
		);
	});

	const boundaryCandidates: number[] = [];
	for (const a of overlappingAppts) {
		const aEnd = Date.parse(a.endsAt);
		if (Number.isFinite(aEnd) && aEnd >= draftStart) {
			boundaryCandidates.push(aEnd);
		}
	}
	boundaryCandidates.sort((a, b) => a - b);

	const draftDateStr = formatDateIsoInTimeZone(draftStart, resolvedTz);

	for (const candStart of boundaryCandidates) {
		const candEnd = candStart + durationMs;
		const candDateStr = formatDateIsoInTimeZone(candStart, resolvedTz);
		if (candDateStr === draftDateStr && getClinicWallClockParts(candStart, resolvedTz).hour < 21) {
			if (isIntervalFree(candStart, candEnd)) {
				const startsAtIso = new Date(candStart).toISOString();
				const endsAtIso = new Date(candEnd).toISOString();
				const timeDisplay = format(startsAtIso);
				return {
					timeDisplay,
					label: `Ближайшее окно сегодня в ${timeDisplay}`,
					startsAt: startsAtIso,
					endsAt: endsAtIso,
				};
			}
		}
	}

	// Priority 2: Scan forward in 15-minute steps on the same day
	const initialCandStart = Math.ceil(draftStart / stepMs) * stepMs;
	for (let offset = stepMs; offset <= 8 * 3600_000; offset += stepMs) {
		const candStart = initialCandStart + offset;
		const candEnd = candStart + durationMs;
		const candDateStr = formatDateIsoInTimeZone(candStart, resolvedTz);
		if (candDateStr !== draftDateStr) break;
		if (getClinicWallClockParts(candStart, resolvedTz).hour >= 21) break;

		if (isIntervalFree(candStart, candEnd)) {
			const startsAtIso = new Date(candStart).toISOString();
			const endsAtIso = new Date(candEnd).toISOString();
			const timeDisplay = format(startsAtIso);
			return {
				timeDisplay,
				label: `Ближайшее окно сегодня в ${timeDisplay}`,
				startsAt: startsAtIso,
				endsAt: endsAtIso,
			};
		}
	}

	// Priority 3: Scan earlier on the same clinic day (between 08:00 and draftStart)
	const morningStartMs =
		getClinicDayBoundsUtc(draftDateStr, resolvedTz).startUtc.getTime() + 8 * 3600_000;

	if (draftStart > morningStartMs) {
		for (
			let candStart = morningStartMs;
			candStart + durationMs <= draftStart;
			candStart += stepMs
		) {
			const candEnd = candStart + durationMs;
			if (isIntervalFree(candStart, candEnd)) {
				const startsAtIso = new Date(candStart).toISOString();
				const endsAtIso = new Date(candEnd).toISOString();
				const timeDisplay = format(startsAtIso);
				return {
					timeDisplay,
					label: `Ближайшее окно сегодня в ${timeDisplay}`,
					startsAt: startsAtIso,
					endsAt: endsAtIso,
				};
			}
		}
	}

	// Priority 4: Tomorrow morning (09:00 in clinic timezone)
	const nextDateStr = shiftIsoCalendarDay(draftDateStr, 1);
	const nextDayStartMs =
		getClinicDayBoundsUtc(nextDateStr, resolvedTz).startUtc.getTime() + 9 * 3600_000;

	for (let offset = 0; offset <= 8 * 3600_000; offset += stepMs) {
		const candStart = nextDayStartMs + offset;
		const candEnd = candStart + durationMs;
		if (getClinicWallClockParts(candStart, resolvedTz).hour >= 21) break;

		if (isIntervalFree(candStart, candEnd)) {
			const startsAtIso = new Date(candStart).toISOString();
			const endsAtIso = new Date(candEnd).toISOString();
			const timeDisplay = format(startsAtIso);
			return {
				timeDisplay,
				label: `Ближайшее окно завтра в ${timeDisplay}`,
				startsAt: startsAtIso,
				endsAt: endsAtIso,
			};
		}
	}

	return null;
}

export function checkAppointmentResourceCollision(
	draft: {
		startsAt?: string | null;
		endsAt?: string | null;
		doctorUserId?: string | null;
		chairId?: string | null;
		assistantUserId?: string | null;
		patientId?: string | null;
		isCito?: boolean;
		cito?: boolean;
		reason?: string | null;
		isEmergency?: boolean;
	},
	appointments: readonly Appointment[] | null | undefined,
	options: ResourceCollisionOptions = {},
): ResourceCollisionResult {
	if (!draft.startsAt || !draft.endsAt) {
		return {
			hasCollision: false,
			conflictType: null,
			conflictingAppointment: null,
			message: null,
		};
	}

	const draftStart = Date.parse(draft.startsAt);
	const draftEnd = Date.parse(draft.endsAt);
	if (
		!Number.isFinite(draftStart) ||
		!Number.isFinite(draftEnd) ||
		draftEnd <= draftStart
	) {
		return {
			hasCollision: false,
			conflictType: null,
			conflictingAppointment: null,
			message: null,
		};
	}

	const candidateTz = options.clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz)
			? candidateTz
			: DEFAULT_CLINIC_TIMEZONE;
	const format = options.formatTimeFn ?? ((iso: string) => formatTime(iso, resolvedTz));

	// 1. Check if chair is marked inactive in clinic settings (active: false)
	if (draft.chairId && options.chairs?.length) {
		const chairObj = options.chairs.find((c) => c.id === draft.chairId);
		if (chairObj && chairObj.active === false) {
			const name = chairObj.name ?? "Кресло";
			return {
				hasCollision: true,
				conflictType: "chair",
				conflictingAppointment: null,
				message: `Кресло «${name}» временно заблокировано (деактивировано).`,
			};
		}
	}

	const isDraftCito = Boolean(
		options.isCito ||
			options.allowCitoOverbooking ||
			isCitoAppointment(draft),
	);

	if (appointments && appointments.length > 0) {
		for (const appt of appointments) {
			if (options.excludeAppointmentId && appt.id === options.excludeAppointmentId) {
				continue;
			}
			if (appt.status === "cancelled" || appt.status === "no_show") {
				continue;
			}

			const apptStart = Date.parse(appt.startsAt);
			const apptEnd = Date.parse(appt.endsAt);
			if (!Number.isFinite(apptStart) || !Number.isFinite(apptEnd)) continue;

			// Interval overlap via SSOT engine
			const overlaps = areIntervalsOverlapping(draftStart, draftEnd, apptStart, apptEnd);
			if (!overlaps) continue;

			const timeIntervalStr = `${format(appt.startsAt)}–${format(appt.endsAt)}`;

			if (draft.patientId && appt.patientId === draft.patientId) {
				const patientObj = options.patients?.find((p) => p.id === draft.patientId);
				const name = patientObj?.fullName?.trim() ?? "";
				return {
					hasCollision: true,
					conflictType: "patient",
					conflictingAppointment: appt,
					isCitoOverbooking: false,
					message: `${name ? `У пациента ${name}` : "У выбранного пациента"} уже есть запись на это время (${timeIntervalStr}).`,
					suggestedSlot: findNearestAvailableSlot(draft, appointments, options),
				};
			}

			if (draft.doctorUserId && appt.doctorUserId === draft.doctorUserId) {
				const doctorObj = options.staff?.find((s) => s.id === draft.doctorUserId);
				const name = doctorObj?.fullName?.trim() ?? "";
				if (isDraftCito) {
					return {
						hasCollision: false,
						conflictType: "doctor",
						conflictingAppointment: appt,
						isCitoOverbooking: true,
						message: `Запись по острой боли (наложение слота допустимо): наложение с приёмом${name ? ` врача ${name}` : ""} (${timeIntervalStr})`,
						suggestedSlot: null,
					};
				}
				return {
					hasCollision: true,
					conflictType: "doctor",
					conflictingAppointment: appt,
					isCitoOverbooking: false,
					message: `Врач ${name} уже занят(а) в это время (${timeIntervalStr}).`,
					suggestedSlot: findNearestAvailableSlot(draft, appointments, options),
				};
			}

			if (draft.chairId && appt.chairId === draft.chairId) {
				const chairObj = options.chairs?.find((c) => c.id === draft.chairId);
				const name = chairObj?.name ?? "Кресло";
				if (isDraftCito) {
					return {
						hasCollision: false,
						conflictType: "chair",
						conflictingAppointment: appt,
						isCitoOverbooking: true,
						message: `Запись по острой боли (наложение слота допустимо): наложение на кресле «${name}» (${timeIntervalStr})`,
						suggestedSlot: null,
					};
				}
				return {
					hasCollision: true,
					conflictType: "chair",
					conflictingAppointment: appt,
					isCitoOverbooking: false,
					message: `Кресло «${name}» уже занято в это время (${timeIntervalStr}).`,
					suggestedSlot: findNearestAvailableSlot(draft, appointments, options),
				};
			}

			if (draft.assistantUserId && appt.assistantUserId === draft.assistantUserId) {
				const astObj = options.staff?.find((s) => s.id === draft.assistantUserId);
				const name = astObj?.fullName ?? "Ассистент";
				if (isDraftCito) {
					return {
						hasCollision: false,
						conflictType: "assistant",
						conflictingAppointment: appt,
						isCitoOverbooking: true,
						message: `Запись по острой боли (наложение слота допустимо): ассистент ${name} совмещён (${timeIntervalStr})`,
						suggestedSlot: null,
					};
				}
				return {
					hasCollision: true,
					conflictType: "assistant",
					conflictingAppointment: appt,
					isCitoOverbooking: false,
					message: `Ассистент ${name} уже занят(а) в это время (${timeIntervalStr}).`,
					suggestedSlot: findNearestAvailableSlot(draft, appointments, options),
				};
			}
		}
	}

	return {
		hasCollision: false,
		conflictType: null,
		conflictingAppointment: null,
		message: null,
		suggestedSlot: null,
	};
}
