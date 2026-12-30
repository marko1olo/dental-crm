/**
 * patientReplyAlerts.ts — Единый словарь и маппинг входящих сигналов ответов пациентов
 * и оперативных оповещений (`proactive_clinical_alerts`).
 *
 * Инварианты:
 * - Ноль сырых `snake_case` идентификаторов, англицизмов и дев-жаргона в видимом тексте.
 * - Спокойная клиническая иерархия: острая боль выделена выше жалоб, отписок и обычных ответов.
 * - Полное уважение к ролям (`marketer` не читает переписку пациентов; `solo_doctor` без чужих ролей).
 * - Ноль жёстко зашитых валютных символов и телефонных префиксов.
 */

export const PATIENT_REPLY_ALERT_DOMAINS = [
	"patient_reply_urgent_pain",
	"patient_reply_complaint",
	"patient_reply_opt_out",
	"patient_reply_opt_out_review",
	"patient_reply_followup",
] as const;

export type PatientReplyAlertDomain = (typeof PATIENT_REPLY_ALERT_DOMAINS)[number];

export type PatientReplyAlertBadgeTone = "danger" | "warning" | "info" | "neutral";
export type PatientReplyNotificationPriority = "critical" | "urgent" | "normal";

export interface PatientReplyAlertDto {
	readonly id: string;
	readonly alertDomain: string;
	readonly patientId: string | null;
	readonly severity: "critical" | "warning" | "info";
	readonly title: string;
	readonly message: string;
	readonly status: "active" | "acknowledged" | "resolved" | "dismissed";
	readonly channel: string | null;
	readonly replyIntent: string | null;
	readonly eventId: string | null;
	readonly acknowledgedAt: string | null;
	readonly createdAt: string;
}

export interface PatientReplyAlertDomainMeta {
	readonly title: string;
	readonly shortBadge: string;
	readonly badgeTone: PatientReplyAlertBadgeTone;
	readonly priority: PatientReplyNotificationPriority;
	readonly sortRank: number;
	readonly defaultGuidance: string;
	readonly soloGuidance: string;
}

export const PATIENT_REPLY_ALERT_DOMAIN_META: Readonly<
	Record<PatientReplyAlertDomain, PatientReplyAlertDomainMeta>
> = {
	patient_reply_urgent_pain: {
		title: "Боль или отёк",
		shortBadge: "Острая боль",
		badgeTone: "danger",
		priority: "critical",
		sortRank: 0,
		defaultGuidance: "Сильная боль или отёк — перезвоните пациенту сейчас.",
		soloGuidance: "Сильная боль или отёк — свяжитесь с пациентом сейчас.",
	},
	patient_reply_complaint: {
		title: "Жалоба в переписке",
		shortBadge: "Жалоба",
		badgeTone: "warning",
		priority: "urgent",
		sortRank: 1,
		defaultGuidance: "Разберите ситуацию и ответьте пациенту лично.",
		soloGuidance: "Разберите ситуацию и ответьте пациенту лично.",
	},
	patient_reply_opt_out: {
		title: "Отписан автоматически",
		shortBadge: "Отписан",
		badgeTone: "neutral",
		priority: "urgent",
		sortRank: 2,
		defaultGuidance: "Рассылки остановлены, карта и переписка сохранены. Можно вернуть в рассылку при ошибке.",
		soloGuidance: "Рассылки остановлены, карта и переписка сохранены. Можно вернуть в рассылку при ошибке.",
	},
	patient_reply_opt_out_review: {
		title: "Просит паузу в рассылке",
		shortBadge: "Проверить отписку",
		badgeTone: "info",
		priority: "normal",
		sortRank: 3,
		defaultGuidance: "Согласие на рассылку действует — выберите действие.",
		soloGuidance: "Согласие на рассылку действует — выберите действие.",
	},
	patient_reply_followup: {
		title: "Ответ в переписке",
		shortBadge: "Ждёт ответа",
		badgeTone: "info",
		priority: "normal",
		sortRank: 4,
		defaultGuidance: "Подтверждение, перенос, отмена или вопрос о стоимости.",
		soloGuidance: "Подтверждение, перенос, отмена или вопрос о стоимости.",
	},
};

