/**
 * packages/shared/src/pricelist/order804n/order804nCodeValidation.ts
 * Layer 2: Statutory 804n Code Normalization, Validation & Registry Indexing.
 *
 * Implements Mandates 8b, 8c, 8e, 8l, 8n, 8s, 8t, 8z.
 * Pure Layer 2 domain logic without DOM or network dependencies.
 */

import type { DentalSpecialty, ServiceCategory } from "../../schemas/aiAndEgiszSchemas.js";
import {
	PEDIATRIC_804N_CATALOG,
	THERAPEUTIC_AND_DIAGNOSTIC_BASE_CATALOG,
} from "./therapeuticAndDiagnosticCatalog.js";
import { SURGICAL_AND_ORTHO_804N_CATALOG } from "./surgicalAndOrthoCatalog.js";
import type {
	Order804nValidationResult,
	StatutoryNomenclatureEntry,
} from "./types.js";

/**
 * Complete statutory Minzdrav Order 804n registry assembled in canonical order.
 */
export const ORDER_804N_STATUTORY_REGISTRY: readonly StatutoryNomenclatureEntry[] = [
	...THERAPEUTIC_AND_DIAGNOSTIC_BASE_CATALOG,
	...SURGICAL_AND_ORTHO_804N_CATALOG,
	...PEDIATRIC_804N_CATALOG,
];

/**
 * Unanchored pattern for Minzdrav Order 804n codes with Latin or Cyrillic A/B prefixes.
 * Matches A16.07.002, A16.07.006.004, B01.065.001, B04.065.001, B01.065.001.002, А16.07.002, В01.065.001.
 */
export const ORDER_804N_CODE_PATTERN = "[ABАВ]\\d{2}\\.\\d{2,3}\\.\\d{3}(?:\\.\\d{3})?";

/**
 * Inline pattern guarded by Unicode word boundaries and trailing-dot-digit rejection.
 */
export const ORDER_804N_CODE_INLINE_PATTERN =
	`(?<![\\p{L}\\p{N}_])(${ORDER_804N_CODE_PATTERN})(?![\\p{L}\\p{N}_]|\\.\\d)`;

/**
 * Standard statutory 804n code regex pattern (e.g. A16.07.002, B01.065.001, B01.003.004.005, А16.07.002).
 * Deliberately non-global to prevent stateful `lastIndex` races.
 */
export const ORDER_804N_CODE_REGEX = new RegExp(`^${ORDER_804N_CODE_PATTERN}$`, "i");

/** Canonical short alias for the anchored non-global statutory 804n regex. */
export const ORDER_804N_CODE_RE = ORDER_804N_CODE_REGEX;

/**
 * Creates a fresh Order 804n inline/prefix RegExp so callers never share stateful `lastIndex`.
 */
export function createOrder804nCodeRegex(options?: {
	readonly global?: boolean | undefined;
	readonly anchoredStart?: boolean | undefined;
}): RegExp {
	const flags = options?.global ? "giu" : "iu";
	const source = options?.anchoredStart
		? `^(${ORDER_804N_CODE_PATTERN})(?![\\p{L}\\p{N}_]|\\.\\d)`
		: ORDER_804N_CODE_INLINE_PATTERN;
	return new RegExp(source, flags);
}

/**
 * Finds the first Order 804n code inside text and returns both raw and normalized forms.
 */
export function findOrder804nCode(
	text: string,
	options?: { readonly anchoredStart?: boolean | undefined },
): { readonly rawCode: string; readonly normalizedCode: string } | null {
	if (!text) return null;
	const match = createOrder804nCodeRegex({
		anchoredStart: options?.anchoredStart,
	}).exec(text);
	if (!match?.[1]) return null;
	return {
		rawCode: match[1],
		normalizedCode: normalize804nCode(match[1]),
	};
}

/**
 * Normalizes Cyrillic 'А'/'В' to Latin 'A'/'B' in statutory codes.
 */
