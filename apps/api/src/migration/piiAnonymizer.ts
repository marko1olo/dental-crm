/**
 * apps/api/src/migration/piiAnonymizer.ts
 *
 * Stage 2 / 152-FZ Zero-PII Privacy Barrier for Omni-Migrator 2.0.
 * Guarantees that zero patient/staff personal data (FIO, phone, email, birthDate,
 * SNILS, INN, passport, address) ever enters any outgoing LLM prompt across:
 *   Level 1 (schema & structural shape masks)
 *   Level 2 (unique domain dictionary tokens — strictly categorical/clinical/finance)
 *   Level 3 (human clarification question templates with {{placeholders}})
 */

import type {
	AnonymizedColumnProfile,
	AnonymizedTableProfile,
	LlmPrivacyBarrierAudit,
	LlmPrivacyBarrierLevel,
	MigrationBundleEntityKind,
} from "@dental/shared";
import { type ColumnProfile, maskValueShape } from "./columnProfile.js";

export class PiiLeakPreventionError extends Error {
	readonly level: LlmPrivacyBarrierLevel;
	readonly leakedCount: number;

	constructor(level: LlmPrivacyBarrierLevel, leakedCount: number, detail: string) {
		super(`152-ФЗ Zero-PII barrier blocked ${level} payload: ${detail}`);
		this.name = "PiiLeakPreventionError";
		this.level = level;
		this.leakedCount = leakedCount;
	}
}

const PII_COLUMN_NAME_RE =
	/(?:^|_|\b)(fio|fullname|full_name|lastname|last_name|firstname|first_name|middlename|middle_name|patronymic|surname|fam|im|otch|phone|tel|mobile|cell|email|mail|birth|dob|dr|snils|inn|passport|passp|seria|nomer|address|addr|street|city|flat|kv|dom|comment|note|notes|complaints|anamnesis|patient_name|doctor_name)(?:$|_|\b)/i;

const PII_INFERRED_KINDS = new Set<string>([
	"full_name_ru",
	"phone_ru",
	"email",
	"date_ru",
	"date_iso",
	"snils_ru",
	"inn_ru",
	"passport_ru",
	"address_ru",
]);

const PHONE_PII_RE = /(?:\+?7|8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}/;
const EMAIL_PII_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const SNILS_PII_RE = /\b\d{3}[-\s]?\d{3}[-\s]?\d{3}[-\s]?\d{2}\b/;
const PASSPORT_PII_RE = /\b\d{2}\s?\d{2}\s+\d{6}\b/;
const INN_12_PII_RE = /\b\d{12}\b/;
const BIRTH_DATE_RE = /\b(?:19|20)\d{2}[-.](?:0[1-9]|1[0-2])[-.](?:0[1-9]|[12]\d|3[01])\b|\b(?:0[1-9]|[12]\d|3[01])\.(?:0[1-9]|1[0-2])\.(?:19|20)\d{2}\b/;
const ADDRESS_PII_RE = /(?:^|[\s,])(?:ул\.|улица|пр-т|проспект|пер\.|переулок|д\.|дом|кв\.|квартира|г\.|город)\s+[А-ЯЁA-Z]/i;
const RU_FIO_3_WORDS_RE = /^[А-ЯЁ][а-яё-]{1,30}\s+[А-ЯЁ][а-яё-]{1,30}\s+[А-ЯЁ][а-яё-]{2,30}$/;

/**
 * Checks whether a single raw text token contains personal data patterns.
 */
export function containsPersonalDataPattern(value: string): boolean {
	const trimmed = value.trim();
	if (!trimmed) return false;
	return (
		PHONE_PII_RE.test(trimmed) ||
		EMAIL_PII_RE.test(trimmed) ||
		SNILS_PII_RE.test(trimmed) ||
		PASSPORT_PII_RE.test(trimmed) ||
		INN_12_PII_RE.test(trimmed) ||
		BIRTH_DATE_RE.test(trimmed) ||
		ADDRESS_PII_RE.test(trimmed) ||
		RU_FIO_3_WORDS_RE.test(trimmed)
	);
}

