/**
 * @file dispatcherCore.ts
 * @description Layer 3: Core omnichannel communications dispatch engine,
 * transactional message enqueueing, outbox batch processing, and CommunicationsDispatcher facade.
 */

import { isValidUuid } from "@dental/shared";
import { and, eq, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import {
	loadNonContactablePatients,
	type PatientNonContactableReason,
} from "../../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { withCrossTenantInfra } from "../../../security/publicTokenResolver.js";
import {
	ensureAndLockDailySmsQuota,
	getDailySmsQuota,
} from "../../../db/uisSmsChatQuotasQuery.js";
import {
	appointments,
	auditEvents,
	communicationOutbox,
	communicationTasks,
} from "../../../db/schema.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { resolveEffectiveSettings } from "../../settings/clinicSettingsEngine.js";
import {
	type ChannelCredentialSet,
	ChannelSecretDecryptError,
	type CommunicationChannelCode,
	type CommunicationConsentScope,
	isMachineDeliverableChannel,
	resolveChannelCredentials,
	sendThroughChannel,
	type TelegramReplyMarkup,
} from "../channelRouter.js";
import {
	type DeliveryErrorClass,
	decideAfterFailure,
	decideConsent,
	decideQuietHours,
} from "../deliveryPolicy.js";
import { MessageTemplateEngine } from "../MessageTemplateEngine.js";
import { checkChannelFit } from "../templateEngine/templateRenderer.js";
import { resolveRecipientAddress } from "./channelAdapters.js";
import { loadConsentsByPatient } from "../consentLoader.js";
import {
	claimBatch,
	countQueueRemainder,
	countSentToday,
	loadConsents,
	markDeferred,
	markSuppressed,
	releaseStuckLocks,
} from "./outboxRetryQueue.js";
import { resolveCommunicationSettings } from "./channelDispatchConfig.js";
import type {
	DispatchOptions,
	DispatchReport,
	EnqueueMessageInput,
	EnqueueMessageResult,
	OutboxRow,
	ProcessRowContext,
	RowOutcome,
} from "./types.js";

const logger = createApiLogger("communicationsDispatcherCore");

const APPOINTMENT_REMINDER_DEDUPE_RE =
	/^reminder:(?:appointment:)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):/i;
const REMINDABLE_APPOINTMENT_STATUSES = new Set(["planned", "confirmed"]);
const NON_REMINDABLE_STATUS_LABELS: Readonly<Record<string, string>> = {
	arrived: "пациент уже пришёл",
	in_treatment: "приём уже идёт",
	completed: "приём завершён",
	cancelled: "приём отменён",
	no_show: "неявка на приём",
};
const NON_CONTACTABLE_REASON_LABELS: Readonly<Record<PatientNonContactableReason, string>> = {
	deceased: "Пациент умер: отправка сообщений запрещена.",
	merged: "Карта пациента объединена с другой: отправка сообщений запрещена.",
	blacklisted: "Пациент в чёрном списке: отправка сообщений запрещена.",
	archived: "Пациент в архиве: отправка сообщений запрещена.",
};

function extractReminderAppointmentId(row: OutboxRow): string | null {
	if (
		row.attributionKind === "appointment" &&
		row.attributionEntityId &&
		isValidUuid(row.attributionEntityId)
	) {
		return row.attributionEntityId.trim();
	}
	const match = row.dedupeKey ? APPOINTMENT_REMINDER_DEDUPE_RE.exec(row.dedupeKey) : null;
	return match?.[1] ?? null;
}

function parseTelegramReplyMarkup(raw: unknown): TelegramReplyMarkup | undefined {
	if (!isPlainRecord(raw)) {
		return undefined;
	}
	const rawKb = raw.inline_keyboard;
	if (!Array.isArray(rawKb)) return undefined;
	const rows: Array<Array<{ text: string; callback_data?: string; url?: string }>> = [];
	for (const row of rawKb) {
		if (!Array.isArray(row)) continue;
		const parsedRow: Array<{ text: string; callback_data?: string; url?: string }> = [];
		for (const btn of row) {
			if (!isPlainRecord(btn)) continue;
			if (typeof btn.text !== "string") continue;
			parsedRow.push({
				text: btn.text,
				...(typeof btn.callback_data === "string" ? { callback_data: btn.callback_data } : {}),
				...(typeof btn.url === "string" ? { url: btn.url } : {}),
			});
		}
		if (parsedRow.length > 0) rows.push(parsedRow);
	}
	return rows.length > 0 ? { inline_keyboard: rows } : undefined;
}

