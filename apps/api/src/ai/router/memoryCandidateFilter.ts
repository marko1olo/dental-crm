/**
 * @file apps/api/src/ai/router/memoryCandidateFilter.ts
 * @description Slot #5 Google Decisions API async post-turn memory worth-saving filter (`08S §6.1`).
 *
 * Guarantees:
 * - ZERO latency added to TTFT or streaming response: runs strictly fire-and-forget post-turn.
 * - ZERO external calls under `rf_only`, `disabled`, `maskPhiData === true`, or `DENTE_AI_DECISIONS_PREGATE="off"`.
 * - Deterministic short-circuit skips short/one-off replies ("ок", "готово", "спасибо") with 0 HTTP calls.
 * - Strict 152-ФЗ Zero-PII guard: refuses to store texts containing phones, emails, UUIDs,
 *   SNILS/passport digit sequences, or any `knownPiiNames` token into durable doctor memory.
 * - Writes strictly in a short detached PG18 TX (`runDetachedInTenantCtx`), deduplicating
 *   case-insensitively and capping `copilotMemoryFacts` at 200 entries.
 */

import { randomUUID } from "node:crypto";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { getDoctorPreferencesFromDb, saveDoctorPreferencesInDb } from "../../db/doctorPreferencesQuery.js";
import { runDetachedInTenantCtx, type TenantDb } from "../../db/rls.js";
import { isPlainRecord, toPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	isValidPrivacyOrgUuid,
	normalizeAiPrivacyMode,
	resolveClinicAiPrivacyPolicy,
	type AiPrivacyMode,
} from "../privacy/aiPrivacyFirewall.js";
import {
	googleDecisionsClient,
	isDecisionsPreGateEnabled,
	parseFiniteUnitScore,
	type GoogleDecisionCallOptions,
	type GoogleDecisionQuestionsMap,
	type GoogleDecisionResultMode,
	type GoogleDecisionsClient,
} from "./googleDecisionsClient.js";
import { maskKeysInText } from "./keyPoolManager.js";

const logger = createApiLogger("memoryCandidateFilter");

export const MEMORY_WORTH_SAVING_THRESHOLD = 0.88;
export const MEMORY_PATIENT_PII_MAX_PROBABILITY = 0.3;
export const MEMORY_MIN_UTTERANCE_CHARS = 20;
export const MEMORY_MAX_FACT_CHARS = 240;
export const MEMORY_MAX_FACTS_TOTAL = 200;
export const MEMORY_DEFAULT_TIMEOUT_MS = 2_000;

export const MEMORY_CANDIDATE_CATEGORIES = [
	"materials",
	"anesthesia",
	"protocols",
	"diagnosis",
	"equipment",
	"custom",
] as const;

export type MemoryCandidateCategory = (typeof MEMORY_CANDIDATE_CATEGORIES)[number];

const VALID_MEMORY_CATEGORIES: ReadonlySet<string> = new Set<string>(MEMORY_CANDIDATE_CATEGORIES);

const TRIVIAL_ONE_OFF_RE =
	/^(?:ок|окей|ok|okay|да|нет|угу|ага|принято|готово|понял|поняла|понятно|спасибо|благодарю|хорошо|отлично|ясно|далее|продолжай)[.!?,…\s]*$/i;
const PHONE_LIKE_RE = /(?:\+?\d[\d\s()-]{8,}\d)/;
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const UUID_LIKE_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const SNILS_LIKE_RE = /\b\d{3}[-\s]?\d{3}[-\s]?\d{3}[-\s]?\d{2}\b/;

