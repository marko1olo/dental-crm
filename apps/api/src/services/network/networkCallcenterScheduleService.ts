import {
	type NetworkAvailableSlot,
	type NetworkAvailableSlotsQuery,
	shiftCalendarDay,
} from "@dental/shared";
import { formatDateIsoInTimeZone } from "@dental/shared/time/clinicTime";
import { and, asc, eq, gt, inArray, lt, ne } from "drizzle-orm";
import {
	buildReservationDateWindowCondition,
	isReservationMatchingChair,
	parseReservationInstant,
	SCHEDULE_RESERVATIONS_QUERY_LIMIT,
} from "../../db/appointmentsQueryModules/scheduleReservationLockHelpers.js";
import type { TenantDb } from "../../db/rls.js";
import { createApiLogger } from "../../observability/logger.js";
import {
	appointments,
	chairs,
	clinics,
	doctorShiftRosters,
	organizations,
	scheduleSlotLeases,
	scheduleTimeReservations,
	users,
} from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import {
	BOOKABLE_CLINICAL_ROLES,
	isBookableClinician,
} from "../../routes/publicBooking/slotAvailabilityEngine.js";
import { isNotSandboxAppointmentSql } from "../finance/trainingSandboxIsolation.js";
import { DEFAULT_CLINIC_TIME_ZONE } from "../reports/managerReports/timezone.js";
import {
	formatCalendarDateInZone,
	formatHhMmInZone,
	NetworkDomainError,
	parseCalendarDateParts,
	parseUuidCsv,
	resolveBoundaryInZone,
	resolveSafeTimeZone,
	zonedWallClockToUtc,
} from "./networkHelpers.js";

const logger = createApiLogger("networkCallcenterScheduleService");

function parseHhMmToMinutes(raw: string | null | undefined): number | null {
	if (!raw) return null;
	const m = /^(\d{1,2}):(\d{2})/.exec(raw.trim());
	if (!m) return null;
	const hh = Number.parseInt(m[1] ?? "", 10);
	const mm = Number.parseInt(m[2] ?? "", 10);
	if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
		return null;
	}
	return hh * 60 + mm;
}

function normalizeSpecialtyTokens(rawSpecialties: unknown): string[] {
	if (Array.isArray(rawSpecialties)) {
		return rawSpecialties
			.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
			.map((s) => s.trim().toLowerCase());
	}
	if (typeof rawSpecialties === "string" && rawSpecialties.trim().length > 0) {
		return rawSpecialties
			.split(",")
			.map((s) => s.trim().toLowerCase())
			.filter((s) => s.length > 0);
	}
	return [];
}

function resolveDoctorPrimarySpecialty(rawSpecialties: unknown): string {
	const tokens = normalizeSpecialtyTokens(rawSpecialties);
	return tokens[0] ?? "universal";
}

function doctorMatchesSpecialty(
	requestedSpecialty: string | undefined,
	doctorSpecialties: unknown,
	rosterSpecialty: string | null,
	chairSpecializations: string | null,
): boolean {
	if (!requestedSpecialty) return true;
	const target = requestedSpecialty.trim().toLowerCase();
	if (target === "universal") return true;
	const docTokens = normalizeSpecialtyTokens(doctorSpecialties);
	const chairTokens = normalizeSpecialtyTokens(chairSpecializations);
	const rosterToken = rosterSpecialty ? rosterSpecialty.trim().toLowerCase() : null;
	return (
		docTokens.includes(target) ||
		docTokens.includes("universal") ||
		rosterToken === target ||
		chairTokens.includes(target)
	);
}

export async function findNetworkAvailableSlotsInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		principalUserId: string | null;
		query: NetworkAvailableSlotsQuery;
	},
): Promise<{
	slots: NetworkAvailableSlot[];
	checkedClinicIds: string[];
}> {
	const requestedClinicIds = parseUuidCsv(params.query.clinicIds);

	// Проверяем branch-scoping оператора колл-центра (users.allowedClinicIds)
	let callerAllowedClinicIds: Set<string> | null = null;
	if (params.principalUserId) {
		const [callerRow] = await tx
			.select({ allowedClinicIds: users.allowedClinicIds })
			.from(users)
			.where(
				and(
					eq(users.organizationId, params.organizationId),
					eq(users.id, params.principalUserId),
				),
			)
			.limit(1);
		if (
			callerRow &&
			Array.isArray(callerRow.allowedClinicIds) &&
			callerRow.allowedClinicIds.length > 0
		) {
			callerAllowedClinicIds = new Set(
				callerRow.allowedClinicIds.map((id) => id.toLowerCase()),
			);
		}
	}

	const allClinics = await tx
		.select({
			id: clinics.id,
			name: clinics.name,
			timezone: clinics.timezone,
		})
		.from(clinics)
		.where(eq(clinics.organizationId, params.organizationId))
		.orderBy(asc(clinics.name), asc(clinics.id));

	let targetClinics =
		requestedClinicIds.length > 0
			? allClinics.filter((c) => requestedClinicIds.includes(c.id.toLowerCase()))
			: allClinics;

	if (requestedClinicIds.length > 0 && targetClinics.length !== requestedClinicIds.length) {
		const foundSet = new Set(targetClinics.map((c) => c.id.toLowerCase()));
		const missing = requestedClinicIds.find((id) => !foundSet.has(id));
		throw new NetworkDomainError(
			404,
			"ClinicNotFound",
			`Филиал ${missing ?? ""} не найден.`,
		);
	}

	if (callerAllowedClinicIds) {
		targetClinics = targetClinics.filter((c) =>
			callerAllowedClinicIds.has(c.id.toLowerCase()),
		);
	}

	if (targetClinics.length === 0) {
		return { slots: [], checkedClinicIds: [] };
	}

	const primaryTz = resolveSafeTimeZone(
		targetClinics[0]?.timezone,
		DEFAULT_CLINIC_TIME_ZONE,
	);
	const now = new Date();
	const defaultFromDate = formatCalendarDateInZone(now, primaryTz);
	const defaultToDate = shiftCalendarDay(defaultFromDate, 6);

	const fromResolved = resolveBoundaryInZone(
		params.query.from ?? defaultFromDate,
		"from",
		primaryTz,
	);
	const toResolved = resolveBoundaryInZone(
		params.query.to ?? defaultToDate,
		"to",
		primaryTz,
	);
	if (fromResolved.date.getTime() > toResolved.date.getTime()) {
		throw new NetworkDomainError(
			400,
			"InvalidPeriodRange",
			"Начало окна поиска не может быть позже окончания.",
		);
	}

	const maxWindowMs = 14 * 86_400_000;
	const effectiveEnd =
		toResolved.date.getTime() - fromResolved.date.getTime() > maxWindowMs
			? new Date(fromResolved.date.getTime() + maxWindowMs)
			: toResolved.date;

	const activeChairs = await tx
		.select({
			id: chairs.id,
			clinicId: chairs.clinicId,
			name: chairs.name,
			specializations: chairs.specializations,
		})
		.from(chairs)
		.where(
			and(
				eq(chairs.organizationId, params.organizationId),
				eq(chairs.isActive, true),
			),
		)
		.orderBy(asc(chairs.name), asc(chairs.id));

	const [orgRow] = await tx
		.select({ clinicMode: organizations.clinicMode })
		.from(organizations)
		.where(eq(organizations.id, params.organizationId))
		.limit(1);

	const doctors = await tx
		.select({
			id: users.id,
			fullName: users.fullName,
			role: users.role,
			specialties: users.specialties,
			allowedClinicIds: users.allowedClinicIds,
			workingHours: users.workingHours,
			isMedicalWorker: users.isMedicalWorker,
		})
		.from(users)
		.where(
			and(
				eq(users.organizationId, params.organizationId),
				eq(users.isActive, true),
				inArray(users.role, [...BOOKABLE_CLINICAL_ROLES]),
			),
		)
		.orderBy(asc(users.fullName), asc(users.id));

	const activeDoctors = doctors.filter(
		(u) =>
			u.isMedicalWorker !== false &&
			isBookableClinician(u.role, orgRow?.clinicMode, u.specialties),
	);

	const rosters = await tx
		.select({
			clinicId: doctorShiftRosters.clinicId,
			doctorId: doctorShiftRosters.doctorId,
			chairId: doctorShiftRosters.chairId,
			dateIso: doctorShiftRosters.dateIso,
			startTime: doctorShiftRosters.startTime,
			endTime: doctorShiftRosters.endTime,
			specialty: doctorShiftRosters.specialty,
		})
		.from(doctorShiftRosters)
		.where(eq(doctorShiftRosters.organizationId, params.organizationId));

	const existingAppts = await tx
		.select({
			doctorUserId: appointments.doctorUserId,
			chairId: appointments.chairId,
			startsAt: appointments.startsAt,
			endsAt: appointments.endsAt,
		})
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, params.organizationId),
				isNotSandboxAppointmentSql(),
				ne(appointments.status, "cancelled"),
				ne(appointments.status, "no_show"),
				lt(appointments.startsAt, effectiveEnd),
				gt(appointments.endsAt, fromResolved.date),
			),
		);

	const activeLeases = await tx
		.select({
			doctorUserId: scheduleSlotLeases.doctorUserId,
			chairId: scheduleSlotLeases.chairId,
			startsAt: scheduleSlotLeases.startsAt,
			endsAt: scheduleSlotLeases.endsAt,
		})
		.from(scheduleSlotLeases)
		.where(
			and(
				eq(scheduleSlotLeases.organizationId, params.organizationId),
				gt(scheduleSlotLeases.expiresAt, now),
				lt(scheduleSlotLeases.startsAt, effectiveEnd),
				gt(scheduleSlotLeases.endsAt, fromResolved.date),
			),
		);

	const resWindowStartYmd = formatDateIsoInTimeZone(fromResolved.date, "UTC");
	const resWindowEndYmd = formatDateIsoInTimeZone(effectiveEnd, "UTC");
	const reservations = await tx
		.select({
			chairName: scheduleTimeReservations.chairName,
			startTime: scheduleTimeReservations.startTime,
			endTime: scheduleTimeReservations.endTime,
		})
		.from(scheduleTimeReservations)
		.where(
			and(
				eq(scheduleTimeReservations.organizationId, params.organizationId),
				eq(scheduleTimeReservations.bookingLocked, true),
				buildReservationDateWindowCondition(resWindowStartYmd, resWindowEndYmd, 2),
			),
		)
		.orderBy(
			asc(scheduleTimeReservations.startTime),
			asc(scheduleTimeReservations.id),
		)
		.limit(SCHEDULE_RESERVATIONS_QUERY_LIMIT);
	if (reservations.length === SCHEDULE_RESERVATIONS_QUERY_LIMIT) {
		logger.warn(
			{
				organizationId: params.organizationId,
				limit: SCHEDULE_RESERVATIONS_QUERY_LIMIT,
				windowStartYmd: resWindowStartYmd,
				windowEndYmd: resWindowEndYmd,
			},
			"scheduleTimeReservations hit safety limit in findNetworkAvailableSlotsInTx",
		);
	}

	const rosterByDoctorDate = new Map<
		string,
		Array<{
			clinicId: string | null;
			chairId: string | null;
			startMin: number;
			endMin: number;
			specialty: string | null;
		}>
	>();
	for (const r of rosters) {
		const sMin = parseHhMmToMinutes(r.startTime);
		const eMin = parseHhMmToMinutes(r.endTime);
		if (sMin === null || eMin === null || eMin <= sMin) continue;
		const key = `${r.doctorId}::${r.dateIso}`;
		const list = rosterByDoctorDate.get(key) ?? [];
		list.push({
			clinicId: r.clinicId ?? null,
			chairId: r.chairId ?? null,
			startMin: sMin,
			endMin: eMin,
			specialty: r.specialty ?? null,
		});
		rosterByDoctorDate.set(key, list);
	}

	const durationMs = params.query.durationMinutes * 60_000;
	const stepMinutes = 30;
	const minLeadMs = now.getTime();
	const candidates: NetworkAvailableSlot[] = [];

	const hasBusyOverlap = (
		doctorId: string,
		chairId: string | null,
		chairName: string | null,
		slotStart: Date,
		slotEnd: Date,
		clinicReservations: ReadonlyArray<{
			readonly chairName: string | null;
			readonly startMs: number;
			readonly endMs: number;
		}>,
	): boolean => {
		const sMs = slotStart.getTime();
		const eMs = slotEnd.getTime();

		for (const a of existingAppts) {
			const sameDoctor = a.doctorUserId === doctorId;
			const sameChair = chairId !== null && a.chairId === chairId;
			if (!sameDoctor && !sameChair) continue;
			if (a.startsAt.getTime() < eMs && a.endsAt.getTime() > sMs) {
				return true;
			}
		}

		for (const l of activeLeases) {
			const sameDoctor = l.doctorUserId === doctorId;
			const sameChair = chairId !== null && l.chairId === chairId;
			if (!sameDoctor && !sameChair) continue;
			if (l.startsAt.getTime() < eMs && l.endsAt.getTime() > sMs) {
				return true;
			}
		}

		for (const resv of clinicReservations) {
			if (!isReservationMatchingChair(resv.chairName, chairName)) continue;
			if (resv.startMs < eMs && resv.endMs > sMs) {
				return true;
			}
		}
		return false;
	};

	for (const clinic of targetClinics) {
		const clinicTz = resolveSafeTimeZone(clinic.timezone, primaryTz);
		const clinicReservations = reservations.flatMap((resv) => {
			const startMs = parseReservationInstant(resv.startTime, clinicTz);
			const endMs = parseReservationInstant(resv.endTime, clinicTz);
			if (startMs === null || endMs === null || endMs <= startMs) return [];
			return [{ chairName: resv.chairName, startMs, endMs }];
		});
		const clinicChairs = activeChairs.filter((ch) => ch.clinicId === clinic.id);
		const startCal = formatCalendarDateInZone(fromResolved.date, clinicTz);
		const endCal = formatCalendarDateInZone(effectiveEnd, clinicTz);

		for (const doctor of activeDoctors) {
			const docAllowed =
				Array.isArray(doctor.allowedClinicIds) &&
				doctor.allowedClinicIds.length > 0
					? new Set(doctor.allowedClinicIds.map((id) => id.toLowerCase()))
					: null;

			let cursorCal = startCal;
			for (let dayGuard = 0; dayGuard < 15 && cursorCal <= endCal; dayGuard++) {
				const dateParts = parseCalendarDateParts(cursorCal);
				if (!dateParts) break;
				const candidateDay = new Date(
					Date.UTC(dateParts.year, dateParts.month - 1, dateParts.day),
				);
				const dayOfWeek =
					candidateDay.getUTCDay() === 0 ? 7 : candidateDay.getUTCDay();

				const explicitRosters = (
					rosterByDoctorDate.get(`${doctor.id}::${cursorCal}`) ?? []
				).filter((r) => {
					if (r.clinicId) return r.clinicId === clinic.id;
					if (r.chairId) {
						return clinicChairs.some((ch) => ch.id === r.chairId);
					}
					return docAllowed ? docAllowed.has(clinic.id.toLowerCase()) : false;
				});

				const windows: Array<{
					startMin: number;
					endMin: number;
					chairId: string | null;
					rosterSpecialty: string | null;
				}> = [];

				if (explicitRosters.length > 0) {
					for (const r of explicitRosters) {
						windows.push({
							startMin: r.startMin,
							endMin: r.endMin,
							chairId: r.chairId,
							rosterSpecialty: r.specialty,
						});
					}
				} else if (
					(!docAllowed || docAllowed.has(clinic.id.toLowerCase())) &&
					Array.isArray(doctor.workingHours)
				) {
					const dayConf = doctor.workingHours.find(
						(d): d is Record<string, unknown> =>
							isPlainRecord(d) && d.weekday === dayOfWeek,
					);
					if (dayConf && dayConf.enabled) {
						const sMin = parseHhMmToMinutes(
							typeof dayConf.start === "string" ? dayConf.start : undefined,
						);
						const eMin = parseHhMmToMinutes(
							typeof dayConf.end === "string" ? dayConf.end : undefined,
						);
						if (sMin !== null && eMin !== null && eMin > sMin) {
							windows.push({
								startMin: sMin,
								endMin: eMin,
								chairId: null,
								rosterSpecialty: null,
							});
						}
					}
				}

				for (const win of windows) {
					const matchedChair =
						(win.chairId
							? clinicChairs.find((c) => c.id === win.chairId)
							: undefined) ?? clinicChairs[0];

					if (
						!doctorMatchesSpecialty(
							params.query.specialty,
							doctor.specialties,
							win.rosterSpecialty,
							matchedChair?.specializations ?? null,
						)
					) {
						continue;
					}

					const resolvedSpecialty =
						win.rosterSpecialty ??
						resolveDoctorPrimarySpecialty(doctor.specialties);

					for (
						let slotMin = win.startMin;
						slotMin + params.query.durationMinutes <= win.endMin;
						slotMin += stepMinutes
					) {
						const slotStart = zonedWallClockToUtc(
							dateParts.year,
							dateParts.month,
							dateParts.day,
							Math.floor(slotMin / 60),
							slotMin % 60,
							clinicTz,
						);
						const slotEnd = new Date(slotStart.getTime() + durationMs);
						if (
							slotStart.getTime() < Math.max(fromResolved.date.getTime(), minLeadMs) ||
							slotEnd.getTime() > effectiveEnd.getTime()
						) {
							continue;
						}

						if (
							hasBusyOverlap(
								doctor.id,
								matchedChair?.id ?? null,
								matchedChair?.name ?? null,
								slotStart,
								slotEnd,
								clinicReservations,
							)
						) {
							continue;
						}

						candidates.push({
							clinicId: clinic.id,
							clinicName: clinic.name,
							clinicTimezone: clinicTz,
							chairId: matchedChair?.id ?? null,
							chairName: matchedChair?.name ?? null,
							doctorId: doctor.id,
							doctorName: doctor.fullName,
							specialty: resolvedSpecialty,
							startsAt: slotStart.toISOString(),
							endsAt: slotEnd.toISOString(),
							localDate: cursorCal,
							localTime: formatHhMmInZone(slotStart, clinicTz),
							durationMinutes: params.query.durationMinutes,
						});
					}
				}

				cursorCal = shiftCalendarDay(cursorCal, 1);
			}
		}
	}

	candidates.sort((a, b) => {
		const timeCmp = a.startsAt.localeCompare(b.startsAt);
		if (timeCmp !== 0) return timeCmp;
		const clinicCmp = a.clinicId.localeCompare(b.clinicId);
		if (clinicCmp !== 0) return clinicCmp;
		return a.doctorId.localeCompare(b.doctorId);
	});

	return {
		slots: candidates.slice(0, params.query.limit),
		checkedClinicIds: targetClinics.map((c) => c.id),
	};
}