export function normalize804nCode(rawCode: string): string {
	return (rawCode || "")
		.trim()
		.toUpperCase()
		.replace(/^А/, "A")
		.replace(/^В/, "B");
}

/**
 * Canonical Minzdrav Order 804n code-prefix categories used as the single source
 * of truth by both billing (`detectOrder804nCategory`) and payroll (`classifyServiceCategory`).
 */
export type Order804nCodeCategory =
	| "therapy"
	| "surgery"
	| "orthopedics"
	| "orthodontics"
	| "radiology"
	| "hygiene"
	| "periodontics"
	| "anesthesia"
	| "consultation";

export interface Order804nCodeCategoryPrefixRule {
	readonly prefix: string;
	readonly category: Order804nCodeCategory;
}

/**
 * Longest-prefix-first statutory Order 804n prefix mapping.
 * Every prefix matches either exact code or dot-delimited subcodes (`prefix + "."`).
 */
export const ORDER_804N_CODE_CATEGORY_PREFIX_RULES: readonly Order804nCodeCategoryPrefixRule[] = (
	[
		// Consultations & examinations
		{ prefix: "B01.064", category: "consultation" },
		{ prefix: "B01.065", category: "consultation" },
		{ prefix: "B01.066", category: "consultation" },
		// Anesthesia
		{ prefix: "B01.003", category: "anesthesia" },
		// Radiology & diagnostic imaging
		{ prefix: "A06.07", category: "radiology" },
		{ prefix: "A02.07", category: "radiology" },
		// Hygiene & prevention
		{ prefix: "A16.07.050", category: "hygiene" },
		{ prefix: "A16.07.051", category: "hygiene" },
		{ prefix: "A16.07.057", category: "hygiene" },
		{ prefix: "A11.07.012", category: "hygiene" },
		{ prefix: "A14.07.008", category: "hygiene" },
		// Periodontics (scaling, curettage, splinting, periodontal pockets)
		{ prefix: "A16.07.019", category: "periodontics" },
		{ prefix: "A16.07.020", category: "periodontics" },
		{ prefix: "A16.07.038", category: "periodontics" },
		{ prefix: "A16.07.039", category: "periodontics" },
		{ prefix: "A16.07.040", category: "periodontics" },
		{ prefix: "A11.07.010", category: "periodontics" },
		{ prefix: "A22.07.001", category: "periodontics" },
		{ prefix: "A22.07.002", category: "periodontics" },
		// Orthodontics
		{ prefix: "A16.07.028", category: "orthodontics" },
		{ prefix: "A16.07.046", category: "orthodontics" },
		{ prefix: "A16.07.047", category: "orthodontics" },
		{ prefix: "A16.07.048", category: "orthodontics" },
		{ prefix: "A23.07.003", category: "orthodontics" },
		// Orthopedics & prosthodontics (inlays/veneers/crowns/prosthetics on implants/dentures)
		{ prefix: "A16.07.003", category: "orthopedics" },
		{ prefix: "A16.07.004", category: "orthopedics" },
		{ prefix: "A16.07.005", category: "orthopedics" },
		{ prefix: "A16.07.006", category: "orthopedics" },
		{ prefix: "A16.07.023", category: "orthopedics" },
		{ prefix: "A16.07.032", category: "orthopedics" },
		{ prefix: "A16.07.033", category: "orthopedics" },
		{ prefix: "A16.07.035", category: "orthopedics" },
		{ prefix: "A16.07.036", category: "orthopedics" },
		{ prefix: "A16.07.037", category: "orthopedics" },
		{ prefix: "A16.07.049", category: "orthopedics" },
		{ prefix: "A16.07.053", category: "orthopedics" },
		// Oral surgery & implantology
		{ prefix: "A15.07.004", category: "surgery" },
		{ prefix: "A16.07.001", category: "surgery" },
		{ prefix: "A16.07.007", category: "surgery" },
		{ prefix: "A16.07.011", category: "surgery" },
		{ prefix: "A16.07.012", category: "surgery" },
		{ prefix: "A16.07.013", category: "surgery" },
		{ prefix: "A16.07.016", category: "surgery" },
		{ prefix: "A16.07.017", category: "surgery" },
		{ prefix: "A16.07.024", category: "surgery" },
		{ prefix: "A16.07.041", category: "surgery" },
		{ prefix: "A16.07.054", category: "surgery" },
		{ prefix: "A16.07.055", category: "surgery" },
		{ prefix: "A16.07.058", category: "surgery" },
		{ prefix: "A16.07.059", category: "surgery" },
		{ prefix: "A16.07.097", category: "surgery" },
		{ prefix: "A16.30.069", category: "surgery" },
		// Conservative therapy & endodontics
		{ prefix: "A16.07.002", category: "therapy" },
		{ prefix: "A16.07.008", category: "therapy" },
		{ prefix: "A16.07.030", category: "therapy" },
		{ prefix: "A16.07.031", category: "therapy" },
		{ prefix: "A16.07.082", category: "therapy" },
		{ prefix: "A16.07.091", category: "therapy" },
		{ prefix: "A16.07.093", category: "therapy" },
	] satisfies readonly Order804nCodeCategoryPrefixRule[]
).slice().sort((a, b) => b.prefix.length - a.prefix.length);

