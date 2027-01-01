import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { normalizePhoneToE164 } from "@dental/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { definePublicRoute } from "../../core/routeFactories.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import {
	denteTelegramBotConfigs,
	organizations,
	patients,
} from "../../db/schema.js";
import { safeLogError, createApiLogger } from "../../observability/logger.js";

const portalTelegramAuthLog = createApiLogger("portalTelegramAuthRoutes");
import { authTokenSecret } from "../../security/authSecret.js";
import {
	resolvePerOrgEnvBotToken,
	resolveSingleOrgTelegramEnvBotToken,
} from "../telegram/telegramBotConfigResolver.js";
import { TelegramTokenVault } from "../../services/telegram/TelegramTokenVault.js";
import { bookingVerificationEngine } from "../publicBooking/smsVerificationAndSpamGate.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { normalizePatientAdministrativeProfile } from "../../utils/patientAdministrativeProfile.js";
import { findUniquePatientByPhone } from "./portalAuthStore.js";
import { PORTAL_TOKEN_KIND, PORTAL_TOKEN_TTL_SECONDS } from "./types.js";

export interface TelegramInitDataUser {
	id: number;
	first_name: string;
	last_name?: string | undefined;
	username?: string | undefined;
	language_code?: string | undefined;
}

const telegramInitDataUserSchema = z
	.object({
		id: z.number(),
		first_name: z.string(),
		last_name: z.string().optional(),
		username: z.string().optional(),
		language_code: z.string().optional(),
	})
	.passthrough();

/**
 * Validates Telegram WebApp initData HMAC-SHA256 signature
 */
export function validateTelegramWebAppData(
	initData: string,
	botToken: string,
): { isValid: boolean; user?: TelegramInitDataUser | undefined; authDate?: number | undefined } {
	if (!initData || !botToken) return { isValid: false };

	try {
		const params = new URLSearchParams(initData);
		const hash = params.get("hash");
		if (!hash) return { isValid: false };

		params.delete("hash");
		const dataCheckString = Array.from(params.entries())
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([key, val]) => `${key}=${val}`)
			.join("\n");

		const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
		const calculatedHash = createHmac("sha256", secretKey)
			.update(dataCheckString)
			.digest("hex");

		if (
			calculatedHash.length !== hash.length ||
			!timingSafeEqual(Buffer.from(calculatedHash), Buffer.from(hash))
		) {
			return { isValid: false };
		}

		const userJson = params.get("user");
		let user: TelegramInitDataUser | undefined;
		if (userJson) {
			const rawUser: unknown = JSON.parse(userJson);
			const parsedUser = telegramInitDataUserSchema.safeParse(rawUser);
			if (!parsedUser.success) {
				return { isValid: false };
			}
			user = parsedUser.data;
		}
		const authDate = params.get("auth_date")
			? Number.parseInt(params.get("auth_date") || "0", 10)
			: undefined;

		// 15-минутный лимит давности auth_date для защиты от replay-атак
		const nowSec = Math.floor(Date.now() / 1000);
		if (
			authDate === undefined ||
			Number.isNaN(authDate) ||
			nowSec - authDate > 900 ||
			authDate > nowSec + 300
		) {
			return { isValid: false };
		}

		return {
			isValid: true,
			...(user ? { user } : {}),
			authDate,
		};
	} catch (err: unknown) {
		portalTelegramAuthLog.warn(
			{ err: safeLogError(err) },
			"Failed to validate Telegram WebApp initData",
		);
		return { isValid: false };
	}
}

const telegramAuthBodySchema = z
	.object({
		initData: z.string().min(1, "initData is required"),
		organizationId: z.string().uuid("organizationId must be a valid UUID"),
		phone: z.string().max(30).optional(),
		verificationCode: z.string().max(10).optional(),
	})
	.strict();

/**
 * Rate limit попыток проверки OTP при привязке Telegram к медкарте
 * (досье S05-D3): 6-значный код без лимита подбирается перебором через
 * публичный эндпоинт. Канон — BoundedTtlMap (мандат 8bg).
 */
const OTP_VERIFY_WINDOW_MS = 10 * 60 * 1000;
const OTP_VERIFY_MAX_ATTEMPTS = 5;
const telegramOtpVerifyAttempts = new BoundedTtlMap<
	string,
	{ count: number; resetAt: number }
>({
	maxEntries: 10_000,
	ttlMs: OTP_VERIFY_WINDOW_MS,
	touchOnGet: false,
});

const TELEGRAM_INIT_DATA_REPLAY_TTL_MS = 15 * 60 * 1000;
const usedTelegramInitDataHashes = new BoundedTtlMap<string, true>({
	maxEntries: 10_000,
	ttlMs: TELEGRAM_INIT_DATA_REPLAY_TTL_MS,
	touchOnGet: false,
});

function computeTelegramInitDataReplayKey(orgId: string, initData: string): string {
	const digest = createHash("sha256").update(initData, "utf8").digest("hex");
	return `${orgId}:${digest}`;
}

