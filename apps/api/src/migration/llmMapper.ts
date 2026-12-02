/**
 * apps/api/src/migration/llmMapper.ts
 *
 * Stage 3: 3-Level Built-in LLM Mapper (D-19) with 6 Anti-Hallucination Barriers
 * and strict 152-FZ Zero-PII enforcement:
 *   - Level 1: Unknown bundle schema & columns (anonymized shape masks only, 0 raw PII)
 *   - Level 2: Unique domain dictionaries <= 50 tokens/batch, <= 300 total (non-PII columns only)
 *   - Level 3: Handled by humanClarificationEngine.ts (placeholder-only templates)
 */

import { z } from "zod";
import {
	type LlmPrivacyBarrierAudit,
	type MigrationColumnMapping,
	type MigrationEntityKind,
	type MigrationTargetField,
	migrationTargetFieldSchema,
} from "@dental/shared";
import type { ColumnProfile } from "./columnProfile.js";
import {
	type MigrationLlmGatewayAdapter,
	isLlmAvailable,
	requestLlmJson,
} from "./llmClient.js";
import { FIELD_VALUE_KIND, type FieldValueKind } from "./mapping.js";
import {
	buildLevel1ColumnDescriptor,
	filterSafeDomainTokensForLlm,
} from "./piiAnonymizer.js";

/** Barrier 6: LLM alone never exceeds 0.80 so ConfidenceRoutingPolicy routes < 0.92 to human review unless corroborated. */
const LLM_CONFIDENCE_CEILING = 0.8;
/** Barrier 3: Typed fields require >= 75% parse rate on actual column samples. */
const LLM_VALIDATION_MIN_RATE = 0.75;
const MAX_COLUMNS_IN_PROMPT = 60;
const MAX_DICT_BATCH_SIZE = 50;
const MAX_DICT_TOTAL_TOKENS = 300;

export interface LlmMappingOutcome {
	used: boolean;
	calls: number;
	rejected: number;
	accepted: MigrationColumnMapping[];
	suggestions: MigrationColumnMapping[];
	warnings: string[];
	errors: string[];
	privacyAudits: LlmPrivacyBarrierAudit[];
}

export interface DictionaryMappingSuggestion {
	sourceToken: string;
	canonicalCode: string;
	confidence: number;
	rationale: string;
}

export interface DictionaryMappingOutcome {
	used: boolean;
	calls: number;
	rejected: number;
	mappings: DictionaryMappingSuggestion[];
	errors: string[];
	privacyAudits: LlmPrivacyBarrierAudit[];
}

const llmColumnMappingResponseSchema = z
	.object({
		mappings: z.array(
			z
				.object({
					sourceColumn: z.string().min(1),
					targetField: migrationTargetFieldSchema,
					confidence: z.number().min(0).max(1),
					reason: z.string().max(300).optional(),
				})
				.strict(),
		),
	})
	.strict();

const llmDictionaryResponseSchema = z
	.object({
		entries: z.array(
			z
				.object({
					sourceToken: z.string().min(1),
					canonicalCode: z.string().min(1).max(120),
					confidence: z.number().min(0).max(1),
					rationale: z.string().max(240).optional(),
				})
				.strict(),
		),
	})
	.strict();

