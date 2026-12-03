import { createHash } from "node:crypto";
import {
	BASE_INFORMED_CONSENT_PRESET,
	CANONICAL_CLINICAL_BUNDLES,
	CANONICAL_DIAGNOSIS_BUNDLES,
	CLINICAL_CONSENT_PRESETS,
	CLINICAL_DIAGNOSES_SSOT,
	DENTAL_ANESTHETICS_CATALOG,
	FORM_ZTL_1_METADATA,
	MEDICAL_REFUSAL_COMPLICATIONS_PRESET,
	PAID_CONTRACT_736_PRESET,
	PEDIATRIC_MINOR_CONSENT_PRESET,
	PERSONAL_DATA_EGISZ_CONSENT_PRESET,
	WARRANTY_POLICY_PRESETS,
} from "@dental/shared";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";

export type StaticCatalogKind =
	| "mkb10"
	| "consent-templates"
	| "warranty-presets"
	| "clinical-bundles"
	| "anesthetics";

export interface BuiltStaticCatalog {
	readonly kind: StaticCatalogKind;
	readonly etag: string;
	readonly count: number;
	readonly serializedJson: string;
}

const CATALOG_ALIASES: Record<string, StaticCatalogKind> = {
	mkb10: "mkb10",
	"mkb-10": "mkb10",
	diagnoses: "mkb10",
	"consent-templates": "consent-templates",
	consents: "consent-templates",
	"warranty-presets": "warranty-presets",
	warranties: "warranty-presets",
	"clinical-bundles": "clinical-bundles",
	bundles: "clinical-bundles",
	anesthetics: "anesthetics",
	"mdlp-anesthetics": "anesthetics",
};

const catalogCache = new BoundedTtlMap<StaticCatalogKind, BuiltStaticCatalog>({
	maxEntries: 32,
	ttlMs: 24 * 60 * 60 * 1000,
});

function computeStrongEtag(kind: StaticCatalogKind, serializedJson: string): string {
	const digest = createHash("sha256").update(serializedJson).digest("hex").slice(0, 16);
	return `"dente-${kind}-${digest}"`;
}

function buildCatalogEntry(kind: StaticCatalogKind): BuiltStaticCatalog {
	let payload: Record<string, unknown>;
	let count = 0;

	switch (kind) {
		case "mkb10": {
			count = CLINICAL_DIAGNOSES_SSOT.length;
			payload = {
				ok: true,
				catalogKind: kind,
				count,
				items: CLINICAL_DIAGNOSES_SSOT,
			};
			break;
		}
		case "consent-templates": {
			const procedureEntries = Object.values(CLINICAL_CONSENT_PRESETS);
			count = procedureEntries.length + 5;
			payload = {
				ok: true,
				catalogKind: kind,
				count,
				baseInformedConsent: BASE_INFORMED_CONSENT_PRESET,
				procedures: CLINICAL_CONSENT_PRESETS,
				pediatricMinorConsent: PEDIATRIC_MINOR_CONSENT_PRESET,
				medicalRefusal: MEDICAL_REFUSAL_COMPLICATIONS_PRESET,
				personalDataEgiszConsent: PERSONAL_DATA_EGISZ_CONSENT_PRESET,
				paidContract736: PAID_CONTRACT_736_PRESET,
			};
			break;
		}
		case "warranty-presets": {
			const presetsList = Object.entries(WARRANTY_POLICY_PRESETS).map(([key, item]) => ({
				key,
				...item,
			}));
			count = presetsList.length;
			payload = {
				ok: true,
				catalogKind: kind,
				count,
				presets: WARRANTY_POLICY_PRESETS,
				items: presetsList,
				labFormMetadata: FORM_ZTL_1_METADATA,
			};
			break;
		}
		case "clinical-bundles": {
			count = CANONICAL_CLINICAL_BUNDLES.length;
			payload = {
				ok: true,
				catalogKind: kind,
				count,
				bundles: CANONICAL_CLINICAL_BUNDLES,
				diagnosisBundles: CANONICAL_DIAGNOSIS_BUNDLES,
			};
			break;
		}
		case "anesthetics": {
			count = DENTAL_ANESTHETICS_CATALOG.length;
			payload = {
				ok: true,
				catalogKind: kind,
				count,
				items: DENTAL_ANESTHETICS_CATALOG,
			};
			break;
		}
	}

	const preSerialized = JSON.stringify(payload);
	const etag = computeStrongEtag(kind, preSerialized);
	const serializedJson = JSON.stringify({
		...payload,
		etag,
	});

	return {
		kind,
		etag,
		count,
		serializedJson,
	};
}

export function resolveStaticCatalog(rawKind: string): BuiltStaticCatalog | null {
	const canonical = CATALOG_ALIASES[rawKind.trim().toLowerCase()];
	if (!canonical) return null;
	const cached = catalogCache.get(canonical);
	if (cached) return cached;
	const built = buildCatalogEntry(canonical);
	catalogCache.set(canonical, built);
	return built;
}

export function getStaticCatalogVersions(): {
	icd10Catalog: string;
	consentTemplates: string;
	warrantyPresets: string;
	clinicalBundles: string;
} {
	return {
		icd10Catalog: resolveStaticCatalog("mkb10")?.etag ?? "",
		consentTemplates: resolveStaticCatalog("consent-templates")?.etag ?? "",
		warrantyPresets: resolveStaticCatalog("warranty-presets")?.etag ?? "",
		clinicalBundles: resolveStaticCatalog("clinical-bundles")?.etag ?? "",
	};
}

export function etagMatchesIfNoneMatch(
	ifNoneMatchHeader: string | string[] | undefined,
	etag: string,
): boolean {
	if (!ifNoneMatchHeader) return false;
	const raw = Array.isArray(ifNoneMatchHeader)
		? ifNoneMatchHeader.join(",")
		: ifNoneMatchHeader;
	const normalizedTarget = etag.replace(/^W\//i, "").trim();
	const candidates = raw.split(",").map((part) => part.trim());
	for (const candidate of candidates) {
		if (candidate === "*") return true;
		if (candidate.replace(/^W\//i, "").trim() === normalizedTarget) {
			return true;
		}
	}
	return false;
}
