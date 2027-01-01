import crypto from "node:crypto";
import { isDemoEntityId, isDemoOrganizationId, isValidUuid } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	definePublicRoute,
	defineStreamRoute,
	defineTenantMutation,
} from "../../core/routeFactories.js";
import { onTenantTxCommit, withTenantReadCtx } from "../../db/rls.js";
import { patients, systemBackgroundJobs, visits } from "../../db/schema.js";
import { safeLogError } from "../../observability/logger.js";
import { isDevelopmentDemoShowcaseAllowed as isDemoShowcaseMode } from "../../security/bypass.js";
import { deletePublicRouteIndex } from "../../security/publicRouteIndex.js";
import {
	getPatientInitials,
	isValidLanProbeOrigin,
	signPhotoBridgeLanOrigin,
} from "./photoBridgeCrypto.js";
import {
	loadPhotoBridgeSession,
	savePhotoBridgeSessionToDb,
	sessionsMap,
} from "./photoBridgeSessionStore.js";
import {
	createSessionSchema,
	PHOTO_BRIDGE_QUEUE,
	type PhotoBridgeSession,
	tokenParamSchema,
} from "./photoBridgeTypes.js";

export function registerPhotoBridgeSessionRoutes(app: FastifyInstance): void {
	/**
	 * Создание защищенной одноразовой сессии мобильного QR-моста
	 * POST /api/photo-bridge/session
	 * Доступно авторизованному клиническому персоналу
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/photo-bridge/session",
		permission: { anyOf: ["clinical.write", "patients.write"] },
		authOptions: {
			allowClinicTokenWithoutStaff: false,
			requireStaffToken: true,
		},
		handler: async ({ organizationId: orgId, request, reply }) => {
			const parseResult = createSessionSchema.safeParse(request.body);
			if (!parseResult.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры для создания QR-сессии фотопротокола.",
					details: parseResult.error.format(),
				});
			}

			const { patientId, visitId, presetId, slots } = parseResult.data;

			let patientFullName: string | null | undefined;
			const allowDemoFixture = isDemoShowcaseMode() && isDemoOrganizationId(orgId);

			// Только в демо-контуре (isDemoShowcaseMode && isDemoOrganizationId) разрешаем демо-пациента без 404 ошибки и без падения 22P02
			if (
				allowDemoFixture &&
				(isDemoEntityId(patientId) ||
					patientId === "chairside" ||
					patientId === "test")
			) {
				patientFullName = "Демо Пациент";
			} else if (patientId.trim() !== patientId || !isValidUuid(patientId)) {
				return reply.code(404).send({
					error: "PatientNotFound",
					message: "Пациент не найден в текущей организации.",
				});
			} else {
				// Проверка пациента в организации под RLS-контекстом клиники (Tenant Isolation)
				const patient = await withTenantReadCtx(orgId, async (tx) => {
					const [row] = await tx
						.select({ id: patients.id, fullName: patients.fullName })
						.from(patients)
						.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
						.limit(1);
					return row ?? null;
				});

				if (!patient) {
					return reply.code(404).send({
						error: "PatientNotFound",
						message: "Пациент не найден в текущей организации.",
					});
				}
				patientFullName = patient.fullName;
			}

			// Если передан visitId, проверяем его принадлежность без сбоев 22P02
			if (visitId) {
				if (visitId.trim() !== visitId || !isValidUuid(visitId)) {
					if (!allowDemoFixture || (visitId !== "chairside" && visitId !== "test")) {
						return reply.code(404).send({
							error: "VisitNotFound",
							message: "Приём не найден в текущей клинике.",
						});
					}
				} else {
					const visitRow = await withTenantReadCtx(orgId, async (tx) => {
						const [row] = await tx
							.select({ id: visits.id })
							.from(visits)
							.where(
								and(
									eq(visits.id, visitId),
									eq(visits.organizationId, orgId),
									eq(visits.patientId, patientId),
								),
							)
							.limit(1);
						return row ?? null;
					});
					if (!visitRow && !allowDemoFixture) {
						return reply.code(404).send({
							error: "VisitNotFound",
							message: "Приём не найден в текущей клинике.",
						});
					}
				}
			}

			// Генерация криптографически стойкого одноразового токена (TTL 15 минут)
			const token = crypto.randomBytes(16).toString("hex");
			const now = Date.now();
			const ttlMs = 15 * 60 * 1000;
			const expiresAt = now + ttlMs;
			const patientInitials = getPatientInitials(patientFullName);

			const session: PhotoBridgeSession = {
				token,
				organizationId: orgId,
				patientId,
				patientInitials,
				visitId: visitId || null,
				presetId,
				...(slots ? { slots } : {}),
				createdAt: now,
				expiresAt,
				photos: [],
			};

			await savePhotoBridgeSessionToDb(session);

			const uploadPath = `/#photo-bridge?token=${token}`;
			const rawLanOrigin = process.env.DENTE_LAN_PROBE_ORIGIN?.trim() || null;
			const lanProbeOrigin = isValidLanProbeOrigin(rawLanOrigin) ? rawLanOrigin : null;
			const cloudRelayOrigin =
				process.env.DENTE_CLOUD_RELAY_PUBLIC_ORIGIN?.trim() ||
				process.env.CLOUD_RELAY_URL?.trim() ||
				null;
			const baseQrOrigin = cloudRelayOrigin || lanProbeOrigin || "";
			const lanSig = lanProbeOrigin ? signPhotoBridgeLanOrigin(lanProbeOrigin, token) : null;
			const qrQuery = new URLSearchParams({ token });
			if (lanProbeOrigin && lanSig) {
				qrQuery.set("lan", lanProbeOrigin);
				qrQuery.set("sig", lanSig);
			}
			const qrPayloadUrl = baseQrOrigin
				? `${baseQrOrigin.replace(/\/+$/, "")}/#photo-bridge?${qrQuery.toString()}`
				: `/#photo-bridge?${qrQuery.toString()}`;

			return reply.code(201).send({
				success: true,
				token,
				patientInitials,
				expiresAt,
				ttlSeconds: 900,
				uploadPath,
				lanProbeOrigin,
				cloudRelayOrigin,
				qrPayloadUrl,
			});
		},
	});

	/**
	 * Получение статуса сессии по токену для мобильного браузера врача
	 * GET /api/photo-bridge/session/:token
	 * Публичный эндпоинт (врач на личном смартфоне в перчатках без ввода паролей)
	 */
	definePublicRoute(app, {
		method: "GET",
		path: "/api/photo-bridge/session/:token",
		handler: async ({ request, reply }) => {
			const paramParse = tokenParamSchema.safeParse(request.params);
			if (!paramParse.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат токена QR-сессии.",
				});
			}
			const { token } = paramParse.data;
			const session = await loadPhotoBridgeSession(token, request.log);

			if (!session || session.expiresAt <= Date.now()) {
				return reply.code(410).send({
					error: "SessionExpiredOrNotFound",
					message:
						"Сессия QR-загрузки истекла или не найдена. Обновите QR-код на экране компьютера.",
				});
			}

			return reply.send({
				success: true,
				token: session.token,
				patientInitials: session.patientInitials,
				visitId: session.visitId,
				presetId: session.presetId,
				slots: session.slots,
				expiresAt: session.expiresAt,
				photosCount: session.photos.length,
				uploadedPhotos: session.photos,
			});
		},
	});

	/**
	 * Реактивный поллинг для десктопного монитора врача
	 * GET /api/photo-bridge/poll/:token
	 * Возвращает актуальный список фото без ручного F5 (только авторизованной клинике-владельцу)
	 */
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/photo-bridge/poll/:token",
		permission: { anyOf: ["clinical.read", "patients.read"] },
		authOptions: {
			allowClinicTokenWithoutStaff: true,
		},
		handler: async ({ organizationId: orgId, request, reply }) => {
			const paramParse = tokenParamSchema.safeParse(request.params);
			if (!paramParse.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат токена QR-сессии.",
				});
			}
			const { token } = paramParse.data;
			const session = await loadPhotoBridgeSession(token, request.log);

			if (!session || session.expiresAt <= Date.now()) {
				return reply.code(410).send({
					error: "SessionExpiredOrNotFound",
					message: "Сессия QR-загрузки истекла.",
				});
			}

			if (session.organizationId !== orgId) {
				return reply.code(403).send({
					error: "Forbidden",
					message: "Доступ к QR-сессии другой клиники запрещён.",
				});
			}

			return reply.send({
				success: true,
				count: session.photos.length,
				photos: session.photos,
				expiresAt: session.expiresAt,
			});
		},
	});

	/**
	 * Завершение сессии при закрытии модалки врачом
	 * DELETE /api/photo-bridge/session/:token
	 */
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/photo-bridge/session/:token",
		permission: { anyOf: ["clinical.write", "patients.write"] },
		authOptions: {
			allowClinicTokenWithoutStaff: false,
			requireStaffToken: true,
		},
		idempotency: "exempt_idempotent_put_or_delete",
		handler: async ({ tx, organizationId, request, reply }) => {
			const paramParse = tokenParamSchema.safeParse(request.params);
			if (!paramParse.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Некорректный формат токена QR-сессии.",
				};
			}
			const { token } = paramParse.data;
			// Never call loadPhotoBridgeSession inside defineTenantMutation's open ALS tx (avoids PUBLIC_ROUTE_INDEX_NESTED_TX 500 on cold cache).
			const cached = sessionsMap.get(token);
			if (cached && cached.organizationId !== organizationId) {
				reply.code(403);
				return {
					error: "Forbidden",
					message: "Завершение QR-сессии другой клиники запрещено.",
				};
			}

			const removedRows = await tx
				.delete(systemBackgroundJobs)
				.where(
					and(
						eq(systemBackgroundJobs.organizationId, organizationId),
						eq(systemBackgroundJobs.queueName, PHOTO_BRIDGE_QUEUE),
						eq(systemBackgroundJobs.taskName, token),
					),
				)
				.returning({ id: systemBackgroundJobs.id });
			const cachedMatchesOrg =
				cached?.organizationId === organizationId && sessionsMap.has(token);
			const deleted = removedRows.length > 0 || cachedMatchesOrg;
			onTenantTxCommit(async () => {
				sessionsMap.delete(token);
				if (deleted) {
					try {
						await deletePublicRouteIndex(
							"photo_bridge_session",
							token,
							organizationId,
						);
					} catch (err) {
						request.log.warn(
							{ err: safeLogError(err), token },
							"[photo-bridge] Failed to remove public route index on session close",
						);
					}
				}
			});

			return {
				success: true,
				deleted,
			};
		},
	});
}