/**
 * Resolves a statutory Order 804n code (Latin or Cyrillic A/B prefix) to its
 * canonical clinical category using exact or dot-delimited prefix matching.
 */
export function resolveOrder804nCodeCategory(rawCode?: string | null): Order804nCodeCategory | null {
	if (!rawCode || typeof rawCode !== "string") return null;
	const normalized = normalize804nCode(rawCode);
	if (!normalized) return null;
	for (const rule of ORDER_804N_CODE_CATEGORY_PREFIX_RULES) {
		if (normalized === rule.prefix || normalized.startsWith(`${rule.prefix}.`)) {
			return rule.category;
		}
	}
	return null;
}

/**
 * Validates if string strictly conforms to Minzdrav Order 804n code syntax.
 */
export function isOrder804nCode(str: string): boolean {
	const norm = normalize804nCode(str);
	return ORDER_804N_CODE_REGEX.test(norm);
}

/**
 * Validates code format and resolves against the canonical statutory registry.
 */
export function validate804nCode(rawCode: string): Order804nValidationResult {
	const normalizedCode = normalize804nCode(rawCode);
	if (!normalizedCode) {
		return { isValid: false, normalizedCode: "", error: "Код услуги 804н не может быть пустым" };
	}
	if (!isOrder804nCode(normalizedCode)) {
		return {
			isValid: false,
			normalizedCode,
			error: `Недопустимый формат кода 804н: "${rawCode}". Ожидается вид A16.07.002 или B01.065.001.`,
		};
	}

	const entry = ORDER_804N_STATUTORY_REGISTRY.find(
		(e) => e.code === normalizedCode || normalizedCode.startsWith(e.code),
	);

	if (!entry) {
		return {
			isValid: true, // syntactically valid code
			normalizedCode,
		};
	}

	return {
		isValid: true,
		normalizedCode,
		entry,
	};
}

/**
 * Look up statutory nomenclature entry by exact or prefix code.
 */
export function find804nEntryByCode(code: string): StatutoryNomenclatureEntry | undefined {
	const normalized = normalize804nCode(code);
	return ORDER_804N_STATUTORY_REGISTRY.find(
		(e) => e.code === normalized || normalized.startsWith(e.code),
	);
}

/**
 * Filters registry entries by service category.
 */
export function get804nEntriesByCategory(
	category: ServiceCategory,
): readonly StatutoryNomenclatureEntry[] {
	return ORDER_804N_STATUTORY_REGISTRY.filter((e) => e.category === category);
}

/**
 * Filters registry entries by dental specialty.
 */
export function get804nEntriesBySpecialty(
	specialty: DentalSpecialty,
): readonly StatutoryNomenclatureEntry[] {
	return ORDER_804N_STATUTORY_REGISTRY.filter(
		(e) => e.specialty === specialty || e.specialty === "universal",
	);
}
