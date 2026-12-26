/**
 * @file apps/api/src/services/communications/patientReplyDecisionsRouter.ts
 * @description Slot #9 Google Decisions API router for inbound messages from matched patients
 * (`08S §6.1`). Runs STRICTLY post-commit (`onTenantTxCommit` or detached outside PG TX).
 *
 * Architectural & 152-FZ / MINE-10 invariants:
 * - ZERO external HTTP calls inside any open PostgreSQL transaction (`pg.Pool max:10` safe).
 * - Masks patient name/phone via `AiPrivacySession` BEFORE invoking Google Decisions API.
 * - Strictly fails closed under `rf_only` / `disabled` with ZERO outbound HTTP requests.
 * - NEVER sends a free-form LLM reply to the patient and NEVER sets medical diagnoses (`MINE-10`).
 * - NEVER silently deletes any record: when `opt_out_requested >= 0.80`, reuses the exact
 *   canonical consent revocation transition (`patient_communication_consents.state = 'revoked'`,
 *   suppresses queued marketing outbox, stops active autopilot sequences) AND writes an explicit
 *   admin alert in `proactive_clinical_alerts` for transparent human review.
 * - When `urgent_pain >= 0.75`, writes an idempotent critical alert AND urgent `needs_call`
 *   task in `communication_tasks` (deduped via `proactive_clinical_alerts` unique key).
 * - Routine `other` replies below thresholds produce ZERO noise (`0` alerts, `0` tasks).
 */

import { and, eq, inArray } from "drizzle-orm";
import {
	AiPrivacySession,
	isValidPrivacyOrgUuid,
	normalizeAiPrivacyMode,
	resolveClinicAiPrivacyPolicy,
	type AiPrivacyMode,
} from "../../ai/privacy/aiPrivacyFirewall.js";
import {
	googleDecisionsClient,
	isDecisionsPreGateEnabled,
	parseFiniteUnitScore,
	type GoogleDecisionCallOptions,
	type GoogleDecisionQuestionsMap,
	type GoogleDecisionResultMode,
	type GoogleDecisionsClient,
} from "../../ai/router/googleDecisionsClient.js";
import {
	onTenantTxCommit,
	runDetachedInTenantCtx,
	type TenantDb,
} from "../../db/rls.js";
import {
	autopilotSequences,
	communicationOutbox,
	communicationTasks,
	patientCommunicationConsents,
	proactiveClinicalAlerts,
} from "../../db/schema.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { wsBroker } from "../websocketBroker.js";
import type { CommunicationChannelCode } from "./channelRouter.js";

const logger = createApiLogger("patientReplyDecisionsRouter");

// Bounds duplicate post-commit webhook retries so one event never burns Decisions quota twice.
const RECENTLY_SCHEDULED_EVENT_IDS = new BoundedTtlMap<string, true>({
	maxEntries: 2048,
	ttlMs: 10 * 60_000,
});

/** Test-only helper to clear the in-process duplicate-webhook dedupe cache. */
export function resetPatientReplyDedupeCacheForTests(): void {
	RECENTLY_SCHEDULED_EVENT_IDS.clear();
}

export const PATIENT_REPLY_OPT_OUT_THRESHOLD = 0.8;
export const PATIENT_REPLY_OPT_OUT_REVIEW_MIN = 0.5;
export const PATIENT_REPLY_URGENT_PAIN_THRESHOLD = 0.75;
export const PATIENT_REPLY_DECISIONS_DEFAULT_TIMEOUT_MS = 2_000;
export const PATIENT_REPLY_MIN_TEXT_LENGTH = 4;
export const PATIENT_REPLY_MAX_INPUT_CHARS = 2_000;

export const PATIENT_REPLY_INTENTS = [
	"confirm_visit",
	"reschedule",
	"cancel",
	"price_question",
	"pain_urgent",
	"opt_out_stop",
	"complaint",
	"other",
] as const;

export type PatientReplyIntent = (typeof PATIENT_REPLY_INTENTS)[number];

const VALID_REPLY_INTENT_SET: ReadonlySet<string> = new Set(PATIENT_REPLY_INTENTS);

