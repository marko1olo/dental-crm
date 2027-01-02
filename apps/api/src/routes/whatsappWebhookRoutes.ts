/**
 * whatsappWebhookRoutes.ts — Webhook endpoints for Meta WhatsApp Business Cloud API.
 *
 * Canonical unified router for Meta Webhooks.
 * Supports both canonical endpoint `/api/whatsapp/webhook` and compatibility alias `/api/v1/webhooks/whatsapp`.
 * Handles Meta webhook handshake (GET) and inbound event ingestion (POST) with HMAC-SHA256 signature
 * verification, DLR delivery receipts, message deduplication, and automated interactive button reply processing.
 */

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { defineWebhookRoute, type WebhookRouteContext } from "../core/routeFactories.js";
import type { TenantDb } from "../db/client.js";
import { withTenantReadCtx } from "../db/rls.js";
import { namedDevelopmentModeActive } from "../security/bypass.js";
import {
	resolveWhatsappPhoneNumberOrganizationId,
	resolveWhatsappVerifyTokenOrganizationId,
} from "../security/publicTokenResolver.js";
import { timingSafeSecretEqual } from "../utils/timingSafeSecretEqual.js";
import {
	denteWhatsappBotConfigs,
	messengerInboundEvents,
	organizations,
	patients,
} from "../db/schema.js";
import {
	applyReceipts,
	parseWhatsappStatuses,
} from "../services/communications/deliveryReceipts.js";
import { processInboundEvents } from "../services/messengerIngestion.js";
import {
	parseIncomingAction,
	processAppointmentCancellation,
	processAppointmentConfirmation,
	processRecallBooking,
	processRecallSnooze,
	type ParsedWebhookAction,
} from "../services/messaging/whatsappInteractiveActions.js";
import { WHATSAPP_CLOUD_API_PROVIDER } from "../services/messaging/whatsappBotConfigSelector.js";

export {
	parseIncomingAction,
	processAppointmentCancellation,
	processAppointmentConfirmation,
	processRecallBooking,
	processRecallSnooze,
	type ParsedWebhookAction,
};

declare module "fastify" {
	interface FastifyRequest {
		rawBody?: Buffer | string | undefined;
	}
}

function readHeaderString(
	header: string | string[] | undefined,
): string | null {
	if (typeof header === "string") return header;
	if (Array.isArray(header) && typeof header[0] === "string") return header[0];
	return null;
}

function asPlainRecord(value: unknown): Record<string, unknown> | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value)) {
		out[k] = v;
	}
	return out;
}

function readQueryString(query: unknown, key: string): string | undefined {
	const rec = asPlainRecord(query);
	if (!rec) return undefined;
	const val = rec[key];
	return typeof val === "string" ? val : undefined;
}

function configuredWhatsappVerifyToken(): string | null {
	const raw = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
	const trimmed = typeof raw === "string" ? raw.trim() : "";
	return trimmed.length > 0 ? trimmed : null;
}

/**
 * Meta App Secret used to verify the `x-hub-signature-256` header on inbound
 * webhook payloads. Stored server-side only via env (never in the DB or client
 * bundle).
 */
export function configuredWhatsappAppSecret(): string | null {
	const raw = process.env.WHATSAPP_APP_SECRET ?? process.env.META_APP_SECRET;
	const trimmed = typeof raw === "string" ? raw.trim() : "";
	return trimmed.length > 0 ? trimmed : null;
}

/**
 * Verifies Meta's `x-hub-signature-256` header: HMAC-SHA256 of the raw request
 * body keyed by the App Secret, hex-encoded and prefixed with `sha256=`.
 * Uses a constant-time comparison to avoid leaking the signature via timing.
 */
