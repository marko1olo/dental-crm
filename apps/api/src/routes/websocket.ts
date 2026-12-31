/**
 * websocket.ts — эндпоинт живых обновлений /api/ws/schedule.
 *
 * ЧТО БЫЛО СЛОМАНО
 * Плагин @fastify/websocket нигде не регистрировался, маршрута /api/ws/schedule
 * не существовало (проверено: HTTP 404 на рукопожатии), а wsBroker.addClient
 * не вызывался ни из одного файла. То есть набор клиентов в брокере всегда был
 * пуст, и все 27 вызовов wsBroker.broadcast* в 11 файлах ничего никому не
 * отправляли. Живых обновлений в продукте не было вообще, хотя интерфейс на
 * них рассчитан: баланс семейного кошелька, расписание, канбан заявок,
 * одонтограмма и омниканальный инбокс подписаны на сообщения брокера.
 *
 * Практическое следствие для клиники: два администратора, работающие в
 * расписании одновременно, не видят действий друг друга до перезагрузки
 * страницы — прямой путь к двойной записи на один слот.
 *
 * КАК ЗДЕСЬ РЕШЕНА АВТОРИЗАЦИЯ
 * Браузерный WebSocket не умеет ставить заголовки, поэтому обычные
 * x-dente-clinic-token / x-dente-staff-token в рукопожатие не попадают.
 * Токен НЕ передаётся в query-строке: строка запроса попадает в журналы
 * доступа, в историю браузера и в Referer, а по правилам проекта токены
 * нигде не должны сохраняться. Вместо этого клиент после открытия сокета
 * присылает первым кадром сообщение AUTH с токенами, и организация
 * определяется тем же проверенным путём, что и в HTTP — getRequestIdentity
 * по подписанным токенам. До успешной авторизации соединение ничего не
 * получает и закрывается по таймауту.
 */
import { isValidUuid } from "@dental/shared";
import fastifyWebsocket from "@fastify/websocket";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { WebSocket } from "ws";
import {
	getRequestIdentity,
	resolveIdentityFromTokens,
} from "../security/identity.js";
import { verifyTokenWithKeyRing } from "../security/keyRing.js";
import { recordMedicalRecordAccessAudit } from "../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../security/medicalSecrecyWarden.js";
import { wsBroker } from "../services/websocketBroker.js";
import {
	hashPortalToken,
	isPortalTokenRevokedInDb,
	portalRevokedBeforeByPatient,
	revokedPortalTokenHashes,
	revokedPortalTokens,
} from "./portal/portalAuthStore.js";
import { PORTAL_TOKEN_KIND } from "./portal/types.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";

const wsRoutesLog = createApiLogger("websocketRoutes");

/** Сколько ждать кадр AUTH перед закрытием соединения. */
const AUTH_TIMEOUT_MS = 10_000;

/** Коды закрытия из приватного диапазона 4000-4999. */
const CLOSE_AUTH_TIMEOUT = 4408;
const CLOSE_UNAUTHORIZED = 4401;

function isStrictUuid(value: string): boolean {
	return value.trim() === value && isValidUuid(value);
}

const CLINICAL_CHANGELOG_KINDS = new Set<string>([
	"visit",
	"visit_diary",
	"odontogram_state",
	"treatment_plan",
	"treatment_item",
	"clinical_task",
	"imaging_study",
	"xray_scan",
	"dicom_study",
	"attachment",
	"audit_event",
	"staff_session",
	"user",
]);

const MAX_CLIENT_AUDIT_BATCH = 50;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Определяет организацию по токенам из кадра AUTH.
 *
 * Переиспользуется resolveIdentityFromTokens, а не переписывается проверка подписи:
 * там уже реализованы правила, которые легко потерять при копировании —
 * токен сотрудника обязан относиться к той же организации, что и токен
 * кабинета, а послабление x-organization-id включается только явным
 * DENTE_DEV_ALLOW_HEADER_ORG. Заголовок организации сюда намеренно не
 * передаётся, поэтому этой лазейки у сокета нет даже в разработке.
 */
