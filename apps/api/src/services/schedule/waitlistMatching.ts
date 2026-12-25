/**
 * Кому предложить освободившееся окно.
 *
 * ЗАЧЕМ ЭТО КЛИНИКЕ. Пациент отменил приём на 10:00 — час работы кресла и врача
 * пропадает. При этом в листе ожидания сидят люди, которые сами просили
 * позвонить, когда что-то освободится. Сегодня эти две вещи в системе не связаны
 * никак: лист ожидания заполняется (POST /api/waitlist), но ни расписание, ни
 * отмена приёма о нём не знают — проверено поиском, слово waitlist встречается
 * только в собственном маршруте. То есть очередь есть, а пользы от неё нет.
 *
 * ПОЧЕМУ ПОДБОР, А НЕ АВТОМАТИЧЕСКАЯ ЗАПИСЬ. Записать человека в чужое окно без
 * его согласия нельзя: он просил позвонить, а не «поставить куда угодно». Здесь
 * считается СПИСОК КАНДИДАТОВ с объяснением, почему каждый подходит, а звонит и
 * записывает администратор. Это же защищает от накладок, когда двум людям
 * достаётся одно окно.
 *
 * ПОРЯДОК ВАЖЕН И ОБЪЯСНЁН. Сначала тот, кто ждёт того же врача и в подходящее
 * время: ему окно действительно подходит. Потом — по приоритету (боль, острая
 * ситуация), потом по давности ожидания. «Первый в списке» без объяснения
 * заставляет администратора перепроверять всё вручную, и он перестаёт
 * пользоваться подбором.
 */

import { resolveValidIanaTimeZone } from "@dental/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import {
	appointments,
	appointmentWaitlists,
	patients,
} from "../../db/schema.js";
import { parseTimeToMinutes } from "@dental/shared";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { utcToLocalWallTime } from "../../routes/publicBooking/index.js";

/** Насколько кандидат подходит под окно и почему. */
export type WaitlistMatch = {
	readonly entryId: string;
	readonly patientId: string;
	readonly patientName: string;
	readonly phone: string | null;
	readonly priorityLevel: string;
	/** Сколько дней человек ждёт. */
	readonly waitingDays: number;
	/** Тот же врач, что был в отменённом приёме. */
	readonly sameDoctor: boolean;
	/** Время окна попадает в желаемые интервалы. */
	readonly timeFits: boolean;
	/** Человеческое объяснение для администратора. */
	readonly reason: string;
	/** У пациента уже есть другая запись на будущее. */
	readonly alreadyBooked: boolean;
};

export type FreedSlot = {
	readonly organizationId: string;
	readonly startsAt: Date;
	readonly endsAt: Date;
	readonly doctorUserId: string | null;
	readonly doctorName: string | null;
	readonly timezone?: string;
};

export type WaitlistMatchReport = {
	readonly slot: { from: string; to: string; doctorName: string | null };
	readonly matches: WaitlistMatch[];
	readonly examinedEntries: number;
	readonly note: string;
};

/**
 * Дни недели в написаниях, которые могут прийти. Источник правды о формате —
 * только zod-схема POST /api/waitlist (`{day: string, slot: string}`), а какие
 * именно строки туда кладут, не задано: единственный писатель —
 * WaitlistDrawer.tsx — отправляет пустой массив. Поэтому распознаются
 * распространённые написания, а незнакомое считается «день не важен».
 *
 * 0 — воскресенье, как в Date.getDay().
 */
const WEEKDAY_NAMES: Readonly<Record<string, number>> = {
	вс: 0,
	воскресенье: 0,
	sunday: 0,
	sun: 0,
	пн: 1,
	понедельник: 1,
	monday: 1,
	mon: 1,
	вт: 2,
	вторник: 2,
	tuesday: 2,
	tue: 2,
	ср: 3,
	среда: 3,
	wednesday: 3,
	wed: 3,
	чт: 4,
	четверг: 4,
	thursday: 4,
	thu: 4,
	пт: 5,
	пятница: 5,
	friday: 5,
	fri: 5,
	сб: 6,
	суббота: 6,
	saturday: 6,
	sat: 6,
};

