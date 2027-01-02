import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { formatDateKeyInTimeZone, shiftCalendarDay } from "@dental/shared";
import { and, asc, eq, gt, gte, inArray, lt, lte, ne, or, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { type TenantDb, withTenantReadCtx } from "../../db/rls.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { requireOrganizationId } from "../../security/identity.js";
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
import { parseReservationInstant } from "../../db/appointmentsQueryModules/scheduleReservationLockHelpers.js";
import { resolveDaySchedule } from "../publicBooking/slotAvailabilityEngine.js";
import { DEFAULT_CLINIC_TIME_ZONE } from "../../services/reports/managerReports/timezone.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("appointmentsNextFreeSlots");

const nextFreeSlotsQuerySchema = z
	.object({
		doctorId: z.string().uuid("Некорректный идентификатор врача (ожидается UUID)"),
		offsetsDays: z.string().trim().optional().default("5,7,14,180"),
		durationMinutes: z.coerce.number().int().min(10).max(480).default(30),
	})
	.strict();

export interface NextFreeSlotCandidate {
	offsetDays: number;
	targetDate: string;
	actualDate: string;
	startsAt: string;
	endsAt: string;
	localTime: string;
	durationMinutes: number;
	chairId: string | null;
	chairName: string | null;
	doctorId: string;
	doctorName: string;
}

function resolveSafeTimeZone(rawTimeZone: string | null | undefined): string {
	const candidate = (rawTimeZone || "").trim() || DEFAULT_CLINIC_TIME_ZONE;
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: candidate });
		return candidate;
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err), timeZone: candidate }, "Invalid clinic timeZone; falling back to default");
		return DEFAULT_CLINIC_TIME_ZONE;
	}
}

function formatCalendarDateInZone(date: Date, timeZone: string): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(date);
}

function zonedWallClockToUtc(
	year: number,
	month: number,
	day: number,
	hour: number,
	minute: number,
	timeZone: string,
): Date {
	const utcGuessMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
	const dtf = new Intl.DateTimeFormat("en-US", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hour12: false,
	});
	const getOffsetMs = (ms: number): number => {
		const parts = dtf.formatToParts(new Date(ms));
		const map: Record<string, number> = {};
		for (const part of parts) {
			if (part.type !== "literal") {
				map[part.type] = Number.parseInt(part.value, 10);
			}
		}
		const h = map.hour === 24 ? 0 : (map.hour ?? 0);
		const wallMs = Date.UTC(
			map.year ?? year,
			(map.month ?? month) - 1,
			map.day ?? day,
			h,
			map.minute ?? minute,
			map.second ?? 0,
		);
		return wallMs - ms;
	};
	const offset1 = getOffsetMs(utcGuessMs);
	const offset2 = getOffsetMs(utcGuessMs - offset1);
	return new Date(utcGuessMs - offset2);
}

function parseHhMmToMinutes(value: string | null | undefined): number | null {
	if (!value || typeof value !== "string") return null;
	const parts = value.split(":").map(Number);
	const h = parts[0];
	const m = parts[1];
	if (
		h === undefined ||
		m === undefined ||
		!Number.isFinite(h) ||
		!Number.isFinite(m) ||
		h < 0 ||
		h > 23 ||
		m < 0 ||
		m > 59
	) {
		return null;
	}
	return h * 60 + m;
}

function parseOffsetsList(raw: string): number[] | null {
	const tokens = raw
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
	if (tokens.length === 0) return [5, 7, 14, 180];
	const result: number[] = [];
	for (const token of tokens.slice(0, 6)) {
		if (!/^\d+$/.test(token)) return null;
		const parsed = Number.parseInt(token, 10);
		if (!Number.isFinite(parsed) || parsed < 0 || parsed > 365) return null;
		if (!result.includes(parsed)) {
			result.push(parsed);
		}
	}
	return result;
}

const DAY_MS = 86_400_000;
const ROSTERS_QUERY_LIMIT = 2000;
const RESERVATIONS_QUERY_LIMIT = 2000;
const APPOINTMENTS_QUERY_LIMIT = 10_000;
const LEASES_QUERY_LIMIT = 5000;

interface ParsedInterval {
	readonly startMs: number;
	readonly endMs: number;
}

interface IntervalIndex {
	readonly starts: number[];
	readonly ends: number[];
	readonly maxEnds: number[];
}

