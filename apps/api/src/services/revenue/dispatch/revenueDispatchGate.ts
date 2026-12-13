/**
 * revenueDispatchGate.ts — Единые ворота всех исходящих сообщений Автопилота (`R2+R3`).
 *
 * Гарантии:
 * 1. Проверка master kill-switch (`autopilot.general.master_enabled` + `DENTE_AUTOPILOT_GLOBAL_KILL`).
 * 2. Каскадный подбор канала (`channel: "auto"` -> `telegram -> max -> whatsapp -> vk -> sms`).
 * 3. Проверка согласия (`scope = 'marketing'` строго требует `granted` в `patient_communication_consents`, 38-ФЗ).
 * 4. 323-ФЗ / 152-ФЗ secrecy filter (`detectMedicalSecrecyLeaks` + запрет МКБ-10 в открытых текстах).
 * 5. Производственный календарь РФ + тихие часы в `clinics.timezone`.
 * 6. Priority throttle P0..P3 + человеческий джиттер 4–14s для P2/P3.
 * 7. Компактный SMS fallback <= 134 символа и персистентные `reply_markup_json` в PG18 `communication_outbox`.
 */

import type { CommunicationPriorityTier } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import { patientCommunicationConsents } from "../../../db/schema.js";
import { createApiLogger } from "../../../observability/logger.js";
import {
	type CommunicationChannelCode,
	type CommunicationConsentScope,
	resolveChannelCredentials,
	type TelegramReplyMarkup,
} from "../../communications/channelRouter.js";
import {
	decideQuietHours,
	type QuietHoursSettings,
} from "../../communications/deliveryPolicy.js";
import { resolveCommunicationSettings } from "../../communications/dispatch/channelDispatchConfig.js";
import {
	enqueueMessage,
	isAutopilotMasterEnabled,
} from "../../communications/dispatch/dispatcherCore.js";
import type { CommunicationIntentCode } from "../../communications/dispatch/types.js";
import { MessageTemplateEngine } from "../../communications/MessageTemplateEngine.js";
import { resolveEffectiveSettings } from "../../settings/clinicSettingsEngine.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../reports/managerReports/timezone.js";
import {
	computeHumanJitterMs,
	evaluatePatientContactThrottle,
} from "./patientContactThrottle.js";
import {
	isRfPublicHolidayInTz,
	nextNonHolidayMorningInTz,
} from "./rfPublicHolidays.js";
import {
	buildCompactSmsFallback,
	type RequestedDispatchChannel,
	resolveBestChannelForPatient,
} from "./smartChannelResolver.js";

const logger = createApiLogger("revenueDispatchGate");

export interface RevenueDispatchInput {
	readonly organizationId: string;
	readonly clinicId?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly taskId?: string | null | undefined;
	readonly campaignId?: string | null | undefined;
	readonly requestedChannel?: RequestedDispatchChannel | undefined;
	readonly recipientAddress?: string | null | undefined;
	readonly intent: CommunicationIntentCode;
	readonly scope?: CommunicationConsentScope | undefined;
	readonly priorityTier?: CommunicationPriorityTier | undefined;
	readonly subject?: string | null | undefined;
	readonly body: string;
	readonly fallbackSmsBody?: string | null | undefined;
	readonly dedupeKey: string;
	readonly scheduledAt?: Date | null | undefined;
	readonly replyMarkup?: TelegramReplyMarkup | undefined;
	readonly attributionKind?: string | null | undefined;
	readonly attributionEntityId?: string | null | undefined;
	readonly experimentId?: string | null | undefined;
	readonly experimentVariant?: string | null | undefined;
	readonly allowUnconfiguredChannelFallback?: boolean | undefined;
	readonly now?: Date | undefined;
}

export type RevenueDispatchResult =
	| {
			readonly ok: true;
			readonly outboxId: string;
			readonly duplicate: boolean;
			readonly channel: CommunicationChannelCode;
			readonly scheduledAt: Date;
			readonly deferredByHolidayOrQuietHours: boolean;
	  }
	| {
			readonly ok: false;
			readonly blockedReason: string;
	  };

function parseTimeToMinute(raw: unknown, fallbackMinute: number): number {
	if (typeof raw !== "string") return fallbackMinute;
	const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(raw.trim());
	if (!match) return fallbackMinute;
	return Number.parseInt(match[1] ?? "0", 10) * 60 + Number.parseInt(match[2] ?? "0", 10);
}