export function isGlobalAutopilotKillSwitchActive(
	env: NodeJS.ProcessEnv = process.env,
): boolean {
	const raw = env.DENTE_AUTOPILOT_GLOBAL_KILL?.trim().toLowerCase();
	return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

export async function isAutopilotMasterEnabled(
	organizationId: string,
	options?: { tx?: TenantDb; env?: NodeJS.ProcessEnv },
): Promise<boolean> {
	if (isGlobalAutopilotKillSwitchActive(options?.env ?? process.env)) {
		return false;
	}
	try {
		const effective = await resolveEffectiveSettings(organizationId, {
			keys: ["autopilot.general.master_enabled", "autopilot.master_enabled"],
			...(options?.tx ? { tx: options.tx } : {}),
		});
		const canonical = effective["autopilot.general.master_enabled"];
		if (canonical && canonical.effectiveScope !== "default") {
			return canonical.value !== false;
		}
		const legacy = effective["autopilot.master_enabled"];
		if (legacy && legacy.value !== undefined) {
			return legacy.value !== false;
		}
		return canonical?.value !== false;
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), organizationId },
			"[isAutopilotMasterEnabled] Failed to resolve autopilot.master_enabled, failing closed",
		);
		return false;
	}
}

function hasChannelCredentialsConfigured(
	channel: CommunicationChannelCode,
	credentials: ChannelCredentialSet,
): boolean {
	switch (channel) {
		case "telegram":
			return Boolean(credentials.telegramBotToken);
		case "whatsapp":
			return Boolean(credentials.whatsapp || credentials.whatsappBridge);
		case "sms":
			return Boolean(credentials.sms);
		case "email":
			return Boolean(credentials.smtp);
		case "max":
			return Boolean(credentials.maxBotToken);
		case "vk":
			return Boolean(credentials.vkGroupToken);
		default:
			return false;
	}
}

async function insertOutboxEntry(
	targetTx: TenantDb,
	input: EnqueueMessageInput,
	effectiveScope: CommunicationConsentScope,
	recipientAddress: string,
	body: string,
	scheduledAt: Date,
): Promise<EnqueueMessageResult> {
	const [inserted] = await targetTx
		.insert(communicationOutbox)
		.values({
			organizationId: input.organizationId,
			clinicId: input.clinicId ?? null,
			patientId: input.patientId ?? null,
			taskId: input.taskId ?? null,
			templateId: input.templateId ?? null,
			campaignId: input.campaignId ?? null,
			channel: input.channel,
			intent: input.intent,
			scope: effectiveScope,
			recipientAddress,
			subject: input.subject?.trim() || null,
			body,
			status: "queued",
			scheduledAt,
			nextAttemptAt: scheduledAt,
			maxAttempts: input.maxAttempts ?? 5,
			dedupeKey: input.dedupeKey,
			replyMarkupJson: input.replyMarkup
				? { inline_keyboard: input.replyMarkup.inline_keyboard }
				: null,
			fallbackSmsBody: input.fallbackSmsBody?.trim() || null,
			priorityTier: input.priorityTier ?? "P1",
			attributionKind: input.attributionKind ?? null,
			attributionEntityId: input.attributionEntityId ?? null,
			experimentId: input.experimentId ?? null,
			experimentVariant: input.experimentVariant ?? null,
		})
		// Повтор постановки — обычное дело при перезапуске планировщика.
		// Это не ошибка и не повод отправить второе сообщение.
		.onConflictDoNothing({
			target: [
				communicationOutbox.organizationId,
				communicationOutbox.dedupeKey,
			],
		})
		.returning({ id: communicationOutbox.id });

	if (inserted)
		return { ok: true as const, outboxId: inserted.id, duplicate: false };

	const [existing] = await targetTx
		.select({ id: communicationOutbox.id })
		.from(communicationOutbox)
		.where(
			and(
				eq(communicationOutbox.organizationId, input.organizationId),
				eq(communicationOutbox.dedupeKey, input.dedupeKey),
			),
		)
		.limit(1);

	return existing
		? { ok: true as const, outboxId: existing.id, duplicate: true }
		: {
				ok: false as const,
				reason: "Не удалось поставить сообщение в очередь.",
			};
}

async function recordConsentRefusal(
	input: EnqueueMessageInput,
	reason: string,
	tx?: TenantDb,
): Promise<void> {
	const persist = async (targetTx: TenantDb) =>
		targetTx.insert(auditEvents).values({
			organizationId: input.organizationId,
			entityType: "communication_outbox",
			entityId: input.patientId ?? "unknown",
			action: "MARKETING_ENQUEUE_BLOCKED",
			reason: `152-ФЗ / ФЗ-38 ст. 18: ${reason} Канал: ${input.channel}, интент: ${input.intent}.`,
		});
	try {
		if (tx) {
			await persist(tx);
			return;
		}
		await withTenantWriteCtx(input.organizationId, persist);
	} catch (err: unknown) {
		logger.error(
			{ err: safeLogError(err), organizationId: input.organizationId },
			"[enqueueMessage] Failed to persist marketing consent refusal",
		);
	}
}

