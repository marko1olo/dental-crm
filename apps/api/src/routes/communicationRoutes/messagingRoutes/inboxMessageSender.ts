import { createHash } from "node:crypto";
import { and, eq, gt, or, sql } from "drizzle-orm";
import type { TenantTxRunner } from "../../../core/routeFactories.js";
import {
	loadNonContactablePatients,
	type PatientNonContactableReason,
} from "../../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import { onTenantTxCommit, withTenantWriteCtx } from "../../../db/rls.js";
import { communicationEvents } from "../../../db/schema.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import type { CommunicationChannelCode } from "../../../services/communications/channelRouter.js";
import { loadConsentsByPatient } from "../../../services/communications/consentLoader.js";
import {
	decideConsent,
	resolveEffectiveOutboxScope,
} from "../../../services/communications/deliveryPolicy.js";
import { enqueueMessage } from "../../../services/communications/dispatch/dispatcherCore.js";
import type {
	CommunicationIntentCode,
	EnqueueMessageResult,
} from "../../../services/communications/dispatch/types.js";
import { resolveRecipientAddress } from "../../../services/communications/dispatch/channelAdapters.js";
import { MessageTemplateEngine } from "../../../services/communications/MessageTemplateEngine.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import {
	formatDateIsoInTimeZone,
	resolveClinicTimeZone,
} from "../../payrollModules/payrollTypesAndQueries.js";
import type { SendMessageBody } from "../types.js";

const logger = createApiLogger("inboxMessageSender");

function resolveCommunicationIntentCode(raw: string | undefined): CommunicationIntentCode {
	switch (raw) {
		case "appointment_confirmation":
		case "payment_reminder":
		case "post_visit_instruction":
		case "recall":
		case "document_ready":
		case "imaging_review":
		case "general":
		case "transactional_reply":
			return raw;
		default:
			return "general";
	}
}