/**
 * День недели из строки. Понимает название, номер и дату в виде YYYY-MM-DD.
 * null — «не разобрали», то есть ограничения по дню нет.
 */
export function parsePreferredWeekday(raw: unknown): number | null {
	if (typeof raw === "number") {
		return Number.isInteger(raw) && raw >= 0 && raw <= 6 ? raw : null;
	}
	if (typeof raw !== "string") return null;
	const value = raw.trim().toLowerCase();
	if (!value) return null;

	const byName = WEEKDAY_NAMES[value];
	if (byName !== undefined) return byName;

	if (/^[0-6]$/.test(value)) return Number(value);

	// Конкретная дата: «2026-07-29». Из неё день недели выводится однозначно в UTC.
	const asDate = /^\d{4}-\d{2}-\d{2}$/.test(value)
		? new Date(`${value}T12:00:00Z`)
		: null;
	if (asDate && !Number.isNaN(asDate.getTime())) return asDate.getUTCDay();

	return null;
}

/**
 * Разбор желаемых интервалов. Поле хранится как jsonb, и его форма задана только
 * zod-схемой POST /api/waitlist: массив `{day, slot}`. Что именно лежит в slot,
 * схема не уточняет, а единственный писатель отправляет пустой массив, поэтому
 * фактических данных для сверки нет.
 *
 * Здесь принимаются те формы, которые реально могут прийти, и ничего не
 * выдумывается: незнакомое значение означает «время не ограничено». Это честнее
 * обратного — придуманное ограничение спрятало бы подходящего человека, и
 * клиника потеряла бы запись, не узнав об этом.
 *
 * Понимаются: `{day, slot}` (slot как «10:00-13:00» или «10:00»), строка
 * «10:00-13:00», объект `{from, to}`.
 */
export function parsePreferredRanges(
	raw: unknown,
): { fromMinute: number; toMinute: number }[] {
	const toMinutes = (value: string): number | null => parseTimeToMinutes(value);

	const fromPair = (
		text: string,
	): { fromMinute: number; toMinute: number } | null => {
		const parts = text.split(/[-–—]/);
		if (parts.length !== 2) return null;
		const start = toMinutes(parts[0] ?? "");
		const end = toMinutes(parts[1] ?? "");
		if (start === null || end === null || end <= start) return null;
		return { fromMinute: start, toMinute: end };
	};

	const collected: { fromMinute: number; toMinute: number }[] = [];
	const items = Array.isArray(raw)
		? raw
		: raw === null || raw === undefined
			? []
			: [raw];

	for (const item of items) {
		if (typeof item === "string") {
			const pair = fromPair(item);
			if (pair) collected.push(pair);
			continue;
		}
		if (isPlainRecord(item)) {
			const record = item;

			// Форма из zod-схемы POST /api/waitlist: {day, slot}.
			if (typeof record.slot === "string") {
				const slotLower = record.slot.trim().toLowerCase();
				if (slotLower === "morning") {
					collected.push({ fromMinute: 8 * 60, toMinute: 13 * 60 });
					continue;
				}
				if (slotLower === "day") {
					collected.push({ fromMinute: 13 * 60, toMinute: 17 * 60 });
					continue;
				}
				if (slotLower === "evening") {
					collected.push({ fromMinute: 17 * 60, toMinute: 21 * 60 });
					continue;
				}
				const asPair = fromPair(record.slot);
				if (asPair) {
					collected.push(asPair);
					continue;
				}
				/*
				 * Одно время вместо интервала («10:00»). Считаем его началом
				 * получаса: администратор, назвавший «10:00», имел в виду это время,
				 * а не «в любой момент дня». Полчаса — самый короткий приём в
				 * прайсе, поэтому окно, начинающееся в этот же полчас, ему подходит.
				 */
				const single = toMinutes(record.slot);
				if (single !== null) {
					collected.push({ fromMinute: single, toMinute: single + 30 });
					continue;
				}
			}

			const startRaw = record.from ?? record.start;
			const endRaw = record.to ?? record.end;
			const start =
				typeof startRaw === "string" ? toMinutes(startRaw) : null;
			const end =
				typeof endRaw === "string" ? toMinutes(endRaw) : null;
			if (start !== null && end !== null && end > start)
				collected.push({ fromMinute: start, toMinute: end });
		}
	}
	return collected;
}

