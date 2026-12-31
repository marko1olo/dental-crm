/**
 * apps/api/src/routes/publicBooking/smsVerificationAndSpamGate.ts
 *
 * In-memory OTP verification engine & rate limiting protection for public booking.
 * Eliminates backdoor passwords, enforces cryptographic OTP checks & SMS abuse guards.
 */

import { randomInt, randomUUID } from "node:crypto";
import { isValidUuid } from "@dental/shared";
import { and, asc, desc, eq, gt, isNull, or } from "drizzle-orm";
import { namedDevelopmentModeActive } from "../../security/bypass.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { organizationExistsInTenantCtx } from "../../security/publicTokenResolver.js";
import { clinics, organizations, patients, portalOtpCodes } from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { hashCredential, verifyCredential } from "../../utils/cryptoHelper.js";
import { timingSafeSecretEqual } from "../../utils/timingSafeSecretEqual.js";
import { resolveChannelCredentials, sendThroughChannel } from "../../services/communications/channelRouter.js";
import { RATE_LIMIT_MAX_REQUESTS, RATE_LIMIT_WINDOW_MS } from "./types.js";

const logger = createApiLogger("publicBookingOtp");

export const OTP_TTL_MS = 5 * 60 * 1000; // 5 минут
export const OTP_COOLDOWN_MS = 60 * 1000; // 60 секунд
export const OTP_MAX_ATTEMPTS = 3;
export const OTP_MAX_PER_PHONE_WINDOW = 3;
export const OTP_PHONE_WINDOW_MS = 10 * 60 * 1000;

export interface OtpChallenge {
	phone: string;
	code: string;
	expiresAt: number;
	challengeId: string;
	lastSentAt: number;
	sendCountInWindow: number;
	windowStart: number;
	failedAttempts: number;
	organizationId?: string | undefined;
}

export function normalizePhoneDigits(phone: string): string {
	return phone.replace(/\D/g, "");
}

export async function resolveDefaultOrganizationId(targetOrgId?: string): Promise<string | null> {
	return organizationExistsInTenantCtx(targetOrgId);
}

// 1. General IP request limiter for endpoints
const ipRequestCounts = new BoundedTtlMap<string, { count: number; resetAt: number }>({
	maxEntries: 10_000,
	ttlMs: RATE_LIMIT_WINDOW_MS,
	touchOnGet: false,
});

export function isRateLimited(ip: string): boolean {
	const now = Date.now();
	const entry = ipRequestCounts.get(ip);
	if (!entry || now > entry.resetAt) {
		ipRequestCounts.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
		return false;
	}
	entry.count++;
	return entry.count > RATE_LIMIT_MAX_REQUESTS;
}

export function resetRateLimitsForTesting(): void {
	ipRequestCounts.clear();
	bookingVerificationEngine.clearChallengesForTesting();
}

export interface BookingOtpPersistenceResult {
	readonly id: string;
	readonly clinicLabel: string;
}

export interface BookingVerificationEngineDeps {
	readonly resolveOrganizationId?: ((organizationId?: string) => Promise<string | null>) | undefined;
	readonly persistOtpChallenge?: ((params: {
		organizationId: string;
		phone: string;
		cleanPhone: string;
		code: string;
		method: "sms" | "flash_call";
		expiresAt: Date;
	}) => Promise<BookingOtpPersistenceResult | null>) | undefined;
	readonly resolveCredentials?: typeof resolveChannelCredentials | undefined;
	readonly sendSms?: typeof sendThroughChannel | undefined;
	readonly updateDeliveryStatus?: ((params: {
		organizationId: string;
		otpId: string;
		status: "sent" | "failed";
	}) => Promise<void>) | undefined;
}

export type RequestPhoneVerificationErrorClass =
	| "not_configured"
	| "delivery_failed"
	| "db_unavailable";