function buildIntervalIndex(rawIntervals: readonly ParsedInterval[]): IntervalIndex {
	if (rawIntervals.length === 0) {
		return { starts: [], ends: [], maxEnds: [] };
	}
	const sorted = [...rawIntervals].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
	const starts: number[] = [];
	const ends: number[] = [];
	const maxEnds: number[] = [];
	let runningMaxEnd = Number.NEGATIVE_INFINITY;
	for (const interval of sorted) {
		starts.push(interval.startMs);
		ends.push(interval.endMs);
		if (interval.endMs > runningMaxEnd) {
			runningMaxEnd = interval.endMs;
		}
		maxEnds.push(runningMaxEnd);
	}
	return { starts, ends, maxEnds };
}

function hasIntervalOverlap(
	index: IntervalIndex | undefined,
	startMs: number,
	endMs: number,
): boolean {
	if (!index || index.starts.length === 0) return false;
	let lo = 0;
	let hi = index.maxEnds.length - 1;
	let firstCandidate = index.maxEnds.length;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		const maxEndAtMid = index.maxEnds[mid];
		if (maxEndAtMid !== undefined && maxEndAtMid > startMs) {
			firstCandidate = mid;
			hi = mid - 1;
		} else {
			lo = mid + 1;
		}
	}
	for (let i = firstCandidate; i < index.starts.length; i++) {
		const s = index.starts[i];
		const e = index.ends[i];
		if (s === undefined || s >= endMs) break;
		if (e !== undefined && e > startMs) return true;
	}
	return false;
}

function appendInterval(
	map: Map<string, ParsedInterval[]>,
	key: string,
	interval: ParsedInterval,
): void {
	const list = map.get(key);
	if (list) {
		list.push(interval);
	} else {
		map.set(key, [interval]);
	}
}

function buildIndexMap(rawMap: Map<string, ParsedInterval[]>): Map<string, IntervalIndex> {
	const result = new Map<string, IntervalIndex>();
	for (const [key, list] of rawMap.entries()) {
		result.set(key, buildIntervalIndex(list));
	}
	return result;
}

function normalizeReservationChairKey(reservationChairName: string): string | null {
	const normalized = reservationChairName.trim().toLowerCase();
	if (
		!normalized ||
		normalized === "*" ||
		normalized === "all" ||
		normalized === "все кресла"
	) {
		return null;
	}
	return normalized;
}

interface MergedOffsetWindow {
	readonly startOffset: number;
	readonly endOffset: number;
	readonly rosterStartDateIso: string;
	readonly rosterEndDateIso: string;
	readonly resStartDateIso: string;
	readonly resEndDateIso: string;
	readonly startUtc: Date;
	readonly endUtc: Date;
}

function buildMergedOffsetWindows(
	todayClinicStr: string,
	baseUtcDayMs: number,
	offsets: readonly number[],
): {
	mergedWindows: MergedOffsetWindow[];
	rosterDateIsos: string[];
	rosterRangeStartIso: string;
	rosterRangeEndIso: string;
} {
	const rawRanges = offsets
		.map((offset) => ({ start: offset - 1, end: offset + 8 }))
		.sort((a, b) => a.start - b.start);
	const mergedNumeric: Array<{ start: number; end: number }> = [];
	for (const range of rawRanges) {
		const prev = mergedNumeric[mergedNumeric.length - 1];
		if (prev && range.start <= prev.end + 1) {
			prev.end = Math.max(prev.end, range.end);
		} else {
			mergedNumeric.push({ start: range.start, end: range.end });
		}
	}

	const rosterDateSet = new Set<string>();
	const mergedWindows: MergedOffsetWindow[] = mergedNumeric.map((w) => {
		for (let d = w.start; d <= w.end; d++) {
			rosterDateSet.add(shiftCalendarDay(todayClinicStr, d));
		}
		return {
			startOffset: w.start,
			endOffset: w.end,
			rosterStartDateIso: shiftCalendarDay(todayClinicStr, w.start),
			rosterEndDateIso: shiftCalendarDay(todayClinicStr, w.end),
			resStartDateIso: shiftCalendarDay(todayClinicStr, w.start - 1),
			resEndDateIso: shiftCalendarDay(todayClinicStr, w.end + 1),
			startUtc: new Date(baseUtcDayMs + w.start * DAY_MS),
			endUtc: new Date(baseUtcDayMs + (w.end + 2) * DAY_MS),
		};
	});

	const rosterDateIsos = Array.from(rosterDateSet).sort();
	const rosterRangeStartIso = rosterDateIsos[0] ?? todayClinicStr;
	const rosterRangeEndIso = rosterDateIsos[rosterDateIsos.length - 1] ?? todayClinicStr;
	return { mergedWindows, rosterDateIsos, rosterRangeStartIso, rosterRangeEndIso };
}