function identityFromTokens(clinicToken: unknown, staffToken: unknown) {
	const cToken =
		typeof clinicToken === "string" && clinicToken.trim()
			? clinicToken.trim()
			: null;
	const sToken =
		typeof staffToken === "string" && staffToken.trim()
			? staffToken.trim()
			: null;
	return resolveIdentityFromTokens(cToken, sToken);
}

/**
 * Проверяет подлинность токена пациента (портал / мобильный кабинет).
 * Гарантирует привязку сокета строго к verified organizationId и patientId из токена.
 */
async function verifyPortalAuthToken(token: unknown): Promise<{ organizationId: string; patientId: string } | null> {
	if (typeof token !== "string" || !token.trim()) return null;
	const trimmed = token.trim();
	if (revokedPortalTokens.has(trimmed) || revokedPortalTokenHashes.has(hashPortalToken(trimmed))) {
		return null;
	}
	let payload: Record<string, unknown> | null = null;
	try {
		payload = verifyTokenWithKeyRing(trimmed);
	} catch (err: unknown) {
		wsRoutesLog.warn(
			{ err: safeLogError(err) },
			"Failed to verify portal WebSocket auth token",
		);
		return null;
	}
	if (
		!payload ||
		payload.kind !== PORTAL_TOKEN_KIND ||
		typeof payload.sub !== "string" ||
		typeof payload.organizationId !== "string"
	) {
		return null;
	}
	const revokedBefore = portalRevokedBeforeByPatient.get(payload.sub);
	if (revokedBefore && typeof payload.iat === "number" && payload.iat <= revokedBefore) {
		return null;
	}
	if (await isPortalTokenRevokedInDb(trimmed, payload.organizationId)) {
		return null;
	}
	return { organizationId: payload.organizationId, patientId: payload.sub };
}

const closedWebsocketServers = new WeakSet<object>();

/**
 * Регистрирует `@fastify/websocket` ровно один раз на экземпляре Fastify
 * с идемпотентным хуком `preClose`: в Fastify 5 плагин наследуется всеми
 * дочерними `app.register(...)` контекстами, и штатный `defaultPreClose`
 * повторно вызывает `wss.close(done)` на одном и том же WebSocketServer
 * (`MaxListenersExceededWarning: 11 close listeners added`).
 */
export async function ensureFastifyWebsocketRegistered(
	app: FastifyInstance,
): Promise<void> {
	if (app.hasRequestDecorator("ws")) {
		return;
	}
	await app.register(fastifyWebsocket, {
		options: {
			// Кадры здесь маленькие (JSON-уведомления / аудиочанки), большой лимит не нужен
			// и только расширяет поверхность для злоупотреблений.
			maxPayload: 1024 * 1024,
		},
		preClose(done) {
			const server = app.websocketServer;
			if (!server || closedWebsocketServers.has(server)) {
				done();
				return;
			}
			closedWebsocketServers.add(server);
			if (server.clients) {
				for (const client of server.clients) {
					client.close();
				}
			}
			server.close(() => done());
		},
	});
}