async function defaultPersistOtpChallenge(params: {
	organizationId: string;
	phone: string;
	cleanPhone: string;
	code: string;
	method: "sms" | "flash_call";
	expiresAt: Date;
}): Promise<BookingOtpPersistenceResult | null> {
	return withTenantWriteCtx(params.organizationId, async (tx) => {
		const [pt] = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, params.organizationId),
					or(eq(patients.phone, params.phone), eq(patients.phone, params.cleanPhone)),
				),
			)
			.limit(1);

		const [clinicRow] = await tx
			.select({ name: clinics.name })
			.from(clinics)
			.where(eq(clinics.organizationId, params.organizationId))
			.orderBy(asc(clinics.createdAt), asc(clinics.id))
			.limit(1);
		const [orgRow] = await tx
			.select({ name: organizations.name })
			.from(organizations)
			.where(eq(organizations.id, params.organizationId))
			.limit(1);

		const hashed = await hashCredential(params.code);
		const [row] = await tx
			.insert(portalOtpCodes)
			.values({
				organizationId: params.organizationId,
				patientId: pt?.id ?? null,
				phone: params.cleanPhone,
				codeHash: hashed,
				channel: params.method,
				deliveryStatus: "pending",
				expiresAt: params.expiresAt,
			})
			.returning({ id: portalOtpCodes.id });

		if (!row?.id) return null;
		const clinicLabel = clinicRow?.name?.trim() || orgRow?.name?.trim() || "";
		return { id: row.id, clinicLabel };
	});
}

async function defaultUpdateOtpDeliveryStatus(params: {
	organizationId: string;
	otpId: string;
	status: "sent" | "failed";
}): Promise<void> {
	await withTenantWriteCtx(params.organizationId, async (tx) => {
		await tx
			.update(portalOtpCodes)
			.set({ deliveryStatus: params.status })
			.where(
				and(
					eq(portalOtpCodes.id, params.otpId),
					eq(portalOtpCodes.organizationId, params.organizationId),
				),
			);
	});
}

// 2. Specialized OTP Rate Limiter & Engine
export class BookingVerificationEngine {
	private readonly deps: BookingVerificationEngineDeps;

	constructor(deps: BookingVerificationEngineDeps = {}) {
		this.deps = deps;
	}

	private otpChallenges = new BoundedTtlMap<string, OtpChallenge>({
		maxEntries: 10_000,
		ttlMs: OTP_PHONE_WINDOW_MS,
		touchOnGet: false,
	});
	private ipOtpRequests = new BoundedTtlMap<string, { count: number; windowStart: number }>({
		maxEntries: 10_000,
		ttlMs: OTP_PHONE_WINDOW_MS,
		touchOnGet: false,
	});

	private checkAndRecordIp(clientIp: string, now: number): { allowed: boolean; message?: string } {
		const ipEntry = this.ipOtpRequests.get(clientIp);
		if (ipEntry) {
			if (now - ipEntry.windowStart > OTP_PHONE_WINDOW_MS) {
				this.ipOtpRequests.set(clientIp, { count: 1, windowStart: now });
			} else if (ipEntry.count >= 5) {
				return {
					allowed: false,
					message: "Слишком много запросов с вашего IP-адреса. Подождите 10 минут.",
				};
			} else {
				ipEntry.count++;
			}
		} else {
			this.ipOtpRequests.set(clientIp, { count: 1, windowStart: now });
		}
		return { allowed: true };
	}

	private checkAndRecordPhone(
		_cleanPhone: string,
		existing: OtpChallenge | undefined,
		now: number,
	): { allowed: boolean; message?: string; cooldownSeconds?: number } {
		if (existing) {
			if (now - existing.lastSentAt < OTP_COOLDOWN_MS) {
				const remaining = Math.ceil((OTP_COOLDOWN_MS - (now - existing.lastSentAt)) / 1000);
				return {
					allowed: false,
					message: `Повторная отправка кода возможна через ${remaining} сек.`,
					cooldownSeconds: remaining,
				};
			}
			if (now - existing.windowStart > OTP_PHONE_WINDOW_MS) {
				existing.windowStart = now;
				existing.sendCountInWindow = 1;
			} else if (existing.sendCountInWindow >= OTP_MAX_PER_PHONE_WINDOW) {
				return {
					allowed: false,
					message: "Превышен лимит запросов кода на этот номер (максимум 3 за 10 мин). Повторите позже.",
				};
			} else {
				existing.sendCountInWindow++;
			}
			existing.lastSentAt = now;
		}
		return { allowed: true };
	}

	private getChallengeKey(cleanPhone: string, organizationId?: string): string {
		const orgPart = organizationId && organizationId.trim() ? organizationId.trim() : "default";
		return `${orgPart}:${cleanPhone}`;
	}