/**
 * GET /api/appointments/next-free-slots
 * Подбор 3–4 реальных ближайших свободных окон врача на горизонте offsetsDays
 * с учётом графика врача, занятых приёмов и технологических резервов scheduleTimeReservations.
 */
export async function handleGetNextFreeSlots(
	request: FastifyRequest,
	reply: FastifyReply,
	resolvedOrgId?: string,
	externalTx?: TenantDb,
) {
	const orgId = resolvedOrgId ?? requireOrganizationId(request, reply);
	if (!orgId) return reply;

	const parsedQuery = nextFreeSlotsQuerySchema.safeParse(request.query ?? {});
	if (!parsedQuery.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message:
				parsedQuery.error.issues[0]?.message ??
				"Некорректные параметры поиска свободных окон врача.",
			issues: parsedQuery.error.issues,
		});
	}

	const { doctorId, offsetsDays: offsetsRaw, durationMinutes } = parsedQuery.data;
	const offsets = parseOffsetsList(offsetsRaw);
	if (!offsets) {
		return reply.code(400).send({
			error: "ValidationError",
			message:
				"Параметр offsetsDays должен содержать целые числа от 0 до 365 через запятую.",
		});
	}

	const runQuery = async (tx: TenantDb) => {
		const [doctor] = await tx
			.select({
				id: users.id,
				fullName: users.fullName,
				workingHours: users.workingHours,
				isActive: users.isActive,
			})
			.from(users)
			.where(and(eq(users.organizationId, orgId), eq(users.id, doctorId)))
			.limit(1);

		if (!doctor) {
			return { kind: "doctor_not_found" as const };
		}

		const [clinic] = await tx
			.select({ timezone: clinics.timezone })
			.from(clinics)
			.where(eq(clinics.organizationId, orgId))
			.orderBy(asc(clinics.createdAt), asc(clinics.id))
			.limit(1);
		const [orgRow] = await tx
			.select({ clinicSchedule: organizations.clinicSchedule })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);
		const clinicTimeZone = resolveSafeTimeZone(clinic?.timezone);

		const activeChairs = await tx
			.select({ id: chairs.id, name: chairs.name })
			.from(chairs)
			.where(and(eq(chairs.organizationId, orgId), eq(chairs.isActive, true)))
			.orderBy(asc(chairs.name));
		const activeChairIds = activeChairs.map((c) => c.id);

		const now = new Date();
		const wallNow = getClinicWallClockParts(now, clinicTimeZone);
		const todayClinicStr = formatCalendarDateInZone(now, clinicTimeZone);
		const todayParts = todayClinicStr.split("-").map(Number);
		const baseUtcDayMs = Date.UTC(
			todayParts[0] ?? wallNow.year,
			(todayParts[1] ?? wallNow.month) - 1,
			todayParts[2] ?? wallNow.day,
		);

		const { mergedWindows, rosterDateIsos, rosterRangeStartIso, rosterRangeEndIso } =
			buildMergedOffsetWindows(todayClinicStr, baseUtcDayMs, offsets);

		const rosters = await tx
			.select({
				dateIso: doctorShiftRosters.dateIso,
				startTime: doctorShiftRosters.startTime,
				endTime: doctorShiftRosters.endTime,
				chairId: doctorShiftRosters.chairId,
			})
			.from(doctorShiftRosters)
			.where(
				and(
					eq(doctorShiftRosters.organizationId, orgId),
					eq(doctorShiftRosters.doctorId, doctorId),
					gte(doctorShiftRosters.dateIso, rosterRangeStartIso),
					lte(doctorShiftRosters.dateIso, rosterRangeEndIso),
					inArray(doctorShiftRosters.dateIso, rosterDateIsos),
				),
			)
			.orderBy(asc(doctorShiftRosters.dateIso), asc(doctorShiftRosters.startTime))
			.limit(ROSTERS_QUERY_LIMIT);
		if (rosters.length === ROSTERS_QUERY_LIMIT) {
			logger.warn({ orgId, doctorId, limit: ROSTERS_QUERY_LIMIT }, "doctorShiftRosters hit safety limit in next-free-slots");
		}

		const rosterByDate = new Map<
			string,
			Array<{ startMin: number; endMin: number; chairId: string | null }>
		>();
		for (const r of rosters) {
			const sMin = parseHhMmToMinutes(r.startTime);
			const eMin = parseHhMmToMinutes(r.endTime);
			if (sMin === null || eMin === null || eMin <= sMin) continue;
			const list = rosterByDate.get(r.dateIso) ?? [];
			list.push({ startMin: sMin, endMin: eMin, chairId: r.chairId ?? null });
			rosterByDate.set(r.dateIso, list);
		}

		const reservationWindowCond = or(
			...mergedWindows.map((w) =>
				and(
					sql`substr(btrim(${scheduleTimeReservations.startTime}), 1, 10) <= ${w.resEndDateIso}`,
					sql`substr(btrim(${scheduleTimeReservations.endTime}), 1, 10) >= ${w.resStartDateIso}`,
				),
			),
		);
		const reservations = await tx
			.select({
				chairName: scheduleTimeReservations.chairName,
				startTime: scheduleTimeReservations.startTime,
				endTime: scheduleTimeReservations.endTime,
			})
			.from(scheduleTimeReservations)
			.where(
				and(
					eq(scheduleTimeReservations.organizationId, orgId),
					eq(scheduleTimeReservations.bookingLocked, true),
					reservationWindowCond,
				),
			)
			.orderBy(asc(scheduleTimeReservations.startTime), asc(scheduleTimeReservations.id))
			.limit(RESERVATIONS_QUERY_LIMIT);
		if (reservations.length === RESERVATIONS_QUERY_LIMIT) {
			logger.warn({ orgId, doctorId, limit: RESERVATIONS_QUERY_LIMIT }, "scheduleTimeReservations hit safety limit in next-free-slots");
		}

		const windowIntervals = mergedWindows.map((w) => ({
			startMs: w.startUtc.getTime(),
			endMs: w.endUtc.getTime(),
		}));
		const globalReservationRaw: ParsedInterval[] = [];
		const chairReservationRaw = new Map<string, ParsedInterval[]>();
		for (const r of reservations) {
			const startMs = parseReservationInstant(r.startTime, clinicTimeZone);
			const endMs = parseReservationInstant(r.endTime, clinicTimeZone);
			if (startMs === null || endMs === null || endMs <= startMs) continue;
			const overlapsAnyWindow = windowIntervals.some(
				(w) => startMs < w.endMs && endMs > w.startMs,
			);
			if (!overlapsAnyWindow) continue;
			const key = normalizeReservationChairKey(r.chairName);
			const interval: ParsedInterval = { startMs, endMs };
			if (key === null) {
				globalReservationRaw.push(interval);
			} else {
				appendInterval(chairReservationRaw, key, interval);
			}
		}
		const globalReservationIndex = buildIntervalIndex(globalReservationRaw);
		const chairReservationIndexByKey = buildIndexMap(chairReservationRaw);

		const apptWindowCond = or(
			...mergedWindows.map((w) =>
				and(lt(appointments.startsAt, w.endUtc), gt(appointments.endsAt, w.startUtc)),
			),
		);
		const apptResourceCond =
			activeChairIds.length > 0
				? or(eq(appointments.doctorUserId, doctorId), inArray(appointments.chairId, activeChairIds))
				: eq(appointments.doctorUserId, doctorId);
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
					eq(appointments.organizationId, orgId),
					ne(appointments.status, "cancelled"),
					ne(appointments.status, "no_show"),
					apptResourceCond,
					apptWindowCond,
				),
			)
			.orderBy(asc(appointments.startsAt), asc(appointments.id))
			.limit(APPOINTMENTS_QUERY_LIMIT);
		if (existingAppts.length === APPOINTMENTS_QUERY_LIMIT) {
			logger.warn({ orgId, doctorId, limit: APPOINTMENTS_QUERY_LIMIT }, "appointments hit safety limit in next-free-slots");
		}

		const leaseWindowCond = or(
			...mergedWindows.map((w) =>
				and(lt(scheduleSlotLeases.startsAt, w.endUtc), gt(scheduleSlotLeases.endsAt, w.startUtc)),
			),
		);
		const leaseResourceCond =
			activeChairIds.length > 0
				? or(
						eq(scheduleSlotLeases.doctorUserId, doctorId),
						inArray(scheduleSlotLeases.chairId, activeChairIds),
					)
				: eq(scheduleSlotLeases.doctorUserId, doctorId);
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
					eq(scheduleSlotLeases.organizationId, orgId),
					gt(scheduleSlotLeases.expiresAt, now),
					leaseResourceCond,
					leaseWindowCond,
				),
			)
			.orderBy(asc(scheduleSlotLeases.startsAt), asc(scheduleSlotLeases.id))
			.limit(LEASES_QUERY_LIMIT);
		if (activeLeases.length === LEASES_QUERY_LIMIT) {
			logger.warn({ orgId, doctorId, limit: LEASES_QUERY_LIMIT }, "scheduleSlotLeases hit safety limit in next-free-slots");
		}

		const doctorBusyRaw: ParsedInterval[] = [];
		const chairBusyRaw = new Map<string, ParsedInterval[]>();
		for (const a of existingAppts) {
			const interval: ParsedInterval = {
				startMs: a.startsAt.getTime(),
				endMs: a.endsAt.getTime(),
			};
			if (interval.endMs <= interval.startMs) continue;
			if (a.doctorUserId === doctorId) {
				doctorBusyRaw.push(interval);
			}
			if (a.chairId) {
				appendInterval(chairBusyRaw, a.chairId, interval);
			}
		}
		for (const l of activeLeases) {
			const interval: ParsedInterval = {
				startMs: l.startsAt.getTime(),
				endMs: l.endsAt.getTime(),
			};
			if (interval.endMs <= interval.startMs) continue;
			if (l.doctorUserId === doctorId) {
				doctorBusyRaw.push(interval);
			}
			if (l.chairId) {
				appendInterval(chairBusyRaw, l.chairId, interval);
			}
		}
		const doctorBusyIndex = buildIntervalIndex(doctorBusyRaw);
		const chairBusyIndexById = buildIndexMap(chairBusyRaw);

		const chairLookupKeys = activeChairs.map((ch) => ({
			chair: ch,
			nameKey: ch.name.trim().toLowerCase(),
			idKey: ch.id.trim().toLowerCase(),
		}));
		const chairLookupById = new Map(chairLookupKeys.map((entry) => [entry.chair.id, entry]));

		const resolveDoctorIntervalsForDate = (
			dateIso: string,
			dayOfWeek: number,
		): Array<{ startMin: number; endMin: number; preferredChairId: string | null }> => {
			const dayRoster = rosterByDate.get(dateIso);
			if (dayRoster && dayRoster.length > 0) {
				return dayRoster.map((item) => ({
					startMin: item.startMin,
					endMin: item.endMin,
					preferredChairId: item.chairId,
				}));
			}

			const jsWeekday = dayOfWeek === 7 ? 0 : dayOfWeek;
			const clinicDay = resolveDaySchedule(orgRow?.clinicSchedule, jsWeekday);
			if (!clinicDay.isWorking) {
				return [];
			}

			if (Array.isArray(doctor.workingHours)) {
				const dayConf = doctor.workingHours.find(
					(d): d is Record<string, unknown> =>
						isPlainRecord(d) && d.weekday === dayOfWeek,
				);
				if (dayConf) {
					if (!dayConf.enabled) return [];
					const sMin =
						parseHhMmToMinutes(
							typeof dayConf.start === "string" ? dayConf.start : undefined,
						) ?? clinicDay.openMinute;
					const eMin =
						parseHhMmToMinutes(
							typeof dayConf.end === "string" ? dayConf.end : undefined,
						) ?? clinicDay.closeMinute;
					return eMin > sMin ? [{ startMin: sMin, endMin: eMin, preferredChairId: null }] : [];
				}
			}

			return clinicDay.closeMinute > clinicDay.openMinute
				? [{ startMin: clinicDay.openMinute, endMin: clinicDay.closeMinute, preferredChairId: null }]
				: [];
		};

		const foundSlots: NextFreeSlotCandidate[] = [];
		const minLeadTimeMs = now.getTime() + 15 * 60_000;
		const stepMinutes = 30;

		for (const offsetDays of offsets) {
			if (foundSlots.length >= 4) break;
			const targetDateStr = shiftCalendarDay(todayClinicStr, offsetDays);

			let matchedSlot: NextFreeSlotCandidate | null = null;

			for (let lookahead = 0; lookahead <= 7 && !matchedSlot; lookahead++) {
				const actualDateStr = shiftCalendarDay(targetDateStr, lookahead);
				const [yearStr, monthStr, dayStr] = actualDateStr.split("-");
				const year = Number(yearStr);
				const month = Number(monthStr);
				const day = Number(dayStr);
				const candidateDay = new Date(Date.UTC(year, month - 1, day));
				const dayOfWeek = candidateDay.getUTCDay() === 0 ? 7 : candidateDay.getUTCDay();

				const intervals = resolveDoctorIntervalsForDate(actualDateStr, dayOfWeek);
				for (const interval of intervals) {
					if (matchedSlot) break;
					for (
						let slotMin = interval.startMin;
						slotMin + durationMinutes <= interval.endMin;
						slotMin += stepMinutes
					) {
						const slotStart = zonedWallClockToUtc(
							year,
							month,
							day,
							Math.floor(slotMin / 60),
							slotMin % 60,
							clinicTimeZone,
						);
						const slotEnd = new Date(slotStart.getTime() + durationMinutes * 60_000);

						const slotStartMs = slotStart.getTime();
						const slotEndMs = slotEnd.getTime();

						if (slotStartMs < minLeadTimeMs) continue;

						// Проверка занятости врача приёмами и активными лизами (O(log n))
						if (hasIntervalOverlap(doctorBusyIndex, slotStartMs, slotEndMs)) continue;

						// Проверка доступного кресла, активных лизов и предпарсированных блокировок scheduleTimeReservations
						let chosenChair: { id: string; name: string } | null = null;

						if (hasIntervalOverlap(globalReservationIndex, slotStartMs, slotEndMs)) {
							continue;
						}

						if (activeChairs.length > 0) {
							const orderedChairs = interval.preferredChairId
								? [
										...activeChairs.filter((c) => c.id === interval.preferredChairId),
										...activeChairs.filter((c) => c.id !== interval.preferredChairId),
									]
								: activeChairs;

							const freeChair = orderedChairs.find((ch) => {
								if (hasIntervalOverlap(chairBusyIndexById.get(ch.id), slotStartMs, slotEndMs)) {
									return false;
								}
								const lookup = chairLookupById.get(ch.id);
								if (
									lookup &&
									(hasIntervalOverlap(chairReservationIndexByKey.get(lookup.nameKey), slotStartMs, slotEndMs) ||
										hasIntervalOverlap(chairReservationIndexByKey.get(lookup.idKey), slotStartMs, slotEndMs))
								) {
									return false;
								}
								return true;
							});

							if (!freeChair) continue;
							chosenChair = freeChair;
						}

						const hh = String(Math.floor(slotMin / 60)).padStart(2, "0");
						const mm = String(slotMin % 60).padStart(2, "0");
						matchedSlot = {
							offsetDays,
							targetDate: targetDateStr,
							actualDate: actualDateStr,
							startsAt: slotStart.toISOString(),
							endsAt: slotEnd.toISOString(),
							localTime: `${hh}:${mm}`,
							durationMinutes,
							chairId: chosenChair?.id ?? null,
							chairName: chosenChair?.name ?? null,
							doctorId: doctor.id,
							doctorName: doctor.fullName,
						};
						break;
					}
				}
			}

			if (matchedSlot) {
				foundSlots.push(matchedSlot);
			}
		}

		return {
			kind: "ok" as const,
			doctorName: doctor.fullName,
			slots: foundSlots,
		};
	};

	const outcome = externalTx
		? await runQuery(externalTx)
		: await withTenantReadCtx(orgId, runQuery);

	if (outcome.kind === "doctor_not_found") {
		return reply.code(404).send({
			error: "DoctorNotFound",
			message: "Врач не найден в текущей клинике.",
		});
	}

	return reply.code(200).send({
		success: true,
		doctorId,
		doctorName: outcome.doctorName,
		durationMinutes,
		data: outcome.slots,
		slots: outcome.slots,
	});
}