export async function enqueueMessage(
	input: EnqueueMessageInput,
	tx?: TenantDb,
): Promise<EnqueueMessageResult> {
	if (!isMachineDeliverableChannel(input.channel)) {
		return {
			ok: false,
			reason: `Канал «${input.channel}» не отправляется автоматически — это задача сотруднику, а не сообщение в очереди.`,
		};
	}
	const body = input.body.trim();
	if (!body) return { ok: false, reason: "Пустой текст сообщения." };

	const effectiveScope: CommunicationConsentScope = input.scope ?? "marketing";

	const secrecy = MessageTemplateEngine.detectMedicalSecrecyLeaks(body, {
		scope: effectiveScope,
		allowToothNumbers: effectiveScope === "service",
	});
	if (secrecy.hasLeak) {
		return {
			ok: false,
			reason: `Отправка медицинских сведений, диагнозов или формулы зубов по открытым каналам связи запрещена (152-ФЗ / 323-ФЗ ст. 13): ${secrecy.reasons.join("; ")}`,
		};
	}

	// Согласие на рекламу проверяется уже на постановке в очередь (152-ФЗ / ФЗ-38 ст. 18),
	// а не только внутри диспетчера. Проверка при отправке сохраняется: согласие
	// могли отозвать, пока сообщение ждало в очереди.
	if (effectiveScope === "marketing" && input.patientId) {
		const consentsByPatient = await loadConsentsByPatient(
			input.organizationId,
			[input.patientId],
			tx,
		);
		const consent = decideConsent(
			consentsByPatient.get(input.patientId) ?? [],
			input.channel,
			"marketing",
		);
		if (!consent.allowed) {
			const reason =
				consent.reason ??
				"Нет согласия на рекламные сообщения по этому каналу.";
			await recordConsentRefusal(input, reason, tx);
			return { ok: false, code: "CONSENT_REQUIRED", reason };
		}
	}

	// Длина проверяется на входе, а не при отправке: узнать о том, что SMS
	// разрослась на восемь сегментов, нужно до того, как за неё заплатят.
	const fit = checkChannelFit(input.channel, body);
	if (!fit.ok) return { ok: false, reason: fit.problems.join(" ") };

	let recipientAddress = input.recipientAddress?.trim() || null;
	if (!recipientAddress) {
		if (!input.patientId)
			return { ok: false, reason: "Не указан ни получатель, ни пациент." };
		const resolved = await resolveRecipientAddress(
			input.organizationId,
			input.channel,
			input.patientId,
			tx,
		);
		if (!resolved.address)
			return { ok: false, reason: resolved.reason ?? "Отправлять некуда." };
		recipientAddress = resolved.address;
	}

	const scheduledAt = input.scheduledAt ?? new Date();

	// Если передана внешняя транзакция tx, пишем напрямую в неё,
	// предотвращая Dual-Write разрыв при откате бизнес-транзакции.
	if (tx) {
		return insertOutboxEntry(tx, input, effectiveScope, recipientAddress, body, scheduledAt);
	}

	// Иначе открываем контекст арендатора (RLS).
	return withTenantWriteCtx(input.organizationId, (tenantTx) =>
		insertOutboxEntry(tenantTx, input, effectiveScope, recipientAddress, body, scheduledAt),
	);
}

/**
 * Одна строка очереди: проверки, отправка, запись итога. Возвращает, что
 * именно произошло, — отчёт собирается вызывающим.
 */