export async function enqueueViaRevenueDispatchGate(
	input: RevenueDispatchInput,
	options?: { readonly tx?: TenantDb | undefined },
): Promise<RevenueDispatchResult> {
	const now = input.now ?? new Date();
	const scope: CommunicationConsentScope = input.scope ?? "service";
	const priorityTier: CommunicationPriorityTier =
		input.priorityTier ?? (scope === "marketing" ? "P2" : "P1");
	const requestedChannel: RequestedDispatchChannel =
		input.requestedChannel ?? "auto";

	const run = async (tx: TenantDb): Promise<RevenueDispatchResult> => {
		// 1. Master Kill-Switch (за исключением экстренных P0 transactional_reply)
		if (input.intent !== "transactional_reply") {
			const masterEnabled = await isAutopilotMasterEnabled(
				input.organizationId,
				{ tx },
			);
			if (!masterEnabled) {
				return {
					ok: false,
					blockedReason: "Автопилот коммуникаций отключён для клиники.",
				};
			}
		}

		// 2. 323-ФЗ: строгая проверка на утечки диагнозов, МКБ-10 и зубной формулы в открытом тексте
		const body = input.body.trim();
		const secrecy = MessageTemplateEngine.detectMedicalSecrecyLeaks(body, {
			scope,
			allowToothNumbers: false,
		});
		if (secrecy.hasLeak) {
			return {
				ok: false,
				blockedReason: `Нарушение врачебной тайны (323-ФЗ): ${secrecy.reasons.join("; ")}`,
			};
		}

		const fallbackSmsBody = buildCompactSmsFallback(
			input.fallbackSmsBody?.trim() || body,
			134,
		);
		const smsSecrecy = MessageTemplateEngine.detectMedicalSecrecyLeaks(
			fallbackSmsBody,
			{ scope, allowToothNumbers: false },
		);
		if (smsSecrecy.hasLeak) {
			return {
				ok: false,
				blockedReason: `Нарушение врачебной тайны в SMS fallback (323-ФЗ): ${smsSecrecy.reasons.join("; ")}`,
			};
		}

		// 3. Читаем настройки автопилота, TZ клиники и коммуникационные настройки
		const [effectiveSettings, commSettings, tzRaw, credentials] =
			await Promise.all([
				resolveEffectiveSettings(input.organizationId, {
					tx,
					keys: [
						"autopilot.general.quiet_hours_start",
						"autopilot.general.quiet_hours_end",
						"autopilot.general.rf_holidays_suppress_marketing",
						"autopilot.general.max_marketing_per_week",
						"integrations.messengers.rf_messengers_only",
					],
				}),
				resolveCommunicationSettings(input.organizationId, tx),
				clinicTimeZone(input.organizationId, tx),
				resolveChannelCredentials(input.organizationId, process.env, tx),
			]);

		const timeZone = tzRaw || commSettings.timezone || DEFAULT_CLINIC_TIME_ZONE;
		const quietSettings: QuietHoursSettings = {
			timezone: timeZone,
			quietHoursStartMinute: parseTimeToMinute(
				effectiveSettings["autopilot.general.quiet_hours_start"]?.value,
				commSettings.quietHoursStartMinute,
			),
			quietHoursEndMinute: parseTimeToMinute(
				effectiveSettings["autopilot.general.quiet_hours_end"]?.value,
				commSettings.quietHoursEndMinute,
			),
			deferServiceInQuietHours: commSettings.deferServiceInQuietHours,
			blockMarketingInQuietHours: commSettings.blockMarketingInQuietHours,
		};

		const rfHolidaysSuppress =
			effectiveSettings["autopilot.general.rf_holidays_suppress_marketing"]
				?.value !== false;
		const rfMessengersOnly =
			effectiveSettings["integrations.messengers.rf_messengers_only"]
				?.value === true || credentials.rfMessengersOnly === true;
		const maxMarketingPerWeekRaw =
			effectiveSettings["autopilot.general.max_marketing_per_week"]?.value;
		const maxMarketingPerWeek =
			typeof maxMarketingPerWeekRaw === "number" &&
			Number.isFinite(maxMarketingPerWeekRaw)
				? maxMarketingPerWeekRaw
				: 2;

		// 4. Подбор канала доставки и проверка согласия (38-ФЗ / opt-out)
		let resolvedChannel: CommunicationChannelCode;
		let recipientAddress: string | null = input.recipientAddress?.trim() || null;

		if (input.patientId && (!recipientAddress || requestedChannel === "auto" || requestedChannel === "push")) {
			const best = await resolveBestChannelForPatient(tx, {
				organizationId: input.organizationId,
				patientId: input.patientId,
				requestedChannel,
				scope,
				credentials,
				allowUnconfiguredFallback: input.allowUnconfiguredChannelFallback,
				rfMessengersOnly,
			});
			if (!best.ok) {
				return { ok: false, blockedReason: best.reason };
			}
			resolvedChannel = best.channel;
			recipientAddress = best.recipientAddress;
		} else {
			if (requestedChannel === "auto" || requestedChannel === "push") {
				resolvedChannel = "sms";
			} else if (
				rfMessengersOnly &&
				(requestedChannel === "whatsapp" || requestedChannel === "telegram")
			) {
				return {
					ok: false,
					blockedReason:
						"Режим «Только отечественные каналы» (rfMessengersOnly): отправка в WhatsApp/Telegram отключена.",
				};
			} else {
				resolvedChannel = requestedChannel;
			}
			if (input.patientId && scope === "marketing") {
				const [consent] = await tx
					.select({ state: patientCommunicationConsents.state })
					.from(patientCommunicationConsents)
					.where(
						and(
							eq(
								patientCommunicationConsents.organizationId,
								input.organizationId,
							),
							eq(patientCommunicationConsents.patientId, input.patientId),
							eq(patientCommunicationConsents.channel, resolvedChannel),
							eq(patientCommunicationConsents.scope, "marketing"),
						),
					)
					.limit(1);
				if (consent?.state !== "granted") {
					return {
						ok: false,
						blockedReason: `Нет явного согласия пациента на маркетинг по каналу ${resolvedChannel}.`,
					};
				}
			}
		}

		// 5. PatientContactThrottle P0..P3 + Anti-Cold-Spam
		if (input.patientId && input.intent !== "transactional_reply") {
			const throttle = await evaluatePatientContactThrottle(tx, {
				organizationId: input.organizationId,
				patientId: input.patientId,
				priorityTier,
				scope,
				maxMarketingPerWeek,
				dailyLimit: commSettings.dailyLimitPerPatient,
				now,
			});
			if (!throttle.allowed) {
				return {
					ok: false,
					blockedReason:
						throttle.reason ?? "Превышен лимит сообщений пациенту.",
				};
			}
		}

		// 6. Производственный календарь РФ + тихие часы в TZ клиники + джиттер P2/P3
		let targetScheduledAt = input.scheduledAt ?? now;
		let deferredByHolidayOrQuietHours = false;

		if (
			scope === "marketing" &&
			priorityTier !== "P0" &&
			rfHolidaysSuppress &&
			isRfPublicHolidayInTz(targetScheduledAt, timeZone)
		) {
			targetScheduledAt = nextNonHolidayMorningInTz(
				targetScheduledAt,
				timeZone,
				10,
			);
			deferredByHolidayOrQuietHours = true;
		}

		if (priorityTier !== "P0" && input.intent !== "transactional_reply") {
			const quiet = decideQuietHours(targetScheduledAt, scope, quietSettings);
			if (quiet.action === "defer") {
				targetScheduledAt = quiet.notBefore;
				deferredByHolidayOrQuietHours = true;
			} else if (quiet.action === "suppress") {
				// Для маркетинга в тихие часы — аккуратно переносим на утро следующего рабочего дня, а не теряем цепочку
				targetScheduledAt = nextNonHolidayMorningInTz(
					new Date(targetScheduledAt.getTime() + 10 * 60 * 60 * 1000),
					timeZone,
					10,
				);
				deferredByHolidayOrQuietHours = true;
			}
		}

		const jitterMs = computeHumanJitterMs(priorityTier);
		if (jitterMs > 0) {
			targetScheduledAt = new Date(targetScheduledAt.getTime() + jitterMs);
		}

		const finalBody =
			resolvedChannel === "sms" && !input.fallbackSmsBody
				? buildCompactSmsFallback(body, 134)
				: resolvedChannel === "sms"
					? fallbackSmsBody
					: body;

		// 7. Постановка в персистентную очередь PG18 communication_outbox
		const enqueued = await enqueueMessage(
			{
				organizationId: input.organizationId,
				clinicId: input.clinicId ?? null,
				patientId: input.patientId ?? null,
				taskId: input.taskId ?? null,
				campaignId: input.campaignId ?? null,
				channel: resolvedChannel,
				intent: input.intent,
				scope,
				recipientAddress,
				subject: input.subject ?? null,
				body: finalBody,
				fallbackSmsBody,
				priorityTier,
				dedupeKey: input.dedupeKey,
				scheduledAt: targetScheduledAt,
				replyMarkup:
					resolvedChannel === "telegram" ? input.replyMarkup : undefined,
				attributionKind: input.attributionKind ?? null,
				attributionEntityId: input.attributionEntityId ?? null,
				experimentId: input.experimentId ?? null,
				experimentVariant: input.experimentVariant ?? null,
			},
			tx,
		);

		if (!enqueued.ok) {
			return { ok: false, blockedReason: enqueued.reason };
		}

		logger.debug(
			{
				organizationId: input.organizationId,
				outboxId: enqueued.outboxId,
				channel: resolvedChannel,
				priorityTier,
				deferredByHolidayOrQuietHours,
			},
			"[RevenueDispatchGate] Enqueued outbox message",
		);

		return {
			ok: true,
			outboxId: enqueued.outboxId,
			duplicate: enqueued.duplicate,
			channel: resolvedChannel,
			scheduledAt: targetScheduledAt,
			deferredByHolidayOrQuietHours,
		};
	};

	return options?.tx
		? run(options.tx)
		: withTenantWriteCtx(input.organizationId, run);
}
