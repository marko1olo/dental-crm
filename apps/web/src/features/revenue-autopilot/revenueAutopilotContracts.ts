import { z } from "zod";
import {
	getClinicWallClockParts,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import {
	autopilotSequenceKindSchema,
	autopilotSequenceStatusSchema,
	callAiOutcomeSchema,
	callAiRescueStatusSchema,
	callAiSttStatusSchema,
	callIntentSchema,
	npsShieldOutcomeSchema,
	reviewPlatformCodeSchema,
	waitlistOfferStatusSchema,
	type AutopilotSequenceKind,
	type AutopilotSequenceStatus,
	type CallAiOutcome,
	type CallAiRescueStatus,
	type CallAiSttStatus,
	type CallIntent,
	type NpsShieldOutcome,
	type ReviewPlatformCode,
	type WaitlistOfferStatus,
} from "@dental/shared";

export type CockpitPeriod = "7d" | "30d" | "90d";

export const statusCountSchema = z.object({
	status: z.string().nullable().optional(),
	count: z.coerce.number().int().nonnegative(),
});

export const npsOutcomeCountSchema = z.object({
	shieldOutcome: z.string().nullable().optional(),
	count: z.coerce.number().int().nonnegative(),
});

export const waitlistSlotOfferDtoSchema = z.object({
	id: z.string(),
	sourceAppointmentId: z.string().nullable().optional(),
	cancelledPatientId: z.string().nullable().optional(),
	doctorUserId: z.string().nullable().optional(),
	chairId: z.string().nullable().optional(),
	slotStartsAt: z.string(),
	slotEndsAt: z.string(),
	sourceTrigger: z.string().optional(),
	status: waitlistOfferStatusSchema.catch("open"),
	currentWave: z.coerce.number().int().nonnegative().default(0),
	maxWaves: z.coerce.number().int().positive().default(3),
	nextWaveAt: z.string().nullable().optional(),
	expiresAt: z.string().nullable().optional(),
	winnerClaimId: z.string().nullable().optional(),
	bookedAppointmentId: z.string().nullable().optional(),
	createdAt: z.string().optional(),
	updatedAt: z.string().optional(),
});

export type WaitlistSlotOfferDto = z.infer<typeof waitlistSlotOfferDtoSchema>;

export const autopilotOverviewResponseSchema = z.object({
	sequencesByStatus: z.array(statusCountSchema).default([]),
	offersByStatus: z.array(statusCountSchema).default([]),
	npsByOutcome: z.array(npsOutcomeCountSchema).default([]),
	outboxByStatus: z.array(statusCountSchema).default([]),
	recentOffers: z.array(waitlistSlotOfferDtoSchema).default([]),
});

export type AutopilotOverviewDto = z.infer<typeof autopilotOverviewResponseSchema>;

export const autopilotSequenceDtoSchema = z.object({
	id: z.string(),
	patientId: z.string(),
	patientName: z.string().nullable().optional(),
	sequenceKind: autopilotSequenceKindSchema.catch("plan_proposal"),
	entityType: z.string(),
	entityId: z.string(),
	status: autopilotSequenceStatusSchema.catch("active"),
	currentStep: z.coerce.number().int().nonnegative().default(0),
	nextStepAt: z.string().nullable().optional(),
	stopReason: z.string().nullable().optional(),
	createdAt: z.string(),
	updatedAt: z.string(),
});

export type AutopilotSequenceDto = z.infer<typeof autopilotSequenceDtoSchema>;

export const autopilotSequencesResponseSchema = z.object({
	items: z.array(autopilotSequenceDtoSchema).default([]),
});

export const npsFeedbackItemDtoSchema = z.object({
	id: z.string(),
	clinicId: z.string().nullable().optional(),
	appointmentId: z.string().nullable().optional(),
	patientId: z.string().nullable().optional(),
	doctorUserId: z.string().nullable().optional(),
	channel: z.string().default("telegram"),
	rating: z.coerce.number().int().min(1).max(5),
	comment: z.string().nullable().optional(),
	shieldOutcome: npsShieldOutcomeSchema.catch("escalated_private"),
	routedPlatform: reviewPlatformCodeSchema.nullable().optional(),
	escalationTaskId: z.string().nullable().optional(),
	escalationSlaDueAt: z.string().nullable().optional(),
	acknowledgedByUserId: z.string().nullable().optional(),
	acknowledgedAt: z.string().nullable().optional(),
	resolvedAt: z.string().nullable().optional(),
	resolutionNote: z.string().nullable().optional(),
	createdAt: z.string(),
});

export type NpsFeedbackItemDto = z.infer<typeof npsFeedbackItemDtoSchema>;

export const npsFeedbackResponseSchema = z.object({
	items: z.array(npsFeedbackItemDtoSchema).default([]),
});

export const callIntelligenceItemDtoSchema = z.object({
	id: z.string(),
	clinicId: z.string().nullable().optional(),
	communicationEventId: z.string().nullable().optional(),
	patientId: z.string().nullable().optional(),
	phoneE164: z.string(),
	callDirection: z.string().default("inbound"),
	durationSeconds: z.coerce.number().int().nonnegative().default(0),
	sttStatus: callAiSttStatusSchema.catch("pending"),
	skipReason: z.string().nullable().optional(),
	transcriptText: z.string().nullable().optional(),
	callIntent: callIntentSchema.nullable().optional(),
	outcome: callAiOutcomeSchema.nullable().optional(),
	requestedServiceCategory: z.string().nullable().optional(),
	requestedServiceLabel: z.string().nullable().optional(),
	estimatedLostKopecks: z.coerce.number().int().nonnegative().default(0),
	coachingScoreTotal: z.coerce.number().int().min(0).max(100).nullable().optional(),
	coachingChecklistJson: z.record(z.string(), z.unknown()).optional(),
	lossReasonSummary: z.string().nullable().optional(),
	rescueDraftText: z.string().nullable().optional(),
	rescueStatus: callAiRescueStatusSchema.catch("none"),
	rescuedAppointmentId: z.string().nullable().optional(),
	analyzedAt: z.string().nullable().optional(),
	createdAt: z.string(),
});

export type CallIntelligenceItemDto = z.infer<typeof callIntelligenceItemDtoSchema>;

export const callIntelligenceResponseSchema = z.object({
	ok: z.boolean().optional(),
	items: z.array(callIntelligenceItemDtoSchema).default([]),
});

export const attributedChannelSummarySchema = z.object({
	channel: z.string(),
	count: z.coerce.number().int().nonnegative(),
	grossKopecks: z.coerce.number().int().nonnegative(),
	refundedKopecks: z.coerce.number().int().nonnegative(),
	netKopecks: z.coerce.number().int().nonnegative(),
});

export const attributedPaymentItemSchema = z.object({
	id: z.string(),
	paymentId: z.string().nullable().optional(),
	patientId: z.string(),
	sourceChannel: z.string(),
	attributionKind: z.string(),
	grossAmountKopecks: z.coerce.number().int().nonnegative(),
	refundedKopecks: z.coerce.number().int().nonnegative(),
	netKopecks: z.coerce.number().int().nonnegative(),
	attributedAt: z.string(),
});

export type AttributedPaymentItemDto = z.infer<typeof attributedPaymentItemSchema>;

export const attributedPaymentsReportSchema = z.object({
	ok: z.boolean().optional(),
	summary: z
		.object({
			totalGrossKopecks: z.coerce.number().int().nonnegative().default(0),
			totalRefundedKopecks: z.coerce.number().int().nonnegative().default(0),
			netAttributedKopecks: z.coerce.number().int().nonnegative().default(0),
			channels: z.array(attributedChannelSummarySchema).default([]),
		})
		.default({
			totalGrossKopecks: 0,
			totalRefundedKopecks: 0,
			netAttributedKopecks: 0,
			channels: [],
		}),
	items: z.array(attributedPaymentItemSchema).default([]),
});

export type AttributedPaymentsReportDto = z.infer<typeof attributedPaymentsReportSchema>;

export const curatorBriefDtoSchema = z.object({
	planId: z.string(),
	patientId: z.string(),
	planTotalKopecks: z.coerce.number().int().nonnegative(),
	ndfl13DeductionEstimateKopecks: z.coerce.number().int().nonnegative(),
	portalStatus: z.string().nullable(),
	aiPrivacyMaskedUsed: z.boolean().optional(),
	talkingPoints: z.array(z.string()).default([]),
	summary: z.string(),
});

export type CuratorBriefDto = z.infer<typeof curatorBriefDtoSchema>;

export const curatorBriefResponseSchema = z.object({
	ok: z.boolean().optional(),
	brief: curatorBriefDtoSchema,
});

export const messengerOverviewStatusSchema = z.enum([
	"connected",
	"pending_qr",
	"configured",
	"unconfigured",
	"disabled",
	"error",
]);

export const messengerOverviewChannelSchema = z.object({
	id: z.string().min(1),
	// Canonical GET /api/messengers/overview DTO fields
	title: z.string().optional(),
	shortBadge: z.string().optional(),
	channel: z.string().optional(),
	type: z.string().optional(),
	status: messengerOverviewStatusSchema.optional(),
	statusText: z.string().optional(),
	statusColor: z.string().optional(),
	details: z.string().optional(),
	configTab: z.string().optional(),
	updatedAt: z.string().nullable().optional(),
	// Legacy test/client compatibility fields
	label: z.string().optional(),
	configured: z.boolean().optional(),
	connected: z.boolean().optional(),
	summary: z.string().optional(),
});

export type MessengerOverviewChannelDto = z.infer<typeof messengerOverviewChannelSchema>;

export type NormalizedMessengerChannelState = "connected" | "configured" | "error" | "disabled";

export interface NormalizedMessengerChannelView {
	readonly id: string;
	readonly title: string;
	readonly state: NormalizedMessengerChannelState;
	readonly badgeLabel: string;
	readonly badgeTone: "success" | "warning" | "danger" | "neutral";
	readonly subtitle: string;
}

const CANONICAL_MESSENGER_TITLES_BY_ID: Readonly<Record<string, string>> = {
	tg_bot: "Telegram-бот",
	tg_account: "Telegram-аккаунт",
	vk_group: "ВКонтакте (сообщество)",
	vk_account: "ВКонтакте (личный)",
	wa_phone: "WhatsApp (телефон)",
	wa_waba: "WhatsApp Business",
	max_bot: "MAX-бот",
};

function sanitizeMessengerSubtitle(raw: string | undefined): string {
	if (!raw) return "";
	return raw
		.replace(/\bCallback\s+API\b/gi, "подтверждение сервера")
		.replace(/\bMeta\s+Business\s+API\b/gi, "бизнес-канал WhatsApp")
		.replace(/\bWABA\s*\(Cloud\)/gi, "WhatsApp Business")
		.replace(/\bCloud\s+API\b/gi, "облачное подключение")
		.replace(/\bGreen-?API\b/gi, "телефонный шлюз")
		.replace(/\bBotFather\b/gi, "настройках бота")
		.replace(/\bWebhooks?\b/gi, "адрес уведомлений")
		.replace(/\bAPI\b/g, "подключение")
		.replace(/\bTokens?\b/gi, "ключ доступа")
		.replace(/Нужен\s+токен\s+бота/gi, "Нужен ключ подключения бота")
		.replace(/Токен\s+привязан/gi, "Бот подключён")
		.replace(/Ожидает\s+токен/gi, "Ожидает ключ доступа")
		.replace(/(?<![\p{L}\p{N}_])токены?(?![\p{L}\p{N}_])/giu, "ключ доступа")
		.replace(/\s{2,}/g, " ")
		.trim();
}

export function normalizeMessengerOverviewChannel(
	raw: MessengerOverviewChannelDto,
): NormalizedMessengerChannelView {
	const canonicalTitle = CANONICAL_MESSENGER_TITLES_BY_ID[raw.id];
	const title =
		canonicalTitle ??
		(raw.label?.trim() || raw.title?.trim() || formatChannelRu(raw.channel || raw.id));

	let state: NormalizedMessengerChannelState;
	if (raw.status === "connected" || raw.connected === true) {
		state = "connected";
	} else if (raw.status === "error") {
		state = "error";
	} else if (
		raw.status === "pending_qr" ||
		raw.status === "configured" ||
		raw.configured === true
	) {
		state = "configured";
	} else {
		state = "disabled";
	}

	const badgeLabel =
		state === "connected"
			? "Подключён"
			: state === "error"
				? "Ошибка"
				: state === "configured"
					? "Ожидает"
					: "Не настроен";

	const badgeTone: NormalizedMessengerChannelView["badgeTone"] =
		state === "connected"
			? "success"
			: state === "error"
				? "danger"
				: state === "configured"
					? "warning"
					: "neutral";

	const cleanStatusText = sanitizeMessengerSubtitle(raw.statusText);
	const cleanDetails = sanitizeMessengerSubtitle(raw.details);
	const cleanSummary = sanitizeMessengerSubtitle(raw.summary);
	const subtitle =
		cleanDetails ||
		cleanSummary ||
		cleanStatusText ||
		(state === "connected"
			? "Канал активен"
			: state === "error"
				? "Проверьте ключ и подключение"
				: state === "configured"
					? "Завершите подключение в настройках"
					: "Не настроен");

	return {
		id: raw.id,
		title,
		state,
		badgeLabel,
		badgeTone,
		subtitle,
	};
}

export const resolvedAutopilotSettingsSchema = z.object({
	ok: z.boolean().optional(),
	resolved: z.record(
		z.string(),
		z.object({
			key: z.string(),
			value: z.unknown(),
		}),
	),
});

export const patientConsentItemSchema = z.object({
	id: z.string().optional(),
	kind: z.string().optional(),
	consentKind: z.string().optional(),
	scope: z.string().optional(),
	status: z.string().optional(),
	state: z.string().optional(),
});

export const clinicalHandoffDtoSchema = z.object({
	id: z.string(),
	clinicId: z.string().nullable().optional(),
	patientId: z.string(),
	treatmentPlanId: z.string().nullable().optional(),
	fromDoctorId: z.string(),
	toDoctorId: z.string().nullable().optional(),
	targetSpecialty: z.string(),
	urgency: z.enum(["urgent", "routine", "planned"]).catch("routine"),
	reason: z.string(),
	status: z.enum(["pending", "scheduled", "completed", "declined", "lost"]).catch("pending"),
	slaDueAt: z.string().nullable().optional(),
	createdAt: z.string(),
});

export type ClinicalHandoffDto = z.infer<typeof clinicalHandoffDtoSchema>;

export const clinicalHandoffsResponseSchema = z.object({
	ok: z.boolean().optional(),
	hiddenInSoloMode: z.boolean().optional(),
	items: z.array(clinicalHandoffDtoSchema).default([]),
});

export const createClinicalHandoffResponseSchema = z.object({
	ok: z.boolean().optional(),
	handoff: clinicalHandoffDtoSchema,
});

export const growthTickResponseSchema = z.object({
	ok: z.boolean().optional(),
	growth: z.object({
		warrantyRecallsEnrolled: z.coerce.number().int().nonnegative().default(0),
		ndflCampaignsEnrolled: z.coerce.number().int().nonnegative().default(0),
		birthdayCongratsEnrolled: z.coerce.number().int().nonnegative().default(0),
		overdueHandoffsMarkedLost: z.coerce.number().int().nonnegative().default(0),
	}),
	clinical: z.object({
		ztlEnrolled: z.coerce.number().int().nonnegative().default(0),
		osseointegrationEnrolled: z.coerce.number().int().nonnegative().default(0),
	}),
	anomalies: z.unknown().optional(),
});

export type GrowthTickResponseDto = z.infer<typeof growthTickResponseSchema>;

export function formatHandoffUrgencyRu(urgency: ClinicalHandoffDto["urgency"] | string): string {
	switch (urgency) {
		case "urgent":
			return "Срочно";
		case "planned":
			return "Планово";
		default:
			return "Обычно";
	}
}

export function formatHandoffStatusRu(status: ClinicalHandoffDto["status"] | string): string {
	switch (status) {
		case "scheduled":
			return "Записан";
		case "completed":
			return "Завершена";
		case "declined":
			return "Отклонена";
		case "lost":
			return "Просрочена";
		default:
			return "Ожидает записи";
	}
}

export interface PatientAutopilotContextDto {
	readonly activeSequence: AutopilotSequenceDto | null;
	readonly serviceConsentGranted: boolean;
	readonly serviceConsentStatus?: "granted" | "revoked" | "unknown" | undefined;
	readonly marketingConsentGranted: boolean;
}

export interface AutopilotCockpitSnapshot {
	readonly masterEnabled: boolean;
	readonly quietHoursStart: string;
	readonly quietHoursEnd: string;
	readonly circuits: Readonly<Record<AutopilotCircuitKey, boolean>>;
	readonly overview: AutopilotOverviewDto;
	readonly sequences: readonly AutopilotSequenceDto[];
	readonly npsItems: readonly NpsFeedbackItemDto[];
	readonly calls: readonly CallIntelligenceItemDto[];
	readonly handoffs?: readonly ClinicalHandoffDto[] | undefined;
	readonly attribution: AttributedPaymentsReportDto;
	readonly channels: readonly MessengerOverviewChannelDto[];
	readonly earnedNetKopecks: number;
	readonly potentialInWorkKopecks: number;
	readonly filledGapsCount: number;
	readonly filledGapsKopecks: number;
	readonly averageNpsRating: number | null;
	readonly negativeInterceptedCount: number;
	readonly pendingReactionCount: number;
}

export type AutopilotCircuitKey =
	| "plan_hunter"
	| "gap_filler"
	| "noshow_cascade"
	| "reputation_shield"
	| "telephony_rescue"
	| "birthday_loyalty";

export const CIRCUIT_SETTING_KEYS: Readonly<Record<AutopilotCircuitKey, string>> = {
	plan_hunter: "autopilot.plan_hunter.enabled",
	gap_filler: "autopilot.gap_filler.enabled",
	noshow_cascade: "autopilot.noshow.cascade_enabled",
	reputation_shield: "autopilot.nps.enabled",
	telephony_rescue: "autopilot.general.sms_cascade_enabled",
	birthday_loyalty: "loyalty.birthday.congrats_enabled",
};

export const AUTOPILOT_SETTINGS_KEYS: readonly string[] = [
	"autopilot.general.master_enabled",
	"autopilot.general.quiet_hours_start",
	"autopilot.general.quiet_hours_end",
	"autopilot.plan_hunter.enabled",
	"autopilot.gap_filler.enabled",
	"autopilot.noshow.cascade_enabled",
	"autopilot.nps.enabled",
	"autopilot.general.sms_cascade_enabled",
	"loyalty.birthday.congrats_enabled",
];

const SEQUENCE_KIND_LABELS: Readonly<Record<AutopilotSequenceKind, string>> = {
	plan_proposal: "Сопровождение плана",
	plan_stage_gap: "Следующий этап плана",
	plan_price_freeze: "Фиксация стоимости сметы",
	warranty_recall: "Гарантийный осмотр",
	hygiene_recall: "Профгигиена",
	sleeping_reactivation: "Возврат пациента",
	tax_deduction_13: "Справка на вычет 13%",
	birthday_congrats: "Поздравление с днём рождения",
	birthday_gift_burn: "Напоминание о подарке ко дню рождения",
	bonus_expiry: "Напоминание о сгорании бонусов",
	abonement_expiry: "Продление абонемента",
	gift_certificate_nudge: "Подарочный сертификат",
	missed_visit_followup: "Подбор нового окна после пропуска",
	missed_call_instant: "Автоответ на пропущенный звонок",
	dormant_deposit: "Неиспользованный аванс",
	ztl_ready_fixation: "Готовая работа лаборатории",
	implant_osseointegration: "Плановый этап имплантации",
	post_op_care_d1: "Забота на следующий день",
	post_op_suture_d7: "Плановое снятие швов",
};

export function formatSequenceKindRu(kind: AutopilotSequenceKind | string): string {
	if (kind in SEQUENCE_KIND_LABELS) {
		return SEQUENCE_KIND_LABELS[kind as AutopilotSequenceKind];
	}
	return "Автосопровождение пациента";
}

const SEQUENCE_STATUS_LABELS: Readonly<Record<AutopilotSequenceStatus, string>> = {
	active: "Активна",
	paused_ai: "На паузе",
	waiting_human: "Ждёт администратора",
	snoozed: "Отложена",
	converted: "Записан на приём",
	stopped_opt_out: "Отказ пациента",
	stopped_manual: "Остановлена вручную",
	completed_no_reply: "Завершена без ответа",
};

export function formatSequenceStatusRu(status: AutopilotSequenceStatus | string): string {
	if (status in SEQUENCE_STATUS_LABELS) {
		return SEQUENCE_STATUS_LABELS[status as AutopilotSequenceStatus];
	}
	return "В работе";
}

const OFFER_STATUS_LABELS: Readonly<Record<WaitlistOfferStatus, string>> = {
	pending_match: "Подбор кандидатов",
	awaiting_approval: "Ждёт запуска волны",
	open: "Волна отправлена",
	claiming: "Оформляется запись",
	claimed: "Окно занято",
	filled_externally: "Занято через расписание",
	expired: "Время окна прошло",
	cancelled: "Отменено",
};

export function formatOfferStatusRu(status: WaitlistOfferStatus | string): string {
	if (status in OFFER_STATUS_LABELS) {
		return OFFER_STATUS_LABELS[status as WaitlistOfferStatus];
	}
	return "Открыто";
}

export function formatChannelRu(channel: string | null | undefined): string {
	switch (channel) {
		case "telegram":
			return "Telegram";
		case "whatsapp":
			return "WhatsApp";
		case "max":
			return "MAX";
		case "vk":
			return "ВКонтакте";
		case "sms":
			return "SMS";
		case "push":
			return "Push-уведомление";
		case "email":
			return "Эл. почта";
		case "phone":
			return "Телефон";
		case "in_person":
			return "В клинике";
		default:
			return "Мессенджер";
	}
}

const PLATFORM_LABELS: Readonly<Record<ReviewPlatformCode, string>> = {
	yandex_maps: "Яндекс Карты",
	"2gis": "2ГИС",
	prodoctorov: "ПроДокторов",
	sberhealth: "СберЗдоровье",
	napopravku: "НаПоправку",
	referral: "Рекомендация друзьям",
};

export function formatPlatformRu(platform: ReviewPlatformCode | string | null | undefined): string {
	if (!platform) return "Внутренний разбор";
	if (platform in PLATFORM_LABELS) {
		return PLATFORM_LABELS[platform as ReviewPlatformCode];
	}
	return "Площадка отзывов";
}

const SHIELD_OUTCOME_LABELS: Readonly<Record<NpsShieldOutcome, string>> = {
	escalated_private: "Перехвачено в клинике",
	routed_public: "Приглашён на площадку",
	routed_referral: "Рекомендация друзьям",
	thanked_no_links: "Поблагодарили за отзыв",
};

export function formatShieldOutcomeRu(outcome: NpsShieldOutcome | string): string {
	if (outcome in SHIELD_OUTCOME_LABELS) {
		return SHIELD_OUTCOME_LABELS[outcome as NpsShieldOutcome];
	}
	return "Обработано";
}

const CALL_OUTCOME_LABELS: Readonly<Record<CallAiOutcome, string>> = {
	booked: "Записан на приём",
	lost_price: "Ушёл из-за цены",
	lost_no_slot: "Не подошло время",
	lost_unclear: "Без записи",
	transferred: "Переведён оператору",
	resolved: "Вопрос решён",
	missed_no_callback: "Пропущенный без ответа",
};

export function formatCallOutcomeRu(outcome: CallAiOutcome | string | null | undefined): string {
	if (!outcome) return "Звонок обработан";
	if (outcome in CALL_OUTCOME_LABELS) {
		return CALL_OUTCOME_LABELS[outcome as CallAiOutcome];
	}
	return "Входящий звонок";
}

export function formatCallSttStatusRu(status: CallAiSttStatus | string): string {
	switch (status) {
		case "transcribed_native":
		case "transcribed_gemini":
			return "Расшифрован";
		case "skipped_short":
			return "Короткий вызов";
		case "skipped_staff":
			return "Внутренний номер";
		case "skipped_spam":
			return "Спам-фильтр";
		case "skipped_silence":
			return "Тишина на линии";
		case "skipped_too_large":
			return "Длинная запись";
		case "skipped_quota":
			return "Ожидает разбора";
		case "failed":
			return "Ошибка разбора";
		default:
			return "В очереди";
	}
}

export function formatCallIntentRu(intent: CallIntent | string | null | undefined): string {
	switch (intent) {
		case "new_booking":
			return "Первичная запись";
		case "reschedule":
			return "Перенос приёма";
		case "cancellation":
			return "Отмена приёма";
		case "price_inquiry":
			return "Вопрос по стоимости";
		case "complaint":
			return "Обращение по качеству";
		case "post_op_question":
			return "Вопрос после приёма";
		default:
			return "Консультация";
	}
}

export function formatRescueStatusRu(status: CallAiRescueStatus | string): string {
	switch (status) {
		case "suggested":
			return "Готов черновик";
		case "sent":
			return "Слоты отправлены";
		case "booked":
			return "Пациент записан";
		case "dismissed":
			return "Закрыт";
		default:
			return "Требует ответа";
	}
}

export function formatAttributionChannelRu(channel: string): string {
	switch (channel) {
		case "plan_hunter":
			return "Сопровождение планов лечения";
		case "gap_filler":
			return "Заполнение отменённых окон";
		case "missed_call_rescue":
		case "call_ai_rescue":
			return "Возврат упущенных звонков";
		case "growth_recall":
		case "warranty_recall":
		case "hygiene_recall":
			return "Плановые и гарантийные осмотры";
		case "ztl_ready_fixation":
			return "Приглашение на готовые работы";
		case "implant_osseointegration":
			return "Этапы имплантации";
		case "post_op_care_saved":
			return "Служба заботы после приёма";
		case "abonement_redemption":
			return "Абонементы и программы";
		case "referral":
			return "Рекомендации пациентов";
		case "ads_utm":
			return "Рекламные переходы";
		default:
			return "Автопилот по собственной базе";
	}
}

export function formatDateRu(
	iso: string | null | undefined,
	clinicTimezone?: string | null,
): string {
	if (!iso) return "—";
	const parsed = Date.parse(iso);
	if (!Number.isFinite(parsed)) return "—";
	return new Date(parsed).toLocaleDateString("ru-RU", {
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		timeZone: resolveClinicTimeZone(clinicTimezone),
	});
}

export function formatDateTimeRu(
	iso: string | null | undefined,
	clinicTimezone?: string | null,
): string {
	if (!iso) return "—";
	const parsed = Date.parse(iso);
	if (!Number.isFinite(parsed)) return "—";
	return new Date(parsed).toLocaleString("ru-RU", {
		day: "2-digit",
		month: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		timeZone: resolveClinicTimeZone(clinicTimezone),
	});
}

export function formatTimeSlotRangeRu(
	startsAt: string,
	endsAt: string,
	clinicTimezone?: string | null,
): string {
	const startMs = Date.parse(startsAt);
	const endMs = Date.parse(endsAt);
	if (!Number.isFinite(startMs)) return "—";
	const timeZone = resolveClinicTimeZone(clinicTimezone);
	const startDate = new Date(startMs);
	const dayStr = startDate.toLocaleDateString("ru-RU", {
		day: "2-digit",
		month: "2-digit",
		timeZone,
	});
	const startTime = startDate.toLocaleTimeString("ru-RU", {
		hour: "2-digit",
		minute: "2-digit",
		timeZone,
	});
	if (!Number.isFinite(endMs)) return `${dayStr}, ${startTime}`;
	const endTime = new Date(endMs).toLocaleTimeString("ru-RU", {
		hour: "2-digit",
		minute: "2-digit",
		timeZone,
	});
	return `${dayStr}, ${startTime}–${endTime}`;
}

export function formatPhoneRu(phone: string | null | undefined): string {
	if (!phone) return "Номер не указан";
	const digits = phone.replace(/\D/g, "");
	if (digits.length === 11 && (digits.startsWith("7") || digits.startsWith("8"))) {
		return `+7 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7, 9)}-${digits.slice(9, 11)}`;
	}
	return phone;
}

function parseMinutesOfDay(hhmm: string, fallbackMinutes: number): number {
	const parts = hhmm.split(":");
	if (parts.length !== 2) return fallbackMinutes;
	const hours = Number(parts[0]);
	const minutes = Number(parts[1]);
	if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return fallbackMinutes;
	if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return fallbackMinutes;
	return hours * 60 + minutes;
}

export function isWithinQuietHours(
	quietStart: string,
	quietEnd: string,
	now = new Date(),
	clinicTimezone?: string | null,
): boolean {
	const wallClock = getClinicWallClockParts(now, resolveClinicTimeZone(clinicTimezone));
	const currentMinutes = wallClock.hour * 60 + wallClock.minute;
	const startMin = parseMinutesOfDay(quietStart, 21 * 60);
	const endMin = parseMinutesOfDay(quietEnd, 9 * 60);
	if (startMin === endMin) return false;
	if (startMin < endMin) {
		return currentMinutes >= startMin && currentMinutes < endMin;
	}
	return currentMinutes >= startMin || currentMinutes < endMin;
}

export function resolveAutopilotMasterStatus(params: {
	readonly masterEnabled: boolean;
	readonly quietHoursStart: string;
	readonly quietHoursEnd: string;
	readonly now?: Date | undefined;
	readonly clinicTimezone?: string | null | undefined;
}): {
	readonly state: "active" | "quiet" | "paused";
	readonly label: string;
	readonly tone: "success" | "warning" | "neutral";
} {
	if (!params.masterEnabled) {
		return {
			state: "paused",
			label: "На паузе",
			tone: "neutral",
		};
	}
	if (
		isWithinQuietHours(
			params.quietHoursStart,
			params.quietHoursEnd,
			params.now,
			params.clinicTimezone,
		)
	) {
		return {
			state: "quiet",
			label: `Тихие часы (до ${params.quietHoursEnd})`,
			tone: "warning",
		};
	}
	return {
		state: "active",
		label: "Работает",
		tone: "success",
	};
}

export function formatPortalStatusRu(status: string | null | undefined): string {
	switch (status) {
		case "viewed":
		case "opened":
			return "Смета открыта пациентом";
		case "signed":
		case "approved":
			return "План согласован на портале";
		case "sent":
		case "active":
			return "Ссылка отправлена, ещё не открыта";
		default:
			return "Смета на портал не отправлялась";
	}
}

export function formatOutboxStatusRu(status: string | null | undefined): string {
	switch (status) {
		case "queued":
		case "pending":
			return "в очереди";
		case "sending":
			return "отправляется";
		case "sent":
			return "отправлено";
		case "delivered":
			return "доставлено";
		case "failed":
			return "ошибка отправки";
		case "cancelled":
			return "отменено";
		case "suppressed":
			return "пропущено";
		default:
			return "в работе";
	}
}