export async function processRow(
	row: OutboxRow,
	context: ProcessRowContext,
): Promise<RowOutcome> {
	const { credentials, settings, now } = context;
	const channel: CommunicationChannelCode = row.channel;
	const scope: CommunicationConsentScope = row.scope;

	if (!isMachineDeliverableChannel(channel)) {
		await markSuppressed(row, "Канал не отправляется автоматически.", now);
		return "suppressed";
	}

	const secrecy = MessageTemplateEngine.detectMedicalSecrecyLeaks(row.body, {
		scope,
		allowToothNumbers: scope === "service",
	});
	if (secrecy.hasLeak) {
		await markSuppressed(
			row,
			`152-ФЗ / 323-ФЗ ст. 13: Запрещена отправка врачебной тайны (${secrecy.reasons.join(", ")})`,
			now,
		);
		return "suppressed";
	}

	if (row.patientId) {
		const restrictionReason = context.nonContactablePatients?.get(row.patientId);
		if (restrictionReason) {
			await markSuppressed(
				row,
				NON_CONTACTABLE_REASON_LABELS[restrictionReason],
				now,
			);
			return "suppressed";
		}
		if (context.archivedPatientIds?.has(row.patientId)) {
			await markSuppressed(
				row,
				NON_CONTACTABLE_REASON_LABELS.archived,
				now,
			);
			return "suppressed";
		}
	}

	/*
	 * ОТВЕТ НА ОБРАЩЕНИЕ ПАЦИЕНТА — единственное исключение из проверок согласия
	 * и тихих часов.
	 *
	 * Пациент написал «СТОП»: согласие отозвано в ту же секунду, поэтому обычная
	 * проверка запретила бы даже подтверждение его собственной просьбы, а тихие
	 * часы отложили бы ответ до утра. Человек в этот момент ждёт ответа и не
	 * знает, услышали его или нет.
	 *
	 * Исключение узкое по построению: оно привязано к назначению
	 * transactional_reply, которое ставится только в разборе входящих сообщений
	 * (services/messengerIngestion.ts) в ответ на действие пациента, и никогда —
	 * рассылками, напоминаниями или ручной отправкой. Суточный предел сообщений
	 * пациенту при этом СОХРАНЯЕТСЯ: он защищает от цикла, если пациент шлёт
	 * «СТОП» десять раз подряд.
	 */
	const isTransactionalReply = row.intent === "transactional_reply";

	if (context.autopilotEnabled === false && !isTransactionalReply) {
		await markSuppressed(
			row,
			"Автопилот коммуникаций отключён (autopilot.master_enabled=false / kill-switch).",
			now,
		);
		return "suppressed";
	}

	// Согласие проверяется здесь, а не при постановке: за время ожидания в
	// очереди пациент мог отказаться, и отправить после отказа — нарушение.
	if (row.patientId) {
		if (!isTransactionalReply) {
			const consent = decideConsent(
				context.consents.get(row.patientId) ?? [],
				channel,
				scope,
			);
			if (!consent.allowed) {
				await markSuppressed(
					row,
					consent.reason ?? "Нет согласия на сообщения по этому каналу.",
					now,
				);
				return "suppressed";
			}
		}

		// Суточный предел действует и для ответа на обращение: он защищает от
		// цикла, если пациент отправит «СТОП» десять раз подряд.
		const alreadySent = context.sentToday.get(row.patientId) ?? 0;
		if (alreadySent >= settings.dailyLimitPerPatient) {
			await markSuppressed(
				row,
				`Достигнут суточный предел сообщений пациенту (${settings.dailyLimitPerPatient}).`,
				now,
			);
			return "suppressed";
		}
	}

	// Тихие часы к ответу на обращение не применяются: пациент написал сейчас и
	// ждёт ответа сейчас, а не в девять утра.
	const quietHours = isTransactionalReply
		? ({ action: "send" } as const)
		: decideQuietHours(now, scope, settings);
	if (quietHours.action === "suppress") {
		await markSuppressed(row, quietHours.reason, now);
		return "suppressed";
	}
	if (quietHours.action === "defer") {
		await markDeferred(
			row,
			quietHours.notBefore,
			"Тихие часы: отправка отложена до утра.",
			now,
		);
		return "deferred";
	}

	if (
		(settings.rfMessengersOnly || credentials.rfMessengersOnly) &&
		(channel === "whatsapp" || channel === "telegram")
	) {
		await markSuppressed(
			row,
			"Режим «Только отечественные каналы» (rfMessengersOnly): отправка через WhatsApp и Telegram отключена.",
			now,
		);
		return "suppressed";
	}

	if (row.intent === "appointment_confirmation") {
		const appointmentId = extractReminderAppointmentId(row);
		if (appointmentId) {
			const appointmentRow = await withTenantReadCtx(row.organizationId, async (tx) => {
				const [found] = await tx
					.select({ status: appointments.status })
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, row.organizationId),
							eq(appointments.id, appointmentId),
						),
					)
					.limit(1);
				return found ?? null;
			});
			if (!appointmentRow) {
				await markSuppressed(
					row,
					"Напоминание отменено: запись на приём не найдена.",
					now,
				);
				return "suppressed";
			}
			if (!REMINDABLE_APPOINTMENT_STATUSES.has(appointmentRow.status)) {
				const statusLabel =
					NON_REMINDABLE_STATUS_LABELS[appointmentRow.status] ?? appointmentRow.status;
				await markSuppressed(
					row,
					`Напоминание отменено: ${statusLabel}.`,
					now,
				);
				return "suppressed";
			}
		}
	}

	const attempt = row.attempts + 1;
	const persistedReplyMarkup =
		channel === "telegram"
			? parseTelegramReplyMarkup(row.replyMarkupJson)
			: undefined;
	const result = await sendThroughChannel(
		{
			channel,
			recipientAddress: row.recipientAddress,
			subject: row.subject,
			body: row.body,
			idempotencyKey: row.dedupeKey,
			intent: row.intent,
			...(persistedReplyMarkup ? { replyMarkup: persistedReplyMarkup } : {}),
		},
		credentials,
	);

	if (result.ok) {
		await withTenantWriteCtx(row.organizationId, async (tx) => {
			const updated = await tx
				.update(communicationOutbox)
				.set({
					status: "sent",
					attempts: attempt,
					sentAt: now,
					lockedAt: null,
					lockedBy: null,
					providerMessageId: result.providerMessageId,
					segments: result.segments,
					lastErrorClass: null,
					lastErrorMessage: null,
					updatedAt: now,
				})
				.where(
					and(
						eq(communicationOutbox.organizationId, row.organizationId),
						eq(communicationOutbox.id, row.id),
						eq(communicationOutbox.status, "sending"),
						...(row.lockedBy ? [eq(communicationOutbox.lockedBy, row.lockedBy)] : []),
					),
				)
				.returning({ id: communicationOutbox.id });

			if (updated.length > 0 && row.taskId) {
				await tx
					.update(communicationTasks)
					.set({
						status: "sent",
						lastEventAt: now,
					})
					.where(
						and(
							eq(communicationTasks.organizationId, row.organizationId),
							eq(communicationTasks.id, row.taskId),
						),
					);
			}
		});

		if (row.patientId) {
			context.sentToday.set(
				row.patientId,
				(context.sentToday.get(row.patientId) ?? 0) + 1,
			);
		}
		return "sent";
	}

	const outcome = decideAfterFailure({
		attempt,
		maxAttempts: row.maxAttempts,
		errorClass: result.errorClass,
		errorMessage: result.errorMessage,
		settings,
		jitterSeed: row.id,
		...(result.retryAfterSeconds !== undefined
			? { retryAfterSeconds: result.retryAfterSeconds }
			: {}),
	});

	if (outcome.kind === "retry") {
		await withTenantWriteCtx(row.organizationId, (tx) =>
			tx
				.update(communicationOutbox)
				.set({
					status: "queued",
					attempts: attempt,
					lockedAt: null,
					lockedBy: null,
					nextAttemptAt: new Date(now.getTime() + outcome.delaySeconds * 1000),
					lastErrorClass: outcome.errorClass,
					lastErrorMessage: outcome.errorMessage,
					updatedAt: now,
				})
				.where(
					and(
						eq(communicationOutbox.organizationId, row.organizationId),
						eq(communicationOutbox.id, row.id),
						eq(communicationOutbox.status, "sending"),
						...(row.lockedBy ? [eq(communicationOutbox.lockedBy, row.lockedBy)] : []),
					),
				),
		);
		return "retried";
	}

	// Динамический каскадный переход на резервный канал (Dynamic Channel Fallback Cascade)
	// Запускается при окончательном отказе канала И при `not_configured`, проверяя
	// наличие настроенного транспорта, согласие пациента и дневную SMS-квоту.
	const canCascade =
		outcome.kind === "failed" ||
		(outcome.kind === "suppressed" && outcome.errorClass === "not_configured");
	if (
		canCascade &&
		row.patientId &&
		Array.isArray(settings.channelFallback) &&
		settings.channelFallback.length > 1
	) {
		const dedupedFallback: CommunicationChannelCode[] = [];
		const seenFallback = new Set<string>();
		for (const candidate of settings.channelFallback) {
			if (!seenFallback.has(candidate)) {
				seenFallback.add(candidate);
				dedupedFallback.push(candidate);
			}
		}
		const visitedChannels = new Set<string>([channel]);
		const prevDetailRaw = (row.receiptDetail ?? "").trim();
		// Parse strictly from anchored structured prefix so free-text provider errors
		// like "max: 160 chars exceeded" or "email: bounce" never skip fallback channels.
		const visitedPrefixMatch = /^\[visited:([a-z,]+)\]/.exec(prevDetailRaw);
		if (visitedPrefixMatch?.[1]) {
			for (const token of visitedPrefixMatch[1].split(",")) {
				if (token) visitedChannels.add(token);
			}
		}
		const currentIdx = dedupedFallback.indexOf(channel);
		if (currentIdx >= 0 && currentIdx < dedupedFallback.length - 1) {
			for (
				let nextIdx = currentIdx + 1;
				nextIdx < dedupedFallback.length;
				nextIdx++
			) {
				const nextChannel = dedupedFallback[nextIdx];
				if (!nextChannel || visitedChannels.has(nextChannel) || !isMachineDeliverableChannel(nextChannel)) continue;
				if (
					credentials.rfMessengersOnly &&
					(nextChannel === "whatsapp" || nextChannel === "telegram")
				) {
					continue;
				}
				if (!hasChannelCredentialsConfigured(nextChannel, credentials)) continue;

				if (!isTransactionalReply) {
					const nextConsent = decideConsent(
						context.consents.get(row.patientId) ?? [],
						nextChannel,
						scope,
					);
					if (!nextConsent.allowed) continue;
				}

				if (nextChannel === "sms" && (context.smsQuotaRemaining ?? 1) <= 0) {
					continue;
				}

				const nextAddr = await resolveRecipientAddress(
					row.organizationId,
					nextChannel,
					row.patientId,
				);
				const fallbackAddress = nextAddr.address;
				if (fallbackAddress) {
					const nextBody =
						nextChannel === "sms" && row.fallbackSmsBody
							? row.fallbackSmsBody
							: row.body;
					const fit = checkChannelFit(nextChannel, nextBody);
					if (fit.ok) {
						const strippedPrevDetail = prevDetailRaw
							.replace(/^\[visited:[a-z,]*\]\s*/, "")
							.trim();
						const cascadeEntry = `${channel}: ${outcome.errorClass ?? "error"} (${outcome.errorMessage ?? "ошибка"}) -> ${nextChannel}`;
						const visitedHeader = `[visited:${Array.from(visitedChannels).join(",")}]`;
						const nextReceiptDetail = (
							strippedPrevDetail
								? `${visitedHeader} ${strippedPrevDetail} | ${cascadeEntry}`
								: `${visitedHeader} Каскад: ${cascadeEntry}`
						).slice(0, 1000);
						const cascaded = await withTenantWriteCtx(row.organizationId, async (tx) => {
							if (nextChannel === "sms") {
								const lockedQuota = await ensureAndLockDailySmsQuota(
									row.organizationId,
									tx,
									now,
								);
								context.smsQuotaRemaining = lockedQuota.remaining;
								if (lockedQuota.remaining <= 0) {
									return "quota_exhausted" as const;
								}
							}
							const updatedRows = await tx
								.update(communicationOutbox)
								.set({
									channel: nextChannel,
									recipientAddress: fallbackAddress,
									body: nextBody,
									status: "queued",
									attempts: attempt,
									lockedAt: null,
									lockedBy: null,
									nextAttemptAt: now,
									lastErrorClass: outcome.errorClass,
									lastErrorMessage: `Каскад доставки: сбой канала ${channel} (${outcome.errorMessage ?? "ошибка"}), эскалация на ${nextChannel}`,
									receiptDetail: nextReceiptDetail,
									updatedAt: now,
								})
								.where(
									and(
										eq(communicationOutbox.organizationId, row.organizationId),
										eq(communicationOutbox.id, row.id),
										eq(communicationOutbox.status, "sending"),
										...(row.lockedBy ? [eq(communicationOutbox.lockedBy, row.lockedBy)] : []),
									),
								)
								.returning({ id: communicationOutbox.id });
							return updatedRows.length > 0 ? ("updated" as const) : ("lost_lock" as const);
						});
						if (cascaded === "quota_exhausted") {
							continue;
						}
						if (cascaded === "lost_lock") {
							return "lost_lock";
						}
						if (cascaded === "updated" && nextChannel === "sms" && context.smsQuotaRemaining !== undefined) {
							context.smsQuotaRemaining = Math.max(0, context.smsQuotaRemaining - 1);
						}
						return "retried";
					}
				}
			}
		}
	}

	await withTenantWriteCtx(row.organizationId, async (tx) => {
		const updated = await tx
			.update(communicationOutbox)
			.set({
				status: outcome.kind === "suppressed" ? "suppressed" : "failed",
				attempts: attempt,
				lockedAt: null,
				lockedBy: null,
				lastErrorClass: outcome.errorClass,
				lastErrorMessage: outcome.errorMessage,
				updatedAt: now,
			})
			.where(
				and(
					eq(communicationOutbox.organizationId, row.organizationId),
					eq(communicationOutbox.id, row.id),
					eq(communicationOutbox.status, "sending"),
					...(row.lockedBy ? [eq(communicationOutbox.lockedBy, row.lockedBy)] : []),
				),
			)
			.returning({ id: communicationOutbox.id });

		if (updated.length > 0 && row.taskId) {
			await tx
				.update(communicationTasks)
				.set({
					status: "failed",
					lastErrorMessage: outcome.errorMessage ?? outcome.errorClass,
					lastEventAt: now,
				})
				.where(
					and(
						eq(communicationTasks.organizationId, row.organizationId),
						eq(communicationTasks.id, row.taskId),
					),
				);
		}
	});

	return outcome.kind === "suppressed" ? "not_configured" : "failed";
}