export const PATIENT_REPLY_DECISIONS_QUESTIONS: GoogleDecisionQuestionsMap = {
	reply_intent: {
		type: "choice",
		instructions:
			"Classify this masked inbound message from an existing dental clinic patient for front-desk routing ONLY. Never provide a medical diagnosis.",
		criteria: {
			confirm_visit: "Confirms attendance at an upcoming scheduled appointment.",
			reschedule: "Requests moving an upcoming appointment to another date or time.",
			cancel: "Requests cancelling an upcoming appointment without rescheduling.",
			price_question: "Asks about prices, invoices, balances, installments, or tax deduction certificates.",
			pain_urgent: "Reports acute tooth pain, swelling, trauma, fever, or continuous bleeding needing urgent callback.",
			opt_out_stop: "Asks to stop receiving messages, reminders, or promotions, or to unsubscribe/delete from mailing lists.",
			complaint: "Expresses dissatisfaction, billing dispute, refund request, or complaint about service.",
			other: "Thank-you notes, greetings, emoji, or general neutral remarks requiring no special routing.",
		},
	},
	opt_out_requested: {
		type: "noul",
		instructions:
			"Is the patient explicitly asking the clinic to stop sending messages/SMS/promotions or remove them from the mailing list (152-FZ opt-out)?",
		criteria: {
			true_description:
				"Explicit request to stop messaging, unsubscribe, never write again, or delete contact from mailing lists.",
			false_description:
				"Normal reply, thank-you, scheduling question, or using 'stop/wait' conversationally (e.g. 'wait, what time is my visit?').",
		},
	},
	urgent_pain: {
		type: "noul",
		instructions:
			"Does the patient report acute pain, severe swelling, trauma, or bleeding that needs prompt human callback?",
		criteria: {
			true_description:
				"Describes severe/acute pain, swollen cheek/gum, uncontrolled bleeding, knocked-out tooth, or urgent distress (NOT negated).",
			false_description:
				"Routine question, thank-you note, billing/schedule talk, or explicitly says there is NO pain/swelling/bleeding.",
		},
	},
};

export interface PatientReplyClassificationResult {
	readonly ok: boolean;
	readonly mode: GoogleDecisionResultMode;
	readonly fallbackToDeterministic: boolean;
	readonly replyIntent: PatientReplyIntent;
	readonly replyIntentConfidence: number;
	readonly optOutScore: number;
	readonly optOutTriggered: boolean;
	readonly urgentPainScore: number;
	readonly urgentPainTriggered: boolean;
	readonly modelUsed?: string | undefined;
	readonly error?: string | undefined;
}

export interface RevokePatientChannelConsentsParams {
	readonly organizationId: string;
	readonly patientId: string;
	readonly channel: CommunicationChannelCode;
	readonly source: "inbound_stop" | "inbound_stop_decisions";
	readonly evidence: string;
	readonly stopReason?: string | undefined;
}

/**
 * Canonical reusable 152-ФЗ consent revocation helper (no deletions!).
 * Shared by deterministic `messengerIngestion.ts` ("СТОП") and post-commit
 * `patientReplyDecisionsRouter.ts` (natural-language opt-out >= 0.80).
 */