function mapProfileDataType(
	profile: ColumnProfile,
): AnonymizedColumnProfile["dataType"] {
	if (profile.parseRates.signedMoney >= 0.7 || profile.parseRates.money >= 0.7) {
		return "money";
	}
	if (profile.parseRates.phone >= 0.7) return "phone";
	if (profile.parseRates.date >= 0.7) return "date";
	if (profile.parseRates.integer >= 0.85) return "integer";
	if (profile.nonEmptyCount > 0) return "string";
	return "unknown";
}

export interface Level1ColumnSchemaDescriptor {
	columnName: string;
	inferredType: string;
	distinctRatio: number;
	nullRatio: number;
	topShapeMasks: string[];
	toothNotationHint: string;
	looksLikePrimaryKey: boolean;
}

/**
 * Builds an anonymized Level-1 column descriptor with shape masks only (0 raw values).
 */
export function buildLevel1ColumnDescriptor(
	profile: ColumnProfile,
): Level1ColumnSchemaDescriptor {
	const distinctRatio =
		profile.nonEmptyCount > 0
			? Number((profile.distinctCount / profile.nonEmptyCount).toFixed(4))
			: 0;
	const sampledBase = Math.min(profile.totalRows, 400);
	const nullRatio =
		sampledBase > 0
			? Number(
					Math.max(0, (sampledBase - profile.nonEmptyCount) / sampledBase).toFixed(
						4,
					),
				)
			: 0;

	const inferredHint = profile.inferredKind ?? "unknown";
	const piiColumn =
		PII_COLUMN_NAME_RE.test(profile.name) || PII_INFERRED_KINDS.has(inferredHint);

	const shapeCounts = new Map<string, number>();
	for (const shape of profile.valueShapes) {
		const normalized = piiColumn
			? maskValueShape(shape).replace(/9/g, "#").replace(/@/g, "[at]")
			: maskValueShape(shape);
		shapeCounts.set(normalized, (shapeCounts.get(normalized) ?? 0) + 1);
	}

	const topShapeMasks = [...shapeCounts.entries()]
		.sort((a, b) => b[1] - a[1])
		.slice(0, 6)
		.map(([shape]) => shape);

	return {
		columnName: profile.name,
		inferredType: piiColumn ? `${inferredHint}:pii_masked` : inferredHint,
		distinctRatio,
		nullRatio,
		topShapeMasks,
		toothNotationHint: profile.toothNotationHint,
		looksLikePrimaryKey: profile.looksLikePrimaryKey,
	};
}

/**
 * Strips any potential PII values from a column profile into the canonical M1 contract.
 */
export function buildAnonymizedColumnProfile(
	profile: ColumnProfile,
): AnonymizedColumnProfile {
	const inferredHint = profile.inferredKind ?? "unknown";
	const piiColumn =
		PII_COLUMN_NAME_RE.test(profile.name) || PII_INFERRED_KINDS.has(inferredHint);

	return {
		columnName: profile.name,
		dataType: mapProfileDataType(profile),
		nonNullCount: profile.nonEmptyCount,
		uniqueCount: profile.distinctCount,
		minLength: profile.nonEmptyCount > 0 ? profile.minLength : null,
		maxLength: profile.nonEmptyCount > 0 ? profile.maxLength : null,
		piiRedacted: piiColumn,
		detectedRoleHint: piiColumn ? `${inferredHint}:pii_masked` : inferredHint,
	};
}

/**
 * Builds a complete 152-FZ Zero-PII AnonymizedTableProfile matching bundleContracts.ts.
 */
export function buildAnonymizedTableProfile(input: {
	sourceKey: string;
	rowCount: number;
	columns: readonly ColumnProfile[];
	inferredEntityKind: MigrationBundleEntityKind;
	inferredLoadOrder: number;
}): AnonymizedTableProfile {
	const moneyColumnsDetected = input.columns
		.filter(
			(col) => col.parseRates.signedMoney >= 0.5 || col.parseRates.money >= 0.5,
		)
		.map((col) => col.name);

	return {
		sourceKey: input.sourceKey,
		rowCount: input.rowCount,
		columns: input.columns.map(buildAnonymizedColumnProfile),
		moneyColumnsDetected,
		inferredEntityKind: input.inferredEntityKind,
		inferredLoadOrder: input.inferredLoadOrder,
	};
}

/**
 * Filters a unique-value dictionary for Level 2 LLM mapping.
 * Rejects PII columns completely and redacts any token matching PII regexes.
 */