export async function processSendMessage(
	orgId: string,
	patientId: string,
	data: SendMessageBody,
	runWriteTx?: TenantTxRunner,
) {
	const { message, channel: resolvedChannel, idempotencyKey, sanitize } = data;

	const secrecy = MessageTemplateEngine.detectMedicalSecrecyLeaks(message, {
		scope: "service",
		allowToothNumbers: true,
	});
	const trimmedMessage = message.trim();
	let messageToSend = trimmedMessage;
	let warning: string | undefined;

	if (secrecy.hasCriticalLeak) {
		if (sanitize) {
			const sanitized = MessageTemplateEngine.sanitizeMedicalSecrecy(trimmedMessage);
			messageToSend = sanitized.sanitizedText;
			warning = `Критические диагнозы автоматически санитизированы: ${secrecy.criticalTerms.join(", ")}`;
		} else {
			return {
				error: "MedicalSecrecyViolation",
				status: 422,
				message: `Отправка сведений о тяжелых соматических заболеваниях (ВИЧ, онкология, гепатит) по открытым каналам запрещена 152-ФЗ / 323-ФЗ ст. 13: ${secrecy.reasons.join("; ")}`,
				detectedTerms: secrecy.criticalTerms,
				canSanitize: true,
			};
		}
	} else if (secrecy.hasLeak) {
		if (sanitize) {
			const sanitized = MessageTemplateEngine.sanitizeMedicalSecrecy(trimmedMessage);
			messageToSend = sanitized.sanitizedText;
			warning = `Стоматологические термины санитизированы: ${secrecy.detectedTerms.join(", ")}`;
		} else {
			warning = `Внимание: сообщение содержит клинические термины (${secrecy.detectedTerms.join(", ")}).`;
		}
	}

	// 1. Проверяем наличие адреса получателя (телефон, email, telegram chatId, MAX)
	const resolvedChannelCode: CommunicationChannelCode = resolvedChannel;
	const recipient = await resolveRecipientAddress(
		orgId,
		resolvedChannelCode,
		patientId,
	);

	// 2. Постановка в PostgreSQL Transactional Outbox (DEF-17-03 / Mandate 8bo) с RLS + advisory lock
	const intentCode: CommunicationIntentCode = resolveCommunicationIntentCode(data.intent);

	let duplicateEvent: { id: string; createdAt: Date | null } | undefined;
	let nonContactableReason: PatientNonContactableReason | undefined;
	let consentDeniedReason: string | undefined;
	let outboxDuplicate = false;
	let enqueueRes: EnqueueMessageResult | undefined;
	let insertedEvent: typeof communicationEvents.$inferSelect | undefined;
	let failedEvent: typeof communicationEvents.$inferSelect | undefined;
	let recipientFailedEvent: typeof communicationEvents.$inferSelect | undefined;

	const writeTx: TenantTxRunner =
		runWriteTx ?? ((fn) => withTenantWriteCtx(orgId, fn));
	await writeTx(async (tx) => {
		const nonContactableMap = await loadNonContactablePatients(tx, orgId, [patientId]);
		nonContactableReason = nonContactableMap.get(patientId);
		if (nonContactableReason) {
			return;
		}
		const effectiveScope = resolveEffectiveOutboxScope(data.scope, intentCode);
		if (intentCode !== "transactional_reply") {
			const consentsByPatient = await loadConsentsByPatient(orgId, [patientId], tx);
			const consent = decideConsent(
				consentsByPatient.get(patientId) ?? [],
				resolvedChannelCode,
				effectiveScope,
			);
			if (!consent.allowed) {
				consentDeniedReason =
					consent.reason ??
					"Пациент отозвал согласие или не дал согласие на отправку по этому каналу.";
				return;
			}
		}
		const lockKey = `${orgId}:${patientId}:${resolvedChannel}`;
		await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

		const fifteenSecAgo = new Date(Date.now() - 15 * 1000);
		const duplicateConditions = [
			and(
				eq(communicationEvents.message, messageToSend),
				gt(communicationEvents.createdAt, fifteenSecAgo),
			),
		];
		if (idempotencyKey) {
			duplicateConditions.push(
				eq(communicationEvents.idempotencyKey, idempotencyKey),
			);
		}

		const recentEvents = await tx
			.select({
				id: communicationEvents.id,
				createdAt: communicationEvents.createdAt,
			})
			.from(communicationEvents)
			.where(
				and(
					eq(communicationEvents.organizationId, orgId),
					eq(communicationEvents.patientId, patientId),
					eq(communicationEvents.channel, resolvedChannel),
					eq(communicationEvents.direction, "outbound"),
					or(...duplicateConditions),
				),
			)
			.limit(1);

		if (recentEvents.length > 0) {
			duplicateEvent = recentEvents[0];
			return;
		}

		if (!recipient.address) {
			const [failed] = await tx
				.insert(communicationEvents)
				.values({
					organizationId: orgId,
					patientId,
					channel: resolvedChannel,
					direction: "outbound",
					status: "failed",
					message: messageToSend,
					idempotencyKey: idempotencyKey ?? null,
				})
				.returning();
			recipientFailedEvent = failed;
			return;
		}

		const clinicTz = await resolveClinicTimeZone(tx, orgId);
		const dayBucket = formatDateIsoInTimeZone(new Date(), clinicTz);
		const contentHash = createHash("sha256")
			.update(`${orgId}:${patientId}:${resolvedChannel}:${messageToSend}:${dayBucket}`)
			.digest("hex")
			.slice(0, 32);
		const dedupeKey =
			idempotencyKey ||
			`inbox:${orgId}:${patientId}:${resolvedChannel}:${dayBucket}:${contentHash}`;

		enqueueRes = await enqueueMessage(
			{
				organizationId: orgId,
				patientId,
				channel: resolvedChannelCode,
				intent: intentCode,
				scope: effectiveScope,
				recipientAddress: recipient.address,
				body: messageToSend,
				dedupeKey,
			},
			tx,
		);

		if (!enqueueRes.ok) {
			const [failed] = await tx
				.insert(communicationEvents)
				.values({
					organizationId: orgId,
					patientId,
					channel: resolvedChannel,
					direction: "outbound",
					status: "failed",
					message: messageToSend,
					idempotencyKey: idempotencyKey ?? null,
				})
				.returning();
			failedEvent = failed;
			return;
		}

		if (enqueueRes.duplicate) {
			outboxDuplicate = true;
			return;
		}

		// 3. Фиксируем событие в communicationEvents с чистым текстом и отдельным idempotencyKey
		const [inserted] = await tx
			.insert(communicationEvents)
			.values({
				organizationId: orgId,
				patientId,
				channel: resolvedChannel,
				direction: "outbound",
				status: "queued",
				message: messageToSend,
				idempotencyKey: idempotencyKey ?? null,
			})
			.returning();
		insertedEvent = inserted;
		if (inserted) {
			onTenantTxCommit(() => {
				try {
					wsBroker.broadcastToOrganization(orgId, {
						type: "INBOX_NEW_MESSAGE",
						payload: { patientId, event: inserted },
					});
					wsBroker.broadcastToPatient(orgId, patientId, {
						type: "INBOX_NEW_MESSAGE",
						payload: { event: inserted },
					});
				} catch (wsErr: unknown) {
					logger.warn(
						{ err: safeLogError(wsErr), orgId, patientId },
						"[inboxMessageSender] Failed to broadcast INBOX_NEW_MESSAGE over WebSocket",
					);
				}
			});
		}
	});

	if (nonContactableReason) {
		const reasonLabel =
			nonContactableReason === "deceased"
				? "Карта пациента закрыта (смерть пациента)"
				: nonContactableReason === "blacklisted"
					? "Пациент внесён в чёрный список"
					: nonContactableReason === "merged"
						? "Карта пациента объединена с другой картой"
						: "Карта пациента находится в архиве";
		return {
			success: false,
			status: 403,
			error:
				nonContactableReason === "archived"
					? "ArchivedPatientForbidden"
					: "NonContactablePatientForbidden",
			message: `Отправка сообщений недоступна: ${reasonLabel}.`,
			warning,
			hasMedicalSecrecyWarning: Boolean(warning),
		};
	}

	if (consentDeniedReason) {
		return {
			success: false,
			status: 403,
			error: "ConsentRequired",
			message: consentDeniedReason,
			warning,
			hasMedicalSecrecyWarning: Boolean(warning),
		};
	}

	if (duplicateEvent) {
		return {
			success: true,
			duplicate: true,
			event: duplicateEvent,
			message: "Сообщение уже отправлено (защита от повторной отправки)",
			warning,
			hasMedicalSecrecyWarning: Boolean(warning),
		};
	}

	if (outboxDuplicate && enqueueRes?.ok) {
		return {
			success: true,
			duplicate: true,
			outboxId: enqueueRes.outboxId,
			message: "Сообщение уже поставлено в очередь (защита от повторной отправки)",
			warning,
			hasMedicalSecrecyWarning: Boolean(warning),
		};
	}

	if (recipientFailedEvent || !recipient.address) {
		return {
			success: false,
			status: 422,
			error: "RecipientAddressMissing",
			message:
				recipient.reason ||
				"Не удалось определить контактные данные получателя для выбранного канала связи.",
			event: recipientFailedEvent,
			warning,
			hasMedicalSecrecyWarning: Boolean(warning),
		};
	}

	if (!enqueueRes || !enqueueRes.ok) {
		return {
			success: false,
			status: 400,
			error: "EnqueueFailed",
			message: enqueueRes?.reason ?? "Ошибка при постановке сообщения.",
			event: failedEvent,
			warning,
			hasMedicalSecrecyWarning: Boolean(warning),
		};
	}

	return {
		success: true,
		event: insertedEvent,
		outboxId: enqueueRes.outboxId,
		warning,
		hasMedicalSecrecyWarning: Boolean(warning),
	};
}
