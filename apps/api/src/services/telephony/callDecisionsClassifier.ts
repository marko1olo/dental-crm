/**
 * @file apps/api/src/services/telephony/callDecisionsClassifier.ts
 * @description Slot #8 Google Decisions API Call-QA classifier (`08S §6.1`).
 *
 * Replaces expensive generative LLM classification on routine calls with ONE HTTP
 * request carrying 9 structured questions (`gemini-decision-2` #1, `$0.00` output tokens):
 *   - `callIntent` (9-value choice matching `@dental/shared` `CallIntent`)
 *   - `outcome` (7-value choice matching `@dental/shared` `CallAiOutcome`)
 *   - 6 × `noul` coaching checklist flags (threshold `>= 0.50`)
 *   - `complaint_escalation` (`noul`, threshold `>= 0.75`)
 *
 * Architectural invariants:
 * - ZERO PG transactions inside this module; callers invoke strictly outside PG TX.
 * - Strictly fails closed under 152-FZ `rf_only` / `disabled` with ZERO outbound HTTP.
 * - Strict `Number.isFinite` clamping via `parseFiniteUnitScore` (missing/NaN/Inf -> 0).
 * - Generative LLM is requested ONLY when free text is genuinely needed
 *   (`lost_price`, `lost_no_slot`, `lost_unclear`, `missed_no_callback`, `complaint`,
 *   or `complaint_escalation >= 0.75`). Routine `booked`, `resolved`, `transferred`,
 *   `spam`, and `internal` calls incur ZERO generative LLM calls.
 */

import type {
	CallAiOutcome,
	CallCoachingChecklist,
	CallIntent,
} from "@dental/shared";
import {
	DECISION_MAX_INPUT_CHARS,
	googleDecisionsClient,
	isDecisionsPreGateEnabled,
	parseFiniteUnitScore,
	type GoogleDecisionCallOptions,
	type GoogleDecisionQuestionsMap,
	type GoogleDecisionResultMode,
	type GoogleDecisionsClient,
} from "../../ai/router/googleDecisionsClient.js";
import type { AiPrivacyMode } from "../../ai/privacy/aiPrivacyFirewall.js";

export const CALL_CHECKLIST_NOUL_THRESHOLD = 0.5;
export const CALL_COMPLAINT_ESCALATION_THRESHOLD = 0.75;
export const CALL_QA_DECISIONS_DEFAULT_TIMEOUT_MS = 2_500;

export const CALL_INTENT_VALUES: readonly CallIntent[] = [
	"new_booking",
	"reschedule",
	"cancellation",
	"price_inquiry",
	"complaint",
	"post_op_question",
	"spam",
	"internal",
	"other",
] as const;

export const CALL_OUTCOME_VALUES: readonly CallAiOutcome[] = [
	"booked",
	"lost_price",
	"lost_no_slot",
	"lost_unclear",
	"transferred",
	"resolved",
	"missed_no_callback",
] as const;

const VALID_CALL_INTENT_SET: ReadonlySet<string> = new Set(CALL_INTENT_VALUES);
const VALID_CALL_OUTCOME_SET: ReadonlySet<string> = new Set(CALL_OUTCOME_VALUES);

const NO_LLM_OUTCOME_SET: ReadonlySet<CallAiOutcome> = new Set<CallAiOutcome>([
	"booked",
	"resolved",
	"transferred",
]);