export async function revokePatientChannelConsents(
	tx: TenantDb,
	params: RevokePatientChannelConsentsParams,
): Promise<void> {
	const now = new Date();
	const safeEvidence = params.evidence.slice(0, 500);
	for (const scope of ["service", "marketing"] as const) {
		await tx
			.insert(patientCommunicationConsents)
			.values({
				organizationId: params.organizationId,
				patientId: params.patientId,
				channel: params.channel,
				scope,
				state: "revoked",
				source: params.source,
				evidence: safeEvidence,
				decidedAt: now,
			})
			.onConflictDoUpdate({
				target: [
					patientCommunicationConsents.organizationId,
					patientCommunicationConsents.patientId,
					patientCommunicationConsents.channel,
					patientCommunicationConsents.scope,
				],
				set: {
					state: "revoked",
					source: params.source,
					evidence: safeEvidence,
					decidedAt: now,
					updatedAt: now,
				},
			});
	}

	await tx
		.update(communicationOutbox)
		.set({
			status: "suppressed",
			lastErrorClass: "opt_out",
			lastErrorMessage:
				params.source === "inbound_stop_decisions"
					? "Отказ пациента (распознан во входящем сообщении): маркетинговая рассылка остановлена."
					: "Отказ пациента (СТОП): маркетинговая рассылка остановлена.",
			updatedAt: now,
		})
		.where(
			and(
				eq(communicationOutbox.organizationId, params.organizationId),
				eq(communicationOutbox.patientId, params.patientId),
				eq(communicationOutbox.scope, "marketing"),
				eq(communicationOutbox.status, "queued"),
			),
		);

	await tx
		.update(autopilotSequences)
		.set({
			status: "stopped_opt_out",
			stopReason: params.stopReason ?? "patient_stop_word",
			updatedAt: now,
		})
		.where(
			and(
				eq(autopilotSequences.organizationId, params.organizationId),
				eq(autopilotSequences.patientId, params.patientId),
				inArray(autopilotSequences.status, [
					"active",
					"paused_ai",
					"waiting_human",
					"snoozed",
				]),
			),
		);
}

function isPoolClosedError(err: unknown): boolean {
	const msg = err instanceof Error ? err.message : String(err);
	return /pool after calling end|cannot use a pool|connection terminated/i.test(msg);
}

function isReplyIntent(value: unknown): value is PatientReplyIntent {
	return typeof value === "string" && VALID_REPLY_INTENT_SET.has(value);
}