/** Попадает ли окно в желаемое время. Нет ограничений — подходит любое. */
export function slotFitsRanges(
	slotStartMinute: number,
	ranges: { fromMinute: number; toMinute: number }[],
): boolean {
	if (ranges.length === 0) return true;
	return ranges.some(
		(range) =>
			slotStartMinute >= range.fromMinute && slotStartMinute < range.toMinute,
	);
}

const PRIORITY_ORDER: Readonly<Record<string, number>> = {
	high: 0,
	medium: 1,
	low: 2,
};

export type ActiveWaitlistRow = {
	readonly entryId: string;
	readonly patientId: string;
	readonly storedName: string | null;
	readonly storedPhone: string | null;
	readonly preferredDoctorId: string | null;
	readonly priorityLevel: string;
	readonly preferredTimeRanges: unknown;
	readonly createdAt: Date;
	readonly patientName: string | null;
	readonly patientPhone: string | null;
	readonly futureAppointments: number;
};

export async function loadActiveWaitlistRows(
	tx: TenantDb,
	organizationId: string,
): Promise<ActiveWaitlistRow[]> {
	return tx
		.select({
			entryId: appointmentWaitlists.id,
			patientId: appointmentWaitlists.patientId,
			storedName: appointmentWaitlists.patientName,
			storedPhone: appointmentWaitlists.patientPhone,
			preferredDoctorId: appointmentWaitlists.preferredDoctorId,
			priorityLevel: appointmentWaitlists.priorityLevel,
			preferredTimeRanges: appointmentWaitlists.preferredTimeRanges,
			createdAt: appointmentWaitlists.createdAt,
			patientName: patients.fullName,
			patientPhone: patients.phone,
			futureAppointments: sql<number>`(
				SELECT count(*) FROM ${appointments} a
				WHERE a.patient_id = ${appointmentWaitlists}."patient_id"
				  AND a.organization_id = ${appointmentWaitlists}."organization_id"
				  AND a.starts_at > now()
				  AND a.status IN ('planned', 'confirmed')
			)`.as("future_appointments"),
		})
		.from(appointmentWaitlists)
		.leftJoin(patients, eq(patients.id, appointmentWaitlists.patientId))
		.where(
			and(
				eq(appointmentWaitlists.organizationId, organizationId),
				inArray(appointmentWaitlists.status, ["waiting", "active"]),
			),
		)
		.limit(500);
}

export async function findWaitlistMatches(
	slot: FreedSlot,
	limit = 20,
): Promise<WaitlistMatchReport> {
	const rows = await withTenantReadCtx(slot.organizationId, (tx) =>
		loadActiveWaitlistRows(tx, slot.organizationId),
	);
	return matchWaitlistRowsToSlot(rows, slot, limit);
}

