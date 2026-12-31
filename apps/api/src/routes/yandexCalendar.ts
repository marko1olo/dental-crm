import { and, eq } from "drizzle-orm";
import { safeLogError } from "../observability/logger.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	anonymizePatientName,
	anonymizePatientForCalendar,
	buildGoogleCalendarSubscriptionUrl,
	buildWebcalUrl,
	buildYandexCalendarSubscriptionUrl,
	escapeIcalText,
	foldIcalLine,
	formatIcalDateTime,
	generateDoctorIcsFeed,
	generateIcsCalendar,
	isValidUuid,
	validateIcsRFC5545,
	type IcalAppointmentItem,
} from "@dental/shared";
import {
	definePublicRoute,
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../core/routeFactories.js";
import type { TenantDb } from "../db/client.js";
import { withTenantReadCtx } from "../db/rls.js";
import { resolveSafePublicOrigin } from "../lib/publicOrigin.js";
import {
	appointments,
	chairs,
	patients,
	users,
	yandexCalendarSyncs,
} from "../db/schema.js";
import { authTokenSecret } from "../security/authSecret.js";
import type { VerifiedPrincipal } from "../security/unifiedAuthPerimeter.js";
import { signToken, verifyToken } from "../utils/cryptoHelper.js";
import {
	buildIntegrationAuthMessageRu,
	evaluateStoredIntegrationHealth,
	isStoredTokenMarkedRevoked,
	isTokenExpiredAt,
	parseTokenExpiryIso,
} from "./integrations/integrationAuthHealth.js";

// Re-export shared functions for module and test backward compatibility
export {
	anonymizePatientName,
	anonymizePatientForCalendar,
	escapeIcalText,
	formatIcalDateTime,
	foldIcalLine,
	generateDoctorIcsFeed,
	generateIcsCalendar,
	validateIcsRFC5545,
	buildWebcalUrl,
	buildYandexCalendarSubscriptionUrl,
	buildGoogleCalendarSubscriptionUrl,
	type IcalAppointmentItem,
};

const SettingsSchema = z
	.object({
		yandexCalendarId: z.string().nullable(),
		yandexCalendarToken: z
			.union([z.string(), z.record(z.string(), z.unknown())])
			.nullable(),
	})
	.strict();

interface TokenPayload {
	userId?: string;
	doctorId?: string;
	organizationId?: string;
	v?: number;
}

interface DoctorTokenMeta {
	tokenVersion?: number | undefined;
	rotatedAt?: string | undefined;
	lastAccessedAt?: string | undefined;
	oauthToken?: string | undefined;
	[key: string]: unknown;
}

function extractDoctorTokenMeta(raw: unknown): DoctorTokenMeta {
	if (raw && typeof raw === "object" && !Array.isArray(raw)) {
		const meta: DoctorTokenMeta = {};
		for (const [k, v] of Object.entries(raw)) {
			meta[k] = v;
		}
		const tv = Reflect.get(raw, "tokenVersion");
		if (typeof tv === "number") meta.tokenVersion = tv;
		const ra = Reflect.get(raw, "rotatedAt");
		if (typeof ra === "string") meta.rotatedAt = ra;
		const la = Reflect.get(raw, "lastAccessedAt");
		if (typeof la === "string") meta.lastAccessedAt = la;
		const ot = Reflect.get(raw, "oauthToken");
		if (typeof ot === "string") meta.oauthToken = ot;
		return meta;
	}
	if (typeof raw === "string" && raw.trim().length > 0) {
		return { oauthToken: raw };
	}
	return {};
}

function parseTokenPayload(raw: unknown): TokenPayload | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const userId = Reflect.get(raw, "userId");
	const doctorId = Reflect.get(raw, "doctorId");
	const organizationId = Reflect.get(raw, "organizationId");
	const v = Reflect.get(raw, "v");
	return {
		...(typeof userId === "string" ? { userId } : {}),
		...(typeof doctorId === "string" ? { doctorId } : {}),
		...(typeof organizationId === "string" ? { organizationId } : {}),
		...(typeof v === "number" ? { v } : {}),
	};
}