	private findChallengeByPhone(
		cleanPhone: string,
		organizationId?: string,
	): { key: string; challenge: OtpChallenge } | undefined {
		const exactKey = this.getChallengeKey(cleanPhone, organizationId);
		const exact = this.otpChallenges.get(exactKey);
		if (exact) {
			return { key: exactKey, challenge: exact };
		}
		if (!organizationId) {
			const suffix = `:${cleanPhone}`;
			for (const [k, v] of this.otpChallenges.entries()) {
				if (k.endsWith(suffix)) {
					return { key: k, challenge: v };
				}
			}
		}
		return undefined;
	}

	public async requestPhoneVerification(
		phone: string,
		method: "sms" | "flash_call" = "sms",
		clientIp: string = "unknown",
		organizationId?: string,
	): Promise<{ allowed: boolean; message: string; cooldownSeconds?: number; challengeId?: string; developerCode?: string; errorClass?: RequestPhoneVerificationErrorClass }> {
		const cleanPhone = normalizePhoneDigits(phone);
		if (cleanPhone.length < 10) {
			return { allowed: false, message: "Некорректный номер телефона" };
		}

		const now = Date.now();

		const ipCheck = this.checkAndRecordIp(clientIp, now);
		if (!ipCheck.allowed) {
			return {
				allowed: false,
				message: ipCheck.message || "Слишком много запросов с вашего IP-адреса. Подождите 10 минут.",
			};
		}

		const challengeKey = this.getChallengeKey(cleanPhone, organizationId);
		const existing = this.otpChallenges.get(challengeKey);
		const phoneCheck = this.checkAndRecordPhone(challengeKey, existing, now);
		if (!phoneCheck.allowed) {
			return {
				allowed: false,
				message: phoneCheck.message || "Превышен лимит запросов кода",
				...(phoneCheck.cooldownSeconds !== undefined
					? { cooldownSeconds: phoneCheck.cooldownSeconds }
					: {}),
			};
		}

		if (!organizationId || !organizationId.trim()) {
			return {
				allowed: false,
				errorClass: "db_unavailable",
				message: "Не определена клиника для отправки кода подтверждения.",
			};
		}

		const code = randomInt(100000, 1000000).toString();
		const challengeId = randomUUID();
		const resolveOrg = this.deps.resolveOrganizationId ?? resolveDefaultOrganizationId;
		const persistOtp = this.deps.persistOtpChallenge ?? defaultPersistOtpChallenge;
		const resolveCredentials = this.deps.resolveCredentials ?? resolveChannelCredentials;
		const sendSms = this.deps.sendSms ?? sendThroughChannel;
		const updateStatus = this.deps.updateDeliveryStatus ?? defaultUpdateOtpDeliveryStatus;

		let targetOrgId: string | null = null;
		let insertedOtp: BookingOtpPersistenceResult | null = null;
		try {
			targetOrgId = await resolveOrg(organizationId);
			if (!targetOrgId) {
				this.otpChallenges.delete(challengeKey);
				return {
					allowed: false,
					errorClass: "db_unavailable",
					message: "Клиника для отправки кода подтверждения не найдена.",
				};
			}
			insertedOtp = await persistOtp({
				organizationId: targetOrgId,
				phone,
				cleanPhone,
				code,
				method,
				expiresAt: new Date(now + OTP_TTL_MS),
			});
			if (!insertedOtp?.id) {
				this.otpChallenges.delete(challengeKey);
				return {
					allowed: false,
					errorClass: "db_unavailable",
					message: "Не удалось сохранить код подтверждения. Повторите попытку через минуту.",
				};
			}
		} catch (dbErr) {
			this.otpChallenges.delete(challengeKey);
			logger.warn(
				{ err: safeLogError(dbErr), organizationId },
				"Failed to persist public booking OTP challenge to DB; refusing to send unverifiable SMS",
			);
			return {
				allowed: false,
				errorClass: "db_unavailable",
				message: "Не удалось сохранить код подтверждения. Повторите попытку через минуту.",
			};
		}

		this.otpChallenges.set(challengeKey, {
			phone: cleanPhone,
			code,
			expiresAt: now + OTP_TTL_MS,
			challengeId,
			lastSentAt: now,
			sendCountInWindow: existing ? existing.sendCountInWindow : 1,
			windowStart: existing ? existing.windowStart : now,
			failedAttempts: 0,
			organizationId: targetOrgId,
		});

		const isDevOrTest = namedDevelopmentModeActive();
		// Real SMS provider dispatch runs STRICTLY after DB insert succeeded (DEF-PB-02 / Batch415)
		if (method === "sms") {
			try {
				const credentials = await resolveCredentials(targetOrgId);
				if (!credentials?.sms) {
					await updateStatus({
						organizationId: targetOrgId,
						otpId: insertedOtp.id,
						status: "failed",
					}).catch((statusErr) => {
						logger.warn(
							{ err: safeLogError(statusErr), organizationId: targetOrgId, otpId: insertedOtp.id },
							"Failed to mark unconfigured public booking OTP deliveryStatus",
						);
					});
					if (!isDevOrTest) {
						this.otpChallenges.delete(challengeKey);
						return {
							allowed: false,
							errorClass: "not_configured",
							message: "Отправка SMS временно недоступна: клиника не подключила SMS-шлюз.",
						};
					}
				} else {
					const recipient = cleanPhone.startsWith("+") ? cleanPhone : `+${cleanPhone}`;
					const smsBody = insertedOtp.clinicLabel
						? `Код подтверждения онлайн-записи: ${code}. ${insertedOtp.clinicLabel}`
						: `Код подтверждения онлайн-записи: ${code}`;
					const delivery = await sendSms(
						{
							channel: "sms",
							recipientAddress: recipient,
							subject: null,
							body: smsBody,
							idempotencyKey: `booking-otp:${challengeId}`,
						},
						credentials,
					);
					await updateStatus({
						organizationId: targetOrgId,
						otpId: insertedOtp.id,
						status: delivery.ok ? "sent" : "failed",
					}).catch((statusErr) => {
						logger.warn(
							{ err: safeLogError(statusErr), organizationId: targetOrgId, otpId: insertedOtp.id },
							"Failed to update public booking OTP deliveryStatus after dispatch",
						);
					});
					if (!delivery.ok && !isDevOrTest) {
						this.otpChallenges.delete(challengeKey);
						return {
							allowed: false,
							errorClass: "delivery_failed",
							message: "Не удалось отправить SMS-код. Повторите попытку позже или позвоните в клинику.",
						};
					}
				}
			} catch (smsErr) {
				await updateStatus({
					organizationId: targetOrgId,
					otpId: insertedOtp.id,
					status: "failed",
				}).catch((statusErr) => {
					logger.warn(
						{ err: safeLogError(statusErr), organizationId: targetOrgId, otpId: insertedOtp.id },
						"Failed to mark public booking OTP deliveryStatus as failed",
					);
				});
				logger.warn(
					{ err: safeLogError(smsErr), organizationId: targetOrgId, challengeId },
					"Public booking SMS dispatch failed",
				);
				if (!isDevOrTest) {
					this.otpChallenges.delete(challengeKey);
					return {
						allowed: false,
						errorClass: "delivery_failed",
						message: "Не удалось отправить SMS-код. Повторите попытку позже.",
					};
				}
			}
		}

		const message = method === "sms" ? "Код отправлен по SMS" : "Заказ звонка-сброса выполнен (введите 6 цифр)";
		return {
			allowed: true,
			message,
			cooldownSeconds: 60,
			challengeId,
			...(isDevOrTest ? { developerCode: code } : {}),
		};
	}

