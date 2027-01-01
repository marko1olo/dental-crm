import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, isNull, lt, or, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { definePublicRoute } from "../../core/routeFactories.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { getApiContainerForFastify } from "../../di/createApiContainer.js";
import type { DenteApiContainer, PortalAuthCacheStore, SystemClock } from "../../di/types.js";
import { revokePushSubscriptionsForPatient } from "../../services/whitelabel/webPushService.js";
import { organizations, patients, portalOtpCodes } from "../../db/schema.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { readSmsCredentialsFromEnv } from "../../smsTransport.js";
import {
	hashCredential,
	signToken,
	verifyCredential,
	verifyToken,
} from "../../utils/cryptoHelper.js";
import { normalizePatientAdministrativeProfile } from "../../utils/patientAdministrativeProfile.js";
import {
	defaultPortalAuthCacheStore,
	dispatchPortalOtpSms,
	findPatientsByPhone,
	findPendingRegistrationOtp,
	findUniquePatientByPhone,
	getPendingRegistrationOtpKey,
	getPortalPhoneLookupKey,
	hashPortalToken,
	isIssuanceThrottled,
	markPortalOtpDeliveryStatus,
	persistRevokedToken,
	setPendingRegistrationOtpAttemptOrConsumed,
} from "./portalAuthStore.js";
import {
	developerLogFallbackAllowed,
	generateNumericCode,
	portalOtpRateLimitBypassAllowed,
	readPortalOtpPolicy,
	renderOtpMessage,
} from "./portalUtils.js";
import {
	OTP_MAX_REQUESTS_PER_IP,
	OTP_MAX_REQUESTS_PER_PHONE,
	OTP_RATE_LIMIT_WINDOW_MS,
	PORTAL_TOKEN_KIND,
	PORTAL_TOKEN_TTL_SECONDS,
	sendOtpBodySchema,
	verifyOtpBodySchema,
} from "./types.js";

const portalOtpRateLimitBodySchema = z
	.object({
		phone: z.unknown().optional(),
	})
	.passthrough();

function getPortalOtpRateLimitKey(req: FastifyRequest, prefix: string): string {
	const ip = req.ip ?? "unknown";
	const parsedBody = portalOtpRateLimitBodySchema.safeParse(req.body);
	const rawPhone =
		parsedBody.success && typeof parsedBody.data.phone === "string"
			? parsedBody.data.phone.trim()
			: "";
	const phoneKey = getPortalPhoneLookupKey(rawPhone) || "no-phone";
	return `${prefix}|${ip}|${phoneKey}`;
}

export interface PortalAuthRoutesOptions {
	readonly container?: DenteApiContainer | undefined;
	readonly cacheStore?: PortalAuthCacheStore | undefined;
	readonly clock?: SystemClock | undefined;
	readonly allowDeveloperLogFallback?: boolean | undefined;
	readonly allowOtpBypassRateLimit?: boolean | undefined;
}