export const PROACTIVE_ALERT_DOMAIN_LABELS_RU: Readonly<Record<string, string>> = {
	patient_reply_urgent_pain: "Острая боль в переписке",
	patient_reply_complaint: "Жалобы пациентов",
	patient_reply_opt_out: "Отказы от рассылок",
	patient_reply_opt_out_review: "Проверка отписок",
	patient_reply_followup: "Ответы пациентов",
	ztl_lookahead: "Готовность зуботехнических работ",
	emr_savior: "Незаполненные дневники приёмов",
	sanpin_inventory: "Журналы стерилизации и расходники",
	unmatched_imaging: "Непривязанные снимки КТ и рентгена",
	duplicate_payment_conflict: "Повторная оплата по счёту",
	weekly_retention: "Пациенты без продолжения лечения",
	refund_spike: "Рост возвратов",
	no_show_spike: "Рост неявок",
	conversion_drop: "Снижение записи по звонкам",
	lost_handoff_sla: "Просроченные передачи между врачами",
	post_op_care: "Контроль самочувствия после приёма",
	nps_shield: "Низкие оценки пациентов",
	implant_osseointegration: "Плановые этапы имплантации",
	call_complaint_escalation: "Жалобы во входящих звонках",
	vip_call_lost: "Пропущенные важные звонки",
	backup_restore_drill: "Проверка резервных копий",
	fleet_health: "Состояние рабочих мест",
	scheduled_digest: "Плановая сводка",
};

const REPLY_CHANNEL_LABELS_RU: Readonly<Record<string, string>> = {
	phone: "Телефон",
	sms: "СМС",
	whatsapp: "WhatsApp",
	telegram: "Telegram",
	email: "Эл. почта",
	in_person: "Личный визит",
	vk: "ВКонтакте",
	max: "MAX",
};

const REPLY_INTENT_LABELS_RU: Readonly<Record<string, string>> = {
	confirm_visit: "Пациент подтвердил визит",
	reschedule: "Просьба о переносе визита",
	cancel: "Просьба об отмене визита",
	price_question: "Вопрос о стоимости",
	pain_urgent: "Признаки сильной боли или отёка",
	opt_out_stop: "Просьба остановить рассылку",
	complaint: "Недовольство или спор",
};

const ROLES_BLOCKED_FROM_PATIENT_REPLIES: ReadonlySet<string> = new Set([
	"marketer",
	"marketing",
	"lab_technician",
	"dental_technician",
	"accountant",
	"finance",
	"bookkeeper",
]);

const ROLES_WITH_ALERT_ACKNOWLEDGE: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"chief",
	"admin",
	"senior_admin",
	"administrator",
	"manager",
	"head_doctor",
	"registrar",
	"curator",
	"call_center_operator",
	"network_callcenter",
	"system_admin",
]);

export function isPatientReplyAlertDomain(
	domain: string | null | undefined,
): domain is PatientReplyAlertDomain {
	if (!domain) return false;
	return Object.prototype.hasOwnProperty.call(PATIENT_REPLY_ALERT_DOMAIN_META, domain);
}

export function getPatientReplyAlertMeta(
	domain: string | null | undefined,
): PatientReplyAlertDomainMeta {
	if (isPatientReplyAlertDomain(domain)) {
		return PATIENT_REPLY_ALERT_DOMAIN_META[domain];
	}
	return PATIENT_REPLY_ALERT_DOMAIN_META.patient_reply_followup;
}

export function formatAlertDomainRu(domain: string | null | undefined): string {
	if (!domain) return "Оперативное оповещение";
	const known = PROACTIVE_ALERT_DOMAIN_LABELS_RU[domain];
	if (known) return known;
	return "Оперативное оповещение";
}

export function formatReplyChannelRu(channel: string | null | undefined): string {
	if (!channel) return "";
	const normalized = channel.trim().toLowerCase();
	return REPLY_CHANNEL_LABELS_RU[normalized] ?? "Мессенджер";
}

export function formatReplyIntentRu(intent: string | null | undefined): string {
	if (!intent) return "";
	const normalized = intent.trim().toLowerCase();
	return REPLY_INTENT_LABELS_RU[normalized] ?? "";
}

export function canFetchPatientReplyAlertsForRole(
	role: string | null | undefined,
): boolean {
	if (!role) return true;
	const normalized = role.trim().toLowerCase();
	if (!normalized) return true;
	return !ROLES_BLOCKED_FROM_PATIENT_REPLIES.has(normalized);
}

export function canAcknowledgePatientReplyAlertsForRole(
	role: string | null | undefined,
	_isSoloDoctor = false,
): boolean {
	// Strictly matches server `communications.write` RBAC (`permissionMatrix.ts`),
	// including solo clinics (sole doctor account holds `role: "owner"`).
	if (!role) return false;
	const normalized = role.trim().toLowerCase();
	if (!normalized) return false;
	return ROLES_WITH_ALERT_ACKNOWLEDGE.has(normalized);
}

export function sanitizeAlertMessageForClinicMode(
	message: string | null | undefined,
	isSoloDoctor: boolean,
): string {
	if (!message) return "";
	let cleaned = message
		.replace(/\bpatient_reply_urgent_pain\b/gi, "срочное обращение")
		.replace(/\bpatient_reply_complaint\b/gi, "жалоба пациента")
		.replace(/\bpatient_reply_opt_out_review\b/gi, "уточнение отписки")
		.replace(/\bpatient_reply_opt_out\b/gi, "отказ от рассылок")
		.replace(/\bpatient_reply_followup\b/gi, "ответ пациента")
		.replace(/\bOMNICHANNEL_DECISIONS_URGENT_PAIN\b/g, "срочный звонок")
		.replace(/\bin_person\b/gi, "личный визит")
		.replace(/\b[KMS]\d{2}(?:\.\d{1,2})?\b/g, "")
		.replace(/\s{2,}/g, " ")
		.trim();
	if (isSoloDoctor) {
		cleaned = cleaned
			.replace(/передайте старшему администратору/gi, (match) =>
				match[0] === "П"
					? "Разберите обращение лично"
					: "разберите обращение лично",
			);
	}
	return cleaned;
}

