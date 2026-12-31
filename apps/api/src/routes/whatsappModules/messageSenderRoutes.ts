/**
 * whatsappModules/messageSenderRoutes.ts — Outbound WhatsApp Message Dispatcher Routes.
 *
 * Handles outbound messaging to patients, test message verification, PostgreSQL advisory lock
 * concurrency protection (with external Meta HTTP strictly OUTSIDE PG transactions), and WebSocket dispatch.
 */

import { and, eq, gt, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { onTenantTxCommit } from "../../db/rls.js";
import {
	auditEvents,
	communicationEvents,
	patients,
} from "../../db/schema.js";
import { safeLogError } from "../../observability/logger.js";
import { MessageTemplateEngine } from "../../services/communications/MessageTemplateEngine.js";
import {
	WHATSAPP_CLOUD_API_PROVIDER,
	resolveWabaAccessToken,
	selectWhatsappBotConfigInTx,
} from "../../services/messaging/whatsappBotConfigSelector.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { extractIdempotencyKey, isValidUuid } from "../../utils/httpIdempotency.js";
import {
	normalizeWhatsappRecipient,
	readWhatsappCredentials,
	sendWhatsappTextMessage,
} from "../../whatsappTransport.js";
import {
	sendWhatsappMessageSchema,
	sendWhatsappTestMessageSchema,
} from "./types.js";

const TEST_MESSAGE_RATE_WINDOW_MS = 60_000;
const TEST_MESSAGE_RATE_MAX = 5;
const testMessageRateBuckets = new BoundedTtlMap<string, { count: number; resetAt: number }>({
	maxEntries: 5000,
	ttlMs: TEST_MESSAGE_RATE_WINDOW_MS,
	touchOnGet: false,
});

function isTestMessageRateLimited(orgId: string, now = Date.now()): boolean {
	const existing = testMessageRateBuckets.get(orgId);
	if (!existing || existing.resetAt <= now) {
		testMessageRateBuckets.set(orgId, { count: 1, resetAt: now + TEST_MESSAGE_RATE_WINDOW_MS });
		return false;
	}
	existing.count += 1;
	return existing.count > TEST_MESSAGE_RATE_MAX;
}

export function buildWhatsappSendLockKey(
	organizationId: string,
	patientId: string,
): string {
	return `whatsapp:send:${organizationId}:${patientId}`;
}

/**
 * Registers outbound WhatsApp message dispatch routes.
 */
export async function registerMessageSenderRoutes(
	app: FastifyInstance,
): Promise<void> {
	/**
	 * POST /api/whatsapp/send
	 * Sends an outbound WhatsApp message to a patient.
	 * TX-split: short advisory lock & queued insert -> external HTTP -> short status update + post-commit WS.
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/whatsapp/send",
		permission: "communications.write",
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		handler: async ({ organizationId: orgId, runReadTx, runWriteTx, request, reply }) => {
			if (!orgId) {
				reply.code(401);
				return {
					error: "AuthRequired",
					message: "Требуется авторизация организации.",
				};
			}

			const parsed = sendWhatsappMessageSchema.safeParse(request.body);
			if (!parsed.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Укажите ID пациента и текст сообщения.",
				};
			}

			const { patientId, message, idempotencyKey } = parsed.data;

			const preflight = await runReadTx(async (tx) => {
				const [patient] = await tx
					.select()
					.from(patients)
					.where(
						and(eq(patients.id, patientId), eq(patients.organizationId, orgId)),
					)
					.limit(1);
				if (!patient) return { kind: "no_patient" as const };

				const config = await selectWhatsappBotConfigInTx(
					tx,
					orgId,
					WHATSAPP_CLOUD_API_PROVIDER,
				);

				return { kind: "ok" as const, patient, config };
			});

			if (preflight.kind === "no_patient") {
				reply.code(404);
				return {
					error: "PatientNotFound",
					message: "Пациент не найден.",
				};
			}

			const { patient, config } = preflight;
			if (patient.status === "archived") {
				reply.code(403);
				return {
					error: "ArchivedPatientForbidden",
					message: "Отправка сообщений архивному пациенту запрещена.",
				};
			}
			const secrecy = MessageTemplateEngine.detectMedicalSecrecyLeaks(message, {
				scope: "service",
				allowToothNumbers: false,
			});
			if (secrecy.hasCriticalLeak) {
				reply.code(422);
				return {
					error: "MedicalSecrecyViolation",
					message: "Сообщение содержит сведения, составляющие врачебную тайну.",
				};
			}

			if (!config?.isActive) {
				reply.code(400);
				return {
					error: "WhatsappInactive",
					message: "Интеграция WhatsApp неактивна или не настроена.",
				};
			}

			const credentials = readWhatsappCredentials({
				...config,
				accessToken: resolveWabaAccessToken(config),
				organizationId: orgId,
			});
			if (!credentials) {
				reply.code(400);
				return {
					error: "WhatsappNotConfigured",
					message:
						"Не заданы phone_number_id и токен доступа WhatsApp Cloud API. Сообщение не отправлено.",
				};
			}

			const recipient = normalizeWhatsappRecipient(patient.phone);
			if (!recipient) {
				reply.code(422);
				return {
					error: "PatientPhoneMissing",
					message:
						"У пациента не указан корректный номер телефона — отправить сообщение в WhatsApp некуда.",
				};
			}

			// Фаза 1: короткая транзакция с advisory lock для дедупликации и резервирования события
			const reserveOutcome = await runWriteTx(async (tx) => {
				await tx.execute(
					sql`SELECT pg_advisory_xact_lock(hashtext(${buildWhatsappSendLockKey(orgId, patientId)}));`,
				);

				const sixtySecondsAgo = new Date(Date.now() - 60_000);
				const duplicateCondition = idempotencyKey
					? or(
							and(
								eq(communicationEvents.message, message),
								gt(communicationEvents.createdAt, sixtySecondsAgo),
							),
							eq(communicationEvents.idempotencyKey, idempotencyKey),
						)
					: and(
							eq(communicationEvents.message, message),
							gt(communicationEvents.createdAt, sixtySecondsAgo),
						);

				const [recentDuplicate] = await tx
					.select({ id: communicationEvents.id })
					.from(communicationEvents)
					.where(
						and(
							eq(communicationEvents.organizationId, orgId),
							eq(communicationEvents.patientId, patientId),
							eq(communicationEvents.channel, "whatsapp"),
							eq(communicationEvents.direction, "outbound"),
							duplicateCondition,
						),
					)
					.limit(1);

				if (recentDuplicate) {
					return { isDuplicate: true as const };
				}

				const [inserted] = await tx
					.insert(communicationEvents)
					.values({
						organizationId: orgId,
						patientId,
						channel: "whatsapp",
						direction: "outbound",
						status: "queued",
						message,
						idempotencyKey: idempotencyKey ?? null,
					})
					.returning({ id: communicationEvents.id });

				return { isDuplicate: false as const, eventId: inserted?.id ?? null };
			});

			if (reserveOutcome.isDuplicate) {
				reply.code(409);
				return {
					error: "DuplicateMessage",
					message:
						"Такое же сообщение этому пациенту уже отправили меньше минуты назад.",
				};
			}

			// Фаза 2: внешний HTTP-запрос строго ВНЕ PG-транзакции
			const sendResult = await sendWhatsappTextMessage({
				...credentials,
				toPhoneE164: recipient,
				text: message,
			});

			// Фаза 3: короткая транзакция фиксации результата и post-commit WS
			await runWriteTx(async (tx) => {
				if (reserveOutcome.eventId) {
					await tx
						.update(communicationEvents)
						.set({
							status: sendResult.ok ? "sent" : "failed",
							providerCallId: sendResult.providerMessageId ?? null,
						})
						.where(
							and(
								eq(communicationEvents.id, reserveOutcome.eventId),
								eq(communicationEvents.organizationId, orgId),
							),
						);
				} else {
					await tx.insert(communicationEvents).values({
						organizationId: orgId,
						patientId,
						channel: "whatsapp",
						direction: "outbound",
						status: sendResult.ok ? "sent" : "failed",
						message,
						idempotencyKey: idempotencyKey ?? null,
						providerCallId: sendResult.providerMessageId ?? null,
					});
				}

				if (sendResult.ok) {
					onTenantTxCommit(() => {
						wsBroker.broadcastToOrganization(orgId, {
							type: "INBOX_NEW_MESSAGE",
							payload: {
								channel: "whatsapp",
								patientId,
								text: message,
								direction: "outbound",
							},
						});
					});
				}
			});

			if (!sendResult.ok) {
				request.log.warn(
					{ errorClass: sendResult.errorClass, errorCode: sendResult.errorCode },
					"WhatsApp Cloud API отклонил сообщение",
				);
				reply.code(502);
				return {
					error: "WhatsappSendFailed",
					errorClass: sendResult.errorClass,
					message: sendResult.errorMessage,
				};
			}

			return { ok: true, providerMessageId: sendResult.providerMessageId };
		},
	});

	/**
	 * POST /api/whatsapp/test-message
	 * Отправка тестового проверочного сообщения на номер WhatsApp без привязки к карточке пациента.
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/whatsapp/test-message",
		permission: "communications.write",
		authOptions: {
			requireStaffToken: true,
		},
		handler: async ({ organizationId: orgId, principal, runReadTx, runWriteTx, request, reply }) => {
			if (!orgId) {
				reply.code(401);
				return {
					error: "AuthRequired",
					message: "Требуется авторизация организации.",
				};
			}

			if (isTestMessageRateLimited(orgId)) {
				reply.header("Retry-After", "60");
				reply.code(429);
				return {
					error: "TooManyRequests",
					message: "Слишком много тестовых отправок. Повторите попытку через минуту.",
				};
			}

			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID.",
				};
			}
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

			const parsed = sendWhatsappTestMessageSchema.safeParse(request.body);
			if (!parsed.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message:
						parsed.error.issues[0]?.message ||
						"Укажите номер телефона и текст сообщения.",
				};
			}

			const secrecy = MessageTemplateEngine.detectMedicalSecrecyLeaks(parsed.data.message, {
				scope: "service",
				allowToothNumbers: false,
			});
			if (secrecy.hasCriticalLeak) {
				reply.code(422);
				return {
					error: "MedicalSecrecyViolation",
					message: "Сообщение содержит сведения, составляющие врачебную тайну.",
				};
			}

			const config = await runReadTx((tx) =>
				selectWhatsappBotConfigInTx(tx, orgId, WHATSAPP_CLOUD_API_PROVIDER),
			);

			const credentials = config
				? readWhatsappCredentials({
						...config,
						accessToken: resolveWabaAccessToken(config),
						organizationId: orgId,
					})
				: null;
			if (!credentials) {
				reply.code(400);
				return {
					error: "WhatsappNotConfigured",
					message: "WhatsApp не настроен или не заданы ключи доступа.",
				};
			}

			const recipient = normalizeWhatsappRecipient(parsed.data.phone);
			if (!recipient) {
				reply.code(422);
				return {
					error: "InvalidPhone",
					message: "Некорректный номер телефона получателя.",
				};
			}

			const sendResult = await sendWhatsappTextMessage({
				...credentials,
				toPhoneE164: recipient,
				text: parsed.data.message,
			});

			if (!sendResult.ok) {
				reply.code(502);
				return {
					error: "WhatsappSendFailed",
					message: sendResult.errorMessage,
				};
			}

			try {
				await runWriteTx(async (tx) => {
					await tx.insert(auditEvents).values({
						organizationId: orgId,
						actorUserId: principal.userId ?? null,
						action: "whatsapp_test_message_sent",
						entityType: "whatsapp_config",
						entityId: orgId,
						reason: `Тестовое сообщение WhatsApp отправлено (id: ${sendResult.providerMessageId ?? "n/a"}, ip: ${request.ip})`,
					});
				});
			} catch (auditErr: unknown) {
				request.log.warn(
					{ err: safeLogError(auditErr), orgId },
					"Failed to record audit event for WhatsApp test message",
				);
			}

			return {
				ok: true,
				providerMessageId: sendResult.providerMessageId,
				message: "Тестовое сообщение отправлено!",
			};
		},
	});
}