const MEMORY_WORTH_SAVING_QUESTIONS: GoogleDecisionQuestionsMap = {
	worth_saving: {
		type: "noul",
		instructions:
			"Determine whether this doctor utterance expresses a durable, reusable clinic/doctor preference or habit (for example preferred material type, diary wording style, workflow rule, or default protocol step) rather than a one-off command, lookup, greeting, or acknowledgement.",
		criteria: {
			true_description:
				"Explicitly states a persistent general preference, default habit, or clinic rule that should be remembered for future visits (e.g. 'всегда оформляй дневник кратко', 'предпочитаю латеральную компакцию', 'обычно пишу диагнозы тезисно').",
			false_description:
				"One-off patient task, booking, billing query, question, greeting, confirmation ('ок', 'готово'), or command referring to a specific visit/tooth.",
		},
	},
	has_patient_specific_data: {
		type: "noul",
		instructions:
			"Determine whether the text mentions a specific patient name, phone number, birth date, address, passport/ID, or a single patient's clinical case details.",
		criteria: {
			true_description:
				"Contains any specific patient identity, contact data, date of birth, or single-visit clinical event.",
			false_description:
				"Purely general preference/rule applying to future visits with zero patient identity or case specifics.",
		},
	},
	memory_category: {
		type: "choice",
		instructions:
			"If worth_saving is true, pick the best category for this doctor preference. Otherwise pick 'none'.",
		criteria: {
			materials: "Preferred dental filling/impression/prosthetic materials.",
			anesthesia: "Preferred general anesthesia approach or workflow.",
			protocols: "Preferred treatment sequence or diary structuring workflow.",
			diagnosis: "Preferred wording style for clinical diagnoses.",
			equipment: "Preferred equipment or workstation setup habit.",
			custom: "Other durable clinic/doctor workflow preference.",
			none: "Not a durable preference worth saving.",
		},
	},
};

function isPoolClosedError(err: unknown): boolean {
	const msg = err instanceof Error ? err.message : String(err);
	return /pool after calling end|cannot use a pool|connection terminated/i.test(msg);
}

export function containsPotentialPiiForMemory(
	text: string,
	knownPiiNames?: readonly (string | null | undefined)[] | undefined,
): boolean {
	if (PHONE_LIKE_RE.test(text) || EMAIL_RE.test(text) || UUID_LIKE_RE.test(text) || SNILS_LIKE_RE.test(text)) {
		return true;
	}
	if (!knownPiiNames || knownPiiNames.length === 0) return false;
	const lower = text.toLowerCase();
	for (const rawName of knownPiiNames) {
		if (typeof rawName !== "string") continue;
		const tokens = rawName
			.toLowerCase()
			.split(/[\s,.;:()]+/)
			.filter((t) => t.length >= 3);
		for (const token of tokens) {
			if (lower.includes(token)) return true;
			// Russian case-inflection stem check (e.g. "Соколова" -> stem "соколов" matches "Соколовой", "Иванов" -> "иванов" matches "Иванову").
			if (token.length >= 6) {
				const stem = token.replace(/(?:ова|ева|ина|ына|ская|цкая|ой|ей|ая|яя|ые|ие|ом|ем|ах|ях|ам|ям|ов|ев|ин|ын|а|я|у|ю|е|ы|и)$/i, "");
				if (stem.length >= 4 && lower.includes(stem)) return true;
			}
		}
	}
	return false;
}

export interface EvaluateMemoryWorthSavingInput {
	readonly userUtterance: string;
	readonly knownPiiNames?: readonly (string | null | undefined)[] | undefined;
	readonly maskPhiData?: boolean | undefined;
}

export interface EvaluateMemoryWorthSavingOptions extends GoogleDecisionCallOptions {
	readonly client?: GoogleDecisionsClient | undefined;
	readonly enableDecisionsPreGate?: boolean | undefined;
	readonly worthSavingThreshold?: number | undefined;
}

export interface MemoryWorthSavingResult {
	readonly ok: boolean;
	readonly mode: GoogleDecisionResultMode;
	readonly shouldSave: boolean;
	readonly worthSavingProbability: number;
	readonly patientPiiProbability: number;
	readonly category: MemoryCandidateCategory | null;
	readonly candidateFactText: string | null;
	readonly skippedReason?:
		| "disabled_flag"
		| "phi_mask_opt_in"
		| "too_short_or_trivial"
		| "potential_pii"
		| "below_threshold"
		| "patient_specific_flagged"
		| "rf_only"
		| "disabled_policy"
		| "upstream_error"
		| undefined;
	readonly modelUsed?: string | undefined;
	readonly error?: string | undefined;
}

/**
 * Pure slot #5 classifier: checks if a completed turn's user utterance contains
 * a durable, non-PII doctor preference worth keeping in `copilotMemoryFacts`.
 */