export function isValidWhatsappSignature(
	rawBody: Buffer | string,
	signatureHeader: string | null,
	appSecret: string,
): boolean {
	if (!signatureHeader?.startsWith("sha256=")) return false;
	const provided = signatureHeader.slice("sha256=".length).trim();
	if (!/^[0-9a-f]+$/i.test(provided)) return false;

	const expected = createHmac("sha256", appSecret)
		.update(rawBody)
		.digest("hex");

	const providedDigest = createHash("sha256")
		.update(provided.toLowerCase())
		.digest();
	const expectedDigest = createHash("sha256").update(expected).digest();
	return timingSafeEqual(providedDigest, expectedDigest);
}

/** Точная проверка пути вебхука (без учёта query-строки). */
export function isWebhookPath(url: string): boolean {
	const pathname = (url.split("?")[0] ?? "").replace(/\/+$/, "");
	return (
		pathname.endsWith("/webhook") ||
		pathname.endsWith("/webhooks/whatsapp") ||
		pathname === "/api/whatsapp/webhook" ||
		pathname === "/api/v1/webhooks/whatsapp"
	);
}

const registeredApps = new WeakSet<FastifyInstance>();

export async function registerWhatsappWebhookRoutes(
	app: FastifyInstance,
): Promise<void> {
	// Guard against duplicate plugin registrations on the same Fastify instance
	if (registeredApps.has(app)) {
		return;
	}
	registeredApps.add(app);

	const webhookPaths = [
		"/api/whatsapp/webhook",
		"/api/v1/webhooks/whatsapp",
	] as const;

	/**
	 * Handshake verification handler (GET).
	 */
	const handleHandshake = async (
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const mode = readQueryString(request.query, "hub.mode");
		const token = readQueryString(request.query, "hub.verify_token");
		const challenge = readQueryString(request.query, "hub.challenge");

		if (mode !== "subscribe" || !token || !challenge) {
			reply.code(400);
			return { error: "BadWebhookRequest" };
		}

		const envVerifyToken = configuredWhatsappVerifyToken();
		let isMatched = Boolean(
			envVerifyToken && timingSafeSecretEqual(token, envVerifyToken),
		);
		if (!isMatched) {
			try {
				const matchedOrgId = await resolveWhatsappVerifyTokenOrganizationId(token);
				if (matchedOrgId) {
					const [config] = await withTenantReadCtx(matchedOrgId, async (tx) =>
						tx
							.select({
								webhookVerifyToken: denteWhatsappBotConfigs.webhookVerifyToken,
							})
							.from(denteWhatsappBotConfigs)
							.where(
								and(
									eq(denteWhatsappBotConfigs.organizationId, matchedOrgId),
									eq(denteWhatsappBotConfigs.webhookVerifyToken, token),
								),
							)
							.limit(1),
					);
					if (
						config?.webhookVerifyToken &&
						timingSafeSecretEqual(token, config.webhookVerifyToken)
					) {
						isMatched = true;
					}
				}
			} catch (err: unknown) {
				request.log.error(
					{ err },
					"Database query failed while validating WhatsApp webhook verify token",
				);
				reply.code(503);
				return {
					error: "VerificationUnavailable",
					message: "Сервис проверки вебхука временно недоступен.",
				};
			}
		}

		if (!isMatched) {
			reply.code(403);
			return {
				error: "Forbidden",
				message: "Invalid webhook verification token or mode.",
			};
		}

		reply.header("Content-Type", "text/plain");
		return reply.code(200).send(challenge);
	};

	for (const path of webhookPaths) {
		defineWebhookRoute(app, {
			method: "GET",
			path,
			handler: ({ request, reply }) => handleHandshake(request, reply),
		});
	}

	/**
	 * POST Inbound Events Webhook Scope.
	 */
	await app.register(async (webhookScope) => {
		webhookScope.addContentTypeParser(
			"application/json",
			{ parseAs: "buffer" },
			(request, body, done) => {
				const buf = Buffer.isBuffer(body)
					? body
					: typeof body === "string"
						? Buffer.from(body, "utf8")
						: Buffer.from(body);
				request.rawBody = buf;
				try {
					const text = buf.toString("utf8");
					done(null, text.length > 0 ? JSON.parse(text) : {});
				} catch (err: unknown) {
					done(err instanceof Error ? err : new Error(String(err)), undefined);
				}
			},
		);

		const handleInboundPost = async (
			request: FastifyRequest,
			reply: FastifyReply,
			runTenantWriteTx: WebhookRouteContext<undefined, undefined, undefined>["runTenantWriteTx"],
		) => {
			const appSecret = configuredWhatsappAppSecret();

			if (!appSecret) {
				if (!namedDevelopmentModeActive()) {
					request.log.error(
						{ requiredEnv: ["WHATSAPP_APP_SECRET"] },
						"Вебхук WhatsApp отклонён: секрет приложения не задан в окружении сервера",
					);
					reply.code(503);
					return {
						error: "WhatsappAppSecretRequired",
						message:
							"Приём сообщений WhatsApp на этом сервере не настроен: секрет приложения не задан, и подпись вебхука проверить нечем.",
					};
				}
			} else {
				const rawBody: Buffer | string | null =
					request.rawBody !== undefined && request.rawBody !== null
						? request.rawBody
						: Buffer.isBuffer(request.body) || typeof request.body === "string"
							? request.body
							: null;
				if (rawBody === null) {
					request.log.warn(
						"Отклонена проверка подписи вебхука WhatsApp: отсутствует rawBody (отказ от JSON.stringify).",
					);
					reply.code(401);
					return {
						error: "WhatsappSignatureMismatch",
						message: "Подпись вебхука WhatsApp недействительна.",
					};
				}
				const signature = readHeaderString(request.headers["x-hub-signature-256"]);

				if (!isValidWhatsappSignature(rawBody, signature, appSecret)) {
					reply.code(401);
					return {
						error: "WhatsappSignatureMismatch",
						message: "Подпись вебхука WhatsApp недействительна.",
					};
				}
			}

			const body = asPlainRecord(request.body);
			if (!body) {
				return reply.code(200).send({ received: true });
			}
			const entries = Array.isArray(body.entry) ? body.entry : [];
			const ingestedOrgIds = new Set<string>();
			const postCommitInteractiveQueue: Array<{
				inboundOrganizationId: string;
				orgConfig: typeof denteWhatsappBotConfigs.$inferSelect;
				patientRecord: { id: string; fullName: string; phone: string | null };
				action: ParsedWebhookAction;
			}> = [];

			try {
			for (const entry of entries) {
				const e = asPlainRecord(entry);
				if (!e) {
					continue;
				}
				const changes = Array.isArray(e.changes) ? e.changes : [];

				for (const change of changes) {
					const c = asPlainRecord(change);
					if (!c) {
						continue;
					}
					const value = asPlainRecord(c.value);
					if (!value) {
						continue;
					}

					const metadata = asPlainRecord(value.metadata);
					const phoneNumberId =
						typeof metadata?.phone_number_id === "string"
							? metadata.phone_number_id
							: null;
					if (!phoneNumberId) continue;

					const inboundOrganizationId =
						await resolveWhatsappPhoneNumberOrganizationId(phoneNumberId);
					if (!inboundOrganizationId) continue;

					const orgMeta = await withTenantReadCtx(
						inboundOrganizationId,
						async (tx) => {
							const [cfg] = await tx
								.select()
								.from(denteWhatsappBotConfigs)
								.where(
									and(
										eq(
											denteWhatsappBotConfigs.organizationId,
											inboundOrganizationId,
										),
										eq(
											denteWhatsappBotConfigs.provider,
											WHATSAPP_CLOUD_API_PROVIDER,
										),
										eq(
											denteWhatsappBotConfigs.phoneNumberId,
											phoneNumberId,
										),
									),
								)
								.orderBy(
									sql`${denteWhatsappBotConfigs.updatedAt} DESC NULLS LAST`,
									asc(denteWhatsappBotConfigs.id),
								)
								.limit(1);
							if (!cfg) return null;
							const [orgRow] = await tx
								.select({ countryCode: organizations.countryCode })
								.from(organizations)
								.where(eq(organizations.id, inboundOrganizationId))
								.limit(1);
							return {
								config: cfg,
								countryCode: orgRow?.countryCode?.trim().toUpperCase() ?? "",
							};
						},
					);
					if (!orgMeta) continue;
					const orgConfig = orgMeta.config;
					const isRuOrganization = orgMeta.countryCode === "RU";

					const receipts = parseWhatsappStatuses(value.statuses);
					if (receipts.length > 0) {
						try {
							const report = await applyReceipts(
								receipts,
								new Date(),
								inboundOrganizationId,
							);
							if (report.unmatched > 0) {
								request.log.warn(
									{ unmatched: report.unmatched },
									"Whatsapp: квитанций без своего сообщения в очереди",
								);
							}
						} catch (receiptError) {
							request.log.error({ err: receiptError }, "Whatsapp: квитанции не применены");
						}
					}

					const messages = Array.isArray(value.messages) ? value.messages : [];
					if (messages.length > 50) {
						return reply.code(413).send({
							ok: false,
							error: "PayloadTooLarge",
							message: "Превышен лимит сообщений в одном пакете вебхука WhatsApp (максимум 50).",
						});
					}

					const newEvents: Array<typeof messengerInboundEvents.$inferInsert> = [];
					const pendingInteractiveActions: Array<{
						patientRecord: { id: string; fullName: string; phone: string | null };
						action: ParsedWebhookAction;
					}> = [];

					await runTenantWriteTx(inboundOrganizationId, async (tx: TenantDb) => {
						for (const msg of messages) {
							const m = asPlainRecord(msg);
							if (!m) {
								continue;
							}
							const fromId = typeof m.from === "string" ? m.from : "unknown";
							const textObj = asPlainRecord(m.text);
							const textBody =
								typeof textObj?.body === "string" ? textObj.body : null;

							const interactiveRaw = asPlainRecord(m.interactive);
							const buttonReply = asPlainRecord(interactiveRaw?.button_reply);
							const buttonReplyId = typeof buttonReply?.id === "string" ? buttonReply.id : undefined;
							const buttonReplyTitle = typeof buttonReply?.title === "string" ? buttonReply.title : undefined;

							let resolvedBody = textBody;
							const msgType = typeof m.type === "string" ? m.type : null;
							if (!resolvedBody && msgType) {
								if (msgType === "image") {
									const img = asPlainRecord(m.image);
									const caption =
										typeof img?.caption === "string" && img.caption.trim()
											? ` (${img.caption.trim()})`
											: "";
									resolvedBody = `[Фото]${caption}`;
								} else if (msgType === "document") {
									const doc = asPlainRecord(m.document);
									const filename =
										typeof doc?.filename === "string" && doc.filename.trim()
											? ` ${doc.filename.trim()}`
											: "";
									const caption =
										typeof doc?.caption === "string" && doc.caption.trim()
											? ` (${doc.caption.trim()})`
											: "";
									resolvedBody = `[Документ${filename}]${caption}`;
								} else if (msgType === "audio" || msgType === "voice") {
									resolvedBody = "[Голосовое сообщение / Аудио]";
								} else if (msgType === "video") {
									const vid = asPlainRecord(m.video);
									const caption =
										typeof vid?.caption === "string" && vid.caption.trim()
											? ` (${vid.caption.trim()})`
											: "";
									resolvedBody = `[Видео]${caption}`;
								} else if (msgType === "sticker") {
									resolvedBody = "[Стикер]";
								} else if (msgType === "location") {
									resolvedBody = "[Геолокация]";
								} else if (msgType === "contacts") {
									resolvedBody = "[Контактная карточка]";
								} else if (buttonReplyTitle) {
									resolvedBody = buttonReplyTitle;
								}
							}

							const rawTs =
								typeof m.timestamp === "number"
									? m.timestamp
									: typeof m.timestamp === "string"
										? Number.parseInt(m.timestamp, 10)
										: Number.NaN;
							const msgTsSec =
								Number.isFinite(rawTs) && rawTs > 0
									? (rawTs > 1e11 ? Math.floor(rawTs / 1000) : rawTs)
									: null;
							if (msgTsSec === null && !namedDevelopmentModeActive()) {
								request.log.warn(
									{ inboundOrganizationId },
									"WhatsApp webhook message missing valid timestamp in production, skipping ingestion",
								);
								continue;
							}
							if (msgTsSec !== null) {
								const nowSec = Math.floor(Date.now() / 1000);
								if (Math.abs(nowSec - msgTsSec) > 300) {
									request.log.warn(
										{ msgTsSec, nowSec },
										"WhatsApp webhook message timestamp drift > 300s, skipping ingestion",
									);
									continue;
								}
							}

							const rawMsgId =
								typeof m.id === "string" && m.id.trim().length > 0
									? m.id.trim()
									: null;
							const msgId =
								rawMsgId ??
								`wa-anon:${fromId}:${msgTsSec ?? Math.floor(Date.now() / 1000)}:${createHash("sha256")
									.update(
										JSON.stringify({
											fromId,
											type: msgType ?? "",
											body: resolvedBody ?? "",
											buttonReplyId: buttonReplyId ?? "",
										}),
										"utf8",
									)
									.digest("hex")
									.slice(0, 24)}`;

							const existing = await tx
								.select({ id: messengerInboundEvents.id })
								.from(messengerInboundEvents)
								.where(
									and(
										eq(
											messengerInboundEvents.organizationId,
											inboundOrganizationId,
										),
										eq(messengerInboundEvents.channel, "whatsapp"),
										eq(messengerInboundEvents.externalId, msgId),
									),
								)
								.limit(1);
							if (existing.length > 0) {
								request.log.info(
									{ msgId, inboundOrganizationId },
									"WhatsApp message already ingested (replay skipped)",
								);
								continue;
							}

							// Досье S53-D2 (P1): мутации приёмов (confirm/cancel/recall) —
							// только при ТОЧНОМ совпадении полного нормализованного номера
							// WhatsApp-отправителя с телефоном медкарты организации.
							// Суффикс-поиск LIKE '%NNN' допускает коллизии чужих номеров —
							// по нему можно мутировать приёмы других пациентов.
							// Нормализация РФ 8XXXXXXXXXX <-> 7XXXXXXXXXX разрешена строго для RU-клиник,
							// чтобы иностранные коды (+81/+82/...) не превращались в +7.
							const cleanDigits = fromId.replace(/\D/g, "");
							const phoneLookupCandidates = new Set<string>();
							if (cleanDigits.length >= 10) {
								if (isRuOrganization && cleanDigits.length === 11 && cleanDigits.startsWith("8")) {
									phoneLookupCandidates.add(`7${cleanDigits.slice(1)}`);
									phoneLookupCandidates.add(cleanDigits);
								} else if (isRuOrganization && cleanDigits.length === 11 && cleanDigits.startsWith("7")) {
									phoneLookupCandidates.add(cleanDigits);
									phoneLookupCandidates.add(`8${cleanDigits.slice(1)}`);
								} else {
									phoneLookupCandidates.add(cleanDigits);
								}
							}

							let patientRecord:
								| { id: string; fullName: string; phone: string | null }
								| null = null;
							let mutationVerified = false;
							if (phoneLookupCandidates.size > 0) {
								const candidateList = Array.from(phoneLookupCandidates);
								const sqlCandidateValues = sql.join(
									candidateList.map((digits) => sql`${digits}`),
									sql`, `,
								);
								const matchedPatients = await tx
									.select({
										id: patients.id,
										fullName: patients.fullName,
										phone: patients.phone,
									})
									.from(patients)
									.where(
										and(
											eq(patients.organizationId, inboundOrganizationId),
											sql`REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(${patients.phone}, ''), '-', ''), ' ', ''), '+', ''), '(', ''), ')', '') IN (${sqlCandidateValues})`,
										),
									)
									.limit(2);
								if (matchedPatients.length === 1 && matchedPatients[0]) {
									patientRecord = matchedPatients[0];
									mutationVerified = true;
								}
							}

							const action = parseIncomingAction(
								buttonReplyId,
								buttonReplyTitle || resolvedBody || "",
								fromId,
								msgId,
								msgTsSec !== null ? new Date(msgTsSec * 1000) : new Date(),
							);

							if (
								mutationVerified &&
								patientRecord &&
								(action.type === "confirm_appointment" ||
									action.type === "cancel_appointment" ||
									action.type === "recall_book" ||
									action.type === "recall_snooze")
							) {
								pendingInteractiveActions.push({ patientRecord, action });
							}

							newEvents.push({
								organizationId: inboundOrganizationId,
								channel: "whatsapp" as const,
								externalId: msgId,
								externalChatId: fromId,
								patientId: patientRecord?.id ?? null,
								messageText: resolvedBody,
								eventKind: buttonReplyId ? "command" : "message",
								rawPayload: m,
							});
						}

						if (newEvents.length > 0) {
							const inserted = await tx
								.insert(messengerInboundEvents)
								.values(newEvents)
								.onConflictDoNothing({
									target: [
										messengerInboundEvents.organizationId,
										messengerInboundEvents.channel,
										messengerInboundEvents.externalId,
									],
								})
								.returning({ id: messengerInboundEvents.id });
							if (inserted.length > 0) {
								ingestedOrgIds.add(inboundOrganizationId);
							}
						}
					});

					for (const item of pendingInteractiveActions) {
						postCommitInteractiveQueue.push({
							inboundOrganizationId,
							orgConfig,
							patientRecord: item.patientRecord,
							action: item.action,
						});
					}
				}
			}
			} catch (persistErr: unknown) {
				request.log.error(
					{ err: persistErr },
					"WhatsApp webhook persistence failed; returning 500 so Meta retries",
				);
				return reply.code(500).send({
					error: "WhatsappPersistenceError",
					message: "Не удалось сохранить входящие сообщения WhatsApp.",
				});
			}

			// ACK 200 strictly AFTER PostgreSQL persistence succeeds
			reply.code(200).send({ received: true });

			// Интерактивные действия и внешняя отправка квитанций выполняются строго ПОСЛЕ закрытия TX и ACK
			for (const item of postCommitInteractiveQueue) {
				try {
					if (item.action.type === "confirm_appointment") {
						await processAppointmentConfirmation(
							item.inboundOrganizationId,
							item.patientRecord,
							item.action,
							item.orgConfig,
						);
					} else if (item.action.type === "cancel_appointment") {
						await processAppointmentCancellation(
							item.inboundOrganizationId,
							item.patientRecord,
							item.action,
							item.orgConfig,
						);
					} else if (item.action.type === "recall_book") {
						await processRecallBooking(
							item.inboundOrganizationId,
							item.patientRecord,
							item.action,
							item.orgConfig,
						);
					} else if (item.action.type === "recall_snooze") {
						await processRecallSnooze(
							item.inboundOrganizationId,
							item.patientRecord,
							item.action,
							item.orgConfig,
						);
					}
				} catch (actionErr) {
					request.log.warn(
						{ err: actionErr, organizationId: item.inboundOrganizationId, actionType: item.action.type },
						"WhatsApp interactive action failed",
					);
				}
			}

			// Trigger async processor to ingest into CRM Inbox (targeted per org)
			for (const organizationId of ingestedOrgIds) {
				void processInboundEvents({ organizationId, logger: request.log }).catch((err) =>
					request.log.error({ err }, "Whatsapp ingestion error"),
				);
			}
		};

		for (const path of webhookPaths) {
			defineWebhookRoute(webhookScope, {
				method: "POST",
				path,
				handler: ({ request, reply, runTenantWriteTx }) =>
					handleInboundPost(request, reply, runTenantWriteTx),
			});
		}
	});
}