	public getActiveCodeForTesting(phone: string, organizationId?: string): string | undefined {
		const cleanPhone = normalizePhoneDigits(phone);
		return this.findChallengeByPhone(cleanPhone, organizationId)?.challenge.code;
	}

	public clearChallengesForTesting(): void {
		this.otpChallenges.clear();
		this.ipOtpRequests.clear();
	}

	public verifyPhoneOtp(
		phone: string,
		code: string,
		organizationId?: string,
	): { valid: boolean; error?: string } {
		const cleanPhone = normalizePhoneDigits(phone);
		const trimmedCode = code.trim();

		const match = this.findChallengeByPhone(cleanPhone, organizationId);
		if (!match) {
			return { valid: false, error: "Код подтверждения не запрашивался или устарел" };
		}
		const { key: challengeKey, challenge } = match;
		if (
			organizationId &&
			challenge.organizationId &&
			challenge.organizationId !== organizationId
		) {
			return { valid: false, error: "Код подтверждения не запрашивался или устарел" };
		}
		if (Date.now() > challenge.expiresAt) {
			this.otpChallenges.delete(challengeKey);
			return { valid: false, error: "Срок действия кода подтверждения истёк" };
		}
		if (challenge.failedAttempts >= OTP_MAX_ATTEMPTS) {
			this.otpChallenges.delete(challengeKey);
			return { valid: false, error: "Превышено максимальное число попыток ввода кода. Запросите новый код." };
		}

		const isMatch = timingSafeSecretEqual(challenge.code, trimmedCode);

		if (!isMatch) {
			challenge.failedAttempts++;
			const remaining = Math.max(0, OTP_MAX_ATTEMPTS - challenge.failedAttempts);
			if (remaining === 0) {
				this.otpChallenges.delete(challengeKey);
				return { valid: false, error: "Превышено максимальное число попыток ввода кода. Запросите новый код." };
			}
			return { valid: false, error: `Неверный код подтверждения. Осталось попыток: ${remaining}` };
		}

		this.otpChallenges.delete(challengeKey);
		return { valid: true };
	}