export async function evaluateMemoryWorthSavingWithDecisions(
	input: EvaluateMemoryWorthSavingInput,
	options?: EvaluateMemoryWorthSavingOptions,
): Promise<MemoryWorthSavingResult> {
	if (!isDecisionsPreGateEnabled(options?.enableDecisionsPreGate)) {
		return {
			ok: false,
			mode: "disabled_bypass",
			shouldSave: false,
			worthSavingProbability: 0,
			patientPiiProbability: 0,
			category: null,
			candidateFactText: null,
			skippedReason: "disabled_flag",
		};
	}

	if (input.maskPhiData === true) {
		return {
			ok: true,
			mode: "ok",
			shouldSave: false,
			worthSavingProbability: 0,
			patientPiiProbability: 0,
			category: null,
			candidateFactText: null,
			skippedReason: "phi_mask_opt_in",
		};
	}

	const normalized =
		typeof input.userUtterance === "string"
			? input.userUtterance.replace(/\s+/g, " ").trim()
			: "";
	if (normalized.length < MEMORY_MIN_UTTERANCE_CHARS || TRIVIAL_ONE_OFF_RE.test(normalized)) {
		return {
			ok: true,
			mode: "ok",
			shouldSave: false,
			worthSavingProbability: 0,
			patientPiiProbability: 0,
			category: null,
			candidateFactText: null,
			skippedReason: "too_short_or_trivial",
		};
	}

	if (containsPotentialPiiForMemory(normalized, input.knownPiiNames)) {
		return {
			ok: true,
			mode: "ok",
			shouldSave: false,
			worthSavingProbability: 0,
			patientPiiProbability: 1,
			category: null,
			candidateFactText: null,
			skippedReason: "potential_pii",
		};
	}

	const client = options?.client ?? googleDecisionsClient;
	const res = await client.decide(normalized.slice(0, 600), MEMORY_WORTH_SAVING_QUESTIONS, {
		timeoutMs: options?.timeoutMs ?? MEMORY_DEFAULT_TIMEOUT_MS,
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
			shouldSave: false,
			worthSavingProbability: 0,
			patientPiiProbability: 0,
			category: null,
			candidateFactText: null,
			skippedReason:
				res.mode === "rf_only_bypass"
					? "rf_only"
					: res.mode === "disabled_bypass"
						? "disabled_policy"
						: "upstream_error",
			...(res.error ? { error: maskKeysInText(res.error).slice(0, 200) } : {}),
		};
	}

	const worthAns = res.answers.worth_saving;
	const piiAns = res.answers.has_patient_specific_data;
	const catAns = res.answers.memory_category;
	const worthSavingProbability =
		worthAns?.type === "noul" ? parseFiniteUnitScore(worthAns.probability) : 0;
	const patientPiiProbability =
		piiAns?.type === "noul" ? parseFiniteUnitScore(piiAns.probability) : 1;

	const rawThreshold = options?.worthSavingThreshold;
	const threshold =
		typeof rawThreshold === "number" && Number.isFinite(rawThreshold)
			? parseFiniteUnitScore(rawThreshold)
			: MEMORY_WORTH_SAVING_THRESHOLD;

	if (patientPiiProbability >= MEMORY_PATIENT_PII_MAX_PROBABILITY) {
		return {
			ok: true,
			mode: "ok",
			shouldSave: false,
			worthSavingProbability,
			patientPiiProbability,
			category: null,
			candidateFactText: null,
			skippedReason: "patient_specific_flagged",
			...(res.modelUsed ? { modelUsed: res.modelUsed } : {}),
		};
	}

	if (worthSavingProbability < threshold) {
		return {
			ok: true,
			mode: "ok",
			shouldSave: false,
			worthSavingProbability,
			patientPiiProbability,
			category: null,
			candidateFactText: null,
			skippedReason: "below_threshold",
			...(res.modelUsed ? { modelUsed: res.modelUsed } : {}),
		};
	}

	const category: MemoryCandidateCategory =
		catAns?.type === "choice" && catAns.choice && VALID_MEMORY_CATEGORIES.has(catAns.choice)
			? (catAns.choice as MemoryCandidateCategory)
			: "custom";

	const candidateFactText = normalized.slice(0, MEMORY_MAX_FACT_CHARS);
	return {
		ok: true,
		mode: "ok",
		shouldSave: true,
		worthSavingProbability,
		patientPiiProbability,
		category,
		candidateFactText,
		...(res.modelUsed ? { modelUsed: res.modelUsed } : {}),
	};
}

export interface MemoryPersistenceAdapter {
	readonly loadMemoryFacts: (organizationId: string, userId: string) => Promise<unknown[]>;
	readonly saveMemoryFacts: (organizationId: string, userId: string, nextFacts: unknown[]) => Promise<void>;
}