export async function classifyPatientReplyWithDecisions(
	maskedMessageText: string,
	options?: GoogleDecisionCallOptions & {
		readonly client?: GoogleDecisionsClient | undefined;
		readonly enableDecisionsPreGate?: boolean | undefined;
	},
): Promise<PatientReplyClassificationResult> {
	if (!isDecisionsPreGateEnabled(options?.enableDecisionsPreGate)) {
		return {
			ok: false,
			mode: "disabled_bypass",
			fallbackToDeterministic: true,
			replyIntent: "other",
			replyIntentConfidence: 0,
			optOutScore: 0,
			optOutTriggered: false,
			urgentPainScore: 0,
			urgentPainTriggered: false,
			error: "decisions_pregate_disabled",
		};
	}

	const trimmed = typeof maskedMessageText === "string" ? maskedMessageText.trim() : "";
	if (trimmed.length === 0) {
		return {
			ok: false,
			mode: "invalid_input",
			fallbackToDeterministic: true,
			replyIntent: "other",
			replyIntentConfidence: 0,
			optOutScore: 0,
			optOutTriggered: false,
			urgentPainScore: 0,
			urgentPainTriggered: false,
			error: "invalid_patient_reply_input",
		};
	}

	const client = options?.client ?? googleDecisionsClient;
	const res = await client.decide(trimmed, PATIENT_REPLY_DECISIONS_QUESTIONS, {
		timeoutMs: options?.timeoutMs ?? PATIENT_REPLY_DECISIONS_DEFAULT_TIMEOUT_MS,
		...(options?.models ? { models: options.models } : {}),
		...(options?.privacyMode ? { privacyMode: options.privacyMode } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
		...(options?.apiKeys ? { apiKeys: options.apiKeys } : {}),
		...(options?.isByok !== undefined ? { isByok: options.isByok } : {}),
		...(options?.allowDirectFallback !== undefined
			? { allowDirectFallback: options.allowDirectFallback }
			: {}),
	});

	if (!res.ok) {
		return {
			ok: false,
			mode: res.mode,
			fallbackToDeterministic: true,
			replyIntent: "other",
			replyIntentConfidence: 0,
			optOutScore: 0,
			optOutTriggered: false,
			urgentPainScore: 0,
			urgentPainTriggered: false,
			...(res.error ? { error: res.error } : {}),
		};
	}

	const intentAns = res.answers.reply_intent;
	const validIntent = intentAns?.type === "choice" && isReplyIntent(intentAns.choice);
	const replyIntent: PatientReplyIntent = validIntent ? intentAns.choice : "other";
	const replyIntentConfidence =
		validIntent && intentAns?.type === "choice"
			? parseFiniteUnitScore(intentAns.confidence)
			: 0;

	const optOutAns = res.answers.opt_out_requested;
	const optOutScore =
		optOutAns?.type === "noul" ? parseFiniteUnitScore(optOutAns.probability) : 0;

	const painAns = res.answers.urgent_pain;
	const urgentPainScore =
		painAns?.type === "noul" ? parseFiniteUnitScore(painAns.probability) : 0;

	return {
		ok: true,
		mode: "ok",
		fallbackToDeterministic: false,
		replyIntent,
		replyIntentConfidence,
		optOutScore,
		optOutTriggered: optOutScore >= PATIENT_REPLY_OPT_OUT_THRESHOLD,
		urgentPainScore,
		urgentPainTriggered: urgentPainScore >= PATIENT_REPLY_URGENT_PAIN_THRESHOLD,
		...(res.modelUsed ? { modelUsed: res.modelUsed } : {}),
	};
}

export interface PatientReplyRouterLogger {
	readonly warn?: (obj: unknown, msg?: string) => void;
	readonly debug?: (obj: unknown, msg?: string) => void;
}

export interface RoutePatientReplyParams {
	readonly organizationId: string;
	readonly eventId: string;
	readonly patientId: string;
	readonly patientFullName?: string | null | undefined;
	readonly patientPhone?: string | null | undefined;
	readonly channel: CommunicationChannelCode;
	readonly messageText: string;
	readonly logger?: PatientReplyRouterLogger | undefined;
	readonly decisionsClient?: GoogleDecisionsClient | undefined;
	readonly enableDecisionsPreGate?: boolean | undefined;
	readonly privacyMode?: AiPrivacyMode | undefined;
	readonly timeoutMs?: number | undefined;
	readonly resolvePrivacyModeFn?: (organizationId: string) => Promise<AiPrivacyMode>;
	readonly broadcastFn?: (organizationId: string, event: Record<string, unknown>) => void;
}

export type PatientReplyActionTaken =
	| "none"
	| "opt_out_revoked_and_alerted"
	| "urgent_pain_alert_and_task"
	| "opt_out_review_alert"
	| "complaint_alert"
	| "followup_alert";

export interface RoutePatientReplyOutcome {
	readonly routed: boolean;
	readonly actionTaken: PatientReplyActionTaken;
	readonly actionsTaken: readonly PatientReplyActionTaken[];
	readonly skippedReason?:
		| "disabled_flag"
		| "invalid_input"
		| "rf_only"
		| "disabled_policy"
		| "decisions_fallback"
		| undefined;
	readonly classification?: PatientReplyClassificationResult | undefined;
}

const CHANNEL_LABEL_RU: Readonly<Record<CommunicationChannelCode, string>> = {
	phone: "Телефон",
	sms: "СМС",
	whatsapp: "WhatsApp",
	telegram: "Telegram",
	email: "Эл. почта",
	in_person: "Личный визит",
	vk: "VK",
	max: "MAX",
};

const INTENT_ALERT_TITLE_RU: Readonly<Partial<Record<PatientReplyIntent, string>>> = {
	confirm_visit: "Пациент подтвердил визит в переписке",
	reschedule: "Запрос на перенос визита",
	cancel: "Запрос на отмену визита",
	price_question: "Вопрос о стоимости услуг",
	complaint: "Недовольство или жалоба пациента",
	opt_out_stop: "Проверьте запрос на отписку пациента",
};

/**
 * Post-commit router for an inbound message matched to an existing patient.
 * MUST be invoked strictly outside any open PostgreSQL transaction (e.g. `onTenantTxCommit`).
 */
export async function routeMatchedPatientReplyWithDecisions(
	params: RoutePatientReplyParams,
): Promise<RoutePatientReplyOutcome> {
	const log = params.logger ?? logger;

	if (!isDecisionsPreGateEnabled(params.enableDecisionsPreGate)) {
		return {
			routed: false,
			actionTaken: "none",
			actionsTaken: [],
			skippedReason: "disabled_flag",
		};
	}

	const trimmed =
		typeof params.messageText === "string"
			? params.messageText.trim().slice(0, PATIENT_REPLY_MAX_INPUT_CHARS)
			: "";
	if (
		!params.organizationId ||
		!params.eventId ||
		!params.patientId ||
		!isValidPrivacyOrgUuid(params.organizationId) ||
		!isValidPrivacyOrgUuid(params.eventId) ||
		!isValidPrivacyOrgUuid(params.patientId) ||
		trimmed.length < PATIENT_REPLY_MIN_TEXT_LENGTH
	) {
		return {
			routed: false,
			actionTaken: "none",
			actionsTaken: [],
			skippedReason: "invalid_input",
		};
	}

	const explicitOrEnvMode =
		params.privacyMode ?? normalizeAiPrivacyMode(process.env.DENTE_AI_PRIVACY_MODE);
	if (explicitOrEnvMode === "rf_only") {
		return {
			routed: false,
			actionTaken: "none",
			actionsTaken: [],
			skippedReason: "rf_only",
		};
	}
	if (explicitOrEnvMode === "disabled") {
		return {
			routed: false,
			actionTaken: "none",
			actionsTaken: [],
			skippedReason: "disabled_policy",
		};
	}

	let effectivePrivacyMode: AiPrivacyMode = explicitOrEnvMode ?? "anonymized_cloud";
	if (!params.privacyMode && !normalizeAiPrivacyMode(process.env.DENTE_AI_PRIVACY_MODE)) {
		try {
			effectivePrivacyMode = params.resolvePrivacyModeFn
				? await params.resolvePrivacyModeFn(params.organizationId)
				: (await resolveClinicAiPrivacyPolicy(params.organizationId)).privacyMode;
		} catch (policyErr: unknown) {
			if (isPoolClosedError(policyErr)) {
				log.debug?.(
					{ err: safeLogError(policyErr), organizationId: params.organizationId },
					"[patientReplyDecisionsRouter] Skipped routing while PG pool is closing",
				);
			} else {
				log.warn?.(
					{ err: safeLogError(policyErr), organizationId: params.organizationId },
					"[patientReplyDecisionsRouter] Failed to resolve AI privacy policy; skipping fail-open",
				);
			}
			return {
				routed: false,
				actionTaken: "none",
				actionsTaken: [],
				skippedReason: "decisions_fallback",
			};
		}
	}

	if (effectivePrivacyMode === "rf_only") {
		return {
			routed: false,
			actionTaken: "none",
			actionsTaken: [],
			skippedReason: "rf_only",
		};
	}
	if (effectivePrivacyMode === "disabled") {
		return {
			routed: false,
			actionTaken: "none",
			actionsTaken: [],
			skippedReason: "disabled_policy",
		};
	}

	// Strictly mask PII before external Decisions API call (152-FZ)
	const privacySession = new AiPrivacySession(effectivePrivacyMode, true);
	privacySession.registerKnownNames([params.patientFullName]);
	const maskedText = privacySession.sanitizeText(trimmed);

	// ZERO PG transaction is open during this HTTP call
	const classification = await classifyPatientReplyWithDecisions(maskedText, {
		...(params.decisionsClient ? { client: params.decisionsClient } : {}),
		privacyMode: effectivePrivacyMode,
		enableDecisionsPreGate: params.enableDecisionsPreGate,
		timeoutMs: params.timeoutMs ?? PATIENT_REPLY_DECISIONS_DEFAULT_TIMEOUT_MS,
	});

	if (!classification.ok || classification.fallbackToDeterministic) {
		return {
			routed: false,
			actionTaken: "none",
			actionsTaken: [],
			skippedReason: "decisions_fallback",
			classification,
		};
	}

	const actionsTaken: PatientReplyActionTaken[] = [];
	const channelLabel = CHANNEL_LABEL_RU[params.channel];
	const snippet = trimmed.slice(0, 300);
	const basePayload: Record<string, unknown> = {
		eventId: params.eventId,
		channel: params.channel,
		replyIntent: classification.replyIntent,
		replyIntentConfidence: classification.replyIntentConfidence,
		optOutScore: classification.optOutScore,
		urgentPainScore: classification.urgentPainScore,
		source: "decisions_patient_reply_router",
		...(classification.modelUsed ? { modelUsed: classification.modelUsed } : {}),
	};

	const hasBorderlineOptOut =
		!classification.optOutTriggered &&
		(classification.optOutScore >= PATIENT_REPLY_OPT_OUT_REVIEW_MIN ||
			classification.replyIntent === "opt_out_stop");

	const shouldPersistAnything =
		classification.optOutTriggered ||
		hasBorderlineOptOut ||
		classification.urgentPainTriggered ||
		classification.replyIntent !== "other";

	if (!shouldPersistAnything) {
		return {
			routed: true,
			actionTaken: "none",
			actionsTaken: [],
			classification,
		};
	}

	const broadcastFn =
		params.broadcastFn ??
		((orgId: string, event: Record<string, unknown>) => {
			wsBroker.broadcastToOrganization(orgId, event);
		});

	await runDetachedInTenantCtx(params.organizationId, async (tx) => {
		if (classification.optOutTriggered) {
			await revokePatientChannelConsents(tx, {
				organizationId: params.organizationId,
				patientId: params.patientId,
				channel: params.channel,
				source: "inbound_stop_decisions",
				evidence: trimmed,
				stopReason: "patient_opt_out_decisions",
			});

			await tx
				.insert(proactiveClinicalAlerts)
				.values({
					organizationId: params.organizationId,
					alertDomain: "patient_reply_opt_out",
					dedupeKey: `patient_reply_opt_out:${params.eventId}`,
					patientId: params.patientId,
					severity: "warning",
					title: `Пациент отказался от сообщений (${channelLabel})`,
					message: `По входящему сообщению остановлена рассылка по каналу ${channelLabel}. Проверьте текст обращения: «${snippet}». Карта и переписка сохранены.`,
					payloadJson: basePayload,
					status: "active",
				})
				.onConflictDoNothing();
			actionsTaken.push("opt_out_revoked_and_alerted");
		}

		if (classification.urgentPainTriggered) {
			const [insertedPainAlert] = await tx
				.insert(proactiveClinicalAlerts)
				.values({
					organizationId: params.organizationId,
					alertDomain: "patient_reply_urgent_pain",
					dedupeKey: `patient_reply_urgent_pain:${params.eventId}`,
					patientId: params.patientId,
					severity: "critical",
					title: `Срочное обращение пациента (${channelLabel})`,
					message: `Во входящем сообщении есть признаки сильной боли, отёка или кровотечения — свяжитесь с пациентом в ближайшее время: «${snippet}».`,
					payloadJson: basePayload,
					status: "active",
				})
				.onConflictDoNothing()
				.returning({ id: proactiveClinicalAlerts.id });

			// Gate communication_tasks insert on unique alert insert for strict idempotency
			if (insertedPainAlert) {
				await tx.insert(communicationTasks).values({
					organizationId: params.organizationId,
					patientId: params.patientId,
					assignedRole: "receptionist",
					channel: params.channel,
					intent: "general",
					status: "needs_call",
					priority: "urgent",
					dueAt: new Date(Date.now() + 60 * 1000),
					title: `Срочно перезвонить пациенту (${channelLabel})`,
					body: trimmed,
					workflowCode: "OMNICHANNEL_DECISIONS_URGENT_PAIN",
				});
			}
			actionsTaken.push("urgent_pain_alert_and_task");
		}

		if (hasBorderlineOptOut) {
			await tx
				.insert(proactiveClinicalAlerts)
				.values({
					organizationId: params.organizationId,
					alertDomain: "patient_reply_opt_out_review",
					dedupeKey: `patient_reply_opt_out_review:${params.eventId}`,
					patientId: params.patientId,
					severity: "info",
					title: INTENT_ALERT_TITLE_RU.opt_out_stop ?? "Проверьте запрос на отписку",
					message: `В сообщении из ${channelLabel} есть сомнения по поводу рассылки — согласие не отозвано, проверьте текст: «${snippet}».`,
					payloadJson: basePayload,
					status: "active",
				})
				.onConflictDoNothing();
			actionsTaken.push("opt_out_review_alert");
		} else if (classification.replyIntent === "complaint") {
			await tx
				.insert(proactiveClinicalAlerts)
				.values({
					organizationId: params.organizationId,
					alertDomain: "patient_reply_complaint",
					dedupeKey: `patient_reply_complaint:${params.eventId}`,
					patientId: params.patientId,
					severity: "warning",
					title: `${INTENT_ALERT_TITLE_RU.complaint} (${channelLabel})`,
					message: `Пациент выразил недовольство в канале ${channelLabel} — передайте старшему администратору: «${snippet}».`,
					payloadJson: basePayload,
					status: "active",
				})
				.onConflictDoNothing();
			actionsTaken.push("complaint_alert");
		} else if (
			!classification.urgentPainTriggered &&
			(classification.replyIntent === "confirm_visit" ||
				classification.replyIntent === "reschedule" ||
				classification.replyIntent === "cancel" ||
				classification.replyIntent === "price_question")
		) {
			const title = INTENT_ALERT_TITLE_RU[classification.replyIntent] ?? "Обращение пациента";
			await tx
				.insert(proactiveClinicalAlerts)
				.values({
					organizationId: params.organizationId,
					alertDomain: "patient_reply_followup",
					dedupeKey: `patient_reply_followup:${params.eventId}`,
					patientId: params.patientId,
					severity: "info",
					title: `${title} (${channelLabel})`,
					message: `Входящее сообщение из ${channelLabel}: «${snippet}».`,
					payloadJson: basePayload,
					status: "active",
				})
				.onConflictDoNothing();
			actionsTaken.push("followup_alert");
		}

		onTenantTxCommit(() => {
			broadcastFn(params.organizationId, {
				type: "PATIENT_REPLY_CLASSIFIED",
				payload: {
					eventId: params.eventId,
					patientId: params.patientId,
					channel: params.channel,
					replyIntent: classification.replyIntent,
					optOutTriggered: classification.optOutTriggered,
					urgentPainTriggered: classification.urgentPainTriggered,
					actionsTaken,
				},
			});
		});
	});

	const primaryAction: PatientReplyActionTaken = actionsTaken[0] ?? "none";
	return {
		routed: true,
		actionTaken: primaryAction,
		actionsTaken,
		classification,
	};
}

/**
 * Fire-and-forget post-commit scheduler invoked from `messengerIngestion.ts`.
 * MUST be invoked strictly from `onTenantTxCommit` (outside any open PG TX).
 */
export function schedulePatientReplyDecisionsRouting(
	params: RoutePatientReplyParams,
): void {
	if (!isDecisionsPreGateEnabled(params.enableDecisionsPreGate)) {
		return;
	}
	const trimmed = typeof params.messageText === "string" ? params.messageText.trim() : "";
	if (
		!params.organizationId ||
		!params.eventId ||
		!params.patientId ||
		trimmed.length < PATIENT_REPLY_MIN_TEXT_LENGTH
	) {
		return;
	}
	const dedupeKey = `${params.organizationId}:${params.eventId}`;
	if (RECENTLY_SCHEDULED_EVENT_IDS.get(dedupeKey)) {
		return;
	}
	RECENTLY_SCHEDULED_EVENT_IDS.set(dedupeKey, true);
	const log = params.logger ?? logger;
	void routeMatchedPatientReplyWithDecisions(params).catch((err: unknown) => {
		if (isPoolClosedError(err)) {
			log.debug?.(
				{ err: safeLogError(err), organizationId: params.organizationId },
				"[patientReplyDecisionsRouter] Post-commit routing skipped on closed pool",
			);
			return;
		}
		log.warn?.(
			{
				err: safeLogError(err),
				organizationId: params.organizationId,
				eventId: params.eventId,
				patientId: params.patientId,
			},
			"[patientReplyDecisionsRouter] Post-commit patient reply routing failed",
		);
	});
}