function passesDataValidationBarrier(
	targetField: MigrationTargetField,
	profile: ColumnProfile,
): { ok: boolean; reason?: string | undefined } {
	const expectedKind: FieldValueKind = FIELD_VALUE_KIND[targetField];
	switch (expectedKind) {
		case "date":
			return profile.parseRates.date >= LLM_VALIDATION_MIN_RATE
				? { ok: true }
				: {
						ok: false,
						reason: `Доля дат ${Math.round(profile.parseRates.date * 100)}% < 75%`,
					};
		case "phone":
			return profile.parseRates.phone >= LLM_VALIDATION_MIN_RATE
				? { ok: true }
				: {
						ok: false,
						reason: `Доля телефонов ${Math.round(profile.parseRates.phone * 100)}% < 75%`,
					};
		case "email":
			return profile.parseRates.email >= LLM_VALIDATION_MIN_RATE
				? { ok: true }
				: {
						ok: false,
						reason: `Доля email ${Math.round(profile.parseRates.email * 100)}% < 75%`,
					};
		case "money":
		case "signedMoney": {
			const moneyRate = Math.max(
				profile.parseRates.money,
				profile.parseRates.signedMoney,
			);
			return moneyRate >= LLM_VALIDATION_MIN_RATE
				? { ok: true }
				: {
						ok: false,
						reason: `Доля денежных значений ${Math.round(moneyRate * 100)}% < 75%`,
					};
		}
		case "toothCode":
			return profile.parseRates.toothCode >= LLM_VALIDATION_MIN_RATE ||
				profile.parseRates.formulaRuCompact >= 0.5
				? { ok: true }
				: { ok: false, reason: "Значения колонки не похожи на номера/формулу зубов" };
		case "gender":
			return profile.parseRates.gender >= LLM_VALIDATION_MIN_RATE
				? { ok: true }
				: { ok: false, reason: "Доля значений пола < 75%" };
		case "personName":
			return profile.parseRates.personName >= 0.4
				? { ok: true }
				: { ok: false, reason: "Значения колонки не похожи на ФИО" };
		case "integer":
			return profile.parseRates.integer >= LLM_VALIDATION_MIN_RATE
				? { ok: true }
				: { ok: false, reason: "Значения не являются целыми числами" };
		case "snilsRu":
			return profile.parseRates.snilsRu >= 0.5
				? { ok: true }
				: { ok: false, reason: "Не пройдена контрольная сумма СНИЛС" };
		case "innRu":
			return profile.parseRates.innRu >= 0.5
				? { ok: true }
				: { ok: false, reason: "Не пройдена контрольная сумма ИНН" };
		case "passportRu":
			return profile.parseRates.passportRu >= 0.5
				? { ok: true }
				: { ok: false, reason: "Значения не соответствуют формату паспорта РФ" };
		case "text":
		case "any":
		default:
			if (targetField === "patient.snils" && profile.parseRates.snilsRu < 0.5) {
				return { ok: false, reason: "Не пройдена контрольная сумма СНИЛС" };
			}
			if (targetField === "patient.inn" && profile.parseRates.innRu < 0.5) {
				return { ok: false, reason: "Не пройдена контрольная сумма ИНН" };
			}
			if (targetField === "patient.passport" && profile.parseRates.passportRu < 0.5) {
				return { ok: false, reason: "Значения не соответствуют формату паспорта РФ" };
			}
			return { ok: true };
	}
}

function getAllowedTargetsForEntity(
	entityKind: MigrationEntityKind,
): MigrationTargetField[] {
	const prefixMap: Record<MigrationEntityKind, string[]> = {
		patient: ["patient."],
		doctor: ["doctor."],
		service: ["service."],
		appointment: ["appointment."],
		visit: ["visit."],
		payment: ["payment."],
		tooth_state: ["toothState."],
		treatment_plan: ["treatmentPlan.", "visit.", "toothState."],
		document: ["document.", "patient."],
		unknown: [
			"patient.",
			"doctor.",
			"service.",
			"appointment.",
			"visit.",
			"payment.",
			"toothState.",
		],
	};
	const prefixes = prefixMap[entityKind] ?? [];
	const allFields = migrationTargetFieldSchema.options;
	return allFields.filter(
		(f) => f === "ignore" || prefixes.some((p) => f.startsWith(p)),
	);
}

/**
 * Level 1 LLM Schema & Column Mapper.
 * Sends ONLY anonymized statistical portraits and shape masks (0 raw PII values).
 * Backward compatible with M1 callers (`phases.ts`, `checksumValidator.ts`).
 */
