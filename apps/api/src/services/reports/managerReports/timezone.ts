/**
 * Часовой пояс клиники и приведение для PostgreSQL.
 *
 * Канонический источник истины clinicTimeZone и postgresKnowsTimeZone.
 */

import { formatDateKeyInTimeZone, isValidDateParts } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { asc, eq, sql } from "drizzle-orm";
import { db } from "../../../db/client.js";
import { withTenantReadCtx, type TenantDb } from "../../../db/rls.js";
import { clinics } from "../../../db/schema.js";
import { BoundedTtlMap } from "../../../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { PG_TIMEZONE_SQL_LITERALS } from "./pgTimeZoneLiterals.js";

const logger = createApiLogger("managerReportsTimezone");

/**
 * Канонический часовой пояс по умолчанию (SSOT @dental/shared/time/clinicTime — "Europe/Moscow").
 * Валидные сохранённые пояса клиник (включая "Europe/Samara") не перезаписываются.
 * Примечание: SQL-дефолт колонки clinics.timezone остаётся "Europe/Samara" до отдельной DDL-миграции.
 */
export const DEFAULT_CLINIC_TIME_ZONE: string = DEFAULT_CLINIC_TIMEZONE;

/**
 * ПОЯС, КОТОРЫЙ POSTGRESQL ЗНАЕТ. Иначе `AT TIME ZONE` бросает 22023
 * (`time zone "…" not recognized`) и отчёт превращается в 500.
 *
 * Проверять обязательно: `clinics.timezone` — свободный текст (legacy SQL-дефолт
 * `Europe/Samara`, программный SSOT `DEFAULT_CLINIC_TIMEZONE` = `Europe/Moscow`),
 * без ограничения на список (`apps/api/src/db/schema/auth.ts:130`). Единственная проверка при записи —
 * `timeZoneSchema` в общем пакете, и она спрашивает ICU, а не PostgreSQL:
 * `pg_timezone_names` знает 598 имён, набор ICU другой. Значит имя, принятое
 * при записи, здесь может оказаться неизвестным.
 *
 * Ответ кэшируется на процесс: список поясов внутри одной версии сервера не
 * меняется, а отчёты зовут это на каждый запрос.
 */
const TIME_ZONE_NAME_SHAPE = /^[A-Za-z0-9_+/-]+$/;

/**
 * Фрагмент «в поясе клиники» для группировки в PostgreSQL.
 *
 * ПОЧЕМУ ИМЯ ПОЯСА ВСТАВЛЯЕТСЯ ЛИТЕРАЛОМ, А НЕ ПАРАМЕТРОМ. Через параметр
 * (`AT TIME ZONE $1`) выражение в SELECT и в GROUP BY получает РАЗНЫЕ номера
 * ($1 и $6), PostgreSQL считает их разными выражениями и отвергает запрос —
 * «column must appear in the GROUP BY clause». Именно так моя первая редакция
 * этой правки уронила отчёты в 500, и поймал это набор, а не рассуждение.
 *
 * ЛИТЕРАЛ ЗДЕСЬ БЕЗОПАСЕН, и это не «доверимся». Значение приходит только из
 * postgresKnowsTimeZone, то есть уже НАЙДЕНО в собственном каталоге
 * pg_timezone_names этого же сервера. Плюс форма имени сверяется ниже: буквы,
 * цифры, подчёркивание, плюс, минус и косая черта. Что не прошло — не
 * подставляется вовсе, и группировка остаётся в поясе сессии, как раньше.
 */
export function inClinicZone(column: unknown, zone: string | null) {
	if (!zone || !TIME_ZONE_NAME_SHAPE.test(zone)) return sql`${column}`;
	const literal = PG_TIMEZONE_SQL_LITERALS.get(zone);
	if (!literal) return sql`${column}`;
	return sql`(${column} AT TIME ZONE ${literal})`;
}

/**
 * ЧАСОВОЙ ПОЯС КЛИНИКИ, ОДИН НА ПРОЕКТ. `null` — определить не удалось.
 *
 * ЖИВЁТ ЗДЕСЬ, А НЕ В МАРШРУТЕ, потому что нужен уже двум разным маршрутам:
 * отчётам руководителя и выплатам врачам. Вторая копия этой функции стала бы
 * вторым источником истины о поясе клиники — ровно та болезнь, из которой в этом
 * проекте выросли четыре разных расчёта долга.
 *
 * Отказ базы не роняет отчёт: пояс неизвестен (`null`), и вызывающий решает
 * сам (например, подставляет `DEFAULT_CLINIC_TIME_ZONE` либо сохраняет пояс сессии).
 * Тихо выдумывать пояс за клинику внутри чтения БД нельзя — у клиник с
 * сохранённым `Europe/Samara` подстановка сдвинула бы границы месяца на час.
 */
export async function clinicTimeZone(
	organizationId: string,
	executor?: TenantDb,
): Promise<string | null> {
	try {
		const run = async (tx: TenantDb) => {
			const [clinic] = await tx
				.select({ timezone: clinics.timezone })
				.from(clinics)
				.where(eq(clinics.organizationId, organizationId))
				.orderBy(asc(clinics.createdAt), asc(clinics.id))
				.limit(1);
			return clinic?.timezone ?? null;
		};
		return executor ? await run(executor) : await withTenantReadCtx(organizationId, run);
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), organizationId },
			"Не удалось прочитать часовой пояс клиники; отчёт продолжен в поясе сессии",
		);
		return null;
	}
}

