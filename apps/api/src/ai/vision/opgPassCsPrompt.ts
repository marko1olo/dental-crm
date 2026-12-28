/**
 * opgPassCsPrompt.ts — Pure Pass CS prompt builder, strict coordinate normalizer,
 * CS-header echo mismatch guard, and MINE-10 measurement scrubber for dedicated
 * cross-section sheets (2x2 / 3x2).
 *
 * Strictly advisory (requiresDoctor3dMeasurement: true), zero DB/network/UI deps,
 * zero hardcoded model names, brands, or prices.
 */

import { z } from "zod";
import {
	containsForbiddenCommercialBrand,
	containsForbiddenPriceLiteral,
	type CbctJawGeometryClass,
	type OpgCrossSectionStationRef,
	type OpgMultimodalFrameV1,
} from "@dental/shared";
import { sanitizeVisionClinicalText } from "./visionTypes.js";

export const passCsArtifactRiskSchema = z.enum(["low", "medium", "high"]);
export const passCsProximitySchema = z.enum(["clear", "close", "overlapping", "unmeasurable"]);
export const passCsRidgeContourSchema = z.enum([
	"adequate_visual",
	"narrow_visual",
	"deficient_visual",
	"uncertain",
]);

export const passCsSiteSchema = z
	.object({
		csLabel: z.string().min(1).max(64),
		ridgeContour: passCsRidgeContourSchema.default("uncertain"),
		sinusFloorProximity: passCsProximitySchema.default("unmeasurable"),
		mandibularCanalProximity: passCsProximitySchema.default("unmeasurable"),
		residualRootPresent: z.boolean().default(false),
		artifactRisk: passCsArtifactRiskSchema.default("low"),
		xNorm: z.number().min(0).max(1000).optional(),
		yNorm: z.number().min(0).max(1000).optional(),
		bboxNorm: z.tuple([
			z.number().min(0).max(1000),
			z.number().min(0).max(1000),
			z.number().min(0).max(1000),
			z.number().min(0).max(1000),
		]).optional(),
		notesRu: z.string().max(400).optional(),
	})
	.strict();
export type PassCsSite = z.infer<typeof passCsSiteSchema>;

export const passCsCoordScaleSchema = z.enum([
	"norm_0_1000",
	"unit_float_0_1",
	"mixed_invalid",
	"out_of_range",
	"none",
]);
export type PassCsCoordScale = z.infer<typeof passCsCoordScaleSchema>;

export const passCsResultSchema = z
	.object({
		echoCsHeaders: z.array(z.string().max(120)).max(16),
		csHeaderMismatchDetected: z.boolean(),
		sites: z.array(passCsSiteSchema).max(16),
		coordScaleDetected: passCsCoordScaleSchema,
		coordScaleNormalized: z.boolean(),
		rejectedMeasurementCount: z.number().int().min(0),
		rejectedMeasurementKeys: z.array(z.string()).max(64),
		summaryRu: z.string().min(1).max(800),
		warningsRu: z.array(z.string()).max(24),
		needsDoctorReview: z.boolean(),
		requiresDoctor3dMeasurement: z.literal(true),
		advisoryOnly: z.literal(true),
	})
	.strict();
export type PassCsResult = z.infer<typeof passCsResultSchema>;

const CS_HEADER_TOKEN_RE = /\bCS\s*#?\s*\d{1,2}\b/i;
const NON_CS_PANORAMIC_HEADER_RE =
	/\b(?:TILE|POSTERIOR|ANTERIOR|FULL\s+OPG|CLAHE|FILM\s+OPG|PANORAMIC|AXIAL\s+Z|CORONAL\s+STACK|MAXILLA\s+ONLY|MANDIBLE\s+ONLY)\b/i;

const FORBIDDEN_MEASUREMENT_KEY_RE =
	/(?:mm|cm|deg|degrees|angle|height|width|margin|clearance|diameter|length|thickness|distance|tilt|depth|caliper)$/i;

const ALLOWED_COORD_KEYS: ReadonlySet<string> = new Set([
	"xNorm",
	"yNorm",
	"bboxNorm",
	"xStartNorm",
	"xEndNorm",
]);

const FORBIDDEN_TEXT_MEASUREMENT_RE =
	/(?<![\p{L}\p{N}_])\d+(?:[.,]\d+)?\s*(?:мм|mm|см|cm|°|deg(?:rees?)?|град(?:усов|уса|\.)?)(?![\p{L}\p{N}_])/giu;