/**
 * Клиники, у которых в очереди есть строка, требующая внимания этого прохода:
 * подошедшая по сроку либо зависшая в захвате. Порядок — по срочности, чтобы
 * общий бюджет пачки доставался сначала тем, у кого срок раньше.
 */
export async function listOutboxOrganizations(
	now: Date,
	stuckLockMinutes: number,
): Promise<string[]> {
	const stuckThreshold = new Date(now.getTime() - stuckLockMinutes * 60_000);
	// Single pre-tenant scan via communication_outbox_status_next_attempt_idx
	// instead of O(N_orgs) set_config + SELECT sweeps every 30s.
	const rows = await withCrossTenantInfra((tx) =>
		tx
			.select({
				organizationId: communicationOutbox.organizationId,
				earliestAttemptAt: sql<Date | string | null>`min(${communicationOutbox.nextAttemptAt})`,
			})
			.from(communicationOutbox)
			.where(
				or(
					and(
						eq(communicationOutbox.status, "queued" as const),
						lte(communicationOutbox.nextAttemptAt, now),
					),
					and(
						eq(communicationOutbox.status, "sending" as const),
						or(
							lt(communicationOutbox.lockedAt, stuckThreshold),
							isNull(communicationOutbox.lockedAt),
						),
					),
				),
			)
			.groupBy(communicationOutbox.organizationId)
			.orderBy(sql`min(${communicationOutbox.nextAttemptAt}) ASC NULLS FIRST`),
	);
	return rows.map((row) => row.organizationId);
}