const knownTimeZoneCache = new BoundedTtlMap<string, boolean>({ maxEntries: 1000 });

export async function postgresKnowsTimeZone(
	timeZone: string | null | undefined,
	executor?: TenantDb,
): Promise<string | null> {
	if (!timeZone) return null;
	if (!PG_TIMEZONE_SQL_LITERALS.has(timeZone)) return null;
	const cached = knownTimeZoneCache.get(timeZone);
	if (cached !== undefined) return cached ? timeZone : null;
	try {
		const targetDb = executor ?? db;
		const found = await targetDb.execute(
			sql`select 1 as ok from pg_timezone_names where name = ${timeZone} limit 1`,
		);
		const known = found.rows.length > 0;
		knownTimeZoneCache.set(timeZone, known);
		return known ? timeZone : null;
	} catch (err: unknown) {
		// До базы не дошли — считаем пояс неизвестным и работаем как раньше.
		// Ронять отчёт из-за неудачной сверки списка поясов нельзя.
		logger.warn(
			{ err: safeLogError(err), timeZone },
			"Не удалось сверить часовой пояс в pg_timezone_names; отчёт продолжен в поясе сессии",
		);
		return null;
	}
}

export const PURE_EXPENSE_CALENDAR_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
export const ISO_EXPENSE_TIMESTAMP_TZ_RE = /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i;

export function isValidExpenseCalendarDate(raw: string): boolean {
	const match = PURE_EXPENSE_CALENDAR_DATE_RE.exec(raw);
	if (!match) return false;
	return isValidDateParts(Number(match[1]), Number(match[2]), Number(match[3]));
}

/**
 * SSOT JS resolver for `cash_operations.metadata->>'expenseDate'` matching `expenseDateInClinicTzSql`:
 * - Pure valid `YYYY-MM-DD` stays untouched (no TZ shift).
 * - Full ISO timestamp with `Z`/`±HH:MM` and valid calendar date prefix converts to clinic IANA TZ.
 * - Malformed/non-existent dates (e.g. `2026-02-30`, `2026-02-30T20:30:00Z`) fall back to `createdAt` in clinic TZ.
 */
export function resolveExpenseDateInClinicTz(
	rawExpenseDate: unknown,
	createdAt: Date,
	timeZone: string | null | undefined,
): string {
	const candidate = timeZone?.trim();
	const tz =
		candidate && TIME_ZONE_NAME_SHAPE.test(candidate) && isValidIanaTimeZone(candidate)
			? candidate
			: DEFAULT_CLINIC_TIMEZONE;
	if (typeof rawExpenseDate === "string") {
		const trimmed = rawExpenseDate.trim();
		if (isValidExpenseCalendarDate(trimmed)) {
			return trimmed;
		}
		if (
			ISO_EXPENSE_TIMESTAMP_TZ_RE.test(trimmed) &&
			isValidExpenseCalendarDate(trimmed.slice(0, 10))
		) {
			const parsed = new Date(trimmed);
			if (!Number.isNaN(parsed.getTime())) {
				return formatDateKeyInTimeZone(parsed, tz);
			}
		}
	}
	return formatDateKeyInTimeZone(createdAt, tz);
}

/**
 * SSOT SQL expression for resolving `cash_operations.metadata->>'expenseDate'` into a calendar
 * `date` in the clinic IANA timezone:
 * - Pure valid `YYYY-MM-DD` stays untouched (no TZ shift).
 * - Full ISO timestamp with `Z`/`±HH:MM` offset converts via `timestamptz AT TIME ZONE`.
 * - Malformed/non-existent legacy strings (e.g. `2026-02-30`, `2026-13-45`) never crash PG with
 *   22008/22007 — `pg_input_is_valid` guards the cast and falls back to `created_at` in clinic TZ.
 */
export function expenseDateInClinicTzSql(
	metadataCol: unknown,
	createdAtCol: unknown,
	timeZone: string | null | undefined,
) {
	const candidate = timeZone?.trim();
	const tz =
		candidate && TIME_ZONE_NAME_SHAPE.test(candidate) && isValidIanaTimeZone(candidate)
			? candidate
			: DEFAULT_CLINIC_TIMEZONE;
	const trimmed = sql`NULLIF(btrim(${metadataCol}->>'expenseDate'), '')`;
	return sql`CASE
		WHEN ${trimmed} ~ '^\\d{4}-\\d{2}-\\d{2}$' AND pg_input_is_valid(${trimmed}, 'date')
			THEN (${trimmed})::date
		WHEN ${trimmed} ~* '^\\d{4}-\\d{2}-\\d{2}T.*(Z|[+-]\\d{2}:?\\d{2})$' AND pg_input_is_valid(${trimmed}, 'timestamptz')
			THEN ((${trimmed})::timestamptz AT TIME ZONE ${tz})::date
		WHEN ${trimmed} ~ '^\\d{4}-\\d{2}-\\d{2}' AND pg_input_is_valid(left(${trimmed}, 10), 'date')
			THEN left(${trimmed}, 10)::date
		ELSE (${createdAtCol} AT TIME ZONE ${tz})::date
	END`;
}
