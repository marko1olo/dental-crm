/**
 * apps/api/src/migration/vendorProfiles/bundleMatcher.ts
 *
 * Multi-table Vendor Fingerprinting for Omni-Migrator 2.0 (D-07):
 * Evaluates table names, column signatures, encoding hints (WIN1251 -> Infodent/D4W/ArchiMed+),
 * and ID shapes (1C GUIDs Ref_Key, composite FILIAL_ID:PCODE) across an entire bundle.
 */

import { canonicalColumnName } from "./canonicalColumnName.js";
import { VENDOR_PROFILES } from "./profiles/allProfiles.js";
import type { VendorProfile } from "./types.js";

export interface BundleSourceFingerprintInput {
	sourceKey: string;
	tableName?: string | undefined;
	columns: readonly string[];
	encoding?: string | undefined;
	sampleIds?: readonly string[] | undefined;
}

export interface BundleVendorMatchResult {
	profile: VendorProfile;
	score: number;
	confidence: number;
	matchedSignals: string[];
}

const UUID_1C_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function computeVendorScoreForBundle(
	profile: VendorProfile,
	sources: readonly BundleSourceFingerprintInput[],
): BundleVendorMatchResult {
	let score = 0;
	const signals: string[] = [];

	// Precompute canonical column index for this profile
	const profileColumns = new Set<string>();
	for (const rules of Object.values(profile.rules)) {
		if (!rules) continue;
		for (const rule of rules) {
			for (const col of rule.columns) {
				profileColumns.add(canonicalColumnName(col));
			}
		}
	}

	const profileTableTokens = new Set<string>();
	for (const hints of Object.values(profile.tableHints)) {
		if (!hints) continue;
		for (const h of hints) profileTableTokens.add(canonicalColumnName(h));
	}

	for (const src of sources) {
		const normalizedTable = canonicalColumnName(src.tableName ?? src.sourceKey);
		for (const hint of profileTableTokens) {
			if (normalizedTable === hint || normalizedTable.includes(hint)) {
				score += 4;
				signals.push(`table:${src.tableName ?? src.sourceKey}->${hint}`);
				break;
			}
		}

		let colHits = 0;
		for (const col of src.columns) {
			if (profileColumns.has(canonicalColumnName(col))) {
				colHits++;
			}
		}
		if (colHits > 0) {
			score += colHits * 2;
			signals.push(`cols:${src.sourceKey}:${colHits}`);
		}

		// Encoding & format heuristics
		const enc = (src.encoding ?? "").toLowerCase();
		if (
			(enc.includes("1251") || enc.includes("cp866")) &&
			(profile.code === "infodent" || profile.code === "d4w" || profile.code === "archimed")
		) {
			score += 2;
			signals.push(`enc:${enc}`);
		}

		if (
			profile.code === "onec" &&
			src.sampleIds?.some((id) => UUID_1C_RE.test(id.trim())) &&
			src.columns.some((c) => /ref_key|deletionmark/i.test(c))
		) {
			score += 8;
			signals.push("1c_guid_ref_key");
		}

		if (
			profile.code === "dentalpro" &&
			src.columns.some((c) => /toothsmap|simpleplan|finplan|manuallycost|personalbalance/i.test(c))
		) {
			score += 8;
			signals.push("dentalpro_signature_field");
		}

		if (
			profile.code === "infodent" &&
			src.columns.some((c) => /^(?:pcode|dcode|treatcode|smoney|tformula|dformula|filial_id)$/i.test(c))
		) {
			score += 6;
			signals.push("infodent_firebird_column");
		}

		if (
			profile.code === "stomx" &&
			src.columns.some((c) => /^(?:defect_id|is_child|rg_klkt|outpatient_kt_file)$/i.test(c))
		) {
			score += 8;
			signals.push("stomx_signature_field");
		}

		if (
			profile.code === "medialog" &&
			src.columns.some((c) => /^(?:medecins_id|ne_le|actes_id|reglements_id|factures_id|patronyme)$/i.test(c))
		) {
			score += 8;
			signals.push("medialog_sql_column");
		}

		if (
			(profile.code === "yclients" || profile.code === "altegio") &&
			src.columns.some((c) => /^(?:seance_length|visit_attendance|staff_id|record_id)$/i.test(c))
		) {
			score += 6;
			signals.push("yclients_altegio_column");
		}
	}

	const maxPossible = Math.max(12, sources.length * 14);
	const confidence = Number(Math.min(0.99, score / maxPossible).toFixed(3));
	return {
		profile,
		score,
		confidence,
		matchedSignals: signals.slice(0, 10),
	};
}

/**
 * Identifies the most likely CRM vendor across a multi-table bundle.
 * Never returns generic_ru unless no specific CRM profile scores above threshold.
 */
export function matchBundleVendorProfile(
	sources: readonly BundleSourceFingerprintInput[],
): BundleVendorMatchResult | null {
	const specificProfiles = VENDOR_PROFILES.filter(
		(p) => p.code !== "generic_ru",
	);
	let best: BundleVendorMatchResult | null = null;

	for (const profile of specificProfiles) {
		const candidate = computeVendorScoreForBundle(profile, sources);
		if (candidate.score <= 0) continue;
		if (!best || candidate.score > best.score) {
			best = candidate;
		}
	}

	if (!best || best.score < 4) {
		return null;
	}
	return best;
}