export const CALL_QA_DECISIONS_QUESTIONS: GoogleDecisionQuestionsMap = {
	call_intent: {
		type: "choice",
		instructions:
			"Classify the primary intent of this masked dental clinic phone call transcript. Never produce a medical diagnosis.",
		criteria: {
			new_booking: "Caller wants to book a new appointment, consultation, hygiene, or procedure.",
			reschedule: "Caller wants to move or confirm an already scheduled visit.",
			cancellation: "Caller wants to cancel an existing visit without immediately rebooking.",
			price_inquiry: "Caller mainly asks about prices, cost estimates, installments, or insurance coverage.",
			complaint: "Caller complains about service quality, billing, wait time, staff attitude, or demands a refund.",
			post_op_question: "Patient asks a follow-up administrative or care question after a recent visit.",
			spam: "Advertising, cold sales, robo-call, loan/SEO offer, or wrong number.",
			internal: "Internal call between clinic staff, doctors, couriers, or dental lab.",
			other: "Any other call that does not fit the categories above.",
		},
	},
	outcome: {
		type: "choice",
		instructions:
			"Classify the operational outcome of this masked dental clinic phone call transcript.",
		criteria: {
			booked: "An appointment or follow-up visit was successfully scheduled or confirmed during the call.",
			lost_price: "Caller did not book because of price, cost concerns, or wanting to think about budget.",
			lost_no_slot: "Caller wanted a visit but no suitable time slot or doctor availability was found.",
			lost_unclear: "Caller did not book and the reason is vague or caller promised to call back later.",
			transferred: "Call was transferred to another department, doctor, branch, or senior administrator.",
			resolved: "Caller's question or request (info, reschedule, post-op logistics) was fully resolved without needing rescue.",
			missed_no_callback: "Call ended prematurely, dropped, went unanswered, or caller got no concrete follow-up.",
		},
	},
	greeting: {
		type: "noul",
		instructions:
			"Did the clinic administrator greet the caller politely and identify the clinic or themselves?",
		criteria: {
			true_description: "Administrator greeted the caller clearly (e.g. hello, good afternoon, clinic name).",
			false_description: "No greeting was given or transcript shows an abrupt/rude opening.",
		},
	},
	identified_need: {
		type: "noul",
		instructions:
			"Did the clinic administrator clarify what service, visit, or question the caller needed?",
		criteria: {
			true_description: "Administrator asked clarifying questions or acknowledged the caller's request clearly.",
			false_description: "Administrator did not clarify or skipped identifying the caller's need.",
		},
	},
	presented_doctor_or_value: {
		type: "noul",
		instructions:
			"Did the clinic administrator mention doctor expertise, what is included in the visit, or clinic value?",
		criteria: {
			true_description: "Explained doctor specialization, diagnostic value, or visit benefits.",
			false_description: "Only quoted dry facts/prices or gave no explanation of value or specialist.",
		},
	},
	offered_concrete_slots: {
		type: "noul",
		instructions:
			"Did the clinic administrator offer at least one concrete date or time window for an appointment?",
		criteria: {
			true_description: "Suggested specific date(s) or time slot(s) for booking.",
			false_description: "Did not propose any concrete date/time options.",
		},
	},
	handled_objection: {
		type: "noul",
		instructions:
			"Did the clinic administrator calmly address caller objections (price, fear, schedule, thinking over)?",
		criteria: {
			true_description: "Responded constructively to concerns/objections or offered alternatives (installments, consultation, waitlist).",
			false_description: "Ignored objections, stayed silent, or accepted refusal without addressing it.",
		},
	},
	attempted_booking: {
		type: "noul",
		instructions:
			"Did the clinic administrator actively invite the caller to confirm a booking or next step (callback/waitlist)?",
		criteria: {
			true_description: "Directly asked to reserve a slot, confirm a time, or schedule a follow-up call.",
			false_description: "Ended passively without trying to secure a booking or next action.",
		},
	},
	complaint_escalation: {
		type: "noul",
		instructions:
			"Does this call involve a serious complaint, billing dispute, refund demand, safety dissatisfaction, or threat of legal/regulator escalation requiring manager attention?",
		criteria: {
			true_description: "Explicit dissatisfaction, conflict, refund demand, bad-outcome complaint, or request for management/legal review.",
			false_description: "Normal calm inquiry, routine scheduling, spam, or neutral conversation without escalation.",
		},
	},
};

export interface CallDecisionsClassificationScores {
	readonly callIntentConfidence: number;
	readonly outcomeConfidence: number;
	readonly greeting: number;
	readonly identifiedNeed: number;
	readonly presentedDoctorOrValue: number;
	readonly offeredConcreteSlots: number;
	readonly handledObjection: number;
	readonly attemptedBooking: number;
	readonly complaintEscalation: number;
}

export interface CallDecisionsClassificationResult {
	readonly ok: boolean;
	readonly mode: GoogleDecisionResultMode;
	readonly fallbackToLlm: boolean;
	readonly callIntent: CallIntent | null;
	readonly outcome: CallAiOutcome | null;
	readonly coachingChecklist: CallCoachingChecklist | null;
	readonly complaintEscalation: boolean;
	readonly needsGenerativeLlm: boolean;
	readonly scores: CallDecisionsClassificationScores;
	readonly latencyMs: number;
	readonly modelUsed?: string | undefined;
	readonly error?: string | undefined;
}