export interface PatientReplyAlertViewModel {
	readonly alertId: string;
	readonly alertDomain: string;
	readonly title: string;
	readonly description: string;
	readonly badgeLabel: string;
	readonly badgeTone: PatientReplyAlertBadgeTone;
	readonly priority: PatientReplyNotificationPriority;
	readonly sortRank: number;
	readonly channelLabel: string;
	readonly patientId: string | null;
	readonly timestamp: string;
	readonly isRead: boolean;
}

export function buildPatientReplyAlertViewModel(
	alert: PatientReplyAlertDto,
	options?: {
		readonly isSoloDoctor?: boolean | undefined;
		readonly readIds?: ReadonlySet<string> | undefined;
	},
): PatientReplyAlertViewModel {
	const isSolo = Boolean(options?.isSoloDoctor);
	const meta = getPatientReplyAlertMeta(alert.alertDomain);
	const channelLabel = formatReplyChannelRu(alert.channel);
	const intentLabel = formatReplyIntentRu(alert.replyIntent);
	const cleanedMessage = sanitizeAlertMessageForClinicMode(alert.message, isSolo);
	const guidance = isSolo ? meta.soloGuidance : meta.defaultGuidance;

	const title = channelLabel ? `${meta.title} · ${channelLabel}` : meta.title;
	const descriptionParts: string[] = [];
	if (alert.alertDomain === "patient_reply_followup" && intentLabel) {
		descriptionParts.push(intentLabel);
	}
	if (cleanedMessage) {
		descriptionParts.push(cleanedMessage);
	} else {
		descriptionParts.push(guidance);
	}

	const notifId = `reply-alert-${alert.id}`;
	return {
		alertId: alert.id,
		alertDomain: alert.alertDomain,
		title,
		description: descriptionParts.join(". "),
		badgeLabel: meta.shortBadge,
		badgeTone: meta.badgeTone,
		priority: meta.priority,
		sortRank: meta.sortRank,
		channelLabel,
		patientId: alert.patientId,
		timestamp: alert.createdAt,
		isRead:
			alert.status !== "active" ||
			Boolean(options?.readIds?.has(notifId)),
	};
}

export interface PatientReplyWsToast {
	readonly message: string;
	readonly tone: "error" | "warning" | "info";
}

export function formatPatientReplyWsToast(
	payload: Record<string, unknown>,
	isSoloDoctor = false,
): PatientReplyWsToast | null {
	const channelLabel = formatReplyChannelRu(
		typeof payload.channel === "string" ? payload.channel : null,
	);
	const channelSuffix = channelLabel ? ` · ${channelLabel}` : "";

	if (payload.urgentPainTriggered === true) {
		return {
			message: `Боль или отёк${channelSuffix}`,
			tone: "error",
		};
	}
	if (payload.optOutTriggered === true) {
		return {
			message: `Отписан автоматически${channelSuffix} — отправка остановлена`,
			tone: "warning",
		};
	}
	const replyIntent =
		typeof payload.replyIntent === "string" ? payload.replyIntent : "";
	if (replyIntent === "complaint") {
		return {
			message: isSoloDoctor
				? `Жалоба в переписке${channelSuffix}`
				: `Жалоба в переписке${channelSuffix} — ответьте пациенту лично`,
			tone: "warning",
		};
	}
	if (replyIntent === "opt_out_stop") {
		return {
			message: `Просит паузу в рассылке${channelSuffix}`,
			tone: "info",
		};
	}
	if (
		replyIntent === "confirm_visit" ||
		replyIntent === "reschedule" ||
		replyIntent === "cancel" ||
		replyIntent === "price_question"
	) {
		const intentLabel = formatReplyIntentRu(replyIntent);
		return {
			message: intentLabel ? `${intentLabel}${channelSuffix}` : `Новый ответ пациента${channelSuffix}`,
			tone: "info",
		};
	}
	return null;
}

export function buildUrgentPatientReplyEntriesNotice(
	alertDomains: readonly string[],
): readonly { readonly domain: string; readonly label: string }[] {
	const seen = new Set<string>();
	const result: Array<{ readonly domain: string; readonly label: string }> = [];
	for (const domain of alertDomains) {
		if (!domain || seen.has(domain)) continue;
		seen.add(domain);
		result.push({
			domain,
			label: formatAlertDomainRu(domain),
		});
	}
	return result;
}