/**
 * Поиск доктора по криптографическому токену подписки iCal.
 * Защита от утечек: доступ разрешён ИСКЛЮЧИТЕЛЬНО по валидному HMAC-подписанному
 * токену с совпадением активной версии (мгновенный отзыв при ротации).
 * Fallback-поиск по незащищённым UUID полностью удален.
 */
export async function lookupDoctorByIcalToken(rawToken: string | null | undefined): Promise<{
	doctorId: string;
	organizationId: string;
	doctorName: string;
	tokenVersion: number;
} | null> {
	if (!rawToken || typeof rawToken !== "string") return null;
	const clean = rawToken.replace(/\.ics$/i, "").trim();
	if (!clean) return null;

	// 1. Проверка валидности криптографической HMAC-подписи (без обращения к БД)
	const secret = authTokenSecret();
	const payload = parseTokenPayload(verifyToken(clean, secret));

	if (
		!payload ||
		!(payload.doctorId || payload.userId) ||
		!payload.organizationId
	) {
		return null;
	}

	const targetDoctorId = payload.doctorId || payload.userId;
	const targetOrgId = payload.organizationId;
	if (!targetDoctorId || !targetOrgId) return null;
	const doctorId: string = targetDoctorId;
	const orgId: string = targetOrgId;

	return withTenantReadCtx(orgId, async (tx) => {
		// 2. Чтение пользователя и проверка актуальности версии токена
		const user = await tx
			.select({
				id: users.id,
				organizationId: users.organizationId,
				fullName: users.fullName,
				isActive: users.isActive,
				yandexCalendarToken: users.yandexCalendarToken,
			})
			.from(users)
			.where(
				and(
					eq(users.id, doctorId),
					eq(users.organizationId, orgId),
				),
			)
			.then((r) => r[0]);

		if (!user || !user.isActive) {
			return null;
		}

		const tokenMeta = extractDoctorTokenMeta(user.yandexCalendarToken);
		const activeVersion = tokenMeta.tokenVersion ?? 1;
		const tokenVersion = payload.v ?? 1;

		// Если токен был отозван через ротацию, старый токен отклоняется
		if (tokenVersion < activeVersion) {
			return null;
		}

		return {
			doctorId: user.id,
			organizationId: user.organizationId,
			doctorName: user.fullName,
			tokenVersion: activeVersion,
		};
	});
}

/**
 * Генерация защищенного токена подписки на iCal расписание врача.
 */
export function generateDoctorIcalToken(params: {
	doctorId: string;
	organizationId: string;
	tokenVersion: number;
	expiresInSeconds?: number;
}): string {
	const { doctorId, organizationId, tokenVersion, expiresInSeconds = 365 * 24 * 3600 } = params;
	return signToken(
		{
			userId: doctorId,
			doctorId,
			organizationId,
			v: tokenVersion,
		},
		authTokenSecret(),
		expiresInSeconds,
	);
}

/**
 * Обработчик выдачи RFC 5545 .ics файла расписания врача.
 */