export function matchWaitlistRowsToSlot(
	rows: readonly ActiveWaitlistRow[],
	slot: FreedSlot,
	limit = 20,
): WaitlistMatchReport {

	const now = new Date();
	const effectiveTimeZone = resolveValidIanaTimeZone(slot.timezone);
	const localSlot = utcToLocalWallTime(slot.startsAt, effectiveTimeZone);
	const slotStartMinute = localSlot.hours * 60 + localSlot.minutes;

	/** День недели окна. 0 — воскресенье, как в Date.getDay(). */
	const slotWeekday = localSlot.weekday;

	const matches: WaitlistMatch[] = rows.map((row) => {
		const sameDoctor = Boolean(
			slot.doctorUserId && row.preferredDoctorId === slot.doctorUserId,
		);
		const ranges = parsePreferredRanges(row.preferredTimeRanges);
		/*
		 * ДЕНЬ НЕДЕЛИ УЧИТЫВАЕТСЯ, а не игнорируется. В первой редакции подбор
		 * смотрел только на время суток, потому что я не сверился с фактическим
		 * наполнением колонки: форма WaitlistDrawer кладёт в JSON день недели
		 * («пн», «вт»… или английские имена), и пациент, просивший только субботу,
		 * получал окна во вторник. День недели считается по часовому поясу клиники.
		 */
		const rangesArray = Array.isArray(row.preferredTimeRanges)
			? row.preferredTimeRanges
			: [];
		let dayFits = rangesArray.length === 0;
		if (!dayFits) {
			let found = false;
			let hasValidDay = false;
			for (let i = 0; i < rangesArray.length; i++) {
				const item = rangesArray[i];
				if (isPlainRecord(item)) {
					const day = parsePreferredWeekday(item.day);
					if (day !== null) {
						hasValidDay = true;
						if (day === slotWeekday) {
							found = true;
							break;
						}
					}
				}
			}
			dayFits = !hasValidDay || found;
		}
		const timeFits = dayFits && slotFitsRanges(slotStartMinute, ranges);
		const waitingDays = Math.max(
			0,
			Math.floor(
				(now.getTime() - new Date(row.createdAt).getTime()) /
					(24 * 60 * 60 * 1000),
			),
		);
		const alreadyBooked = Number(row.futureAppointments) > 0;

		const parts: string[] = [];
		if (sameDoctor) parts.push("ждёт этого же врача");
		else if (row.preferredDoctorId) parts.push("просил другого врача");
		if (!dayFits) parts.push("просил другой день недели");
		else if (ranges.length === 0) parts.push("время не ограничивал");
		else if (timeFits) parts.push("это время ему подходит");
		else parts.push("просил другое время");
		if (row.priorityLevel === "high") parts.push("отмечен как срочный");
		parts.push(
			waitingDays === 0 ? "записан в лист сегодня" : `ждёт ${waitingDays} дн.`,
		);
		if (alreadyBooked)
			parts.push(
				"уже записан на другое время — предложите, только если ему нужно раньше",
			);

		return {
			entryId: row.entryId,
			patientId: row.patientId,
			patientName: row.patientName ?? row.storedName ?? "",
			phone: row.patientPhone ?? row.storedPhone ?? null,
			priorityLevel: row.priorityLevel,
			waitingDays,
			sameDoctor,
			timeFits,
			alreadyBooked,
			reason: `${parts.join(", ")}.`,
		};
	});

	/*
	 * Порядок: сначала кому окно действительно подходит (тот же врач и время),
	 * потом по срочности, потом по давности ожидания. Уже записанные опускаются
	 * в конец — их предлагают в последнюю очередь.
	 */
	matches.sort((left, right) => {
		const fit = (match: WaitlistMatch) =>
			(match.sameDoctor ? 0 : 1) + (match.timeFits ? 0 : 1);
		if (left.alreadyBooked !== right.alreadyBooked)
			return left.alreadyBooked ? 1 : -1;
		const byFit = fit(left) - fit(right);
		if (byFit !== 0) return byFit;
		const byPriority =
			(PRIORITY_ORDER[left.priorityLevel] ?? 1) -
			(PRIORITY_ORDER[right.priorityLevel] ?? 1);
		if (byPriority !== 0) return byPriority;
		return right.waitingDays - left.waitingDays;
	});

	const formatWallTime = (date: Date) => {
		const local = utcToLocalWallTime(date, effectiveTimeZone);
		const hh = String(local.hours).padStart(2, "0");
		const mm = String(local.minutes).padStart(2, "0");
		return `${hh}:${mm}`;
	};

	return {
		slot: {
			from: formatWallTime(slot.startsAt),
			to: formatWallTime(slot.endsAt),
			doctorName: slot.doctorName,
		},
		matches: matches.slice(0, limit),
		examinedEntries: rows.length,
		note:
			"Порядок: сначала те, кому окно действительно подходит, затем срочные, затем по давности ожидания. " +
			"Система никого не записывает сама: человек просил позвонить, а не поставить его куда угодно, " +
			"и звонок защищает от накладки, когда одно окно достаётся двоим.",
	};
}