export interface ClassifyCallWithDecisionsOptions extends GoogleDecisionCallOptions {
	readonly client?: GoogleDecisionsClient | undefined;
	readonly enableDecisionsPreGate?: boolean | undefined;
	readonly privacyMode?: AiPrivacyMode | undefined;
	readonly nowFn?: (() => number) | undefined;
}

const ZERO_SCORES: CallDecisionsClassificationScores = Object.freeze({
	callIntentConfidence: 0,
	outcomeConfidence: 0,
	greeting: 0,
	identifiedNeed: 0,
	presentedDoctorOrValue: 0,
	offeredConcreteSlots: 0,
	handledObjection: 0,
	attemptedBooking: 0,
	complaintEscalation: 0,
});

function readNoulProbability(
	answers: Readonly<Record<string, { readonly type: string; readonly probability?: unknown }>>,
	key: string,
): number {
	const ans = answers[key];
	if (!ans || ans.type !== "noul") return 0;
	return parseFiniteUnitScore(ans.probability);
}

function isCallIntent(val: unknown): val is CallIntent {
	return typeof val === "string" && VALID_CALL_INTENT_SET.has(val);
}

function isCallAiOutcome(val: unknown): val is CallAiOutcome {
	return typeof val === "string" && VALID_CALL_OUTCOME_SET.has(val);
}

/**
 * Pure policy deciding whether free-text generative LLM synthesis is required after
 * Decisions classification. Exported for direct boundary testing.
 */
export function shouldEscalateCallToGenerativeLlm(params: {
	readonly callIntent: CallIntent;
	readonly outcome: CallAiOutcome;
	readonly complaintEscalation: boolean;
}): boolean {
	if (params.callIntent === "complaint" || params.complaintEscalation) {
		return true;
	}
	if (params.callIntent === "spam" || params.callIntent === "internal") {
		return false;
	}
	return !NO_LLM_OUTCOME_SET.has(params.outcome);
}

/**
 * Preserves BOTH the opening (greeting / initial complaint) and the ending
 * (booking outcome / final escalation) when a long call transcript exceeds
 * `DECISION_MAX_INPUT_CHARS` (75 000 chars). Without this, Google Decisions'
 * tail-only truncation silently drops the opening complaint and greeting.
 */
export function compactCallTranscriptForDecisions(
	transcript: string,
	maxChars: number = DECISION_MAX_INPUT_CHARS,
): string {
	if (transcript.length <= maxChars) {
		return transcript;
	}
	const marker = "\n[...середина разговора пропущена...]\n";
	const headBudget = Math.floor(maxChars * 0.4);
	const tailBudget = Math.max(0, maxChars - headBudget - marker.length);
	return `${transcript.slice(0, headBudget)}${marker}${transcript.slice(-tailBudget)}`;
}

/**
 * Classifies a masked call transcript via ONE Google Decisions API call (9 questions).
 * Always fails open (`fallbackToLlm: true`) on `rf_only`, `disabled`, timeout, missing
 * keys, or invalid/incomplete enum choices.
 */