export interface PersistPostTurnMemoryParams {
	readonly organizationId: string;
	readonly userId: string;
	readonly userUtterance: string;
	readonly knownPiiNames?: readonly (string | null | undefined)[] | undefined;
	readonly maskPhiData?: boolean | undefined;
	readonly privacyMode?: AiPrivacyMode | undefined;
	readonly enableDecisionsPreGate?: boolean | undefined;
	readonly decisionsClient?: GoogleDecisionsClient | undefined;
	readonly resolvePrivacyMode?: ((organizationId: string) => Promise<AiPrivacyMode>) | undefined;
	readonly persistence?: MemoryPersistenceAdapter | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface PersistPostTurnMemoryOutcome {
	readonly saved: boolean;
	readonly duplicate?: boolean | undefined;
	readonly capacityReached?: boolean | undefined;
	readonly result: MemoryWorthSavingResult;
}

function extractExistingFactLowerSet(rawFacts: readonly unknown[]): Set<string> {
	const set = new Set<string>();
	for (const item of rawFacts) {
		if (typeof item === "string") {
			set.add(item.replace(/\s+/g, " ").trim().toLowerCase());
		} else if (isPlainRecord(item) && typeof item.fact === "string") {
			set.add(item.fact.replace(/\s+/g, " ").trim().toLowerCase());
		}
	}
	return set;
}

/**
 * Evaluates and safely persists a non-PII durable doctor preference strictly outside any open PG TX.
 */
export async function evaluateAndPersistPostTurnMemory(
	params: PersistPostTurnMemoryParams,
): Promise<PersistPostTurnMemoryOutcome> {
	if (
		!params.organizationId ||
		!params.userId ||
		!isValidPrivacyOrgUuid(params.organizationId) ||
		!isValidPrivacyOrgUuid(params.userId)
	) {
		return {
			saved: false,
			result: {
				ok: false,
				mode: "invalid_input",
				shouldSave: false,
				worthSavingProbability: 0,
				patientPiiProbability: 0,
				category: null,
				candidateFactText: null,
			},
		};
	}

	const explicitOrEnvMode =
		params.privacyMode ?? normalizeAiPrivacyMode(process.env.DENTE_AI_PRIVACY_MODE);
	let effectivePrivacyMode: AiPrivacyMode = explicitOrEnvMode ?? "anonymized_cloud";
	if (!explicitOrEnvMode) {
		try {
			effectivePrivacyMode = params.resolvePrivacyMode
				? await params.resolvePrivacyMode(params.organizationId)
				: (await resolveClinicAiPrivacyPolicy(params.organizationId)).privacyMode;
		} catch (policyErr: unknown) {
			if (!isPoolClosedError(policyErr)) {
				logger.warn(
					{ err: safeLogError(policyErr), organizationId: params.organizationId },
					"[memoryCandidateFilter] Failed to resolve clinic AI privacy policy; skipping post-turn memory check",
				);
			}
			return {
				saved: false,
				result: {
					ok: false,
					mode: "error",
					shouldSave: false,
					worthSavingProbability: 0,
					patientPiiProbability: 0,
					category: null,
					candidateFactText: null,
					skippedReason: "upstream_error",
				},
			};
		}
	}

	const evalResult = await evaluateMemoryWorthSavingWithDecisions(
		{
			userUtterance: params.userUtterance,
			knownPiiNames: params.knownPiiNames,
			maskPhiData: params.maskPhiData,
		},
		{
			client: params.decisionsClient,
			enableDecisionsPreGate: params.enableDecisionsPreGate,
			privacyMode: effectivePrivacyMode,
			...(params.signal ? { signal: params.signal } : {}),
		},
	);

	if (!evalResult.shouldSave || !evalResult.candidateFactText || !evalResult.category) {
		return { saved: false, result: evalResult };
	}

	const factKey = evalResult.candidateFactText.toLowerCase();
	const entry = {
		id: `auto-${randomUUID()}`,
		category: evalResult.category,
		fact: evalResult.candidateFactText,
		createdAt: new Date().toISOString(),
	};

	if (params.persistence) {
		const existing = await params.persistence.loadMemoryFacts(params.organizationId, params.userId);
		if (extractExistingFactLowerSet(existing).has(factKey)) {
			return { saved: false, duplicate: true, result: evalResult };
		}
		if (existing.length >= MEMORY_MAX_FACTS_TOTAL) {
			return { saved: false, capacityReached: true, result: evalResult };
		}
		await params.persistence.saveMemoryFacts(params.organizationId, params.userId, [...existing, entry]);
		return { saved: true, result: evalResult };
	}

	const outcome: "saved" | "duplicate" | "capacity" = await runDetachedInTenantCtx(
		params.organizationId,
		async (tx: TenantDb): Promise<"saved" | "duplicate" | "capacity"> => {
			const current = await getDoctorPreferencesFromDb(params.organizationId, params.userId, tx);
			const existingPrefs = toPlainRecord(current?.preferences);
			const rawFacts = Array.isArray(existingPrefs.copilotMemoryFacts)
				? existingPrefs.copilotMemoryFacts
				: [];
			if (extractExistingFactLowerSet(rawFacts).has(factKey)) {
				return "duplicate";
			}
			if (rawFacts.length >= MEMORY_MAX_FACTS_TOTAL) {
				return "capacity";
			}
			await saveDoctorPreferencesInDb(
				params.organizationId,
				params.userId,
				{ ...existingPrefs, copilotMemoryFacts: [...rawFacts, entry] },
				current?.specialty || "therapist",
				tx,
			);
			return "saved";
		},
	);

	return {
		saved: outcome === "saved",
		...(outcome === "duplicate" ? { duplicate: true } : {}),
		...(outcome === "capacity" ? { capacityReached: true } : {}),
		result: evalResult,
	};
}

export const MAX_IN_FLIGHT_POST_TURN_MEMORY = 4;

const activeMemoryEvalControllers = new BoundedTtlMap<string, AbortController>({
	maxEntries: MAX_IN_FLIGHT_POST_TURN_MEMORY,
	ttlMs: 30_000,
	onEvict: (_id, controller, reason) => {
		if ((reason === "ttl" || reason === "capacity") && !controller.signal.aborted) {
			controller.abort();
		}
	},
});

export function getInFlightPostTurnMemoryCount(): number {
	return activeMemoryEvalControllers.size;
}

export function shutdownPostTurnMemoryEvaluations(): number {
	let aborted = 0;
	for (const [, controller] of activeMemoryEvalControllers.entries()) {
		if (!controller.signal.aborted) {
			controller.abort();
			aborted += 1;
		}
	}
	activeMemoryEvalControllers.clear();
	return aborted;
}

/**
 * Fire-and-forget post-turn scheduler (`0ms` added to TTFT or streaming completion).
 * Bounded by `MAX_IN_FLIGHT_POST_TURN_MEMORY` and abortable via `shutdownPostTurnMemoryEvaluations()`.
 */
export function schedulePostTurnMemoryEvaluation(
	params: PersistPostTurnMemoryParams,
): boolean {
	if (
		!isDecisionsPreGateEnabled(params.enableDecisionsPreGate) ||
		params.maskPhiData === true ||
		!params.userUtterance ||
		params.userUtterance.trim().length < MEMORY_MIN_UTTERANCE_CHARS
	) {
		return false;
	}
	if (activeMemoryEvalControllers.size >= MAX_IN_FLIGHT_POST_TURN_MEMORY) {
		logger.warn(
			{
				organizationId: params.organizationId,
				inFlight: activeMemoryEvalControllers.size,
				limit: MAX_IN_FLIGHT_POST_TURN_MEMORY,
			},
			"[memoryCandidateFilter] Skipping post-turn memory eval: bounded concurrency cap reached",
		);
		return false;
	}
	const taskId = randomUUID();
	const controller = new AbortController();
	activeMemoryEvalControllers.set(taskId, controller);
	const effectiveSignal =
		params.signal && typeof AbortSignal.any === "function"
			? AbortSignal.any([params.signal, controller.signal])
			: controller.signal;
	const onExternalAbort = (): void => controller.abort();
	if (params.signal && typeof AbortSignal.any !== "function") {
		params.signal.addEventListener("abort", onExternalAbort, { once: true });
	}
	void evaluateAndPersistPostTurnMemory({
		...params,
		signal: effectiveSignal,
	})
		.catch((err: unknown) => {
			if (controller.signal.aborted || isPoolClosedError(err)) return;
			logger.warn(
				{ err: safeLogError(err), organizationId: params.organizationId },
				"[memoryCandidateFilter] Async post-turn memory evaluation failed (non-blocking)",
			);
		})
		.finally(() => {
			if (params.signal && typeof AbortSignal.any !== "function") {
				params.signal.removeEventListener("abort", onExternalAbort);
			}
			activeMemoryEvalControllers.delete(taskId);
		});
	return true;
}