const REMOVED_MEASUREMENT_MARKER_RU = "[замер удалён — требуется 3D-измерение врачом]";

/**
 * Builds a dedicated, short Pass CS prompt containing strictly cross-section
 * sheets (2x2 or 3x2) with zero panoramic/regional tiles mixed in.
 */
export function buildPassCsPrompt(params: {
	readonly frames: readonly OpgMultimodalFrameV1[];
	readonly crossSectionStations?: readonly OpgCrossSectionStationRef[] | undefined;
	readonly jawTopologyHint?: CbctJawGeometryClass | undefined;
	readonly disputedZones?: readonly string[] | undefined;
}): string {
	const frameMeta = params.frames
		.map(
			(f, idx) =>
				`CS-Sheet #${idx + 1}: ${f.viewId} (${f.jawFocus}, ${f.widthPx}x${f.heightPx}px, slab=${f.troughThicknessMm}mm, grid=0..1000)`,
		)
		.join("; ");
	const stationLine =
		params.crossSectionStations && params.crossSectionStations.length > 0
			? `Cross-section station index: ${params.crossSectionStations
					.map((s) => `CS#${String(s.idx).padStart(2, "0")}${s.toothFdiHint ? `(~${s.toothFdiHint})` : ""}`)
					.join(", ")}.`
			: "Cross-section station index: read panel titles directly from the CS sheet.";
	const focusLine =
		params.disputedZones && params.disputedZones.length > 0
			? `Focus zones requested for verification: ${params.disputedZones.join(", ")}.`
			: "Inspect every cross-section tile on the sheet in order.";

	return [
		"You are a dental radiologist performing a dedicated Pass CS review STRICTLY on orthogonal CBCT cross-section sheets (zero PII, strictly advisory).",
		params.jawTopologyHint ? `Jaw topology hint: ${params.jawTopologyHint}.` : "",
		`Cross-section sheets (${params.frames.length}): ${frameMeta}.`,
		stationLine,
		focusLine,
		"Mandatory Pass CS protocol:",
		"1) Echo-First CS headers: FIRST copy each visible cross-section tile header verbatim (e.g. CS1, CS2, CS3, CS4) into echoCsHeaders. Never copy panoramic or regional tile titles.",
		"2) For each CS tile assess ONLY qualitative anatomy: ridgeContour (adequate_visual | narrow_visual | deficient_visual | uncertain), sinusFloorProximity (clear | close | overlapping | unmeasurable), mandibularCanalProximity (clear | close | overlapping | unmeasurable), residualRootPresent (boolean), artifactRisk (low | medium | high), optional panel-local integer coordinates xNorm, yNorm, bboxNorm in 0..1000 (never 0..1 unit floats).",
		"3) Hard prohibition on numerical measurements: NEVER estimate bone height, bone width, sinus margin, canal clearance, implant diameter/length, or angles in mm or degrees from the JPEG ruler. Always set requiresDoctor3dMeasurement: true.",
		"4) Output strictly valid JSON with keys: echoCsHeaders (string[]), sites (array of { csLabel, ridgeContour, sinusFloorProximity, mandibularCanalProximity, residualRootPresent, artifactRisk, xNorm?, yNorm?, bboxNorm?, notesRu? }), summaryRu (calm clinical Russian, zero technical/vendor/model jargon, zero prices, zero brands, zero mm/degree numbers), requiresDoctor3dMeasurement (true).",
	]
		.filter((line) => line.length > 0)
		.join("\n");
}

/** Strips any numerical millimeter or degree claims from free-form clinical text. */
export function scrubForbiddenMeasurementsFromText(text: string): {
	readonly text: string;
	readonly strippedCount: number;
} {
	if (!text) return { text: "", strippedCount: 0 };
	let strippedCount = 0;
	const cleaned = text.replace(FORBIDDEN_TEXT_MEASUREMENT_RE, () => {
		strippedCount += 1;
		return REMOVED_MEASUREMENT_MARKER_RU;
	});
	return {
		text: cleaned.replace(/\s{2,}/g, " ").trim(),
		strippedCount,
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function looksLikeNumericValue(value: unknown): boolean {
	if (typeof value === "number" && Number.isFinite(value)) return true;
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (trimmed.length === 0) return false;
		if (FORBIDDEN_TEXT_MEASUREMENT_RE.test(trimmed)) {
			FORBIDDEN_TEXT_MEASUREMENT_RE.lastIndex = 0;
			return true;
		}
		FORBIDDEN_TEXT_MEASUREMENT_RE.lastIndex = 0;
		return /^-?\d+(?:[.,]\d+)?$/.test(trimmed);
	}
	return false;
}

/**
 * Removes forbidden VLM numerical measurement keys (bone height/width/margins/angles/tilt)
 * from a parsed Pass CS object or site entry while preserving panel-local coordinates.
 */
export function stripNumericMeasurementKeys(
	obj: Record<string, unknown>,
): {
	readonly cleaned: Record<string, unknown>;
	readonly rejectedKeys: string[];
} {
	const cleaned: Record<string, unknown> = {};
	const rejectedKeys: string[] = [];

	for (const [key, value] of Object.entries(obj)) {
		if (!ALLOWED_COORD_KEYS.has(key) && FORBIDDEN_MEASUREMENT_KEY_RE.test(key) && looksLikeNumericValue(value)) {
			rejectedKeys.push(key);
			continue;
		}
		if (Array.isArray(value)) {
			const nextArr: unknown[] = [];
			for (const item of value) {
				if (isRecord(item)) {
					const nested = stripNumericMeasurementKeys(item);
					rejectedKeys.push(...nested.rejectedKeys);
					nextArr.push(nested.cleaned);
				} else {
					nextArr.push(item);
				}
			}
			cleaned[key] = nextArr;
			continue;
		}
		if (isRecord(value)) {
			const nested = stripNumericMeasurementKeys(value);
			rejectedKeys.push(...nested.rejectedKeys);
			cleaned[key] = nested.cleaned;
			continue;
		}
		cleaned[key] = value;
	}

	return { cleaned, rejectedKeys };
}

/** Detects echoed panoramic/regional tile headers copied into echoCsHeaders instead of CS titles. */
export function detectPassCsHeaderMismatch(echoCsHeaders: readonly string[]): {
	readonly mismatch: boolean;
	readonly suspiciousHeaders: string[];
	readonly warningRu: string | null;
} {
	if (echoCsHeaders.length === 0) {
		return {
			mismatch: true,
			suspiciousHeaders: [],
			warningRu: "Модель не подтвердила заголовки поперечных срезов — сверьте соответствие плиток вручную.",
		};
	}
	const suspiciousHeaders: string[] = [];
	let validCsCount = 0;
	for (const rawHeader of echoCsHeaders) {
		const trimmed = rawHeader.trim();
		if (!trimmed) continue;
		if (CS_HEADER_TOKEN_RE.test(trimmed)) {
			validCsCount += 1;
		} else if (NON_CS_PANORAMIC_HEADER_RE.test(trimmed)) {
			suspiciousHeaders.push(trimmed);
		}
	}
	if (suspiciousHeaders.length > 0 || validCsCount === 0) {
		return {
			mismatch: true,
			suspiciousHeaders,
			warningRu:
				suspiciousHeaders.length > 0
					? `В заголовках поперечных срезов скопированы названия обзорных кадров (${suspiciousHeaders.slice(0, 3).join(", ")}) — перепроверьте плитки вручную.`
					: "В списке заголовков поперечных срезов нет меток CS — перепроверьте соответствие плиток вручную.",
		};
	}
	return { mismatch: false, suspiciousHeaders: [], warningRu: null };
}

function collectCoordsFromSites(rawSites: readonly Record<string, unknown>[]): number[] {
	const vals: number[] = [];
	for (const site of rawSites) {
		if (typeof site.xNorm === "number") vals.push(site.xNorm);
		if (typeof site.yNorm === "number") vals.push(site.yNorm);
		if (Array.isArray(site.bboxNorm) && site.bboxNorm.length === 4) {
			for (const entry of site.bboxNorm) {
				if (typeof entry === "number") vals.push(entry);
			}
		}
	}
	return vals;
}

function detectCoordScale(values: readonly number[]): PassCsCoordScale {
	if (values.length === 0) return "none";
	if (values.some((v) => !Number.isFinite(v) || v < 0 || v > 1000)) {
		return "out_of_range";
	}
	const hasUnitFraction = values.some((v) => v > 0 && v < 1);
	const allZeroOne = values.every((v) => v >= 0 && v <= 1);
	if (allZeroOne && hasUnitFraction) return "unit_float_0_1";
	const hasAboveOne = values.some((v) => v > 1);
	if (hasUnitFraction && hasAboveOne) return "mixed_invalid";
	return "norm_0_1000";
}

function normalizePassCsCoords(rawSites: readonly Record<string, unknown>[]): {
	readonly sites: Record<string, unknown>[];
	readonly coordScaleDetected: PassCsCoordScale;
	readonly coordScaleNormalized: boolean;
	readonly warningsRu: string[];
} {
	const coordScaleDetected = detectCoordScale(collectCoordsFromSites(rawSites));
	const coordScaleNormalized = coordScaleDetected === "unit_float_0_1";
	const warningsRu: string[] = [];

	if (coordScaleDetected === "unit_float_0_1") {
		warningsRu.push(
			"Координаты поперечных срезов получены в долях 0–1 и переведены в шкалу 0–1000.",
		);
	} else if (coordScaleDetected === "mixed_invalid") {
		warningsRu.push(
			"В поперечных срезах смешаны шкалы координат (0–1 и 0–1000) — координаты отброшены для ручной проверки.",
		);
	} else if (coordScaleDetected === "out_of_range") {
		warningsRu.push(
			"В поперечных срезах обнаружены координаты вне диапазона 0–1000 — координаты отброшены.",
		);
	}

	const dropCoords = coordScaleDetected === "mixed_invalid" || coordScaleDetected === "out_of_range";
	const factor = coordScaleNormalized ? 1000 : 1;

	const sites = rawSites.map((site) => {
		const copy: Record<string, unknown> = { ...site };
		if (dropCoords) {
			delete copy.xNorm;
			delete copy.yNorm;
			delete copy.bboxNorm;
			return copy;
		}
		if (typeof copy.xNorm === "number" && Number.isFinite(copy.xNorm)) {
			copy.xNorm = Math.round(copy.xNorm * factor);
		} else {
			delete copy.xNorm;
		}
		if (typeof copy.yNorm === "number" && Number.isFinite(copy.yNorm)) {
			copy.yNorm = Math.round(copy.yNorm * factor);
		} else {
			delete copy.yNorm;
		}
		if (
			Array.isArray(copy.bboxNorm) &&
			copy.bboxNorm.length === 4 &&
			copy.bboxNorm.every((c) => typeof c === "number" && Number.isFinite(c))
		) {
			copy.bboxNorm = copy.bboxNorm.map((c) => Math.round(Number(c) * factor));
		} else {
			delete copy.bboxNorm;
		}
		return copy;
	});

	return { sites, coordScaleDetected, coordScaleNormalized, warningsRu };
}

function cleanSiteNoteText(
	rawText: unknown,
	warningsRu: string[],
	contextLabel: string,
): { text: string | undefined; strippedCount: number; flaggedPolicy: boolean } {
	if (typeof rawText !== "string") {
		return { text: undefined, strippedCount: 0, flaggedPolicy: false };
	}
	const scrubbed = scrubForbiddenMeasurementsFromText(rawText);
	let text = sanitizeVisionClinicalText(scrubbed.text);
	let flaggedPolicy = false;
	if (containsForbiddenCommercialBrand(text) || containsForbiddenPriceLiteral(text)) {
		flaggedPolicy = true;
		warningsRu.push(`${contextLabel}: удалены упоминания брендов или цен из свободного текста.`);
		text = "Примечание требует очной проверки врачом.";
	}
	return { text: text || undefined, strippedCount: scrubbed.strippedCount, flaggedPolicy };
}

const rawSiteEnumMaps = {
	ridgeContour: new Set(["adequate_visual", "narrow_visual", "deficient_visual", "uncertain"]),
	proximity: new Set(["clear", "close", "overlapping", "unmeasurable"]),
	artifactRisk: new Set(["low", "medium", "high"]),
};

function resolveEnumOrDefault<T extends string>(
	value: unknown,
	allowed: ReadonlySet<string>,
	fallback: T,
): T {
	if (typeof value === "string") {
		const norm = value.trim().toLowerCase();
		if (allowed.has(norm)) {
			return norm as T;
		}
	}
	return fallback;
}

/**
 * Safely sanitizes a raw Pass CS JSON response:
 * - Normalizes 0..1 unit floats to 0..1000 integers
 * - Detects non-CS header echoes copied from panoramic/tile sheets
 * - Strips all VLM mm/degree measurements (both numeric keys and text claims)
 * - Always enforces requiresDoctor3dMeasurement: true and advisoryOnly: true
 */
export function sanitizePassCsResult(rawObj: Record<string, unknown>): PassCsResult {
	const { cleaned, rejectedKeys } = stripNumericMeasurementKeys(rawObj);
	const warningsRu: string[] = [];
	let rejectedMeasurementCount = rejectedKeys.length;
	let policyFlagged = false;

	const rawHeaders = Array.isArray(cleaned.echoCsHeaders)
		? cleaned.echoCsHeaders.filter((h): h is string => typeof h === "string").map((h) => h.slice(0, 120))
		: [];
	const headerCheck = detectPassCsHeaderMismatch(rawHeaders);
	if (headerCheck.warningRu) {
		warningsRu.push(headerCheck.warningRu);
	}

	const rawSites = Array.isArray(cleaned.sites) ? cleaned.sites.filter(isRecord).slice(0, 16) : [];
	const normalizedCoords = normalizePassCsCoords(rawSites);
	warningsRu.push(...normalizedCoords.warningsRu);

	const sites: PassCsSite[] = [];
	for (const site of normalizedCoords.sites) {
		const csLabel =
			typeof site.csLabel === "string" && site.csLabel.trim().length > 0
				? site.csLabel.trim().slice(0, 64)
				: `CS#${sites.length + 1}`;
		const noteCheck = cleanSiteNoteText(site.notesRu, warningsRu, csLabel);
		rejectedMeasurementCount += noteCheck.strippedCount;
		if (noteCheck.flaggedPolicy) policyFlagged = true;

		const parsedSite = passCsSiteSchema.safeParse({
			csLabel,
			ridgeContour: resolveEnumOrDefault(
				site.ridgeContour,
				rawSiteEnumMaps.ridgeContour,
				"uncertain",
			),
			sinusFloorProximity: resolveEnumOrDefault(
				site.sinusFloorProximity,
				rawSiteEnumMaps.proximity,
				"unmeasurable",
			),
			mandibularCanalProximity: resolveEnumOrDefault(
				site.mandibularCanalProximity,
				rawSiteEnumMaps.proximity,
				"unmeasurable",
			),
			residualRootPresent: site.residualRootPresent === true,
			artifactRisk: resolveEnumOrDefault(
				site.artifactRisk,
				rawSiteEnumMaps.artifactRisk,
				"low",
			),
			...(typeof site.xNorm === "number" ? { xNorm: site.xNorm } : {}),
			...(typeof site.yNorm === "number" ? { yNorm: site.yNorm } : {}),
			...(Array.isArray(site.bboxNorm) && site.bboxNorm.length === 4 ? { bboxNorm: site.bboxNorm } : {}),
			...(noteCheck.text !== undefined ? { notesRu: noteCheck.text.slice(0, 400) } : {}),
		});
		if (parsedSite.success) {
			sites.push(parsedSite.data);
		} else {
			warningsRu.push(`${csLabel}: неполная запись поперечного среза пропущена.`);
		}
	}

	const summaryCheck = cleanSiteNoteText(cleaned.summaryRu, warningsRu, "Резюме поперечных срезов");
	rejectedMeasurementCount += summaryCheck.strippedCount;
	if (summaryCheck.flaggedPolicy) policyFlagged = true;
	const summaryRu = (
		summaryCheck.text ??
		"Выполнен предварительный разбор поперечных срезов без числовых замеров — физические измерения выполняет врач на 3D-объёме."
	).slice(0, 800);

	if (rejectedMeasurementCount > 0) {
		warningsRu.push(
			`Отброшено числовых замеров от модели: ${rejectedMeasurementCount}. Физические миллиметры и углы допускаются только из 3D-расчёта.`,
		);
	}

	const needsDoctorReview =
		headerCheck.mismatch ||
		rejectedMeasurementCount > 0 ||
		policyFlagged ||
		normalizedCoords.coordScaleDetected === "mixed_invalid" ||
		normalizedCoords.coordScaleDetected === "out_of_range" ||
		sites.some((s) => s.artifactRisk === "high" || s.residualRootPresent || s.ridgeContour === "uncertain");

	return passCsResultSchema.parse({
		echoCsHeaders: rawHeaders,
		csHeaderMismatchDetected: headerCheck.mismatch,
		sites,
		coordScaleDetected: normalizedCoords.coordScaleDetected,
		coordScaleNormalized: normalizedCoords.coordScaleNormalized,
		rejectedMeasurementCount,
		rejectedMeasurementKeys: rejectedKeys.slice(0, 64),
		summaryRu,
		warningsRu: warningsRu.slice(0, 24),
		needsDoctorReview,
		requiresDoctor3dMeasurement: true,
		advisoryOnly: true,
	});
}