export async function classifyCallWithDecisions(
	maskedTranscript: string,
	options?: ClassifyCallWithDecisionsOptions,
): Promise<CallDecisionsClassificationResult> {
	const nowFn = options?.nowFn ?? Date.now;
	const startedAt = nowFn();

	if (!isDecisionsPreGateEnabled(options?.enableDecisionsPreGate)) {
		return {
			ok: false,
			mode: "disabled_bypass",
			fallbackToLlm: true,
			callIntent: null,
			outcome: null,
			coachingChecklist: null,
			complaintEscalation: false,
			needsGenerativeLlm: true,
			scores: ZERO_SCORES,
			latencyMs: Math.max(0, Math.round(nowFn() - startedAt)),
			error: "decisions_pregate_disabled",
		};
	}

	const trimmed = typeof maskedTranscript === "string" ? maskedTranscript.trim() : "";
	if (trimmed.length === 0) {
		return {
			ok: false,
			mode: "invalid_input",
			fallbackToLlm: true,
			callIntent: null,
			outcome: null,
			coachingChecklist: null,
			complaintEscalation: false,
			needsGenerativeLlm: true,
			scores: ZERO_SCORES,
			latencyMs: Math.max(0, Math.round(nowFn() - startedAt)),
			error: "invalid_call_transcript_input",
		};
	}

	const compactedTranscript = compactCallTranscriptForDecisions(trimmed);
	const client = options?.client ?? googleDecisionsClient;
	const res = await client.decide(compactedTranscript, CALL_QA_DECISIONS_QUESTIONS, {
		timeoutMs: options?.timeoutMs ?? CALL_QA_DECISIONS_DEFAULT_TIMEOUT_MS,
		...(options?.models ? { models: options.models } : {}),
		...(options?.privacyMode ? { privacyMode: options.privacyMode } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
		...(options?.apiKeys ? { apiKeys: options.apiKeys } : {}),
		...(options?.isByok !== undefined ? { isByok: options.isByok } : {}),
		...(options?.allowDirectFallback !== undefined
			? { allowDirectFallback: options.allowDirectFallback }
			: {}),
	});

	const latencyMs = Math.max(0, Math.round(nowFn() - startedAt));

	if (!res.ok) {
		return {
			ok: false,
			mode: res.mode,
			fallbackToLlm: true,
			callIntent: null,
			outcome: null,
			coachingChecklist: null,
			complaintEscalation: false,
			needsGenerativeLlm: true,
			scores: ZERO_SCORES,
			latencyMs,
			...(res.error ? { error: res.error } : {}),
		};
	}

	const intentAns = res.answers.call_intent;
	const outcomeAns = res.answers.outcome;
	if (
		intentAns?.type !== "choice" ||
		!isCallIntent(intentAns.choice) ||
		outcomeAns?.type !== "choice" ||
		!isCallAiOutcome(outcomeAns.choice)
	) {
		return {
			ok: false,
			mode: "error",
			fallbackToLlm: true,
			callIntent: null,
			outcome: null,
			coachingChecklist: null,
			complaintEscalation: false,
			needsGenerativeLlm: true,
			scores: ZERO_SCORES,
			latencyMs,
			...(res.modelUsed ? { modelUsed: res.modelUsed } : {}),
			error: "incomplete_or_invalid_decision_choice",
		};
	}

	const scores: CallDecisionsClassificationScores = {
		callIntentConfidence: parseFiniteUnitScore(intentAns.confidence),
		outcomeConfidence: parseFiniteUnitScore(outcomeAns.confidence),
		greeting: readNoulProbability(res.answers, "greeting"),
		identifiedNeed: readNoulProbability(res.answers, "identified_need"),
		presentedDoctorOrValue: readNoulProbability(res.answers, "presented_doctor_or_value"),
		offeredConcreteSlots: readNoulProbability(res.answers, "offered_concrete_slots"),
		handledObjection: readNoulProbability(res.answers, "handled_objection"),
		attemptedBooking: readNoulProbability(res.answers, "attempted_booking"),
		complaintEscalation: readNoulProbability(res.answers, "complaint_escalation"),
	};

	const coachingChecklist: CallCoachingChecklist = {
		greeting: scores.greeting >= CALL_CHECKLIST_NOUL_THRESHOLD,
		identifiedNeed: scores.identifiedNeed >= CALL_CHECKLIST_NOUL_THRESHOLD,
		presentedDoctorOrValue: scores.presentedDoctorOrValue >= CALL_CHECKLIST_NOUL_THRESHOLD,
		offeredConcreteSlots: scores.offeredConcreteSlots >= CALL_CHECKLIST_NOUL_THRESHOLD,
		handledObjection: scores.handledObjection >= CALL_CHECKLIST_NOUL_THRESHOLD,
		attemptedBooking: scores.attemptedBooking >= CALL_CHECKLIST_NOUL_THRESHOLD,
	};

	const complaintEscalation =
		scores.complaintEscalation >= CALL_COMPLAINT_ESCALATION_THRESHOLD;
	const effectiveCallIntent: CallIntent = complaintEscalation
		? "complaint"
		: intentAns.choice;
	const needsGenerativeLlm = shouldEscalateCallToGenerativeLlm({
		callIntent: effectiveCallIntent,
		outcome: outcomeAns.choice,
		complaintEscalation,
	});

	return {
		ok: true,
		mode: "ok",
		fallbackToLlm: false,
		callIntent: effectiveCallIntent,
		outcome: outcomeAns.choice,
		coachingChecklist,
		complaintEscalation,
		needsGenerativeLlm,
		scores,
		latencyMs,
		...(res.modelUsed ? { modelUsed: res.modelUsed } : {}),
	};
}