async function handleIcalFeedRequest(
	request: FastifyRequest,
	reply: FastifyReply,
) {
	try {
		const rawParams = request.params;
		const rawToken =
			typeof rawParams === "object" && rawParams !== null && "token" in rawParams && typeof rawParams.token === "string"
				? rawParams.token
				: "";
		const cleanToken = rawToken.replace(/\.ics$/i, "").trim();

		if (!cleanToken) {
			return reply.code(400).send({
				error: "InvalidToken",
				message: "Токен расписания не указан.",
			});
		}

		const doctor = await lookupDoctorByIcalToken(cleanToken);

		if (!doctor) {
			return reply.code(404).send({
				error: "DoctorScheduleNotFound",
				message: "Расписание врача не найдено, доступ заблокирован или ссылка устарела после ротации.",
			});
		}

		const rows = await withTenantReadCtx(doctor.organizationId, async (tx) => {
			return tx
				.select({
					id: appointments.id,
					startsAt: appointments.startsAt,
					endsAt: appointments.endsAt,
					status: appointments.status,
					reason: appointments.reason,
					patientFullName: patients.fullName,
					patientNotes: patients.notes,
					chairName: chairs.name,
				})
				.from(appointments)
				.leftJoin(patients, eq(appointments.patientId, patients.id))
				.leftJoin(chairs, eq(appointments.chairId, chairs.id))
				.where(
					and(
						eq(appointments.organizationId, doctor.organizationId),
						eq(appointments.doctorUserId, doctor.doctorId),
					),
				)
				.orderBy(appointments.startsAt);
		});

		const items: IcalAppointmentItem[] = rows.map((r) => {
			// Досье S53-D1 (P1): это ПУБЛИЧНЫЙ iCal-фид по подписной ссылке —
			// PHI запрещён. Номер карты пациента и другие PHI вырезаны;
			// диагноз/причина санитизируются в generateDoctorIcsFeed
			// (sanitizeClinicalReasonForCalendar), ФИО анонимизируется флагом.
			return {
				id: r.id,
				startsAt: r.startsAt,
				endsAt: r.endsAt,
				status: r.status,
				reason: r.reason,
				chairName: r.chairName,
				patientFullName: r.patientFullName,
				patientCardNumber: null,
				isEmergency: false,
				sequence: 0,
			};
		});

		const ics = generateDoctorIcsFeed({
			doctorName: doctor.doctorName,
			appointments: items,
			refreshIntervalMinutes: 15,
			alarmMinutesBefore: 15,
			includeAlarms: true,
			anonymizePatient: true,
			includeCardNumber: false,
		});

		return reply
			.code(200)
			.header("Content-Type", "text/calendar; charset=utf-8")
			.header(
				"Content-Disposition",
				`inline; filename="doctor-schedule-${doctor.doctorId}.ics"`,
			)
			.header(
				"Cache-Control",
				"no-cache, no-store, max-age=0, must-revalidate",
			)
			.send(ics);
	} catch (error: unknown) {
		request.log.error({ err: safeLogError(error) }, "Failed to export iCal schedule feed");
		return reply.status(500).send({
			error: "InternalServerError",
			message: "Ошибка при формировании iCal-расписания.",
		});
	}
}

const doctorIdOptionalParamsSchema = z
	.object({
		doctorId: z.string().optional(),
	})
	.strict();

function buildSafeWebcalUrl(
	request: FastifyRequest,
	feedPath: string,
): string | null {
	const safeOrigin = resolveSafePublicOrigin(request, {
		allowLocalhostFallback: false,
	});
	if (!safeOrigin) return null;
	const webcal = buildWebcalUrl(feedPath, safeOrigin);
	return webcal || null;
}