/**
 * Проход по очереди ОДНОЙ клиники. Каждая БД-операция (захват, чтение настроек/согласий,
 * сохранение итога) открывает собственную короткую транзакцию, оставляя внешний сетевой
 * вызов `sendThroughChannel` строго ВНЕ открытой транзакции PG18 (TX-split).
 */
export async function dispatchForOrganization(input: {
	readonly organizationId: string;
	readonly now: Date;
	readonly batchSize: number;
	readonly workerId: string;
	readonly stuckLockMinutes: number;
}): Promise<DispatchReport> {
	const { now, workerId, stuckLockMinutes, batchSize } = input;
	const organizationScope = input.organizationId;
	const releasedStuck = await releaseStuckLocks(
		now,
		stuckLockMinutes,
		organizationScope,
	);
	// Бюджет прохода мог кончиться на предыдущих клиниках: тогда строки не
	// забираются вовсе, но остаток очереди этой клиники всё равно считается.
	const claimed =
		batchSize > 0
			? await claimBatch(now, batchSize, workerId, organizationScope)
			: [];
	const handledIds = claimed.map((row) => row.id);
	const report = {
		claimed: claimed.length,
		sent: 0,
		retried: 0,
		failed: 0,
		suppressed: 0,
		notConfigured: 0,
		deferred: 0,
		releasedStuck,
		awaitingRetry: 0,
		awaitingSchedule: 0,
	};
	if (claimed.length === 0) {
		return {
			...report,
			...(await countQueueRemainder(now, organizationScope, handledIds)),
		};
	}

	const byOrganization = new Map<string, OutboxRow[]>();
	for (const row of claimed) {
		const list = byOrganization.get(row.organizationId) ?? [];
		list.push(row);
		byOrganization.set(row.organizationId, list);
	}

	for (const [organizationId, rows] of byOrganization) {
		// Sequential reads: nested withTenantReadCtx reuses the same ALS tx client.
		let credentials: ChannelCredentialSet;
		try {
			credentials = await resolveChannelCredentials(organizationId);
		} catch (err: unknown) {
			if (err instanceof ChannelSecretDecryptError) {
				logger.error(
					{ err: safeLogError(err), organizationId, rowCount: rows.length },
					"[dispatchForOrganization] Vault decrypt failed for organization; failing its batch without blocking healthy clinics",
				);
				const rowIds = rows.map((row) => row.id);
				if (rowIds.length > 0) {
					await withTenantWriteCtx(organizationId, (tx) =>
						tx
							.update(communicationOutbox)
							.set({
								status: "failed",
								attempts: sql`${communicationOutbox.attempts} + 1`,
								lockedAt: null,
								lockedBy: null,
								lastErrorClass: "auth",
								lastErrorMessage: err.message,
								updatedAt: now,
							})
							.where(
								and(
									eq(communicationOutbox.organizationId, organizationId),
									inArray(communicationOutbox.id, rowIds),
								),
							),
					);
					report.failed += rowIds.length;
				}
				continue;
			}
			throw err;
		}
		const settings = await resolveCommunicationSettings(organizationId);
		const autopilotEnabled = await isAutopilotMasterEnabled(organizationId);
		const smsQuota = await withTenantReadCtx(organizationId, (tx) =>
			getDailySmsQuota(organizationId, tx, now),
		).catch((err: unknown) => {
			logger.warn(
				{ err: safeLogError(err), organizationId },
				"[dispatchForOrganization] Failed to load daily SMS quota, failing closed to 0",
			);
			return { remaining: 0 };
		});
		const patientIds = [
			...new Set(
				rows
					.map((row) => row.patientId)
					.filter((id): id is string => Boolean(id)),
			),
		];
		const nonContactablePatients =
			patientIds.length > 0
				? await withTenantReadCtx(organizationId, (tx) =>
						loadNonContactablePatients(tx, organizationId, patientIds),
					)
				: new Map<string, PatientNonContactableReason>();
		const archivedPatientIds = new Set(nonContactablePatients.keys());
		const consents = await loadConsents(organizationId, patientIds);
		const sentToday = await countSentToday(organizationId, patientIds, now);

		const context: ProcessRowContext = {
			credentials,
			settings,
			consents,
			sentToday,
			now,
			smsQuotaRemaining: smsQuota.remaining,
			autopilotEnabled,
			archivedPatientIds,
			nonContactablePatients,
		};

		const unknownFailures = new Map<string, string[]>();
		for (const row of rows) {
			try {
				const outcome = await processRow(row, context);

				switch (outcome) {
					case "sent":
						report.sent += 1;
						break;
					case "retried":
						report.retried += 1;
						break;
					case "failed":
						report.failed += 1;
						break;
					case "suppressed":
						report.suppressed += 1;
						break;
					case "not_configured":
						report.notConfigured += 1;
						break;
					case "deferred":
						report.deferred += 1;
						break;
					case "lost_lock":
						logger.debug(
							{ organizationId, outboxId: row.id },
							"[dispatchForOrganization] Cascade update skipped because row lock was lost to another worker",
						);
						break;
					default: {
						const unhandled: never = outcome;
						throw new Error(`Неизвестный итог отправки: ${String(unhandled)}`);
					}
				}
			} catch (error) {
				report.retried += 1;
				const errorMessage =
					error instanceof Error
						? error.message.slice(0, 500)
						: String(error).slice(0, 500);
				const failureGroup = unknownFailures.get(errorMessage) ?? [];
				failureGroup.push(row.id);
				unknownFailures.set(errorMessage, failureGroup);
			}
		}

		for (const [errorMessage, ids] of unknownFailures) {
			if (ids.length > 0) {
				await withTenantWriteCtx(organizationId, (tx) =>
					tx
						.update(communicationOutbox)
						.set({
							status: "queued",
							attempts: sql`${communicationOutbox.attempts} + 1`,
							lockedAt: null,
							lockedBy: null,
							nextAttemptAt: new Date(now.getTime() + 60_000),
							lastErrorClass: "unknown",
							lastErrorMessage: errorMessage,
							updatedAt: now,
						})
						.where(
							and(
								eq(communicationOutbox.organizationId, organizationId),
								inArray(communicationOutbox.id, ids),
							),
						),
				);
			}
		}
	}

	return {
		...report,
		...(await countQueueRemainder(now, organizationScope, handledIds)),
	};
}

