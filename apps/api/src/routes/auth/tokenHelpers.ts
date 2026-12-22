import { sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import { unguardedBypassAllowed } from "../../security/bypass.js";
import { type TenantDb } from "../../db/rls.js";
import { withCrossTenantInfra } from "../../security/publicTokenResolver.js";
import { authTokenSecret } from "../../security/authSecret.js";
import type { AuthPayloadSchema, PreTenantRead } from "./types.js";

/**
 * Секрет подписи токенов. Раньше здесь стоял публичный фолбэк
 * "dente_jwt_secret_demo": зная его, кто угодно мог выпустить себе токен с
 * произвольным organizationId и получить доступ к данным любой клиники.
 */
export const TOKEN_SECRET = () => authTokenSecret();

/**
 * Демо-вход (clinic@example.com / doctor@clinic.com) — это бэкдор в исходниках:
 * пара логинов, зашитых в этот файл, пускает в систему БЕЗ обращения к базе и
 * БЕЗ проверки пароля. `/api/auth/login` выдаёт по ним подписанные clinicToken и
 * staffToken с ролью doctor на организацию 00000000-0000-0000-0000-000000000001
 * — тот самый идентификатор, который ставит сидер (`scripts/seedAuth.ts`,
 * `scripts/migrateStateToDb.ts`), то есть на настоящую клинику заказчика.
 */
export function demoLoginAllowed(): boolean {
	return unguardedBypassAllowed("DENTE_ALLOW_DEMO_LOGIN");
}

/**
 * Ключ первичной настройки для смены чужих учётных данных.
 * Раньше имел публичный дефолт "dente_admin_setup_key" — любой мог сбросить
 * пароль любой клиники и PIN любого сотрудника. Теперь без переменной окружения
 * эти маршруты просто недоступны (fail closed).
 */
export function configuredAdminSetupKey(): string | null {
	return process.env.ADMIN_SETUP_KEY?.trim() || null;
}

/** Постоянная задержка, чтобы неуспешный вход не выдавал существование учётки по таймингу. */
export async function authFailureDelay(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 200));
}

export function isObjectRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Raw body -> plain object for AUTH-first (adminKey) without throw on null/number. */
export function authBodyRecord(value: unknown): Record<string, unknown> {
	if (isObjectRecord(value)) {
		return value;
	}
	return {};
}

export function authAdminKeyFromRecord(
	record: Record<string, unknown>,
): string | null {
	const raw = record.adminKey;
	if (typeof raw === "string") return raw;
	if (typeof raw === "number") return String(raw);
	return null;
}

/** Как parseSettingsPayload: null = тело не прошло схему. */
export function parseAuthPayload<T>(
	schema: AuthPayloadSchema<T>,
	value: unknown,
): T | null {
	const parsed = schema.safeParse(value);
	if (!parsed.success) return null;
	return parsed.data;
}

/**
 * Сообщения SaaS-отказов идут в прежнем порядке ручных if-ов.
 * Zod может вернуть несколько issues сразу — берём первую по старой цепочке.
 */
export function authSchemaMessage(
	error: z.ZodError,
	fallback: string,
	priority: Array<{ match: RegExp | string; message: string }>,
): string {
	const texts = error.issues.map((issue) => issue.message);
	for (const rule of priority) {
		const match = rule.match;
		const hit =
			typeof match === "string"
				? texts.some((text) => text.includes(match))
				: texts.some((text) => match.test(text));
		if (hit) return rule.message;
	}
	// Обязательные поля (min) без custom-текста → fallback «заполните / введите».
	return fallback;
}

/**
 * Выполняет одно чтение «до арендатора» под обходом и заодно проверяет, что
 * обход в этой транзакции действительно действовал.
 *
 * Лишний запрос делается ТОЛЬКО когда строка не найдена, то есть на неуспешном
 * пути, где и без того стоит `authFailureDelay` в 200 мс. Успешный вход платит
 * ровно один round-trip, как и раньше.
 */
export interface PreTenantReadMany<T> {
	rows: T[];
	bypassActive: boolean;
}

export async function readRowsUnderBypass<T>(
	read: (tx: TenantDb) => Promise<T[]>,
): Promise<PreTenantReadMany<T>> {
	return withCrossTenantInfra(async (tx) => {
		const rows = await read(tx);
		if (rows.length > 0) {
			return { rows, bypassActive: true };
		}
		const probe = await tx.execute<{ flag: string | null }>(
			sql`SELECT current_setting('app.superuser_bypass', true) AS flag`,
		);
		const flag = probe.rows[0]?.flag ?? null;
		return { rows: [], bypassActive: flag === "on" };
	});
}

export async function readUnderBypass<T>(
	read: (tx: TenantDb) => Promise<T[]>,
): Promise<PreTenantRead<T>> {
	const result = await readRowsUnderBypass(read);
	return { row: result.rows[0], bypassActive: result.bypassActive };
}

/**
 * Ответ на «строку скрыла политика, а не её отсутствие».
 *
 * ДИАГНОСТИЧЕСКАЯ ЧЕСТНОСТЬ. Отвечать 401 «Неверный логин или пароль» на отказ
 * политики нельзя: это не ошибка пользователя, и оператор клиники будет
 * перебирать пароли вместо того, чтобы позвать администратора. Но и наружу
 * подробности отдавать нельзя — устройство защиты чужому знать незачем.
 * Поэтому разделение то же, что у `publicApiErrorMessage` (server.ts): всё
 * техническое уходит в журнал сервера, клиенту — обобщённый текст.
 */
export function replyPreTenantPolicyFailure(
	request: FastifyRequest,
	reply: FastifyReply,
	operation: string,
): FastifyReply {
	request.log.error(
		{ operation, setting: "app.superuser_bypass", url: request.url },
		"[AUTH_RLS_BYPASS_INACTIVE] Запрос «до арендатора» выполнен без действующего обхода RLS: " +
			"пустой результат объясняется политикой защиты строк, а не отсутствием записи. " +
			"Ответ пользователю обобщён намеренно.",
	);
	return reply.code(500).send({
		error: "AuthUnavailable",
		message:
			"Сервер не смог проверить доступ. Повторите запрос или сообщите администратору клиники.",
	});
}