export async function mapColumnsWithLlm(input: {
	entityKind: MigrationEntityKind;
	profiles: ColumnProfile[];
	alreadyMappedColumns?: Set<string> | undefined;
	alreadyMappedTargets?: Set<MigrationTargetField> | undefined;
	takenFields?: Set<MigrationTargetField> | undefined;
	allowLlm?: boolean | undefined;
	knownPiiWatchlist?: readonly string[] | undefined;
	gateway?: MigrationLlmGatewayAdapter | undefined;
	apiKey?: string | undefined;
}): Promise<LlmMappingOutcome> {
	const allowLlm = input.allowLlm !== false;
	if (!allowLlm || !isLlmAvailable({ gateway: input.gateway, apiKey: input.apiKey })) {
		return {
			used: false,
			calls: 0,
			rejected: 0,
			accepted: [],
			suggestions: [],
			warnings: [],
			errors: [],
			privacyAudits: [],
		};
	}

	const mappedCols = input.alreadyMappedColumns ?? new Set<string>();
	const takenTargets =
		input.alreadyMappedTargets ?? input.takenFields ?? new Set<MigrationTargetField>();

	const unmappedProfiles = input.profiles
		.filter((p) => !mappedCols.has(p.name))
		.slice(0, MAX_COLUMNS_IN_PROMPT);

	if (unmappedProfiles.length === 0) {
		return {
			used: false,
			calls: 0,
			rejected: 0,
			accepted: [],
			suggestions: [],
			warnings: [],
			errors: [],
			privacyAudits: [],
		};
	}

	const descriptors = unmappedProfiles.map(buildLevel1ColumnDescriptor);
	const allowedTargets = getAllowedTargetsForEntity(input.entityKind).filter(
		(target) => target === "ignore" || !takenTargets.has(target),
	);

	const systemPrompt = [
		"Ты — архитектор схем баз данных стоматологической CRM.",
		"Сопоставь неизвестные колонки с каноническими полями DENTE строго по именам колонок, типам и маскам формата.",
		"Не выдумывай колонки и используй только допустимые targetField.",
	].join(" ");

	const userPrompt = JSON.stringify({
		entityKind: input.entityKind,
		allowedTargets,
		columns: descriptors,
	});

	const maskedCount = descriptors.filter((d) =>
		d.inferredType.endsWith(":pii_masked"),
	).length;

	const response = await requestLlmJson({
		systemPrompt,
		userPrompt,
		schema: llmColumnMappingResponseSchema,
		tier: "smart",
		level: "level1_schema",
		knownPiiWatchlist: input.knownPiiWatchlist,
		maskedColumnCount: maskedCount,
		gateway: input.gateway,
		apiKey: input.apiKey,
	});

	const privacyAudits: LlmPrivacyBarrierAudit[] = response.privacyAudit
		? [response.privacyAudit]
		: [];

	if (!response.ok || !response.value) {
		const warnList = response.error ? [response.error] : [];
		return {
			used: true,
			calls: 1,
			rejected: 0,
			accepted: [],
			suggestions: [],
			warnings: warnList,
			errors: warnList,
			privacyAudits,
		};
	}

	const profileByCol = new Map(unmappedProfiles.map((p) => [p.name, p]));
	const allowedSet = new Set<string>(allowedTargets);
	const assignedTargets = new Set<MigrationTargetField>();
	const accepted: MigrationColumnMapping[] = [];
	const warnings: string[] = [];
	let rejected = 0;

	for (const item of response.value.mappings) {
		// Barrier 2: column must exist and not be already mapped
		const profile = profileByCol.get(item.sourceColumn);
		if (!profile) {
			rejected++;
			continue;
		}
		// Barrier 5: target must be allowed for entity & not duplicated
		if (
			!allowedSet.has(item.targetField) ||
			(item.targetField !== "ignore" && assignedTargets.has(item.targetField))
		) {
			rejected++;
			continue;
		}
		// Barrier 3 & 4: parse rate & money-type check
		const check = passesDataValidationBarrier(item.targetField, profile);
		if (!check.ok) {
			rejected++;
			if (check.reason) warnings.push(`${item.sourceColumn}: ${check.reason}`);
			continue;
		}

		if (item.targetField !== "ignore") {
			assignedTargets.add(item.targetField);
		}
		// Barrier 6: confidence ceiling 0.80
		const boundedConfidence = Number(
			Math.min(LLM_CONFIDENCE_CEILING, Math.max(0.1, item.confidence)).toFixed(3),
		);

		accepted.push({
			sourceColumn: item.sourceColumn,
			targetField: item.targetField,
			decidedBy: "llm",
			confidence: boundedConfidence,
			rationale:
				item.reason ?? "Определено моделью Level-1 по статистическому профилю.",
			sampleValues: profile.valueShapes.slice(0, 3),
		});
	}

	return {
		used: true,
		calls: 1,
		rejected,
		accepted,
		suggestions: accepted,
		warnings,
		errors: warnings,
		privacyAudits,
	};
}