export async function registerYandexCalendarRoutes(app: FastifyInstance) {
	// OAuth URL для Яндекс.Календаря
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/integrations/yandex-calendar/auth",
		permission: "schedule.read",
		authOptions: {
			requireStaffToken: true,
		},
		handler: async ({ request, reply }) => {
			try {
				const clientId = (process.env.YANDEX_CALENDAR_CLIENT_ID || "").trim();
				if (!clientId) {
					return reply.code(501).send({
						error: "YandexCalendarNotConfigured",
						configured: false,
						connected: false,
						icsFeedAvailable: true,
						message:
							"Подключение Яндекс Календаря не настроено: укажите YANDEX_CALENDAR_CLIENT_ID. Сейчас доступна подписка на расписание по ссылке .ics.",
					});
				}
				const redirectUri = (process.env.YANDEX_CALENDAR_REDIRECT_URI || "").trim();
				const query = new URLSearchParams({
					response_type: "code",
					client_id: clientId,
					...(redirectUri ? { redirect_uri: redirectUri } : {}),
				});
				return {
					authUrl: `https://oauth.yandex.ru/authorize?${query.toString()}`,
					configured: true,
					connected: false,
				};
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Ошибка при получении параметров авторизации Яндекс.Календаря.",
				});
			}
		},
	});

	// Сохранение настроек Яндекс.Календаря для врача
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/integrations/yandex-calendar/settings",
		permission: { anyOf: ["schedule.write", "settings.write"] },
		authOptions: {
			requireStaffToken: true,
		},
		idempotency: "optional_header",
		handler: async ({ tx, principal, organizationId: orgId, request, reply }) => {
			const staffId = principal.userId;
			if (!staffId) {
				return reply.code(401).send({
					error: "StaffAuthRequired",
					message: "Требуется вход сотрудника.",
				});
			}

			const parsed = SettingsSchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "InvalidPayload",
					message: "Некорректные параметры настроек Яндекс.Календаря.",
				});
			}
			const body = parsed.data;

			const [existingUser] = await tx
				.select({ yandexCalendarToken: users.yandexCalendarToken })
				.from(users)
				.where(and(eq(users.id, staffId), eq(users.organizationId, orgId)))
				.limit(1);

			const prevMeta = extractDoctorTokenMeta(existingUser?.yandexCalendarToken);
			let nextTokenValue: unknown = body.yandexCalendarToken;

			if (body.yandexCalendarToken === null) {
				nextTokenValue =
					prevMeta.tokenVersion !== undefined || prevMeta.rotatedAt !== undefined
						? {
								...(prevMeta.tokenVersion !== undefined
									? { tokenVersion: prevMeta.tokenVersion }
									: {}),
								...(prevMeta.rotatedAt !== undefined
									? { rotatedAt: prevMeta.rotatedAt }
									: {}),
							}
						: null;
			} else if (typeof body.yandexCalendarToken === "string") {
				nextTokenValue =
					prevMeta.tokenVersion !== undefined || prevMeta.rotatedAt !== undefined
						? {
								...prevMeta,
								oauthToken: body.yandexCalendarToken,
							}
						: body.yandexCalendarToken;
			} else {
				nextTokenValue = {
					...prevMeta,
					...body.yandexCalendarToken,
				};
			}

			await tx
				.update(users)
				.set({
					yandexCalendarId: body.yandexCalendarId,
					yandexCalendarToken: nextTokenValue,
				})
				.where(and(eq(users.id, staffId), eq(users.organizationId, orgId)));

			return { success: true };
		},
	});

	// Список синхронизаций с Яндекс Календарём
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/integrations/yandex-calendar-syncs",
		permission: "schedule.read",
		authOptions: {
			requireStaffToken: true,
		},
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			try {
				const syncs = await tx
					.select({
						id: yandexCalendarSyncs.id,
						organizationId: yandexCalendarSyncs.organizationId,
						doctorName: users.fullName,
						yandexCalendarId: yandexCalendarSyncs.yandexCalendarId,
						syncStatus: yandexCalendarSyncs.syncStatus,
						lastSyncedAt: yandexCalendarSyncs.lastSyncAt,
						errorMessage: yandexCalendarSyncs.errorMessage,
						yandexCalendarToken: users.yandexCalendarToken,
					})
					.from(yandexCalendarSyncs)
					.innerJoin(users, eq(yandexCalendarSyncs.doctorId, users.id))
					.where(eq(yandexCalendarSyncs.organizationId, orgId));

				return syncs.map((row) => {
					const tokenExpiresAt = parseTokenExpiryIso(row.yandexCalendarToken);
					const revoked = isStoredTokenMarkedRevoked(row.yandexCalendarToken);
					const hasCredential = Boolean(row.yandexCalendarToken);
					const authHealth = evaluateStoredIntegrationHealth({
						isConfigured: Boolean(row.yandexCalendarId),
						hasCredential,
						tokenExpiresAt,
						lastAuthStatus: row.syncStatus,
						revoked,
						integrationName: "Яндекс Календарь",
					});

					const effectiveStatus = authHealth.needsReauth
						? authHealth.connectionStatus
						: authHealth.connectionStatus === "network_error"
							? "network_error"
							: row.syncStatus;

					return {
						id: row.id,
						organizationId: row.organizationId,
						doctorName: row.doctorName,
						yandexCalendarId: row.yandexCalendarId,
						syncStatus: effectiveStatus,
						connectionStatus: authHealth.connectionStatus,
						needsReauth: authHealth.needsReauth,
						retryable: authHealth.retryable,
						tokenExpiresAt: authHealth.tokenExpiresAt,
						statusMessageRu: authHealth.needsReauth
							? authHealth.statusMessageRu
							: row.errorMessage ?? authHealth.statusMessageRu,
						lastSyncedAt: row.lastSyncedAt,
					};
				});
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Ошибка при получении статусов синхронизации Яндекс.Календаря.",
				});
			}
		},
	});

	// Ручной запуск синхронизации
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/integrations/yandex-calendar/sync",
		permission: { anyOf: ["schedule.write", "settings.write"] },
		authOptions: {
			requireStaffToken: true,
		},
		idempotency: "optional_header",
		onHandlerError: async (err, reply) => {
			reply.log.error({ err: safeLogError(err) }, "Raw DB error sanitized");
			await reply.status(500).send({
				error: "InternalServerError",
				message: "Ошибка при синхронизации с Яндекс.Календарем.",
			});
			return true;
		},
		handler: async ({ tx, principal, organizationId: orgId, reply }) => {
			const staffId = principal.userId;
				if (!staffId) {
					return reply.code(401).send({
						error: "StaffAuthRequired",
						message: "Требуется вход сотрудника.",
					});
				}

				const [staffInfo] = await tx
					.select({
						yandexCalendarId: users.yandexCalendarId,
						yandexCalendarToken: users.yandexCalendarToken,
					})
					.from(users)
					.where(and(eq(users.id, staffId), eq(users.organizationId, orgId)));

				if (!staffInfo?.yandexCalendarId || !staffInfo?.yandexCalendarToken) {
					return reply.code(400).send({
						error: "YandexCalendarNotConnected",
						needsReauth: false,
						status: "not_configured",
						message: "Яндекс Календарь не подключён для этого сотрудника.",
					});
				}

				const tokenExpiresAt = parseTokenExpiryIso(staffInfo.yandexCalendarToken);
				const tokenRevoked = isStoredTokenMarkedRevoked(staffInfo.yandexCalendarToken);
				const tokenExpired = isTokenExpiredAt(tokenExpiresAt);

				const [existingSync] = await tx
					.select({ id: yandexCalendarSyncs.id })
					.from(yandexCalendarSyncs)
					.where(
						and(
							eq(yandexCalendarSyncs.organizationId, orgId),
							eq(yandexCalendarSyncs.doctorId, staffId),
						),
					);

				if (tokenExpired || tokenRevoked) {
					const nextStatus = tokenExpired ? "expired" : "reauth_required";
					const message = buildIntegrationAuthMessageRu({
						status: nextStatus,
						integrationName: "Яндекс Календарь",
						expiresAtIso: tokenExpiresAt,
					});
					if (existingSync) {
						await tx
							.update(yandexCalendarSyncs)
							.set({
								yandexCalendarId: staffInfo.yandexCalendarId,
								syncStatus: nextStatus,
								errorMessage: message,
							})
							.where(
								and(
									eq(yandexCalendarSyncs.id, existingSync.id),
									eq(yandexCalendarSyncs.organizationId, orgId),
								),
							);
					} else {
						await tx.insert(yandexCalendarSyncs).values({
							organizationId: orgId,
							doctorId: staffId,
							yandexCalendarId: staffInfo.yandexCalendarId,
							syncStatus: nextStatus,
							errorMessage: message,
						});
					}
					// dente-allow-tx-reply: intentionally persists syncStatus (expired/reauth_required) before returning 401
					return reply.code(401).send({
						error: "YandexCalendarReauthRequired",
						status: nextStatus,
						needsReauth: true,
						tokenExpiresAt,
						message,
					});
				}

				const notConfiguredMessage =
					"Прямая синхронизация с Яндекс Календарём не подключена. Используйте подписку на расписание по ссылке .ics (обновляется по графику Яндекса).";
				if (existingSync) {
					await tx
						.update(yandexCalendarSyncs)
						.set({
							yandexCalendarId: staffInfo.yandexCalendarId,
							syncStatus: "not_configured",
							errorMessage: notConfiguredMessage,
						})
						.where(
							and(
								eq(yandexCalendarSyncs.id, existingSync.id),
								eq(yandexCalendarSyncs.organizationId, orgId),
							),
						);
				} else {
					await tx.insert(yandexCalendarSyncs).values({
						organizationId: orgId,
						doctorId: staffId,
						yandexCalendarId: staffInfo.yandexCalendarId,
						syncStatus: "not_configured",
						errorMessage: notConfiguredMessage,
					});
				}

				const prevMeta = extractDoctorTokenMeta(staffInfo.yandexCalendarToken);
				const icsToken = generateDoctorIcalToken({
					doctorId: staffId,
					organizationId: orgId,
					tokenVersion: prevMeta.tokenVersion ?? 1,
				});

				// dente-allow-tx-reply: intentionally persists syncStatus (not_configured) before returning 501
				return reply.code(501).send({
					error: "YandexCalendarSyncNotConfigured",
					status: "not_configured",
					needsReauth: false,
					connected: false,
					icsFeedAvailable: true,
					icsFeedUrl: `/api/schedule/ical/doctor/${icsToken}.ics`,
					message: notConfiguredMessage,
				});
		},
	});

	// Получение защищенной ссылки на iCal фид для конкретного врача (доступно врачу или владельцу)
	// (2FP-дубль GET /api/integrations/yandex-calendar/feed-url удалён)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/schedule/ical/doctor/:doctorId/feed-url",
		permission: "schedule.read",
		authOptions: {
			requireStaffToken: true,
		},
		paramsSchema: doctorIdOptionalParamsSchema,
		handler: async ({ tx, principal, organizationId: orgId, params, request, reply }) => {
			const staffId = principal.userId;
			if (!staffId) {
				return reply.code(401).send({
					error: "StaffAuthRequired",
					message: "Требуется вход сотрудника.",
				});
			}

			const targetDoctorId = params.doctorId || staffId;
			if (targetDoctorId.trim() !== targetDoctorId || !isValidUuid(targetDoctorId)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор врача (ожидается UUID).",
				});
			}

			// Проверка прав: только сам врач или администратор/владелец
			const isSelf = staffId === targetDoctorId;
			const isPrivileged =
				principal.role === "owner" ||
				principal.role === "admin" ||
				principal.role === "administrator";
			if (!isSelf && !isPrivileged) {
				return reply.code(403).send({
					error: "Forbidden",
					message: "Недостаточно прав для получения ссылки на расписание другого врача.",
				});
			}

			const targetUser = await tx
				.select({
					id: users.id,
					fullName: users.fullName,
					isActive: users.isActive,
					yandexCalendarToken: users.yandexCalendarToken,
				})
				.from(users)
				.where(
					and(
						eq(users.id, targetDoctorId),
						eq(users.organizationId, orgId),
					),
				)
				.then((r) => r[0]);

			if (!targetUser || !targetUser.isActive) {
				return reply.code(404).send({
					error: "DoctorNotFound",
					message: "Врач не найден или не активен в этой организации.",
				});
			}

			const tokenMeta = extractDoctorTokenMeta(targetUser.yandexCalendarToken);
			const version = tokenMeta.tokenVersion ?? 1;

			const token = generateDoctorIcalToken({
				doctorId: targetUser.id,
				organizationId: orgId,
				tokenVersion: version,
			});

			const feedPath = `/api/schedule/ical/doctor/${token}.ics`;
			return {
				doctorId: targetUser.id,
				doctorName: targetUser.fullName,
				feedUrl: feedPath,
				webcalUrl: buildSafeWebcalUrl(request, feedPath),
				tokenVersion: version,
				tokenCreatedAt: tokenMeta.rotatedAt || null,
			};
		},
	});

	async function performDoctorIcalRotate(
		tx: TenantDb,
		request: FastifyRequest,
		reply: FastifyReply,
		principal: VerifiedPrincipal,
		targetDoctorId: string,
	) {
		const staffId = principal.userId;
		const orgId = principal.organizationId;
		if (!staffId || !orgId) return;
		if (targetDoctorId.trim() !== targetDoctorId || !isValidUuid(targetDoctorId)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный идентификатор врача (ожидается UUID).",
			});
		}

		const isSelf = staffId === targetDoctorId;
		const isPrivileged =
			principal.role === "owner" ||
			principal.role === "admin" ||
			principal.role === "administrator";
		if (!isSelf && !isPrivileged) {
			return reply.code(403).send({
				error: "Forbidden",
				message: "Недостаточно прав для ротации ссылки расписания другого врача.",
			});
		}

		const [targetUser] = await tx
			.select({
				id: users.id,
				fullName: users.fullName,
				isActive: users.isActive,
				yandexCalendarToken: users.yandexCalendarToken,
			})
			.from(users)
			.where(
				and(
					eq(users.id, targetDoctorId),
					eq(users.organizationId, orgId),
				),
			);

		if (!targetUser || !targetUser.isActive) {
			return reply.code(404).send({
				error: "DoctorNotFound",
				message: "Врач не найден в организации.",
			});
		}

		const prevMeta = extractDoctorTokenMeta(targetUser.yandexCalendarToken);
		const newVersion = (prevMeta.tokenVersion ?? 1) + 1;
		const rotatedAt = new Date().toISOString();

		const newMeta: DoctorTokenMeta = {
			...prevMeta,
			tokenVersion: newVersion,
			rotatedAt,
		};

		await tx
			.update(users)
			.set({
				yandexCalendarToken: newMeta,
			})
			.where(
				and(
					eq(users.id, targetDoctorId),
					eq(users.organizationId, orgId),
				),
			);

		const newToken = generateDoctorIcalToken({
			doctorId: targetDoctorId,
			organizationId: orgId,
			tokenVersion: newVersion,
		});

		const feedPath = `/api/schedule/ical/doctor/${newToken}.ics`;

		return {
			success: true,
			message: "Ссылка подписки отозвана. Выпущена новая ссылка доступа.",
			doctorId: targetDoctorId,
			doctorName: targetUser.fullName,
			feedUrl: feedPath,
			webcalUrl: buildSafeWebcalUrl(request, feedPath),
			tokenVersion: newVersion,
			rotatedAt,
		};
	}

	// Мгновенная ротация токена подписки iCal (при компрометации ссылки)
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/schedule/ical/doctor/:doctorId/rotate",
		permission: { anyOf: ["schedule.write", "settings.write", "schedule.read"] },
		authOptions: {
			requireStaffToken: true,
		},
		idempotency: "optional_header",
		paramsSchema: doctorIdOptionalParamsSchema,
		handler: async ({ tx, principal, params, request, reply }) => {
			const targetDoctorId = params.doctorId || principal.userId || "";
			return performDoctorIcalRotate(tx, request, reply, principal, targetDoctorId);
		},
	});

	// Ротация для текущего пользователя
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/schedule/ical/rotate",
		permission: { anyOf: ["schedule.write", "settings.write", "schedule.read"] },
		authOptions: {
			requireStaffToken: true,
		},
		idempotency: "optional_header",
		handler: async ({ tx, principal, request, reply }) => {
			const targetDoctorId = principal.userId || "";
			return performDoctorIcalRotate(tx, request, reply, principal, targetDoctorId);
		},
	});

	// RFC 5545 iCalendar endpoint: /api/schedule/ical/doctor/:token (.ics)
	definePublicRoute(app, {
		method: "GET",
		path: "/api/schedule/ical/doctor/:token",
		handler: async ({ request, reply }) => handleIcalFeedRequest(request, reply),
	});

	// RFC 5545 iCalendar endpoint: /api/schedule/ical/:token (.ics) (legacy alias)
	definePublicRoute(app, {
		method: "GET",
		path: "/api/schedule/ical/:token",
		handler: async ({ request, reply }) => handleIcalFeedRequest(request, reply),
	});
}