/**
 * Один проход по очереди. Возвращает отчёт — вызывающий решает, логировать его
 * или показывать в интерфейсе.
 */
export async function dispatchDueMessages(
	options: DispatchOptions = {},
): Promise<DispatchReport> {
	const now = options.now ?? new Date();
	const batchSize =
		options.batchSize === 0
			? 0
			: Math.max(1, Math.min(200, options.batchSize ?? 25));
	const workerId = options.workerId ?? `api:${process.pid}`;
	const stuckLockMinutes = Math.max(1, options.stuckLockMinutes ?? 10);

	const targets = options.organizationId
		? [options.organizationId]
		: await listOutboxOrganizations(now, stuckLockMinutes);

	const report = {
		claimed: 0,
		sent: 0,
		retried: 0,
		failed: 0,
		suppressed: 0,
		notConfigured: 0,
		deferred: 0,
		releasedStuck: 0,
		awaitingRetry: 0,
		awaitingSchedule: 0,
	};

	let budget = batchSize;
	for (const organizationId of targets) {
		const orgReport = await dispatchForOrganization({
			organizationId,
			now,
			batchSize: Math.max(0, budget),
			workerId,
			stuckLockMinutes,
		});
		report.claimed += orgReport.claimed;
		report.sent += orgReport.sent;
		report.retried += orgReport.retried;
		report.failed += orgReport.failed;
		report.suppressed += orgReport.suppressed;
		report.notConfigured += orgReport.notConfigured;
		report.deferred += orgReport.deferred;
		report.releasedStuck += orgReport.releasedStuck;
		report.awaitingRetry += orgReport.awaitingRetry;
		report.awaitingSchedule += orgReport.awaitingSchedule;
		budget -= orgReport.claimed;
		if (!options.organizationId && batchSize > 0 && budget <= 0) {
			break;
		}
	}

	return report;
}

/**
 * Объектно-ориентированный фасад диспетчера коммуникаций клиники.
 */
export class CommunicationsDispatcher {
	public async dispatch(options: DispatchOptions = {}): Promise<DispatchReport> {
		return dispatchDueMessages(options);
	}

	public async enqueue(
		input: EnqueueMessageInput,
		tx?: TenantDb,
	): Promise<EnqueueMessageResult> {
		return enqueueMessage(input, tx);
	}

	public async getStatus(
		organizationId?: string | null,
	): Promise<DispatchReport> {
		return dispatchDueMessages({ ...(organizationId ? { organizationId } : {}), batchSize: 0 });
	}

	public async broadcast(messages: EnqueueMessageInput[]): Promise<EnqueueMessageResult[]> {
		return Promise.all(messages.map((m) => enqueueMessage(m)));
	}
}