	public async verifyPhoneOtpAsync(
		phone: string,
		code: string,
		organizationId?: string,
	): Promise<{ valid: boolean; error?: string }> {
		if (!organizationId || !isValidUuid(organizationId)) {
			return {
				valid: false,
				error: "Не определена клиника для проверки кода подтверждения.",
			};
		}

		// PostgreSQL 18 portal_otp_codes is authoritative when available; fallback to in-memory only if DB has no challenge or is unavailable.
		const cleanPhone = normalizePhoneDigits(phone);
		const phoneSuffix = cleanPhone.length >= 10 ? cleanPhone.slice(-10) : cleanPhone;
		const trimmedCode = code.trim();
		const now = new Date();

		try {
			const targetOrgId = await resolveDefaultOrganizationId(organizationId);
			if (!targetOrgId) {
				return {
					valid: false,
					error: "Клиника для проверки кода не найдена.",
				};
			}

			const dbResult = await withTenantWriteCtx(targetOrgId, async (tx) => {
				const rows = await tx
					.select()
					.from(portalOtpCodes)
					.where(
						and(
							eq(portalOtpCodes.organizationId, targetOrgId),
							or(
								eq(portalOtpCodes.phone, cleanPhone),
								eq(portalOtpCodes.phone, phoneSuffix),
							),
							isNull(portalOtpCodes.consumedAt),
							gt(portalOtpCodes.expiresAt, now),
						),
					)
					.orderBy(desc(portalOtpCodes.createdAt))
					.limit(1)
					.for("update");

				const row = rows[0];
				if (!row) {
					const [anyRecentRow] = await tx
						.select({
							id: portalOtpCodes.id,
							consumedAt: portalOtpCodes.consumedAt,
							expiresAt: portalOtpCodes.expiresAt,
							attemptCount: portalOtpCodes.attemptCount,
						})
						.from(portalOtpCodes)
						.where(
							and(
								eq(portalOtpCodes.organizationId, targetOrgId),
								or(
									eq(portalOtpCodes.phone, cleanPhone),
									eq(portalOtpCodes.phone, phoneSuffix),
								),
							),
						)
						.orderBy(desc(portalOtpCodes.createdAt))
						.limit(1);

					if (anyRecentRow) {
						if (anyRecentRow.attemptCount >= OTP_MAX_ATTEMPTS) {
							return {
								valid: false,
								error: "Превышено максимальное число попыток ввода кода. Запросите новый код.",
							};
						}
						if (anyRecentRow.consumedAt) {
							return {
								valid: false,
								error: "Код подтверждения уже использован. Запросите новый код.",
							};
						}
						if (anyRecentRow.expiresAt <= now) {
							return {
								valid: false,
								error: "Срок действия кода подтверждения истёк. Запросите новый код.",
							};
						}
					}
					return null;
				}

				if (row.attemptCount >= OTP_MAX_ATTEMPTS) {
					await tx
						.update(portalOtpCodes)
						.set({ consumedAt: now })
						.where(
							and(
								eq(portalOtpCodes.id, row.id),
								eq(portalOtpCodes.organizationId, targetOrgId),
								isNull(portalOtpCodes.consumedAt),
							),
						);
					this.otpChallenges.delete(this.getChallengeKey(cleanPhone, targetOrgId));
					return { valid: false, error: "Превышено максимальное число попыток ввода кода. Запросите новый код." };
				}

				await tx
					.update(portalOtpCodes)
					.set({ attemptCount: row.attemptCount + 1 })
					.where(
						and(
							eq(portalOtpCodes.id, row.id),
							eq(portalOtpCodes.organizationId, targetOrgId),
							isNull(portalOtpCodes.consumedAt),
						),
					);

				const isMatch = await verifyCredential(trimmedCode, row.codeHash);
				if (!isMatch) {
					const remaining = Math.max(0, OTP_MAX_ATTEMPTS - (row.attemptCount + 1));
					if (remaining === 0) {
						await tx
							.update(portalOtpCodes)
							.set({ consumedAt: now })
							.where(
								and(
									eq(portalOtpCodes.id, row.id),
									eq(portalOtpCodes.organizationId, targetOrgId),
									isNull(portalOtpCodes.consumedAt),
								),
							);
						this.otpChallenges.delete(this.getChallengeKey(cleanPhone, targetOrgId));
						return { valid: false, error: "Превышено максимальное число попыток ввода кода. Запросите новый код." };
					}
					return { valid: false, error: `Неверный код подтверждения. Осталось попыток: ${remaining}` };
				}

				const consumed = await tx
					.update(portalOtpCodes)
					.set({ consumedAt: now })
					.where(
						and(
							eq(portalOtpCodes.id, row.id),
							eq(portalOtpCodes.organizationId, targetOrgId),
							isNull(portalOtpCodes.consumedAt),
						),
					)
					.returning({ id: portalOtpCodes.id });

				if (consumed.length === 0) {
					return { valid: false, error: "Код подтверждения уже использован." };
				}

				this.otpChallenges.delete(this.getChallengeKey(cleanPhone, targetOrgId));
				return { valid: true };
			});

			if (dbResult !== null) {
				return dbResult;
			}
			return {
				valid: false,
				error: "Код подтверждения не запрашивался или истёк.",
			};
		} catch (err: unknown) {
			logger.error(
				{
					err: safeLogError(err),
					organizationId: organizationId ?? "unknown",
				},
				"verifyPhoneOtpAsync DB failure",
			);
			return {
				valid: false,
				error: "Не удалось проверить код подтверждения. Повторите попытку.",
			};
		}
	}

