import type { FastifyInstance, FastifyReply } from "fastify";
import { safeLogError } from "../observability/logger.js";
import { z } from "zod";
import { and, eq, gt, sql } from "drizzle-orm";
import { defineTenantMutation, defineTenantQuery } from "../core/routeFactories.js";
import * as schema from "../db/schema.js";
import { communicationEvents } from "../db/schema.js";
import {
	ensureAndLockDailySmsQuota,
	getDailySmsQuota,
	incrementDailySmsQuota,
} from "../db/uisSmsChatQuotasQuery.js";
import { enqueueMessage } from "../services/communications/dispatch/dispatcherCore.js";
import { MessageTemplateEngine } from "../services/communications/MessageTemplateEngine.js";
import { extractIdempotencyKey, isValidUuid } from "../utils/httpIdempotency.js";

const chatSendSchema = z
	.object({
		patientId: z.string().uuid(),
		message: z.string().min(1).max(2000),
		idempotencyKey: z.string().uuid().optional(),
	})
	.strict();

const CHAT_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const CHAT_READ_AUTH = {
	...CHAT_AUTH,
} as const;

class ChatRouteHttpError extends Error {
	readonly statusCode: number;
	readonly payload: Record<string, unknown>;

	constructor(statusCode: number, payload: Record<string, unknown>) {
		super(
			typeof payload.message === "string"
				? payload.message
				: String(payload.error ?? "ChatRouteError"),
		);
		this.name = "ChatRouteHttpError";
		this.statusCode = statusCode;
		this.payload = payload;
	}
}

async function handleChatMutationError(
	err: unknown,
	reply: FastifyReply,
): Promise<boolean> {
	if (err instanceof ChatRouteHttpError) {
		await reply.code(err.statusCode).send(err.payload);
		return true;
	}
	return false;
}