export async function registerWebsocketRoutes(app: FastifyInstance) {
	await ensureFastifyWebsocketRegistered(app);

	wsBroker.startHeartbeat(30_000);
	if (
		process.env.VALKEY_URL ||
		process.env.REDIS_URL ||
		process.env.DATABASE_DIRECT_URL ||
		process.env.DATABASE_URL
	) {
		void wsBroker.startPubSubBridge(process.env).catch((err: unknown) => {
			app.log.warn({ err }, "Failed to initialize wsBroker cross-instance Pub/Sub bridge");
		});
	}
	app.addHook("onClose", async () => {
		await wsBroker.stopPgBridge();
		wsBroker.clear();
	});

	const handleSecureWsConnection = (socket: WebSocket, request: FastifyRequest) => {
		let authorized = false;
		let currentOrganizationId: string | undefined;
		let currentIdentity: ReturnType<typeof identityFromTokens> | undefined;
		let isPatientSocket = false;
		let isClinicalSocket = false;

		const authTimer = setTimeout(() => {
			if (!authorized) socket.close(CLOSE_AUTH_TIMEOUT, "auth timeout");
		}, AUTH_TIMEOUT_MS);
		authTimer.unref();

		const finish = () => {
			clearTimeout(authTimer);
			wsBroker.removePresence(socket);
		};
		socket.on("close", finish);
		socket.on("error", finish);

		socket.on("message", async (raw) => {
			const text = raw.toString();

			// Клиент шлёт PING текстом каждые 30 секунд, чтобы держать
			// соединение через прокси. Отвечаем PONG — хук useWebsocket его
			// уже умеет отфильтровывать.
			if (text === "PING") {
				if (socket.readyState === 1) {
					try {
						socket.send("PONG");
					} catch (err) {
						app.log.warn({ err }, "Failed to send PONG frame");
					}
				}
				return;
			}

			let parsedRaw: unknown;
			try {
				parsedRaw = JSON.parse(text);
			} catch (err) {
				app.log.error(err, "Failed to parse incoming WebSocket JSON message");
				return;
			}
			if (!isPlainRecord(parsedRaw)) {
				return;
			}
			const messageType = typeof parsedRaw.type === "string" ? parsedRaw.type : null;
			const messagePayload: Record<string, unknown> = isPlainRecord(parsedRaw.payload)
				? parsedRaw.payload
				: {};

			// 1. До авторизации разрешен только кадр AUTH
			if (!authorized) {
				if (messageType !== "AUTH") return;

				const payload = messagePayload;

				// А) Проверяем токен пациента (портал / мобильный кабинет пациента)
				const portalTokenCandidate =
					typeof payload.portalToken === "string"
						? payload.portalToken
						: typeof payload.patientToken === "string"
							? payload.patientToken
							: typeof payload.token === "string"
								? payload.token
								: null;

				const portalAuth = portalTokenCandidate
					? await verifyPortalAuthToken(portalTokenCandidate)
					: null;

				let verifiedOrgId: string | null = null;
				let verifiedUserId: string | undefined = undefined;
				let verifiedPatientId: string | undefined = undefined;
				let isClinical = false;
				let role = "patient";
				let branchId: string | undefined = undefined;

				if (portalAuth) {
					// Авторизован пациент: patientId и organizationId берутся СТРОГО из подписанного токена!
					verifiedOrgId = portalAuth.organizationId;
					verifiedPatientId = portalAuth.patientId;
					verifiedUserId = portalAuth.patientId;
					isPatientSocket = true;
					isClinical = false;
					role = "patient";
				} else {
					// Б) Авторизован сотрудник клиники
					const clinicToken = payload.clinicToken ?? (typeof payload.token === "string" ? payload.token : null);
					const staffToken = payload.staffToken ?? (typeof payload.token === "string" ? payload.token : null);
					const identity = identityFromTokens(clinicToken, staffToken);

					// Строгая проверка: организация и личность обязаны быть проверены (verified = true)
					if (!identity.organizationId || !identity.verified) {
						socket.close(CLOSE_UNAUTHORIZED, "unauthorized");
						return;
					}

					verifiedOrgId = identity.organizationId;
					verifiedUserId = identity.userId ?? undefined;
					currentIdentity = identity;
					role = identity.role ?? "staff";
					isPatientSocket = false;

					// Проверка активной сессии в базе данных (users + staff_sessions).
					// S15-02 (fail-closed): проверка выполняется и при sessionId === null
					// (токен без клейма сессии) — раньше ветка null пропускала проверку
					// целиком, что позволяло обходить отзыв сессии в реалтайм-канале.
					// Семантика зеркалит HTTP-контур isStaffSessionActive: токен без
					// клейма sessionId принимается только пока у сотрудника в БД нет
					// активной сессии (current_session_id пуст) и его staff-токен
					// не отозван/не истёк в staff_sessions (сопоставление по token_hash).
					const activeSessionId = identity.sessionId;
					if (identity.userId) {
						const checkedUserId = identity.userId;
						const checkedOrgId = identity.organizationId;
						const rawStaffTokenStr =
							typeof staffToken === "string" && staffToken.trim()
								? staffToken.trim()
								: null;
						try {
							const { createHash } = await import("node:crypto");
							const { withTenantReadCtx } = await import("../db/rls.js");
							const { staffSessions, users } = await import("../db/schema.js");
							const { eq, and, or, desc } = await import("drizzle-orm");
							const tokenHash = rawStaffTokenStr
								? createHash("sha256").update(rawStaffTokenStr, "utf8").digest("hex")
								: null;
							const sessionResult = await withTenantReadCtx(checkedOrgId, async (tx) => {
								const [user] = await tx
									.select({
										currentSessionId: users.currentSessionId,
										isActive: users.isActive,
									})
									.from(users)
									.where(and(eq(users.id, checkedUserId), eq(users.organizationId, checkedOrgId)))
									.limit(1);

								const matchConds = [
									...(tokenHash ? [eq(staffSessions.tokenHash, tokenHash)] : []),
									...(activeSessionId ? [eq(staffSessions.sessionKey, activeSessionId)] : []),
								];
								let sessionRow:
									| { revokedAt: Date | null; expiresAt: Date }
									| undefined;
								if (matchConds.length > 0) {
									const [foundSession] = await tx
										.select({
											revokedAt: staffSessions.revokedAt,
											expiresAt: staffSessions.expiresAt,
										})
										.from(staffSessions)
										.where(
											and(
												eq(staffSessions.organizationId, checkedOrgId),
												eq(staffSessions.userId, checkedUserId),
												or(...matchConds),
											),
										)
										.orderBy(desc(staffSessions.createdAt))
										.limit(1);
									sessionRow = foundSession;
								}
								return { user, sessionRow };
							});

							const { user, sessionRow } = sessionResult;
							if (!user || !user.isActive) {
								socket.close(CLOSE_UNAUTHORIZED, "invalid_session");
								return;
							}
							if (sessionRow) {
								if (sessionRow.revokedAt !== null || sessionRow.expiresAt.getTime() <= Date.now()) {
									socket.close(CLOSE_UNAUTHORIZED, "invalid_session");
									return;
								}
							}
							if (activeSessionId) {
								// Токен с клеймом сессии обязан указывать на текущую активную сессию.
								if (!user.currentSessionId || user.currentSessionId !== identity.sessionId) {
									socket.close(CLOSE_UNAUTHORIZED, "invalid_session");
									return;
								}
							} else {
								// S15-02 (fail-closed): токен без клейма sessionId принимается
								// только пока у сотрудника в БД не зафиксирована активная сессия —
								// та же семантика, что у HTTP-контура isStaffSessionActive.
								if (user.currentSessionId) {
									socket.close(CLOSE_UNAUTHORIZED, "invalid_session");
									return;
								}
							}
						} catch (sessionErr) {
							request.log.warn({ sessionErr }, "Failed to verify session id against database");
							socket.close(CLOSE_UNAUTHORIZED, "session_check_failed");
							return;
						}
					}

					if (socket.readyState !== 1) {
						return;
					}

					// Сотрудник может отслеживать обновления конкретного пациента у кресла
					const rawRequestedPatientId =
						typeof payload.patientId === "string" ? payload.patientId.trim() : "";
					verifiedPatientId =
						rawRequestedPatientId && isStrictUuid(rawRequestedPatientId)
							? rawRequestedPatientId
							: undefined;

					const rawRequestedBranchId =
						typeof payload.branchId === "string" ? payload.branchId.trim() : "";
					branchId =
						rawRequestedBranchId && isStrictUuid(rawRequestedBranchId)
							? rawRequestedBranchId
							: undefined;

					const evalResult = evaluateClinicalAccess(identity.role, {
						clinicalRole: identity.clinicalRole,
						canSignMedicalRecords: identity.canSignMedicalRecords,
						specialties: identity.specialties,
						isMedicalWorker: identity.isMedicalWorker,
					});
					isClinical = evalResult.hasClinicalAccess;
					isClinicalSocket = isClinical;
				}

				if (!verifiedOrgId) {
					socket.close(CLOSE_UNAUTHORIZED, "unauthorized");
					return;
				}

				currentOrganizationId = verifiedOrgId;

				wsBroker.addClient(socket, verifiedOrgId, {
					patientId: verifiedPatientId,
					roleOrClinical: isPatientSocket ? "patient" : role,
					clinicalExtra: isPatientSocket
						? undefined
						: {
								clinicalRole: currentIdentity?.clinicalRole,
								canSignMedicalRecords: currentIdentity?.canSignMedicalRecords,
								specialties: currentIdentity?.specialties,
								isMedicalWorker: currentIdentity?.isMedicalWorker,
							},
					branchId,
					userId: verifiedUserId,
					isPatient: isPatientSocket,
				});
				authorized = true;
				clearTimeout(authTimer);

				const lastSeqId =
					typeof payload.lastSeqId === "number" &&
					Number.isFinite(payload.lastSeqId) &&
					payload.lastSeqId >= 0
						? Math.trunc(payload.lastSeqId)
						: undefined;
				const serverNow = new Date();

				// Подтверждение нужно клиенту, чтобы отличать «сокет открыт» от
				// «сокет открыт и подписан»: до AUTH_OK обновления не придут.
				if (socket.readyState === 1) {
					try {
						socket.send(
							JSON.stringify({
								type: "AUTH_OK",
								payload: {
									organizationId: verifiedOrgId,
									role,
									serverTime: serverNow.toISOString(),
									serverTimeMs: serverNow.getTime(),
									...(verifiedPatientId ? { patientId: verifiedPatientId } : {}),
									...(branchId ? { branchId } : {}),
								},
							}),
						);
					} catch (err) {
						request.log.warn({ err }, "Failed to send AUTH_OK frame");
					}
				}

				// Дельта-догонка пропущенных событий при реконнекте WebSocket по seq_id из sync_change_log.
				// Для клиентских сокетов портала пациента (isPatientSocket) общая дельта клиники не отдаётся (152-ФЗ).
				if (
					!isPatientSocket &&
					lastSeqId !== undefined &&
					isStrictUuid(verifiedOrgId) &&
					socket.readyState === 1
				) {
					try {
						const { withTenantReadCtx } = await import("../db/rls.js");
						const { syncChangeLog } = await import("../db/schema/sync.js");
						const { and, asc, eq, gt } = await import("drizzle-orm");
						const rows = await withTenantReadCtx(verifiedOrgId, async (tx) =>
							tx
								.select({
									seqId: syncChangeLog.seqId,
									entityKind: syncChangeLog.entityKind,
									entityId: syncChangeLog.entityId,
									op: syncChangeLog.op,
									changedAt: syncChangeLog.changedAt,
								})
								.from(syncChangeLog)
								.where(
									and(
										eq(syncChangeLog.organizationId, verifiedOrgId),
										gt(syncChangeLog.seqId, BigInt(lastSeqId)),
									),
								)
								.orderBy(asc(syncChangeLog.seqId))
								.limit(500),
						);
						const visibleChanges =
							isClinical && !isPatientSocket
								? rows
								: rows.filter(
										(row) => !CLINICAL_CHANGELOG_KINDS.has(row.entityKind),
									);
						const lastRow = rows[rows.length - 1];
						const latestSeqId = lastRow ? Number(lastRow.seqId) : lastSeqId;
						if (socket.readyState === 1) {
							socket.send(
								JSON.stringify({
									type: "SYNC_CATCHUP_DELTA",
									payload: {
										organizationId: verifiedOrgId,
										fromSeqId: lastSeqId,
										latestSeqId,
										hasMore: rows.length === 500,
										changes: visibleChanges.map((row) => ({
											seqId: Number(row.seqId),
											entityKind: row.entityKind,
											entityId: row.entityId,
											op: row.op,
											changedAt:
												row.changedAt instanceof Date
													? row.changedAt.toISOString()
													: String(row.changedAt),
										})),
									},
								}),
							);
						}
					} catch (catchupErr) {
						request.log.warn(
							{ catchupErr, organizationId: verifiedOrgId, lastSeqId },
							"Failed to send SYNC_CATCHUP_DELTA on WebSocket AUTH",
						);
					}
				}

				request.log.debug(
					{ organizationId: verifiedOrgId, patientId: verifiedPatientId, userId: verifiedUserId, isPatient: isPatientSocket },
					"websocket client subscribed and verified",
				);
				return;
			}

			// 2. Двусторонние команды после успешной авторизации
			const payload = messagePayload;

			// А) Честное измерение сетевой задержки RTT (Zero Math.random)
			if (messageType === "PING_LATENCY") {
				if (socket.readyState === 1) {
					try {
						socket.send(
							JSON.stringify({
								type: "PONG_LATENCY",
								payload: {
									clientTime: payload.clientTime ?? 0,
									serverTime: Date.now(),
								},
							}),
						);
					} catch (err) {
						request.log.warn({ err }, "Failed to send PONG_LATENCY frame");
					}
				}
				return;
			}

			// Б) Мягкое присутствие (Soft Presence) персонала в карточке приема
			if (
				messageType === "STAFF_PRESENCE_HEARTBEAT" ||
				messageType === "STAFF_PRESENCE"
			) {
				if (currentOrganizationId && !isPatientSocket) {
					// Безопасность: данные сотрудника берутся строго из проверенной identity (запрет подделки через payload)
					const staffId = currentIdentity?.userId;
					if (!staffId) return;
					const staffName = currentIdentity?.fullName || "Сотрудник клиники";
					const role = currentIdentity?.role || "staff";
					const rawVisitId =
						typeof payload.visitId === "string" ? payload.visitId.trim() : "";
					const visitId =
						isClinicalSocket && rawVisitId && isStrictUuid(rawVisitId)
							? rawVisitId
							: undefined;
					const rawPatientId =
						typeof payload.patientId === "string" ? payload.patientId.trim() : "";
					const patientId =
						isClinicalSocket && rawPatientId && isStrictUuid(rawPatientId)
							? rawPatientId
							: undefined;
					const action = payload.action === "editing" ? "editing" : "viewing";

					wsBroker.updatePresence(socket, currentOrganizationId, {
						staffId,
						staffName,
						role,
						visitId,
						patientId,
						action,
					});
				}
				return;
			}

			if (messageType === "STAFF_PRESENCE_LEAVE") {
				if (!isPatientSocket) {
					wsBroker.removePresence(socket);
				}
				return;
			}

			if (messageType === "STAFF_PRESENCE_QUERY") {
				if (currentOrganizationId && !isPatientSocket && isClinicalSocket && socket.readyState === 1) {
					const rawVId =
						typeof payload.visitId === "string" ? payload.visitId.trim() : "";
					const vId = rawVId && isStrictUuid(rawVId) ? rawVId : undefined;
					const rawPId =
						typeof payload.patientId === "string" ? payload.patientId.trim() : "";
					const pId = rawPId && isStrictUuid(rawPId) ? rawPId : undefined;
					const peers = wsBroker.getPresence(currentOrganizationId, {
						visitId: vId,
						patientId: pId,
					});
					try {
						socket.send(
							JSON.stringify({
								type: "STAFF_PRESENCE_LIST",
								payload: {
									visitId: vId,
									patientId: pId,
									peers,
								},
							}),
						);
					} catch (err) {
						request.log.warn({ err }, "Failed to send STAFF_PRESENCE_LIST");
					}
				}
				return;
			}

			if (messageType === "COPILOT_SUBSCRIBE") {
				const rawSessionId =
					typeof payload.sessionId === "string" ? payload.sessionId.trim() : "";
				if (
					!currentOrganizationId ||
					isPatientSocket ||
					!isStrictUuid(rawSessionId)
				) {
					if (socket.readyState === 1) {
						try {
							socket.send(
								JSON.stringify({
									type: "COPILOT_SUBSCRIBE_DENIED",
									payload: { sessionId: rawSessionId, reason: "forbidden" },
								}),
							);
						} catch (err) {
							request.log.warn({ err }, "Failed to send COPILOT_SUBSCRIBE_DENIED");
						}
					}
					return;
				}

				const orgIdForSub = currentOrganizationId;
				const userIdForSub = currentIdentity?.userId ?? null;
				try {
					const { withTenantReadCtx } = await import("../db/rls.js");
					const { copilotSessions } = await import("../db/schema/copilot.js");
					const { and, eq } = await import("drizzle-orm");
					const [sessionRow] = await withTenantReadCtx(orgIdForSub, async (tx) =>
						tx
							.select({
								id: copilotSessions.id,
								userId: copilotSessions.userId,
								lastSeq: copilotSessions.lastSeq,
							})
							.from(copilotSessions)
							.where(
								and(
									eq(copilotSessions.id, rawSessionId),
									eq(copilotSessions.organizationId, orgIdForSub),
								),
							)
							.limit(1),
					);
					const allowed =
						Boolean(sessionRow) &&
						(!sessionRow?.userId || !userIdForSub || sessionRow.userId === userIdForSub);
					if (!allowed || !sessionRow) {
						if (socket.readyState === 1) {
							socket.send(
								JSON.stringify({
									type: "COPILOT_SUBSCRIBE_DENIED",
									payload: { sessionId: rawSessionId, reason: "not_found_or_forbidden" },
								}),
							);
						}
						return;
					}
					wsBroker.subscribeCopilotSession(socket, rawSessionId);
					if (socket.readyState === 1) {
						socket.send(
							JSON.stringify({
								type: "COPILOT_SUBSCRIBED",
								payload: {
									sessionId: rawSessionId,
									latestSeq: Number(sessionRow.lastSeq ?? 0),
								},
							}),
						);
					}
				} catch (subErr) {
					request.log.warn(
						{ err: subErr, sessionId: rawSessionId, organizationId: orgIdForSub },
						"Failed to verify Copilot session ownership for COPILOT_SUBSCRIBE",
					);
				}
				return;
			}

			if (messageType === "COPILOT_UNSUBSCRIBE") {
				const rawSessionId =
					typeof payload.sessionId === "string" ? payload.sessionId.trim() : "";
				if (isStrictUuid(rawSessionId)) {
					wsBroker.unsubscribeCopilotSession(socket, rawSessionId);
				}
				return;
			}

			// В) Пакетная синхронизация буфера аудита действий персонала (152-ФЗ)
			// Гигиена источника: клиентские события НЕ доверенные — staff-only,
			// строгая валидация полей и явная метка источника, чтобы фейковые
			// записи не засоряли аудит-трейл медкарт и были отличимы в нём от
			// серверно порождённых.
			if (messageType === "CLIENT_AUDIT_BATCH") {
				const rawEvents =
					currentOrganizationId && !isPatientSocket && Array.isArray(payload.events)
						? payload.events.filter(isPlainRecord)
						: [];
				const isTruncated = rawEvents.length > MAX_CLIENT_AUDIT_BATCH;
				const boundedEvents = rawEvents.slice(0, MAX_CLIENT_AUDIT_BATCH);
				if (isTruncated) {
					request.log.warn(
						{ received: rawEvents.length, cap: MAX_CLIENT_AUDIT_BATCH, organizationId: currentOrganizationId },
						"CLIENT_AUDIT_BATCH exceeded max batch size and was truncated",
					);
				}
				if (currentOrganizationId && boundedEvents.length > 0) {
					const candidateIds = new Set<string>();
					for (const evt of boundedEvents) {
						if (typeof evt.patientId === "string" && isStrictUuid(evt.patientId)) {
							candidateIds.add(evt.patientId);
						}
					}
					let ownedPatientIds = new Set<string>();
					if (candidateIds.size > 0 && isStrictUuid(currentOrganizationId)) {
						const orgIdForLookup = currentOrganizationId;
						try {
							const { withTenantReadCtx } = await import("../db/rls.js");
							const { patients } = await import("../db/schema.js");
							const { and, eq, inArray } = await import("drizzle-orm");
							const rows = await withTenantReadCtx(orgIdForLookup, async (tx) =>
								tx
									.select({ id: patients.id })
									.from(patients)
									.where(
										and(
											eq(patients.organizationId, orgIdForLookup),
											inArray(patients.id, Array.from(candidateIds)),
										),
									),
							);
							ownedPatientIds = new Set(rows.map((row) => row.id));
						} catch (lookupErr) {
							request.log.warn(
								{ err: lookupErr, organizationId: currentOrganizationId },
								"Failed to verify patient ownership for CLIENT_AUDIT_BATCH",
							);
						}
					}

					let acceptedCount = 0;
					for (const evt of boundedEvents) {
						const rawPatientId =
							typeof evt.patientId === "string" ? evt.patientId : "";
						if (!isStrictUuid(rawPatientId) || !ownedPatientIds.has(rawPatientId)) {
							continue;
						}
						const clientMetadata = isPlainRecord(evt.details)
							? evt.details
							: isPlainRecord(evt.metadata)
								? evt.metadata
								: {};
						const metadata = {
							...clientMetadata,
							auditSource: "client-reported",
						};
						try {
							await recordMedicalRecordAccessAudit({
								organizationId: currentOrganizationId,
								patientId: rawPatientId,
								actorUserId: currentIdentity?.userId ?? null,
								actorLogin: currentIdentity?.fullName ?? null,
								actorRole: currentIdentity?.role ?? null,
								action:
									typeof evt.actionType === "string"
										? evt.actionType
										: typeof evt.action === "string"
											? evt.action
											: "CLIENT_ACTION",
								eventType:
									typeof evt.entityType === "string"
										? evt.entityType
										: "STAFF_ACTIVITY",
								metadata,
							});
							acceptedCount += 1;
						} catch (err) {
							request.log.warn(
								{ err },
								"Failed to persist client audit batch event over websocket",
							);
						}
					}

					if (socket.readyState === 1) {
						try {
							socket.send(
								JSON.stringify({
									type: "CLIENT_AUDIT_BATCH_ACK",
									payload: {
										count: acceptedCount,
										rejectedCount: rawEvents.length - acceptedCount,
										truncated: isTruncated,
										status: "accepted",
										syncedAt: new Date().toISOString(),
									},
								}),
							);
						} catch (err) {
							request.log.warn(
								{ err },
								"Failed to send CLIENT_AUDIT_BATCH_ACK frame",
							);
						}
					}
				}
				return;
			}
		});
	};

	app.get(
		"/api/ws/schedule",
		{ websocket: true },
		handleSecureWsConnection,
	);
	app.get(
		"/api/ws/telephony",
		{ websocket: true },
		handleSecureWsConnection,
	);
}
