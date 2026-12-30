/**
 * authSecret.ts — единственный источник секрета подписи токенов.
 *
 * ПОЧЕМУ ЭТОТ ФАЙЛ СУЩЕСТВУЕТ
 * Раньше секрет подписи вычислялся в трёх местах (routes/auth.ts, routes/dashboard.ts,
 * accessGuard.requireAuthTokenSecret) и в каждом был публичный литерал-фолбэк
 * ("dente_jwt_secret_demo", "dente-fallback-secret-2026"). Любой, кто видел исходники,
 * мог подписать токен с чужим organizationId и получить полный доступ к данным
 * другой клиники. Теперь секрет один и никогда не является публичной константой.
 *
 * ПОВЕДЕНИЕ
 *  - production: AUTH_TOKEN_SECRET обязателен и должен быть длиной >= 32 символов.
 *    Если его нет — процесс падает на старте (fail closed), а не работает "как-нибудь".
 *  - development/test: если AUTH_TOKEN_SECRET не задан, секрет генерируется случайно
 *    один раз и кэшируется в .data/dev-auth-secret, чтобы сессии переживали
 *    перезапуск dev-сервера. Файл в .gitignore (.data/ игнорируется целиком).
 */

import { createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createApiLogger } from "../observability/logger.js";
import { namedDevelopmentModeActive } from "./bypass.js";

const logger = createApiLogger("authSecret");

const MIN_PRODUCTION_SECRET_LENGTH = 32;

/** Публичные значения, которые исторически попали в репозиторий. Запрещены везде. */
export const BANNED_SECRETS = new Set([
	"dente_jwt_secret_demo",
	"dente-fallback-secret-2026",
	"dente_admin_setup_key",
	"my_super_secret_key_change_me_in_production",
	"changeme",
	"secret",
]);

let cachedSecret: string | null = null;
const MAX_RESET_HOOKS = 16;
const resetHooks: Array<() => void> = [];

export function registerAuthSecretResetHook(hook: () => void): void {
	if (!resetHooks.includes(hook) && resetHooks.length < MAX_RESET_HOOKS) {
		resetHooks.push(hook);
	}
}

function isProduction(): boolean {
	return !namedDevelopmentModeActive();
}

function devSecretFilePath(): string {
	const stateDir =
		process.env.DENTAL_STATE_DIR?.trim() ||
		path.resolve(process.cwd(), ".data");
	return path.join(stateDir, "dev-auth-secret");
}

function loadOrCreateDevSecret(): string {
	const filePath = devSecretFilePath();
	try {
		if (existsSync(filePath)) {
			const existing = readFileSync(filePath, "utf8").trim();
			if (existing.length >= MIN_PRODUCTION_SECRET_LENGTH) return existing;
		}
		const generated = randomBytes(48).toString("base64url");
		mkdirSync(path.dirname(filePath), { recursive: true });
		writeFileSync(filePath, generated, { encoding: "utf8", mode: 0o600 });
		logger.warn(
			{ filePath },
			"AUTH_TOKEN_SECRET не задан. Сгенерирован локальный dev-секрет. Для production обязательно задайте AUTH_TOKEN_SECRET в окружении.",
		);
		return generated;
	} catch {
		// Диск недоступен (только чтение / контейнер). Эфемерный секрет: сессии не
		// переживут перезапуск, но публичной константы всё равно не будет.
		const ephemeral = randomBytes(48).toString("base64url");
		logger.warn(
			"AUTH_TOKEN_SECRET не задан и dev-секрет не сохраняется на диск. Используется эфемерный секрет: все сессии сбросятся при перезапуске.",
		);
		return ephemeral;
	}
}

/**
 * Rejects banned public repo literals in every environment and enforces minimum
 * production length when `strictMinLength` is true.
 */
export function assertNonBannedSecret(
	secret: string,
	envName: string,
	strictMinLength: boolean,
): string {
	if (BANNED_SECRETS.has(secret)) {
		throw new Error(
			`${envName} равен публичному демо-значению из репозитория. Задайте уникальный секрет.`,
		);
	}
	if (strictMinLength && secret.length < MIN_PRODUCTION_SECRET_LENGTH) {
		throw new Error(
			`${envName} слишком короткий для production (нужно >= ${MIN_PRODUCTION_SECRET_LENGTH} символов).`,
		);
	}
	return secret;
}

/**
 * Derives a domain-separated subkey from an explicit `AUTH_TOKEN_SECRET` env var
 * without reading or creating `.data/dev-auth-secret` and without exposing the
 * raw session-signing key to sibling subsystems.
 */
export function deriveAuthTokenEnvDomainSecret(
	domain: string,
	options?: { readonly strictMinLength?: boolean | undefined },
): string | null {
	const configured = process.env.AUTH_TOKEN_SECRET?.trim();
	if (!configured) return null;
	const validated = assertNonBannedSecret(
		configured,
		"AUTH_TOKEN_SECRET",
		Boolean(options?.strictMinLength),
	);
	return createHmac("sha256", validated).update(domain, "utf8").digest("hex");
}

/**
 * Секрет подписи всех токенов (кабинет клиники, сотрудник, портал пациента).
 * Бросает исключение в production, если секрет не настроен или слабый.
 */
export function authTokenSecret(): string {
	if (cachedSecret) return cachedSecret;

	const configured = process.env.AUTH_TOKEN_SECRET?.trim();

	if (configured) {
		cachedSecret = assertNonBannedSecret(
			configured,
			"AUTH_TOKEN_SECRET",
			isProduction(),
		);
		return cachedSecret;
	}

	if (isProduction()) {
		throw new Error(
			"AUTH_TOKEN_SECRET обязателен в production. Сервер остановлен, чтобы не подписывать токены известным секретом.",
		);
	}

	cachedSecret = loadOrCreateDevSecret();
	return cachedSecret;
}

/**
 * Секрет администратора клиники (заголовок x-dente-admin-secret).
 * Возвращает null, если не настроен — вызывающий код решает, падать или пускать.
 */
export function clinicalAdminSecret(): string | null {
	const value = process.env.DENTE_CLINICAL_ADMIN_SECRET?.trim();
	if (!value) return null;
	if (BANNED_SECRETS.has(value)) {
		throw new Error(
			"DENTE_CLINICAL_ADMIN_SECRET равен публичному демо-значению. Задайте уникальный секрет.",
		);
	}
	return value;
}

/** Только для тестов: сбросить кэш после подмены переменных окружения. */
export function resetAuthSecretCacheForTests(): void {
	cachedSecret = null;
	for (const hook of resetHooks) {
		hook();
	}
}