export async function registerPortalAuthRoutes(
	server: FastifyInstance,
	options?: PortalAuthRoutesOptions,
): Promise<void> {
	const container = options?.container ?? getApiContainerForFastify(server);
	const cacheStore =
		options?.cacheStore ??
		container?.state.portalAuthCaches ??
		defaultPortalAuthCacheStore;
	const clock = options?.clock ?? container?.clock;
	const nowDate = () => (clock ? clock.now() : new Date());
	const nowEpochMs = () => (clock ? clock.nowMs() : Date.now());
	const allowDevLog =
		options?.allowDeveloperLogFallback ??
		container?.policies.allowPortalDeveloperLogFallback ??
		developerLogFallbackAllowed();
	const allowBypassRateLimit =
		options?.allowOtpBypassRateLimit ??
		container?.policies.allowPortalOtpBypassRateLimit ??
		portalOtpRateLimitBypassAllowed();
	// 1. Send OTP (защищен составным лимитером по связке IP + phone_number)
	definePublicRoute(server, {
		method: "POST",
		path: "/auth/send-otp",
		rateLimit: {
			max: 5,
			timeWindow: "1 minute",
			hook: "preHandler",
			keyGenerator: (req: FastifyRequest) => getPortalOtpRateLimitKey(req, "portal-otp"),
		},
		handler: async ({ request, reply }) => {
			const parsedBody = sendOtpBodySchema.safeParse(request.body ?? {});
			if (!parsedBody.success) {
				reply.status(400);
				return {
					error: "ValidationError",
					message: "Некорректные параметры запроса отправки кода.",
					details: parsedBody.error.format(),
				};
			}
			const policy = readPortalOtpPolicy();
			const rawPhone = parsedBody.data.phone?.trim() ?? "";
			const targetOrgId = parsedBody.data.organizationId?.trim() || undefined;
			if (!rawPhone) {
				reply.status(400);
				return { error: "PhoneRequired", message: "Укажите номер телефона." };
			}

			const smsConfigured = readSmsCredentialsFromEnv() !== null;
			// Ветка разработки: только при явно разрешённом DI/development-режиме код выводится в журнал
			const developerLogFallback = !smsConfigured && allowDevLog;

			// Нейтральный ответ, одинаковый для существующего и несуществующего пациента (152-ФЗ)
			const neutralAccepted = {
				status: "accepted" as const,
				message:
					"Если номер зарегистрирован в клинике, мы отправили на него код для входа.",
				codeLength: policy.codeLength,
				expiresInSeconds: policy.ttlSeconds,
				resendAfterSeconds: policy.resendCooldownSeconds,
				delivery: developerLogFallback
					? ("developer_log" as const)
					: ("sms" as const),
			};

			// Защита от брутфорса и флуд-атак на оператора связи (IP из Fastify request.ip без сырого X-Forwarded-For)
			const clientIp = (request.ip || request.socket?.remoteAddress || "127.0.0.1").trim();

			const rateLimitBypassed = allowBypassRateLimit;

			if (!rateLimitBypassed) {
				const nowMs = nowEpochMs();
				const isDevLoopback =
					allowDevLog &&
					(clientIp === "127.0.0.1" || clientIp === "::1" || clientIp === "unknown");

				const effectiveMaxIp = isDevLoopback ? 100 : OTP_MAX_REQUESTS_PER_IP;
				const effectiveMaxPhone = isDevLoopback ? 100 : OTP_MAX_REQUESTS_PER_PHONE;

				const ipEntry = cacheStore.otpIpRequestCounts.get(clientIp);
				if (ipEntry && nowMs <= ipEntry.resetAt && ipEntry.count >= effectiveMaxIp) {
					reply.status(429);
					return {
						error: "TooManyRequests",
						message:
							"Слишком много запросов на отправку СМС с вашего IP-адреса. Пожалуйста, подождите 10 минут перед следующей попыткой.",
					};
				}
				if (!ipEntry || nowMs > ipEntry.resetAt) {
					cacheStore.otpIpRequestCounts.set(clientIp, { count: 1, resetAt: nowMs + OTP_RATE_LIMIT_WINDOW_MS });
				} else {
					ipEntry.count++;
				}

				const phoneKey = getPortalPhoneLookupKey(rawPhone) || rawPhone.replace(/\D/g, "");
				const phoneEntry = cacheStore.otpPhoneRequestCounts.get(phoneKey);
				if (phoneEntry && nowMs <= phoneEntry.resetAt && phoneEntry.count >= effectiveMaxPhone) {
					reply.status(202);
					return neutralAccepted;
				}
				if (!phoneEntry || nowMs > phoneEntry.resetAt) {
					cacheStore.otpPhoneRequestCounts.set(phoneKey, { count: 1, resetAt: nowMs + OTP_RATE_LIMIT_WINDOW_MS });
				} else {
					phoneEntry.count++;
				}
			}

			if (!smsConfigured && !developerLogFallback) {
				request.log.error(
					{
						requiredEnv: [
							"DENTE_SMS_PROVIDER",
							"учётные данные выбранного SMS-провайдера",
						],
					},
					"Вход пациента в личный кабинет отклонён: SMS-шлюз не настроен в окружении сервера",
				);
				reply.status(503);
				return {
					error: "OtpDeliveryNotConfigured",
					message:
						"Вход в личный кабинет по коду из СМС сейчас не работает: клиника не подключила отправку СМС. Позвоните в клинику — записаться на приём и узнать план лечения можно у администратора.",
				};
			}

			const patient = await findUniquePatientByPhone(rawPhone, targetOrgId);
			if (!patient) {
				let effectiveOrgId: string | null = null;
				let effectiveOrgCountryCode = "RU";
				if (
					targetOrgId &&
					/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetOrgId)
				) {
					const [matchedOrg] = await withTenantReadCtx(targetOrgId, async (tx) =>
						tx
							.select({ id: organizations.id, countryCode: organizations.countryCode })
							.from(organizations)
							.where(eq(organizations.id, targetOrgId))
							.limit(1),
					);
					if (matchedOrg) {
						effectiveOrgId = matchedOrg.id;
						effectiveOrgCountryCode = matchedOrg.countryCode?.trim() || "RU";
					}
				}
				if (!effectiveOrgId) {
					reply.status(202);
					return neutralAccepted;
				}

				const phoneSuffix =
					getPortalPhoneLookupKey(rawPhone, effectiveOrgCountryCode) ||
					rawPhone.replace(/\D/g, "");
				const pendingKey = getPendingRegistrationOtpKey(phoneSuffix, effectiveOrgId);
				const existingPending = cacheStore.pendingRegistrationOtp.get(pendingKey);
				const now = nowDate();

				if (
					existingPending &&
					existingPending.expiresAt.getTime() > now.getTime() &&
					now.getTime() - (existingPending.expiresAt.getTime() - policy.ttlSeconds * 1000) <
						policy.resendCooldownSeconds * 1000
				) {
					reply.status(202);
					return neutralAccepted;
				}

				const regCode = generateNumericCode(policy.codeLength);
				const regCodeHash = await hashCredential(regCode);
				const otpExpiresAt = new Date(now.getTime() + policy.ttlSeconds * 1000);

				const [insertedRegOtp] = await withTenantWriteCtx(effectiveOrgId, async (tx) =>
					tx
						.insert(portalOtpCodes)
						.values({
							organizationId: effectiveOrgId,
							patientId: null,
							phone: phoneSuffix,
							codeHash: regCodeHash,
							channel: developerLogFallback ? "developer_log" : "sms",
							deliveryStatus: "pending",
							purpose: "portal_registration",
							expiresAt: otpExpiresAt,
							attemptCount: 0,
						})
						.returning({ id: portalOtpCodes.id }),
				);
				const regOtpId = insertedRegOtp?.id;

				if (developerLogFallback) {
					await markPortalOtpDeliveryStatus(effectiveOrgId, regOtpId, "sent");
					cacheStore.pendingRegistrationOtp.set(pendingKey, {
						phoneSuffix,
						rawPhone,
						codeHash: regCodeHash,
						organizationId: effectiveOrgId,
						expiresAt: otpExpiresAt,
						attemptCount: 0,
					});
					request.log.warn(
						{ portalOtpDeveloperCode: regCode, phoneMasked: `***${phoneSuffix.slice(-4)}`, isNewPatientRegistration: true },
						"РЕЖИМ РАЗРАБОТКИ: SMS-шлюз не настроен, одноразовый код для регистрации нового пациента в личном кабинете выведен в журнал сервера и никому не отправлен.",
					);
					reply.status(202);
					return neutralAccepted;
				}

				const delivery = await dispatchPortalOtpSms({
					organizationId: effectiveOrgId,
					otpId: regOtpId,
					rawPhone,
					invalidPhoneMessage: "Номер в запросе не приводится к формату оператора.",
					messageBody: renderOtpMessage(policy, regCode),
					idempotencyKey: `portal-reg-otp:${regOtpId ?? phoneSuffix}:${otpExpiresAt.getTime()}`,
				});

				if (!delivery.ok) {
					cacheStore.pendingRegistrationOtp.delete(pendingKey);
					request.log.error(
						{ phoneMasked: `***${phoneSuffix.slice(-4)}`, errorClass: delivery.errorClass },
						"Код регистрации нового пациента в личный кабинет не отправлен: шлюз отказал",
					);
					reply.status(delivery.errorClass === "not_configured" ? 503 : 502);
					return {
						error: "OtpDeliveryFailed",
						errorClass: delivery.errorClass,
						message: `Не удалось отправить код: ${delivery.errorMessage}`,
					};
				}

				cacheStore.pendingRegistrationOtp.set(pendingKey, {
					phoneSuffix,
					rawPhone,
					codeHash: regCodeHash,
					organizationId: effectiveOrgId,
					expiresAt: otpExpiresAt,
					attemptCount: 0,
				});

				reply.status(202);
				return neutralAccepted;
			}

			const now = nowDate();

			const throttledBeforeHashing = await withTenantReadCtx(
				patient.organizationId,
				async (tx) =>
					isIssuanceThrottled(patient.organizationId, patient.id, policy, now, tx),
			);
			if (throttledBeforeHashing) {
				reply.status(202);
				return neutralAccepted;
			}

			const code = generateNumericCode(policy.codeLength);
			const codeHash = await hashCredential(code);

			const issuance = await withTenantWriteCtx(patient.organizationId, async (tx) => {
				if (
					await isIssuanceThrottled(
						patient.organizationId,
						patient.id,
						policy,
						now,
						tx,
					)
				) {
					return { throttled: true as const, issuedId: null };
				}

				await tx
					.delete(portalOtpCodes)
					.where(
						and(
							eq(portalOtpCodes.organizationId, patient.organizationId),
							eq(portalOtpCodes.patientId, patient.id),
							lt(
								portalOtpCodes.createdAt,
								new Date(now.getTime() - policy.retentionSeconds * 1000),
							),
						),
					);

				await tx
					.update(portalOtpCodes)
					.set({ consumedAt: now })
					.where(
						and(
							eq(portalOtpCodes.organizationId, patient.organizationId),
							eq(portalOtpCodes.patientId, patient.id),
							isNull(portalOtpCodes.targetEntityType),
							isNull(portalOtpCodes.targetEntityId),
							or(
								isNull(portalOtpCodes.purpose),
								eq(portalOtpCodes.purpose, "portal_login"),
							),
							isNull(portalOtpCodes.consumedAt),
						),
					);

				const inserted = await tx
					.insert(portalOtpCodes)
					.values({
						organizationId: patient.organizationId,
						patientId: patient.id,
						codeHash,
						channel: developerLogFallback ? "developer_log" : "sms",
						deliveryStatus: "pending",
						purpose: "portal_login",
						expiresAt: new Date(now.getTime() + policy.ttlSeconds * 1000),
					})
					.returning({ id: portalOtpCodes.id });
				return {
					throttled: false as const,
					issuedId: inserted[0]?.id ?? null,
				};
			});

			if (issuance.throttled) {
				reply.status(202);
				return neutralAccepted;
			}
			const issuedId = issuance.issuedId;
			if (!issuedId) {
				reply.status(500);
				return {
					error: "OtpNotIssued",
					message: "Не удалось выдать код входа. Повторите попытку.",
				};
			}

			if (developerLogFallback) {
				request.log.warn(
					{ portalOtpDeveloperCode: code, patientId: patient.id },
					"РЕЖИМ РАЗРАБОТКИ: SMS-шлюз не настроен, одноразовый код входа в личный кабинет выведен в журнал сервера и никому не отправлен.",
				);
				await markPortalOtpDeliveryStatus(patient.organizationId, issuedId, "sent");
				reply.status(202);
				return neutralAccepted;
			}

			const delivery = await dispatchPortalOtpSms({
				organizationId: patient.organizationId,
				otpId: issuedId,
				rawPhone: patient.phone,
				invalidPhoneMessage: "Номер в карточке пациента не приводится к формату оператора.",
				messageBody: renderOtpMessage(policy, code),
				idempotencyKey: `portal-otp:${issuedId}`,
			});

			if (!delivery.ok) {
				request.log.error(
					{ patientId: patient.id, errorClass: delivery.errorClass },
					"Код входа в личный кабинет не отправлен: шлюз отказал",
				);
				reply.status(delivery.errorClass === "not_configured" ? 503 : 502);
				return {
					error: "OtpDeliveryFailed",
					errorClass: delivery.errorClass,
					message: `Не удалось отправить код: ${delivery.errorMessage}`,
				};
			}

			reply.status(202);
			return neutralAccepted;
		},
	});

	// 2. Verify OTP (защищен составным лимитером по связке IP + phone_number)
	definePublicRoute(server, {
		method: "POST",
		path: "/auth/verify-otp",
		rateLimit: {
			max: 10,
			timeWindow: "1 minute",
			hook: "preHandler",
			keyGenerator: (req: FastifyRequest) => getPortalOtpRateLimitKey(req, "portal-verify-otp"),
		},
		handler: async ({ request, reply }) => {
			const invalidOtp = {
				error: "InvalidOtp",
				message: "Неверный или истёкший код. Запросите новый код.",
			};

			const parsedBody = verifyOtpBodySchema.safeParse(request.body ?? {});
			if (!parsedBody.success) {
				reply.status(400);
				return {
					error: "ValidationError",
					message: "Некорректные параметры проверки кода.",
					details: parsedBody.error.issues,
				};
			}

			const rawPhone = parsedBody.data.phone?.trim() ?? "";
			const code = parsedBody.data.code?.trim() ?? "";
			const targetOrgId = parsedBody.data.organizationId?.trim() || undefined;
			if (!rawPhone || !code) {
				reply.status(400);
				return {
					error: "PhoneAndCodeRequired",
					message: "Укажите номер телефона и код из SMS.",
				};
			}

			const policy = readPortalOtpPolicy();
			const patient = await findUniquePatientByPhone(rawPhone, targetOrgId);
			if (!patient) {
				let targetOrgCountryCode: string | undefined;
				if (
					targetOrgId &&
					/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetOrgId)
				) {
					const [matchedOrg] = await withTenantReadCtx(targetOrgId, async (tx) =>
						tx
							.select({ countryCode: organizations.countryCode })
							.from(organizations)
							.where(eq(organizations.id, targetOrgId))
							.limit(1),
					);
					targetOrgCountryCode = matchedOrg?.countryCode?.trim() || undefined;
				}
				const phoneSuffix =
					getPortalPhoneLookupKey(rawPhone, targetOrgCountryCode) ||
					rawPhone.replace(/\D/g, "");
				const now = nowDate();

				const pendingReg = await findPendingRegistrationOtp(phoneSuffix, targetOrgId, now, cacheStore);
				const pendingKey = getPendingRegistrationOtpKey(
					phoneSuffix,
					pendingReg?.organizationId ?? targetOrgId,
				);

				if (!pendingReg || pendingReg.expiresAt.getTime() < now.getTime()) {
					cacheStore.pendingRegistrationOtp.delete(pendingKey);
					reply.status(401);
					return invalidOtp;
				}

				if (pendingReg.attemptCount >= policy.maxAttempts) {
					if ("id" in pendingReg) {
						await setPendingRegistrationOtpAttemptOrConsumed(pendingReg.organizationId, pendingReg.id, { consumedAt: now });
					}
					cacheStore.pendingRegistrationOtp.delete(pendingKey);
					reply.status(401);
					return invalidOtp;
				}

				if ("id" in pendingReg) {
					const updatedAttempt = await setPendingRegistrationOtpAttemptOrConsumed(
						pendingReg.organizationId,
						pendingReg.id,
						{ incrementAttempt: true },
					);
					if (updatedAttempt === null || updatedAttempt > policy.maxAttempts) {
						if (updatedAttempt !== null) {
							await setPendingRegistrationOtpAttemptOrConsumed(
								pendingReg.organizationId,
								pendingReg.id,
								{ consumedAt: now },
							);
						}
						cacheStore.pendingRegistrationOtp.delete(pendingKey);
						reply.status(401);
						return invalidOtp;
					}
				} else {
					pendingReg.attemptCount += 1;
				}

				const isCodeValid = await verifyCredential(code, pendingReg.codeHash);
				if (!isCodeValid) {
					reply.status(401);
					return invalidOtp;
				}

				if ("id" in pendingReg) {
					const consumedAttempt = await setPendingRegistrationOtpAttemptOrConsumed(
						pendingReg.organizationId,
						pendingReg.id,
						{ consumedAt: now },
					);
					if (consumedAttempt === null) {
						cacheStore.pendingRegistrationOtp.delete(pendingKey);
						reply.status(401);
						return invalidOtp;
					}
				} else {
					if (!cacheStore.pendingRegistrationOtp.has(pendingKey)) {
						reply.status(401);
						return invalidOtp;
					}
				}
				cacheStore.pendingRegistrationOtp.delete(pendingKey);

				const existingPatients = await findPatientsByPhone(rawPhone, pendingReg.organizationId);
				const matchedExisting =
					existingPatients.find((p) => p.isFamilyHead) ||
					existingPatients.find((p) => p.fullName.trim() !== "Пациент" && p.fullName.trim().length > 0) ||
					existingPatients[0];

				if (matchedExisting) {
					const token = signToken(
						{
							sub: matchedExisting.id,
							organizationId: matchedExisting.organizationId,
							kind: PORTAL_TOKEN_KIND,
							jti: randomUUID(),
						},
						authTokenSecret(),
						PORTAL_TOKEN_TTL_SECONDS,
					);
					return { success: true, token, patientId: matchedExisting.id, isNewPatient: false };
				}

				const newPatient = await withTenantWriteCtx(pendingReg.organizationId, async (tx) => {
					const [created] = await tx
						.insert(patients)
						.values({
							organizationId: pendingReg.organizationId,
							fullName: "Пациент",
							phone: rawPhone,
							status: "active",
							administrativeProfile: normalizePatientAdministrativeProfile(null),
						})
						.returning({ id: patients.id, organizationId: patients.organizationId });
					return created;
				});

				if (!newPatient) {
					reply.status(500);
					return {
						error: "PatientCreationFailed",
						message: "Не удалось создать карточку пациента. Пожалуйста, повторите попытку.",
					};
				}

				const token = signToken(
					{
						sub: newPatient.id,
						organizationId: newPatient.organizationId,
						kind: PORTAL_TOKEN_KIND,
						jti: randomUUID(),
					},
					authTokenSecret(),
					PORTAL_TOKEN_TTL_SECONDS,
				);

				return { success: true, token, patientId: newPatient.id, isNewPatient: true };
			}

			const now = nowDate();

			const candidate = await withTenantWriteCtx(
				patient.organizationId,
				async (tx) => {
					const active = await tx
						.select({
							id: portalOtpCodes.id,
							codeHash: portalOtpCodes.codeHash,
						})
						.from(portalOtpCodes)
						.where(
							and(
								eq(portalOtpCodes.organizationId, patient.organizationId),
								eq(portalOtpCodes.patientId, patient.id),
								eq(portalOtpCodes.deliveryStatus, "sent"),
								isNull(portalOtpCodes.targetEntityType),
								isNull(portalOtpCodes.targetEntityId),
								or(
									isNull(portalOtpCodes.purpose),
									eq(portalOtpCodes.purpose, "portal_login"),
								),
								isNull(portalOtpCodes.consumedAt),
								gte(portalOtpCodes.expiresAt, now),
							),
						)
						.orderBy(desc(portalOtpCodes.createdAt))
						.limit(1);
					const found = active[0];
					if (!found) return null;

					const counted = await tx
						.update(portalOtpCodes)
						.set({ attemptCount: sql`${portalOtpCodes.attemptCount} + 1` })
						.where(
							and(
								eq(portalOtpCodes.id, found.id),
								eq(portalOtpCodes.organizationId, patient.organizationId),
								isNull(portalOtpCodes.consumedAt),
								sql`${portalOtpCodes.attemptCount} < ${policy.maxAttempts}`,
							),
						)
						.returning({ attemptCount: portalOtpCodes.attemptCount });
					if (counted.length === 0) {
						await tx
							.update(portalOtpCodes)
							.set({ consumedAt: now })
							.where(
								and(
									eq(portalOtpCodes.id, found.id),
									eq(portalOtpCodes.organizationId, patient.organizationId),
									isNull(portalOtpCodes.consumedAt),
								),
							);
						return null;
					}
					return found;
				},
			);
			if (!candidate) {
				reply.status(401);
				return invalidOtp;
			}

			if (!(await verifyCredential(code, candidate.codeHash))) {
				reply.status(401);
				return invalidOtp;
			}

			const consumed = await withTenantWriteCtx(patient.organizationId, async (tx) =>
				tx
					.update(portalOtpCodes)
					.set({ consumedAt: now })
					.where(
						and(
							eq(portalOtpCodes.id, candidate.id),
							eq(portalOtpCodes.organizationId, patient.organizationId),
							isNull(portalOtpCodes.consumedAt),
						),
					)
					.returning({ id: portalOtpCodes.id }),
			);
			if (consumed.length !== 1) {
				reply.status(401);
				return invalidOtp;
			}

			const token = signToken(
				{
					sub: patient.id,
					organizationId: patient.organizationId,
					kind: PORTAL_TOKEN_KIND,
					jti: randomUUID(),
				},
				authTokenSecret(),
				PORTAL_TOKEN_TTL_SECONDS,
			);

			return { success: true, token, patientId: patient.id, isNewPatient: false };
		},
	});

	// 2.1. Logout / Session Revocation (Protected)
	definePublicRoute(server, {
		method: "POST",
		path: "/auth/logout",
		handler: async ({ request, reply }) => {
			const authHeader = request.headers.authorization;
			if (!authHeader?.startsWith("Bearer ")) {
				reply.status(401);
				return { error: "Unauthorized", message: "Токен авторизации не предоставлен." };
			}

			const token = authHeader.slice("Bearer ".length).trim();
			if (!token) {
				reply.status(401);
				return { error: "Unauthorized", message: "Токен авторизации не предоставлен." };
			}

			if (
				cacheStore.revokedTokens.has(token) ||
				cacheStore.revokedTokenHashes.has(hashPortalToken(token))
			) {
				reply.status(401);
				return { error: "SessionRevoked", message: "Сессия уже завершена." };
			}

			const payload = verifyToken(token, authTokenSecret());
			if (
				!payload ||
				payload.kind !== PORTAL_TOKEN_KIND ||
				typeof payload.sub !== "string" ||
				typeof payload.organizationId !== "string"
			) {
				reply.status(401);
				return { error: "InvalidToken", message: "Недействительный токен сессии." };
			}

			const patientId = payload.sub;
			const organizationId = payload.organizationId;
			const nowMs = nowEpochMs();
			const nowSeconds = Math.floor(nowMs / 1000);
			const nowDateObj = new Date(nowMs);
			const nowIso = nowDateObj.toISOString();

			await withTenantWriteCtx(organizationId, async (tx) => {
				await persistRevokedToken(
					token,
					patientId,
					organizationId,
					new Date(nowMs + 30 * 24 * 3600 * 1000),
					tx,
					cacheStore,
				);
				cacheStore.revokedBeforeByPatient.set(patientId, nowSeconds);

				const [patientRow] = await tx
					.select({ administrativeProfile: patients.administrativeProfile })
					.from(patients)
					.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)))
					.limit(1);

				if (patientRow) {
					const currentProfile = patientRow.administrativeProfile ?? {};
					await tx
						.update(patients)
						.set({
							administrativeProfile: {
								...currentProfile,
								portalSessionRevokedAt: nowIso,
							},
							updatedAt: nowDateObj,
						})
						.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)));

					await revokePushSubscriptionsForPatient({
						tx,
						organizationId,
						patientId,
						reason: "patient_portal_logout",
					});
				}
			});

			return {
				success: true,
				message: "Сессия завершена.",
				revokedAt: nowIso,
			};
		},
	});
}