export async function registerChatRoutes(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/chat/quota",
		permission: { anyOf: ["communications.read", "clinical.read", "patients.read"] },
		authOptions: CHAT_READ_AUTH,
		handler: async ({ organizationId, tx, request, reply }) => {
			try {
				return await getDailySmsQuota(organizationId, tx);
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Ошибка при получении квоты SMS.",
				});
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/chat/sms/send",
		permission: { anyOf: ["communications.write", "clinical.write", "patients.write"] },
		authOptions: CHAT_AUTH,
		idempotency: "optional_header",
		onHandlerError: handleChatMutationError,
		execute: async ({ organizationId, tx, request, reply }) => {
			const parsed = chatSendSchema.safeParse(request.body);
			if (!parsed.success) {
				throw new ChatRouteHttpError(400, {
					error: "ValidationError",
					message: "Неверный формат данных",
				});
			}

			const headerIdemKey = extractIdempotencyKey(request);
			if (headerIdemKey && !isValidUuid(headerIdemKey)) {
				throw new ChatRouteHttpError(400, {
					error: "ValidationError",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID.",
				});
			}
			const effectiveIdempotencyKey =
				headerIdemKey ?? parsed.data.idempotencyKey ?? null;
			if (headerIdemKey) {
				reply.header("Idempotency-Key", headerIdemKey);
			}

			// 152-ФЗ / 323-ФЗ ст. 13: Запрет передачи сведений, составляющих врачебную тайну, в открытых SMS
			const leakCheck = MessageTemplateEngine.detectMedicalSecrecyLeaks(
				parsed.data.message,
			);

			const txResult = await (async () => {
				const quota = await ensureAndLockDailySmsQuota(organizationId, tx);
				if (quota.remaining <= 0) {
					return { kind: "quota_exceeded" as const, limit: quota.smsQuotaLimit };
				}

				const [patient] = await tx
					.select({
						phone: schema.patients.phone,
						status: schema.patients.status,
					})
					.from(schema.patients)
					.where(
						and(
							eq(schema.patients.id, parsed.data.patientId),
							eq(schema.patients.organizationId, organizationId),
						),
					)
					.limit(1);

				if (!patient) {
					return { kind: "patient_not_found" as const };
				}

				if (patient.status === "archived") {
					return { kind: "patient_archived" as const };
				}

				if (!patient.phone) {
					return { kind: "missing_phone" as const };
				}

				if (leakCheck.hasLeak) {
					return { kind: "medical_secrecy_leak" as const };
				}

				// Concurrency & idempotency guard: prevent double-clicks and repeated quota deductions
				// 1) idempotencyKey проверяется строго по organizationId (защита от повтора ключа с другим patientId)
				if (effectiveIdempotencyKey) {
					await tx.execute(
						sql`SELECT pg_advisory_xact_lock(hashtext(${`chat_sms:${organizationId}:${effectiveIdempotencyKey}`}))`,
					);
					const existingByKey = await tx
						.select({
							id: communicationEvents.id,
							status: communicationEvents.status,
							patientId: communicationEvents.patientId,
						})
						.from(communicationEvents)
						.where(
							and(
								eq(communicationEvents.organizationId, organizationId),
								eq(communicationEvents.idempotencyKey, effectiveIdempotencyKey),
							),
						)
						.limit(1);
					if (existingByKey.length > 0 && existingByKey[0]) {
						if (existingByKey[0].patientId !== parsed.data.patientId) {
							return { kind: "idempotency_conflict" as const };
						}
						return {
							kind: "duplicate" as const,
							event: {
								id: existingByKey[0].id,
								status: existingByKey[0].status,
							},
							remainingQuota: quota.remaining,
						};
					}
				}

				const thirtySecAgo = new Date(Date.now() - 30 * 1000);
				const recentSms = await tx
					.select({
						id: communicationEvents.id,
						status: communicationEvents.status,
					})
					.from(communicationEvents)
					.where(
						and(
							eq(communicationEvents.organizationId, organizationId),
							eq(communicationEvents.patientId, parsed.data.patientId),
							eq(communicationEvents.channel, "sms"),
							eq(communicationEvents.direction, "outbound"),
							eq(communicationEvents.message, parsed.data.message),
							gt(communicationEvents.createdAt, thirtySecAgo),
						),
					)
					.limit(1);

				if (recentSms.length > 0) {
					return {
						kind: "duplicate" as const,
						event: recentSms[0],
						remainingQuota: quota.remaining,
					};
				}

				// Постановка SMS в PostgreSQL Transactional Outbox (DEF-17-03 / Mandate 8bo) —
				// только запись в PostgreSQL, без сетевых HTTP/SMS вызовов внутри открытой транзакции.
				const dedupeKey =
					effectiveIdempotencyKey ||
					`chat_sms:${organizationId}:${parsed.data.patientId}:${Date.now()}`;

				const enqueueRes = await enqueueMessage(
					{
						organizationId,
						patientId: parsed.data.patientId,
						channel: "sms",
						intent: "general",
						scope: "service",
						recipientAddress: patient.phone,
						body: parsed.data.message,
						dedupeKey,
					},
					tx,
				);

				if (!enqueueRes.ok) {
					return {
						kind: "enqueue_failed" as const,
						reason: enqueueRes.reason,
					};
				}

				await incrementDailySmsQuota(organizationId, tx);

				// Чистый текст сообщения без [idempotency:...] в БД (DEF-MSG-04)
				const [event] = await tx
					.insert(communicationEvents)
					.values({
						organizationId,
						patientId: parsed.data.patientId,
						channel: "sms",
						direction: "outbound",
						status: "queued",
						message: parsed.data.message,
						idempotencyKey: effectiveIdempotencyKey,
					})
					.returning();

				return {
					kind: "ok" as const,
					event,
					remainingQuota: Math.max(0, quota.remaining - 1),
				};
			})();

			switch (txResult.kind) {
				case "quota_exceeded":
					throw new ChatRouteHttpError(403, {
						error: "QuotaExceeded",
						message: `Превышен дневной лимит SMS (${txResult.limit})`,
					});
				case "patient_not_found":
					throw new ChatRouteHttpError(404, {
						error: "PatientNotFound",
						message: "Пациент не найден в этой клинике.",
					});
				case "patient_archived":
					throw new ChatRouteHttpError(403, {
						error: "PermissionDenied",
						permission: "patients.archived.sms",
						message:
							"Отказ в отправке SMS архивированному пациенту (152-ФЗ / 323-ФЗ ст. 13): коммуникации с пациентом в архиве запрещены.",
					});
				case "missing_phone":
					throw new ChatRouteHttpError(400, {
						error: "MissingPhone",
						message: "У пациента не указан номер телефона",
					});
				case "medical_secrecy_leak":
					throw new ChatRouteHttpError(422, {
						error: "MedicalSecrecyViolationError",
						message: `Запрет передачи врачебной тайны по открытым SMS-каналам (323-ФЗ ст. 13, 152-ФЗ): обнаружены клинические данные (${leakCheck.reasons.join("; ")})`,
						detectedTerms: leakCheck.detectedTerms,
					});
				case "idempotency_conflict":
					throw new ChatRouteHttpError(409, {
						error: "IdempotencyKeyConflict",
						message: "Этот Idempotency-Key уже использован для отправки SMS другому пациенту.",
					});
				case "duplicate":
					request.log.info(
						{
							patientId: parsed.data.patientId,
							eventId: txResult.event?.id,
						},
						"[Chat] Duplicate SMS send blocked by idempotency guard (30s window)",
					);
					return {
						success: true,
						duplicate: true,
						event: txResult.event,
						remainingQuota: txResult.remainingQuota,
						message: "SMS уже отправлено (защита от повторной отправки)",
					};
				case "enqueue_failed":
					throw new ChatRouteHttpError(400, {
						error: "EnqueueFailed",
						message: txResult.reason || "Ошибка при постановке SMS в очередь отправки.",
					});
				case "ok":
					return {
						success: true,
						event: txResult.event,
						remainingQuota: txResult.remainingQuota,
					};
			}
		},
	});
}