/**
 * Level 2 LLM Unique Domain Dictionary Mapper.
 * Sends <= 50 safe non-PII categorical/clinical/finance tokens per batch (max 300 total).
 */
export async function mapDomainDictionariesWithLlm(input: {
	columnName: string;
	inferredKind?: string | null | undefined;
	uniqueTokens: readonly string[];
	targetDictionaryKind:
		| "tooth_state"
		| "payment_kind"
		| "appointment_status"
		| "service_category";
	allowedCanonicalCodes: readonly string[];
	allowLlm: boolean;
	knownPiiWatchlist?: readonly string[] | undefined;
	gateway?: MigrationLlmGatewayAdapter | undefined;
	apiKey?: string | undefined;
}): Promise<DictionaryMappingOutcome> {
	if (!input.allowLlm || !isLlmAvailable({ gateway: input.gateway, apiKey: input.apiKey })) {
		return {
			used: false,
			calls: 0,
			rejected: 0,
			mappings: [],
			errors: [],
			privacyAudits: [],
		};
	}

	const safeFilter = filterSafeDomainTokensForLlm({
		columnName: input.columnName,
		inferredKind: input.inferredKind,
		uniqueTokens: input.uniqueTokens,
		maxBatchSize: MAX_DICT_TOTAL_TOKENS,
	});

	if (!safeFilter.allowed || safeFilter.tokens.length === 0) {
		return {
			used: false,
			calls: 0,
			rejected: safeFilter.redactedCount,
			mappings: [],
			errors: ["Колонка содержит ПДн и заблокирована барьером 152-ФЗ."],
			privacyAudits: [],
		};
	}

	const mappings: DictionaryMappingSuggestion[] = [];
	const errors: string[] = [];
	const privacyAudits: LlmPrivacyBarrierAudit[] = [];
	let calls = 0;
	let rejected = safeFilter.redactedCount;

	for (let i = 0; i < safeFilter.tokens.length; i += MAX_DICT_BATCH_SIZE) {
		const batch = safeFilter.tokens.slice(i, i + MAX_DICT_BATCH_SIZE);
		const batchSet = new Set(batch);
		const allowedCodes = new Set(input.allowedCanonicalCodes);

		const response = await requestLlmJson({
			systemPrompt: [
				"Ты — клинический и финансовый нормализатор справочников стоматологической CRM.",
				"Сопоставь уникальные значения справочника строго с allowedCanonicalCodes.",
			].join(" "),
			userPrompt: JSON.stringify({
				dictionaryKind: input.targetDictionaryKind,
				columnName: input.columnName,
				allowedCanonicalCodes: input.allowedCanonicalCodes,
				tokens: batch,
			}),
			schema: llmDictionaryResponseSchema,
			tier: "smart",
			level: "level2_dictionary",
			knownPiiWatchlist: input.knownPiiWatchlist,
			dictionaryBatchSize: batch.length,
			gateway: input.gateway,
			apiKey: input.apiKey,
		});

		calls++;
		if (response.privacyAudit) privacyAudits.push(response.privacyAudit);
		if (!response.ok || !response.value) {
			if (response.error) errors.push(response.error);
			continue;
		}

		for (const entry of response.value.entries) {
			if (!batchSet.has(entry.sourceToken) || !allowedCodes.has(entry.canonicalCode)) {
				rejected++;
				continue;
			}
			mappings.push({
				sourceToken: entry.sourceToken,
				canonicalCode: entry.canonicalCode,
				confidence: Number(Math.min(LLM_CONFIDENCE_CEILING, entry.confidence).toFixed(3)),
				rationale: entry.rationale ?? "Level-2 dictionary mapping",
			});
		}
	}

	return {
		used: true,
		calls,
		rejected,
		mappings,
		errors,
		privacyAudits,
	};
}