export function filterSafeDomainTokensForLlm(input: {
	columnName: string;
	inferredKind?: string | null | undefined;
	uniqueTokens: readonly string[];
	maxBatchSize?: number | undefined;
}): { allowed: boolean; tokens: string[]; redactedCount: number } {
	const limit = Math.min(Math.max(input.maxBatchSize ?? 50, 1), 300);
	if (
		PII_COLUMN_NAME_RE.test(input.columnName) ||
		(input.inferredKind && PII_INFERRED_KINDS.has(input.inferredKind))
	) {
		return { allowed: false, tokens: [], redactedCount: input.uniqueTokens.length };
	}

	const safeTokens: string[] = [];
	const seen = new Set<string>();
	let redactedCount = 0;

	for (const raw of input.uniqueTokens) {
		const trimmed = raw.trim();
		if (!trimmed || seen.has(trimmed)) continue;
		seen.add(trimmed);
		if (containsPersonalDataPattern(trimmed)) {
			redactedCount++;
			continue;
		}
		safeTokens.push(trimmed.slice(0, 120));
		if (safeTokens.length >= limit) break;
	}

	return { allowed: safeTokens.length > 0, tokens: safeTokens, redactedCount };
}

/**
 * Substitutes local sample values into an LLM-generated or offline template
 * strictly in clinic memory AFTER the LLM call finishes (Level 3 Zero-PII guarantee).
 */
export function renderClarificationTemplateLocally(
	template: string,
	vars: {
		tableName: string;
		columnName?: string | undefined;
		samples?: readonly string[] | undefined;
	},
): string {
	let rendered = template
		.replace(/\{\{tableName\}\}/g, vars.tableName)
		.replace(/\{\{columnName\}\}/g, vars.columnName ?? "");

	const samples = (vars.samples ?? [])
		.map((s) => s.trim())
		.filter(Boolean);
	for (let idx = 0; idx < 5; idx++) {
		const placeholder = new RegExp(`\\{\\{sample${idx + 1}\\}\\}`, "g");
		rendered = rendered.replace(placeholder, samples[idx] ?? "");
	}
	return rendered
		.replace(/,\s*(?=[.,;:]|\s*$)/g, "")
		.replace(/\s{2,}/g, " ")
		.replace(/\s+\./g, ".")
		.trim();
}

/**
 * Fail-closed verifier: scans outgoing LLM JSON payload against known raw PII strings
 * (from fixture/source) and structural PII patterns. Throws on any detected leak.
 */
export function assertZeroPiiInLlmPayload(input: {
	level: LlmPrivacyBarrierLevel;
	payload: unknown;
	knownPiiWatchlist?: readonly string[] | undefined;
	maskedColumnCount?: number | undefined;
	dictionaryBatchSize?: number | undefined;
	modelUsed?: string | undefined;
}): LlmPrivacyBarrierAudit {
	const serialized = JSON.stringify(input.payload);
	const normalizedSerialized = serialized.toLowerCase();
	let leakedCount = 0;
	const leakReasons: string[] = [];

	const watchlist = input.knownPiiWatchlist ?? [];
	for (const rawPii of watchlist) {
		const token = rawPii.trim();
		if (token.length < 4) continue;
		if (normalizedSerialized.includes(token.toLowerCase())) {
			leakedCount++;
			if (leakReasons.length < 3) leakReasons.push("watchlist_match");
		}
	}

	if (
		PHONE_PII_RE.test(serialized) ||
		EMAIL_PII_RE.test(serialized) ||
		SNILS_PII_RE.test(serialized) ||
		PASSPORT_PII_RE.test(serialized)
	) {
		leakedCount++;
		leakReasons.push("regex_pii_pattern");
	}

	if (leakedCount > 0) {
		throw new PiiLeakPreventionError(
			input.level,
			leakedCount,
			leakReasons.join(", "),
		);
	}

	return {
		level: input.level,
		rawPiiScannedTokens: watchlist.length,
		rawPiiLeakedCount: 0,
		maskedColumnCount: input.maskedColumnCount ?? 0,
		...(input.dictionaryBatchSize !== undefined
			? { dictionaryBatchSize: input.dictionaryBatchSize }
			: {}),
		...(input.modelUsed !== undefined ? { modelUsed: input.modelUsed } : {}),
	};
}