function telegramOtpVerifyPhoneThrottleKey(orgId: string, phone: string): string {
	const normalized = normalizePhoneToE164(phone) ?? phone.replace(/\D/g, "");
	return `phone:${orgId}:${normalized}`;
}

function telegramOtpVerifyIpThrottleKey(orgId: string, ip: string): string {
	return `ip:${orgId}:${ip || "unknown"}`;
}

function consumeTelegramOtpVerifyAttempt(key: string): { allowed: boolean; remaining: number } {
	const now = Date.now();
	const entry = telegramOtpVerifyAttempts.get(key);
	if (!entry || now > entry.resetAt) {
		telegramOtpVerifyAttempts.set(key, { count: 1, resetAt: now + OTP_VERIFY_WINDOW_MS });
		return { allowed: true, remaining: OTP_VERIFY_MAX_ATTEMPTS - 1 };
	}
	if (entry.count >= OTP_VERIFY_MAX_ATTEMPTS) {
		return { allowed: false, remaining: 0 };
	}
	entry.count += 1;
	telegramOtpVerifyAttempts.set(key, entry);
	return { allowed: true, remaining: OTP_VERIFY_MAX_ATTEMPTS - entry.count };
}

export async function registerPortalTelegramAuthRoutes(server: FastifyInstance): Promise<void> {
	// Telegram Mini-App Direct Auth (/api/portal/auth/telegram-webapp)
	definePublicRoute(server, {
		method: "POST",
		path: "/auth/telegram-webapp",
		rateLimit: {
			max: 15,
			timeWindow: "1 minute",
			hook: "preHandler",
			keyGenerator: (req: FastifyRequest) => {
				const ip = req.ip ?? "unknown";
				const rawBody = req.body;
				const rawOrg =
					rawBody !== null &&
					typeof rawBody === "object" &&
					"organizationId" in rawBody &&
					typeof rawBody.organizationId === "string"
						? rawBody.organizationId.trim()
						: "no-org";
				return `portal-tg-webapp|${ip}|${rawOrg}`;
			},
		},
		handler: async ({ request, reply }) => {
			const parsed = telegramAuthBodySchema.safeParse(request.body);
			if (!parsed.success) {
				reply.status(400);
				return {
					error: "ValidationError",
					message: "Некорректные параметры запроса авторизации Telegram WebApp.",
					details: parsed.error.issues,
				};
			}

			const initData = parsed.data.initData.trim();
			const orgId = parsed.data.organizationId.trim();
			const phone = parsed.data.phone?.trim();
			const verificationCode = parsed.data.verificationCode?.trim();

			let dbBotToken: string | null = null;
			const [botConfig] = await withTenantReadCtx(orgId, async (tx) =>
				tx
					.select({ tokenSecretRef: denteTelegramBotConfigs.tokenSecretRef })
					.from(denteTelegramBotConfigs)
					.where(
						and(
							eq(denteTelegramBotConfigs.organizationId, orgId),
							eq(denteTelegramBotConfigs.isActive, true),
						),
					)
					.orderBy(desc(denteTelegramBotConfigs.updatedAt))
					.limit(1),
			);
			const hasConfiguredTokenRef = Boolean(botConfig?.tokenSecretRef?.trim());
			dbBotToken = hasConfiguredTokenRef
				? TelegramTokenVault.resolveOperationalToken(
						botConfig?.tokenSecretRef,
						orgId,
					)
				: null;

			let botToken: string | undefined = dbBotToken ?? undefined;
			if (!botToken && !hasConfiguredTokenRef) {
				botToken =
					resolvePerOrgEnvBotToken(orgId) ??
					(await resolveSingleOrgTelegramEnvBotToken(orgId)) ??
					undefined;
			}
			if (!botToken) {
				reply.status(503);
				return {
					error: "ConfigurationError",
					message: "Telegram-бот для этой клиники не настроен.",
				};
			}
			const validation = validateTelegramWebAppData(initData, botToken);

			if (!validation.isValid) {
				reply.status(401);
				return {
					error: "Unauthorized",
					message: "Недействительная или истёкшая подпись Telegram WebApp.",
				};
			}

			const replayKey = computeTelegramInitDataReplayKey(orgId, initData);
			if (usedTelegramInitDataHashes.has(replayKey)) {
				reply.status(401);
				return {
					error: "ReplayDetected",
					message: "Данные авторизации Telegram WebApp уже использованы. Откройте кабинет заново.",
				};
			}

			const org = await withTenantReadCtx(orgId, async (tx) => {
				const [row] = await tx
					.select({ id: organizations.id })
					.from(organizations)
					.where(eq(organizations.id, orgId))
					.limit(1);
				return row;
			});

			if (!org) {
				reply.status(404);
				return {
					error: "OrganizationNotFound",
					message: "Организация с указанным идентификатором не найдена.",
				};
			}

			const callerTelegramId = validation.user?.id ? String(validation.user.id) : null;

			// Short READ TX to inspect binding status BEFORE any OTP verification pool transaction
			const preBindingCheck = await withTenantReadCtx(orgId, async (tx) => {
				if (!phone) {
					return { kind: "no_phone" as const };
				}
				const uniquePatient = await findUniquePatientByPhone(phone, orgId, tx);
				if (!uniquePatient) {
					return { kind: "not_found" as const };
				}
				const [p] = await tx
					.select({
						id: patients.id,
						administrativeProfile: patients.administrativeProfile,
					})
					.from(patients)
					.where(and(eq(patients.organizationId, orgId), eq(patients.id, uniquePatient.id)))
					.limit(1);
				if (!p) {
					return { kind: "not_found" as const };
				}
				const rawBoundTelegramId =
					p.administrativeProfile && typeof p.administrativeProfile === "object"
						? Reflect.get(p.administrativeProfile, "telegramUserId")
						: null;
				return {
					kind: "found" as const,
					patientId: p.id,
					boundTelegramId: rawBoundTelegramId ? String(rawBoundTelegramId) : null,
				};
			});

			let shouldBindTelegram = false;
			if (preBindingCheck.kind === "found") {
				if (preBindingCheck.boundTelegramId && preBindingCheck.boundTelegramId !== callerTelegramId) {
					reply.status(403);
					return {
						error: "AccountMismatch",
						message: "Указанный номер телефона привязан к другому Telegram-аккаунту.",
					};
				}
				if (!preBindingCheck.boundTelegramId) {
					if (!verificationCode) {
						reply.status(403);
						return {
							error: "VerificationRequired",
							message: "Для первой привязки Telegram-аккаунта к медкарте требуется проверочный SMS-код.",
						};
					}
					const phoneAttempt = consumeTelegramOtpVerifyAttempt(
						telegramOtpVerifyPhoneThrottleKey(orgId, phone ?? ""),
					);
					const ipAttempt = consumeTelegramOtpVerifyAttempt(
						telegramOtpVerifyIpThrottleKey(orgId, request.ip ?? "unknown"),
					);
					const attempt = !phoneAttempt.allowed ? phoneAttempt : ipAttempt;
					if (!attempt.allowed) {
						request.log.warn(
							{ orgId, patientId: preBindingCheck.patientId },
							"[portalTelegramAuth] Telegram binding OTP verify rate limit exceeded",
						);
						reply.status(429);
						return {
							error: "TooManyAttempts",
							message: "Превышено число попыток ввода кода. Повторите попытку позже.",
						};
					}

					// Runs OUTSIDE withTenantWriteCtx — eliminates nested pg.Pool connection checkout
					const otpCheck = await bookingVerificationEngine.verifyPhoneOtpAsync(
						phone ?? "",
						verificationCode,
						orgId,
					);
					if (!otpCheck.valid) {
						request.log.warn(
							{
								orgId,
								patientId: preBindingCheck.patientId,
								remainingAttempts: attempt.remaining,
							},
							"[portalTelegramAuth] Telegram binding OTP verification failed",
						);
						reply.status(403);
						return {
							error: "VerificationFailed",
							message: otpCheck.error ?? "Неверный или истёкший проверочный SMS-код.",
						};
					}
					shouldBindTelegram = true;
				}
			}

			return withTenantWriteCtx(orgId, async (tx) => {
				let foundPatient: typeof patients.$inferSelect | undefined;

				if (preBindingCheck.kind === "found") {
					const [p] = await tx
						.select()
						.from(patients)
						.where(and(eq(patients.organizationId, orgId), eq(patients.id, preBindingCheck.patientId)))
						.limit(1);
					foundPatient = p;

					if (foundPatient && shouldBindTelegram && callerTelegramId) {
						await tx
							.update(patients)
							.set({
								administrativeProfile: normalizePatientAdministrativeProfile({
									...(foundPatient.administrativeProfile ?? {}),
									telegramUserId: callerTelegramId,
									telegramUsername: validation.user?.username ?? null,
								}),
								updatedAt: new Date(),
							})
							.where(and(eq(patients.id, foundPatient.id), eq(patients.organizationId, orgId)));
					}
				}

				if (!foundPatient && validation.user?.id) {
					const [p] = await tx
						.select()
						.from(patients)
						.where(
							and(
								eq(patients.organizationId, orgId),
								eq(patients.status, "active"),
								sql`${patients.administrativeProfile}->>'telegramUserId' = ${String(validation.user.id)}`,
							),
						)
						.limit(1);
					foundPatient = p;
				}

				if (!foundPatient) {
					reply.status(404);
					return {
						error: "PatientNotFound",
						message: "Пациент с указанными реквизитами не найден в клинике.",
					};
				}

				usedTelegramInitDataHashes.set(replayKey, true);
				const token = signToken(
					{
						sub: foundPatient.id,
						organizationId: orgId,
						kind: PORTAL_TOKEN_KIND,
						jti: randomUUID(),
					},
					authTokenSecret(),
					PORTAL_TOKEN_TTL_SECONDS,
				);

				return {
					success: true,
					token,
					patientId: foundPatient.id,
					patientName: foundPatient.fullName,
				};
			});
		},
	});
}
