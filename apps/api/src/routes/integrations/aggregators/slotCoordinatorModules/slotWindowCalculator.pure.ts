import { shiftCalendarDay, wallClockToUtcInTimeZone } from "@dental/shared";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import {
	isReservationMatchingChair,
	parseReservationInstant,
} from "../../../../db/appointmentsQueryModules/scheduleReservationLockHelpers.js";
import { DENTAL_SPECIALTIES_RU } from "../../prodoctorov/index.js";
import type { AggregatorPublicDoctorSlots, AggregatorPublicSlotItem } from "../aggregatorTypes.js";
import { extractWorkingWindowForDay, toBigIntKopecks } from "./slotCoordinatorHelpers.js";

export interface SlotDoctorRow {
	readonly id: string;
	readonly fullName: string;
	readonly specialties: unknown;
	readonly workingHours: unknown;
}

export interface SlotChairRow {
	readonly id: string;
	readonly name: string;
}

export interface SlotBusyInterval {
	readonly doctorUserId: string | null;
	readonly chairId: string | null;
	readonly startsAt: Date;
	readonly endsAt: Date;
}

export interface SlotReservationRow {
	readonly chairName: string;
	readonly startTime: string;
	readonly endTime: string;
}

export interface SlotServiceCatalogRow {
	readonly title: string;
	readonly category: string | null;
	readonly specialty: string | null;
	readonly priceKopecks: number | bigint | null;
	readonly basePriceKopecks: number | bigint | null;
}

export function computeAvailableSlotsForDoctor(params: {
	readonly clinicId: string;
	readonly doctor: SlotDoctorRow;
	readonly clinicSchedule: unknown;
	readonly tz: string;
	readonly effectiveStartYmd: string;
	readonly effectiveEndYmd: string;
	readonly durationMinutes: number;
	readonly minFutureMs: number;
	readonly activeChairs: readonly SlotChairRow[];
	readonly busyAppts: readonly SlotBusyInterval[];
	readonly activeLeases: readonly SlotBusyInterval[];
	readonly reservations: readonly SlotReservationRow[];
	readonly clinicalServices: readonly SlotServiceCatalogRow[];
	readonly defaultConsultation: SlotServiceCatalogRow | null;
}): AggregatorPublicDoctorSlots {
	const {
		clinicId,
		doctor,
		clinicSchedule,
		tz,
		effectiveStartYmd,
		effectiveEndYmd,
		durationMinutes,
		minFutureMs,
		activeChairs,
		busyAppts,
		activeLeases,
		reservations,
		clinicalServices,
		defaultConsultation,
	} = params;

	const durationMs = durationMinutes * 60_000;
	const rawSpecs = Array.isArray(doctor.specialties)
		? doctor.specialties.filter((s): s is string => typeof s === "string")
		: [];
	const specCode = rawSpecs[0] ?? "universal";
	const specialtyRu = DENTAL_SPECIALTIES_RU[specCode] ?? "Врач-стоматолог";

	const matchedService =
		clinicalServices.find((s) => s.category === "consultation" && s.specialty === specCode) ??
		defaultConsultation;

	const servicePriceKopecks = matchedService
		? toBigIntKopecks(matchedService.priceKopecks, matchedService.basePriceKopecks).toString()
		: "0";
	const serviceTitle = matchedService?.title ?? "Первичная консультация стоматолога";

	const slots: AggregatorPublicSlotItem[] = [];
	let dayKey = effectiveStartYmd;

	for (let dayGuard = 0; dayGuard <= 31 && dayKey <= effectiveEndYmd; dayGuard += 1) {
		const middayUtc = wallClockToUtcInTimeZone(dayKey, 12, 0, tz);
		const weekdayJs = middayUtc
			? new Date(middayUtc.getTime()).getUTCDay()
			: new Date(`${dayKey}T12:00:00Z`).getUTCDay();
		const isoWeekday = weekdayJs === 0 ? 7 : weekdayJs;

		const window = extractWorkingWindowForDay(doctor.workingHours, clinicSchedule, isoWeekday);

		if (window.enabled && window.endMin - window.startMin >= durationMinutes) {
			for (
				let slotMin = window.startMin;
				slotMin + durationMinutes <= window.endMin;
				slotMin += durationMinutes
			) {
				const hour = Math.floor(slotMin / 60);
				const minute = slotMin % 60;
				const slotStart = wallClockToUtcInTimeZone(dayKey, hour, minute, tz);
				if (!slotStart) continue;
				const slotEnd = new Date(slotStart.getTime() + durationMs);

				if (slotStart.getTime() <= minFutureMs) continue;

				const docBusy =
					busyAppts.some(
						(a) =>
							a.doctorUserId === doctor.id &&
							a.startsAt < slotEnd &&
							a.endsAt > slotStart,
					) ||
					activeLeases.some(
						(l) =>
							l.doctorUserId === doctor.id &&
							l.startsAt < slotEnd &&
							l.endsAt > slotStart,
					);
				if (docBusy) continue;

				let chairFree = true;
				if (activeChairs.length > 0) {
					chairFree = activeChairs.some((ch) => {
						const chairApptBusy = busyAppts.some(
							(a) =>
								a.chairId === ch.id && a.startsAt < slotEnd && a.endsAt > slotStart,
						);
						if (chairApptBusy) return false;

						const chairLeaseBusy = activeLeases.some(
							(l) =>
								l.chairId === ch.id && l.startsAt < slotEnd && l.endsAt > slotStart,
						);
						if (chairLeaseBusy) return false;

						const chairReserved = reservations.some((r) => {
							if (!isReservationMatchingChair(r.chairName, ch.name)) return false;
							const rStart = parseReservationInstant(r.startTime, tz);
							const rEnd = parseReservationInstant(r.endTime, tz);
							return rStart !== null && rEnd !== null
								? rStart < slotEnd.getTime() && rEnd > slotStart.getTime()
								: false;
						});
						return !chairReserved;
					});
				} else {
					const generalReserved = reservations.some((r) => {
						if (!isReservationMatchingChair(r.chairName, null)) return false;
						const rStart = parseReservationInstant(r.startTime, tz);
						const rEnd = parseReservationInstant(r.endTime, tz);
						return rStart !== null && rEnd !== null
							? rStart < slotEnd.getTime() && rEnd > slotStart.getTime()
							: false;
					});
					chairFree = !generalReserved;
				}

				if (!chairFree) continue;

				slots.push({
					startsAt: slotStart.toISOString(),
					endsAt: slotEnd.toISOString(),
					startsAtClinicLocal: formatInClinicTz(slotStart, tz, "ISO_LOCAL"),
					endsAtClinicLocal: formatInClinicTz(slotEnd, tz, "ISO_LOCAL"),
					durationMinutes,
					clinicTimeZone: tz,
				});
			}
		}

		dayKey = shiftCalendarDay(dayKey, 1);
	}

	return {
		clinicId,
		doctorId: doctor.id,
		doctorName: doctor.fullName,
		specialty: specialtyRu,
		servicePriceKopecks,
		serviceTitle,
		clinicTimeZone: tz,
		availableSlotsCount: slots.length,
		slots,
	};
}