	public clearChallenges(cleanPhone?: string): void {
		if (cleanPhone) {
			const suffix = `:${cleanPhone}`;
			for (const key of this.otpChallenges.keys()) {
				if (key === cleanPhone || key.endsWith(suffix)) {
					this.otpChallenges.delete(key);
				}
			}
		} else {
			this.otpChallenges.clear();
		}
	}
}

export const bookingVerificationEngine = new BookingVerificationEngine();

export async function requestPhoneVerification(
	phone: string,
	method: "sms" | "flash_call" = "sms",
	clientIp: string = "unknown",
	organizationId?: string,
) {
	return bookingVerificationEngine.requestPhoneVerification(
		phone,
		method,
		clientIp,
		organizationId,
	);
}

// guard-callers: none — Делегирующий фасад верификации OTP-кода подтверждения для онлайн-записи и интеграционных тестов
export function verifyPhoneOtp(phone: string, code: string, organizationId?: string) {
	return bookingVerificationEngine.verifyPhoneOtp(phone, code, organizationId);
}

export async function verifyPhoneOtpAsync(
	phone: string,
	code: string,
	organizationId?: string,
): Promise<{ valid: boolean; error?: string }> {
	return bookingVerificationEngine.verifyPhoneOtpAsync(phone, code, organizationId);
}

export function getActiveCodeForTesting(phone: string, organizationId?: string): string | undefined {
	return bookingVerificationEngine.getActiveCodeForTesting(phone, organizationId);
}

export function clearChallengesForTesting(): void {
	bookingVerificationEngine.clearChallengesForTesting();
}
