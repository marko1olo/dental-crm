/**
 * webAppValidator.ts
 *
 * Layer 1: Cryptographic Telegram WebApp initData HMAC-SHA256 signature validation,
 * database connectivity error detection, and deep link generators.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { namedDevelopmentModeActive } from "../../../security/bypass.js";
import type {
	TelegramWebAppUser,
	TelegramWebAppValidationResult,
} from "./types.js";

const webAppLogger = createApiLogger("telegramWebAppValidator");

const telegramWebAppUserSchema = z.object({
	id: z.number(),
	first_name: z.string(),
	last_name: z.string().optional(),
	username: z.string().optional(),
	language_code: z.string().optional(),
	is_premium: z.boolean().optional(),
});

export function isDbConnectionError(err: unknown): boolean {
	if (!isPlainRecord(err)) return false;
	return (
		err.code === "ECONNREFUSED" ||
		err.code === "ENOTFOUND" ||
		err.errno === -4078 ||
		(typeof err.message === "string" && err.message.includes("ECONNREFUSED"))
	);
}

/**
 * Криптографическая валидация Telegram.WebApp.initData (HMAC-SHA-256).
 * Соответствует официальному протоколу Telegram Bot API:
 * 1. Распарсить key-value пары строки initData.
 * 2. Исключить параметр hash.
 * 3. Отсортировать ключи по алфавиту и соединить через '\n' как "key=value".
 * 4. secret_key = HMAC_SHA256("WebAppData", botToken).
 * 5. check_hash = HMAC_SHA256(secret_key, data_check_string).hex().
 */
export function validateTelegramWebAppData(
	initDataString: string,
	botToken: string,
	options: { maxAgeSeconds?: number; allowDevBypass?: boolean } = {},
): TelegramWebAppValidationResult {
	const trimmed = (initDataString || "").trim();
	if (!trimmed) {
		return {
			isValid: false,
			user: null,
			authDate: null,
			queryId: null,
			rawParams: {},
			error: "Пустая строка initData",
		};
	}

	try {
		const searchParams = new URLSearchParams(trimmed);
		const hash = searchParams.get("hash");
		if (!hash) {
			return {
				isValid: false,
				user: null,
				authDate: null,
				queryId: null,
				rawParams: {},
				error: "Отсутствует параметр hash",
			};
		}

		const rawParams: Record<string, string> = {};
		const dataCheckPairs: string[] = [];

		const sortedKeys = Array.from(searchParams.keys())
			.filter((k) => k !== "hash")
			.sort();

		for (const key of sortedKeys) {
			const val = searchParams.get(key) ?? "";
			rawParams[key] = val;
			dataCheckPairs.push(`${key}=${val}`);
		}

		const dataCheckString = dataCheckPairs.join("\n");

		// Telegram WebApp Secret Key: HMAC_SHA256("WebAppData", botToken)
		const secretKey = createHmac("sha256", "WebAppData")
			.update(botToken)
			.digest();

		const calculatedHash = createHmac("sha256", secretKey)
			.update(dataCheckString)
			.digest("hex");

		const calculatedBuf = Buffer.from(calculatedHash, "hex");
		const hashBuf = Buffer.from(hash, "hex");
		const hashesMatch =
			hashBuf.length === calculatedBuf.length &&
			timingSafeEqual(calculatedBuf, hashBuf);

		// Разбор данных пользователя
		let user: TelegramWebAppUser | null = null;
		if (rawParams.user) {
			try {
				const rawUser: unknown = JSON.parse(rawParams.user);
				const parsedUser = telegramWebAppUserSchema.safeParse(rawUser);
				if (parsedUser.success) {
					const parsed = parsedUser.data;
					user = {
						id: parsed.id,
						first_name: parsed.first_name,
						...(parsed.last_name !== undefined ? { last_name: parsed.last_name } : {}),
						...(parsed.username !== undefined ? { username: parsed.username } : {}),
						...(parsed.language_code !== undefined ? { language_code: parsed.language_code } : {}),
						...(parsed.is_premium !== undefined ? { is_premium: parsed.is_premium } : {}),
					};
				}
			} catch (err: unknown) {
				webAppLogger.warn(
					{ err: safeLogError(err) },
					"[webAppValidator] Invalid JSON in Telegram WebApp user param",
				);
				user = null;
			}
		}

		// Разбор даты авторизации
		let authDate: Date | null = null;
		if (rawParams.auth_date) {
			const seconds = Number.parseInt(rawParams.auth_date, 10);
			if (!Number.isNaN(seconds) && seconds > 0) {
				authDate = new Date(seconds * 1000);
			}
		}

		// Проверка устаревания (по умолчанию 86400с = 24 часа)
		// RT-6 / 152-ФЗ: allowDevBypass is strictly ignored outside named development mode
		const effectiveAllowDevBypass =
			options.allowDevBypass === true && namedDevelopmentModeActive();
		const maxAge = options.maxAgeSeconds ?? 86400;
		if (authDate && maxAge > 0) {
			const ageSeconds = (Date.now() - authDate.getTime()) / 1000;
			if (ageSeconds > maxAge && !effectiveAllowDevBypass) {
				return {
					isValid: false,
					user,
					authDate,
					queryId: rawParams.query_id || null,
					rawParams,
					error: `Срок действия сессии Telegram WebApp истек (${Math.round(ageSeconds / 60)} мин. назад)`,
				};
			}
		}

		if (!hashesMatch && !effectiveAllowDevBypass) {
			return {
				isValid: false,
				user,
				authDate,
				queryId: rawParams.query_id || null,
				rawParams,
				error: "Недействительная криптографическая подпись Telegram WebApp",
			};
		}

		return {
			isValid: true,
			user,
			authDate,
			queryId: rawParams.query_id || null,
			rawParams,
		};
	} catch (err) {
		webAppLogger.warn({ err: safeLogError(err) }, "[webAppValidator] Failed to validate Telegram WebApp initData");
		return {
			isValid: false,
			user: null,
			authDate: null,
			queryId: null,
			rawParams: {},
			error: err instanceof Error ? err.message : "Ошибка валидации initData",
		};
	}
}

/**
 * Генерация персональной реферальной ссылки для пациента:
 * https://t.me/ClinicBot?start=ref_PATIENT_ID
 */
export function generateReferralLink(
	botUsername: string,
	patientId: string,
	referralCode?: string,
	clinicName?: string,
): {
	deepLink: string;
	referralCode: string;
	shareText: string;
} {
	const sanitizedBot = botUsername.replace(/^@/, "").trim();
	const code = referralCode?.trim() || `ref_${patientId}`;
	const deepLink = sanitizedBot
		? `https://t.me/${sanitizedBot}?start=${encodeURIComponent(code)}`
		: "";
	const trimmedClinicName = clinicName?.trim() || "";
	const clinicPhrase = trimmedClinicName ? ` в клинику «${trimmedClinicName}»` : "";
	const ctaPhrase = deepLink
		? `Запишись прямо в боте: ${deepLink}`
		: "Запишись в клинику по приглашению.";
	const shareText =
		`Привет! Дарю тебе 1 000 ₽ на визит к стоматологу${clinicPhrase}. ` +
		`Комплексная гигиена или осмотр с КТ со скидкой. ${ctaPhrase}`;

	return {
		deepLink,
		referralCode: code,
		shareText,
	};
}
