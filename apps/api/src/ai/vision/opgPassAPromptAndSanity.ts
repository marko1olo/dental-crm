/**
 * opgPassAPromptAndSanity.ts — Pure Pass A / V4.4 OPG prompt builder and
 * deterministic cbctVlmSanityGuard adapter for raw VLM JSON responses.
 * Zero DB/network/UI dependencies; zero hardcoded model or vendor names.
 */

import { z } from "zod";
import {
	cbctCoordRefFrameSchema,
	expandEdentulousZoneFdi,
	opgMultimodalViewIdSchema,
	parseVlmToothCode,
	runCbctVlmSanityGuard,
	scoutDetectedToothSchema,
	type CbctCoordRefFrame,
	type CbctVlmQuadrantKey,
	type CbctVlmSanityFlag,
	type CbctVlmSanityInput,
	type CbctVlmSanityReport,
	type OpgMultimodalBatchRequestV1,
	type OpgMultimodalViewId,
	type RawVlmEdentulousZone,
	type RawVlmToothItem,
	type ScoutDetectedTooth,
	type VlmBboxTuple,
} from "@dental/shared";
import { sanitizeVisionClinicalText } from "./visionTypes.js";

const SEVERE_SANITY_FLAGS: ReadonlySet<CbctVlmSanityFlag> = new Set([
	"CONTRADICTION_NEEDS_REVIEW",
	"LR_INVERSION_DETECTED",
	"COORD_SCALE_MIXED_INVALID",
	"COORD_OUT_OF_RANGE",
]);

const HEMI_JAW_TOPOLOGIES: ReadonlySet<OpgMultimodalBatchRequestV1["jawTopologyHint"]> = new Set([
	"hemi_jaw_left",
	"hemi_jaw_right",
]);

const BARE_FDI_ZONE_RE = /^[1-8][1-8](?:\s*[-–—,/]\s*[1-8][1-8])*$/;

const rawVlmToothEntrySchema = z.object({
	fdiCode: z.union([z.number(), z.string()]),
	jaw: z.enum(["maxilla", "mandible"]).optional(),
	presenceStatus: z.string().optional(),
	confidence: z.number().min(0).max(1).optional(),
	xNorm: z.number().optional(),
	yNorm: z.number().optional(),
	viewId: z.string().optional(),
	panelId: z.string().optional(),
	coordRefFrame: z.string().max(64).optional(),
	bboxNorm: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
	normalOffsetMm: z.number().min(-25).max(25).optional(),
	findingsRu: z.array(z.string()).max(8).optional(),
	needsHighResSlicer: z.boolean().optional(),
});
type RawVlmToothEntry = z.infer<typeof rawVlmToothEntrySchema>;

const rawVlmEdentulousZoneSchema = z.object({
	zoneFdiRange: z.string().min(1).max(64),
	xNorm: z.number().optional(),
	yNorm: z.number().optional(),
	bboxNorm: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
	panelId: z.string().optional(),
	coordRefFrame: z.string().max(64).optional(),
});

const rawVlmQuadrantEntrySchema = z.object({
	declaredCount: z.number(),
	teeth: z.array(z.union([z.string(), z.number()])).max(16).optional(),
});

const rawVlmQuadrantsSchema = z.object({
	Q1: rawVlmQuadrantEntrySchema.optional(),
	Q2: rawVlmQuadrantEntrySchema.optional(),
	Q3: rawVlmQuadrantEntrySchema.optional(),
	Q4: rawVlmQuadrantEntrySchema.optional(),
	Q5: rawVlmQuadrantEntrySchema.optional(),
	Q6: rawVlmQuadrantEntrySchema.optional(),
	Q7: rawVlmQuadrantEntrySchema.optional(),
	Q8: rawVlmQuadrantEntrySchema.optional(),
});

const rawVlmEchoBannersSchema = z.object({
	leftBanner: z.string().max(160).optional(),
	rightBanner: z.string().max(160).optional(),
});

export const rawVlmOpgEnvelopeSchema = z.object({
	echoBanners: rawVlmEchoBannersSchema.optional(),
	selfCheckNoContradictions: z.boolean().optional(),
	quadrants: rawVlmQuadrantsSchema.optional(),
	edentulousZones: z.array(z.union([z.string().max(64), rawVlmEdentulousZoneSchema])).max(16).optional(),
	detectedTeeth: z.array(z.unknown()).max(40).default([]),
	edentulousZonesRu: z.array(z.string()).max(12).default([]),
	clinicalSummaryRu: z.string().min(1).max(1200),
	requiresDoctor3dMeasurement: z.boolean().optional(),
	coordRefFrame: z.string().max(64).optional(),
	pass2Modules: z.unknown().optional(),
});

/** Infers default vertical/spatial coordinate reference frame for a submitted viewId. */
export function resolveDefaultCoordRefFrame(
	viewId: OpgMultimodalViewId,
	jawFocus?: "both" | "maxilla" | "mandible",
): CbctCoordRefFrame {
	if (viewId === "V4_MAXILLA_OPT") return "jaw_zoom_maxilla";
	if (viewId === "V5_MANDIBLE_OPT") return "jaw_zoom_mandible";
	if (viewId === "V3_AXIAL_ZSTACK" || viewId === "V3_ARCH_MAP") {
		return jawFocus === "mandible" ? "axial_mandible" : "axial_maxilla";
	}
	if (viewId === "V3_CORONAL_STACK" || viewId === "V3_CROSS_SECTIONS") {
		return "aligned_stack_strip";
	}
	return "full_opg";
}

const SHEET_GUIDE_BY_VIEW_ID: Readonly<Record<OpgMultimodalViewId, string>> = {
	V1_CORE: "V1_CORE: primary full-trough panoramic reconstruction centered on the dental arch.",
	V2_ANT_PLUS: "V2_ANT_PLUS: buccal-shifted thin panoramic slice (+offset mm) to separate buccal roots and cortices.",
	V3_POST_MINUS: "V3_POST_MINUS: lingual/palatal-shifted thin panoramic slice (-offset mm) to separate lingual/palatal roots.",
	V4_MAXILLA_OPT: "V4_MAXILLA_OPT: maxilla-focused film-grade panoramic slice (crowns, apices, maxillary sinus floors).",
	V5_MANDIBLE_OPT: "V5_MANDIBLE_OPT: mandible-focused film-grade panoramic slice (molars, mandibular canal, mental foramina).",
	V6_SHARP_THIN: "V6_SHARP_THIN: thin sharpened panoramic slice (metal-safe contrast; watch out for out-of-trough partial volume).",
	V3_OPG_MULTIWINDOW: "V3_OPG_MULTIWINDOW: 2x2 aligned OPG windows sharing one local 0..1000 grid (STD 16mm, high-density/endo window, high-bone window, inverted polarity preview). Never judge sinus floors, bone defects, or periapical lesions from an inverted-negative/white-background panel.",
	V3_OPG_BUCC_LING: "V3_OPG_BUCC_LING: 2x2 aligned OPG slices (buccal +3.5mm, lingual -3.5mm, core MIP, soft-sinus 14mm) sharing one local 0..1000 grid.",
	V3_AXIAL_ZSTACK: "V3_AXIAL_ZSTACK: 4x2 axial slab stack (3.2mm) cropped to dental arch ROI for root count and gap confirmation.",
	V3_CORONAL_STACK: "V3_CORONAL_STACK: 2x2 isotropic coronal stack (anterior, premolars, molars/sinuses, distal).",
	V3_CROSS_SECTIONS: "V3_CROSS_SECTIONS: 4x4 (16) orthogonal arch cross-sections CS#01..16 (B=buccal left, L=lingual right).",
	V3_ARCH_MAP: "V3_ARCH_MAP: 1x1 axial arch map with numbered station ticks #01..16 matching V3_CROSS_SECTIONS.",
};

function buildFovOrientationRule(
	topology: OpgMultimodalBatchRequestV1["jawTopologyHint"],
	isEdentulous: boolean,
): string {
	const edentulousClause = isEdentulous
		? " Edentulous hint is true: expect missing crowns/roots and DO NOT invent teeth on a bare alveolar ridge."
		: "";
	if (topology === "hemi_jaw_left" || topology === "hemi_jaw_right") {
		const sideHint = topology === "hemi_jaw_left" ? "patient LEFT (Q2/Q3)" : "patient RIGHT (Q1/Q4)";
		return `FOV adaptation (${topology}): partial single-side volume covering ${sideHint}. Do NOT assume xNorm=500 is the midline — rely on visible side banners, anatomy, and jawTopologyHint. Do NOT fabricate contralateral teeth outside FOV.${edentulousClause}`;
	}
	if (topology === "maxilla_only") {
		return `FOV adaptation (maxilla_only): upper arch only. Do NOT fabricate mandible teeth (Q3/Q4). Standard bilateral radiological orientation applies: xNorm < 500 = patient RIGHT (Q1), xNorm > 500 = patient LEFT (Q2), neutral midline deadband 440..560.${edentulousClause}`;
	}
	if (topology === "mandible_only") {
		return `FOV adaptation (mandible_only): lower arch only. Do NOT fabricate maxilla teeth (Q1/Q2) or sinus findings. Standard bilateral radiological orientation applies: xNorm < 500 = patient RIGHT (Q4), xNorm > 500 = patient LEFT (Q3), neutral midline deadband 440..560.${edentulousClause}`;
	}
	return `Image-space L/R rule (full_both_jaws, standard radiological orientation): measure xNorm (0..1000) strictly inside the stated viewId/panelId; xNorm < 500 = patient RIGHT (Q1/Q4), xNorm > 500 = patient LEFT (Q2/Q3), neutral midline deadband 440..560.${edentulousClause}`;
}

/**
 * Builds the de-identified Pass A / V4.4 prompt dynamically from the submitted frames.
 * Zero PII, zero hardcoded model or vendor identifiers.
 */
export function buildDeidentifiedOpgPrompt(req: OpgMultimodalBatchRequestV1): string {
	const frameMeta = req.frames
		.map((f, idx) => {
			const refFrame =
				f.coordRefFrame ??
				req.coordRefFrame ??
				resolveDefaultCoordRefFrame(f.viewId, f.jawFocus);
			return `0${idx + 1}:${f.viewId} (${f.jawFocus}, ref=${refFrame}, ${f.widthPx}x${f.heightPx}px, ${f.mmPerPx}mm/px, Z=${f.centerZMm}mm, offset=${f.offsetMm}mm, trough=${f.troughThicknessMm}mm, grid=0..1000)`;
		})
		.join("; ");

	const uniqueViewIds = Array.from(new Set(req.frames.map((f) => f.viewId)));
	const hasInvertedPanelRisk = uniqueViewIds.includes("V3_OPG_MULTIWINDOW");
	const sheetGuideLines = uniqueViewIds.map(
		(id, idx) => `- ${String(idx + 1).padStart(2, "0")} ${SHEET_GUIDE_BY_VIEW_ID[id]}`,
	);

	const extraLines: string[] = [];
	if (req.axialLevelsMm && req.axialLevelsMm.length > 0) {
		extraLines.push(`Axial Z levels (mm): ${req.axialLevelsMm.join(", ")}.`);
	}
	if (req.coronalLevelsMm && req.coronalLevelsMm.length > 0) {
		extraLines.push(`Coronal Y levels (mm): ${req.coronalLevelsMm.join(", ")}.`);
	}
	if (req.crossSectionStations && req.crossSectionStations.length > 0) {
		const stationText = req.crossSectionStations
			.map((s) => `#${String(s.idx).padStart(2, "0")}(s=${s.sMm}mm${s.toothFdiHint ? `,~${s.toothFdiHint}` : ""})`)
			.join(", ");
		extraLines.push(`Cross-section stations: ${stationText}.`);
	}

	const polarityWarning = hasInvertedPanelRisk
		? "If any negative/inverted-polarity panel is present, ignore it when evaluating bone defects, cortical integrity, or maxillary sinus floors — inversion washes out sinus floors and creates false radiolucencies."
		: "Keep grayscale polarity strictly radiological (dense enamel/metal bright, air dark).";

	return [
		"You are a dental radiologist performing a Pass A structured CBCT panoramic/orthogonal grounding readout (strictly advisory, zero PII).",
		`Jaw topology hint: ${req.jawTopologyHint}. Edentulous hint: ${req.isEdentulousHint}.`,
		`Frames (${req.frames.length}): ${frameMeta}.`,
		`Diagnostic sheet guide (${uniqueViewIds.length} active view types):`,
		...sheetGuideLines,
		...extraLines,
		"Mandatory systematic protocol (Pass A / V4.4):",
		"1) Echo-First orientation: FIRST transcribe the visible left and right margin/corner orientation banners verbatim into echoBanners: { leftBanner, rightBanner } (e.g. 'PATIENT RIGHT' / 'PATIENT LEFT'; use empty string if not visible). Do not guess or swap labels.",
		`2) ${buildFovOrientationRule(req.jawTopologyHint, req.isEdentulousHint)} Always set both viewId (exact frame ID from the list above) and panelId (sub-panel or same viewId) so (0..1000) integer coordinates unambiguously belong to one frame/panel. Never output 0..1 unit floats.`,
		"3) INTERCALATED_GAP rule (anti-priming): record a zone in edentulousZones ONLY when an empty alveolar gap is bordered by visible teeth on BOTH mesial and distal sides and confirmed across available views (OPG AND axial when both are supplied). Missing third molars (8s in a normal 7-tooth quadrant) are NOT an edentulous defect. edentulousZones: [] is completely normal for an intact arch.",
		"4) Invariant & quadrant consistency: every present/root_fragment/implant tooth MUST stay disjoint from edentulousZones (present ∩ edentulousZones = ∅). Set selfCheckNoContradictions honestly (true only if verified disjoint). Fill quadrants (Q1..Q4) with { declaredCount, teeth } matching the exact FDI teeth listed.",
		`5) Artifact physics: beam hardening and metal scatter (bright halos or dark streaks adjacent to fillings, crowns, posts, or bridges) are NOT caries or root fractures. Partial volume or teeth falling outside a thin focal trough are NOT cysts or bone loss. ${polarityWarning}`,
		"6) No eyeballed millimeter measurements: NEVER estimate millimeter distances (bone height, width, sinus floor margin, or canal clearance) from the JPEG ruler or grid. Set requiresDoctor3dMeasurement: true so clinicians measure strictly on 3D DICOM voxels.",
		"7) Output strictly valid JSON with keys: echoBanners ({ leftBanner, rightBanner }), selfCheckNoContradictions (boolean), quadrants ({ Q1..Q4: { declaredCount, teeth } }), edentulousZones (string[] of FDI ranges or []), detectedTeeth (array of { fdiCode, jaw, presenceStatus, confidence, xNorm, yNorm, viewId, panelId, coordRefFrame, bboxNorm, normalOffsetMm, findingsRu, needsHighResSlicer }), edentulousZonesRu (string[]), clinicalSummaryRu (calm clinical Russian, zero technical/vendor/model jargon, zero prices or brands), requiresDoctor3dMeasurement (true).",
		"8) bboxNorm must be [x1, y1, x2, y2] in 0..1000 integers around the tooth or finding; normalOffsetMm is +buccal / -lingual mm (0 if centered or uncertain). Preserve each frame's coordRefFrame (full_opg, jaw_zoom_maxilla, jaw_zoom_mandible, axial_maxilla, axial_mandible, aligned_stack_strip, regional_tile_right_posterior, regional_tile_anterior, regional_tile_left_posterior, crestal_bone_axial) and never mix Y values across zoom, regional tile, and full frames. Set needsHighResSlicer=true only where orthogonal 1-2mm cross-sections are needed (bone defects, implant sites, root lesions).",
	].join("\n");
}

function inferJawFromQuadrant(quadrant: number): "maxilla" | "mandible" {
	return quadrant === 1 || quadrant === 2 || quadrant === 5 || quadrant === 6
		? "maxilla"
		: "mandible";
}

function mapPresenceStatusForScout(
	rawStatus: string | undefined,
): { status: ScoutDetectedTooth["presenceStatus"]; extraNoteRu?: string; forceSlicer?: boolean } | null {
	const normalized = rawStatus?.trim().toLowerCase() ?? "present";
	if (normalized === "present" || normalized === "restored" || normalized === "endo") {
		return { status: "present" };
	}
	if (normalized === "missing") return { status: "missing" };
	if (normalized === "pontic") {
		return { status: "missing", extraNoteRu: "Промежуточная часть мостовидного протеза" };
	}
	if (normalized === "impacted") return { status: "impacted" };
	if (normalized === "implant") return { status: "implant" };
	if (normalized === "root_remnant" || normalized === "root_fragment") {
		return { status: "root_remnant" };
	}
	if (normalized === "uncertain") {
		return null;
	}
	return { status: "present", extraNoteRu: "Требуется уточнение статуса врачом", forceSlicer: true };
}

function isValidNormRange(v: number | undefined): v is number {
	return v !== undefined && Number.isFinite(v) && v >= 0 && v <= 1000;
}

function isValidBboxNorm(bbox: VlmBboxTuple | undefined): bbox is [number, number, number, number] {
	if (bbox === undefined) return false;
	return bbox.every((coord) => Number.isFinite(coord) && coord >= 0 && coord <= 1000);
}

function resolveOptionalViewId(
	viewId: string | undefined,
	panelId: string | undefined,
): OpgMultimodalViewId | undefined {
	if (viewId !== undefined) {
		const parsed = opgMultimodalViewIdSchema.safeParse(viewId);
		if (parsed.success) return parsed.data;
	}
	if (panelId !== undefined) {
		const parsed = opgMultimodalViewIdSchema.safeParse(panelId);
		if (parsed.success) return parsed.data;
	}
	return undefined;
}

function adaptSanityReportForTopology(
	report: CbctVlmSanityReport,
	jawTopologyHint: OpgMultimodalBatchRequestV1["jawTopologyHint"],
): CbctVlmSanityReport {
	if (!HEMI_JAW_TOPOLOGIES.has(jawTopologyHint)) {
		return report;
	}
	const filteredFlags = report.flags.filter(
		(flag) => flag !== "LR_INVERSION_DETECTED" && flag !== "ECHO_BANNER_MISMATCH",
	);
	if (filteredFlags.length === report.flags.length) {
		return report;
	}
	const filteredNotes = report.notesRu.filter(
		(note) =>
			!note.startsWith("Подозрение на зеркальный разворот сторон:") &&
			!note.startsWith("Подписи сторон на снимке расходятся с ориентацией кадра"),
	);
	return {
		...report,
		ok: filteredFlags.length === 0,
		needsReview: filteredFlags.length > 0,
		flags: filteredFlags,
		lrInversions: [],
		echoBannerMismatches: [],
		notesRu: filteredNotes,
	};
}

export interface GuardedCoordRefToothEntry {
	readonly fdiCode: number;
	readonly panelId: string;
	readonly coordRefFrame: CbctCoordRefFrame;
}

export interface GuardedEdentulousZoneEntry {
	readonly zoneFdiRange: string;
	readonly fdiCodes: readonly number[];
	readonly jaw: "maxilla" | "mandible";
	readonly viewId?: OpgMultimodalViewId | undefined;
	readonly panelId?: string | undefined;
	readonly xNorm?: number | undefined;
	readonly yNorm?: number | undefined;
	readonly coordRefFrame?: CbctCoordRefFrame | undefined;
}

export interface GuardedOpgSanityResult {
	readonly envelope: z.infer<typeof rawVlmOpgEnvelopeSchema>;
	readonly sanityReport: CbctVlmSanityReport;
	readonly teeth: ScoutDetectedTooth[];
	readonly hasSupernumerary: boolean;
	readonly droppedMalformedEntries: number;
	readonly invalidCoordScale: boolean;
	readonly hasSevereFlag: boolean;
	readonly needsDoctorReview: boolean;
	readonly sanityNotesRu: string[];
	readonly coordRefFrameByViewId: Record<string, CbctCoordRefFrame>;
	readonly coordRefFramesByTooth: GuardedCoordRefToothEntry[];
	readonly coordRefFrameWarningsRu: string[];
	readonly hasCoordRefFrameMismatch: boolean;
	readonly edentulousZonesStructured: GuardedEdentulousZoneEntry[];
	readonly rawPass2Modules: unknown;
}

/**
 * Softly parses raw VLM OPG JSON, runs all deterministic checks in cbctVlmSanityGuard,
 * normalizes 0..1 coordinates into 0..1000 BEFORE 3D projection, and preserves valid teeth
 * even when supernumerary or impossible FDI codes appear in the same batch.
 */
export function buildEffectiveSanityPayload(
	jsonObj: Record<string, unknown>,
	req: OpgMultimodalBatchRequestV1,
): GuardedOpgSanityResult | null {
	const envParsed = rawVlmOpgEnvelopeSchema.safeParse(jsonObj);
	if (!envParsed.success) return null;
	const envelope = envParsed.data;

	const rawTeeth: RawVlmToothEntry[] = [];
	const validRawOrder: RawVlmToothEntry[] = [];
	let droppedMalformedEntries = 0;

	for (const candidate of envelope.detectedTeeth) {
		const toothParsed = rawVlmToothEntrySchema.safeParse(candidate);
		if (!toothParsed.success) {
			droppedMalformedEntries += 1;
			continue;
		}
		const entry = toothParsed.data;
		rawTeeth.push(entry);
		const codeCheck = parseVlmToothCode(entry.fdiCode);
		if (codeCheck.ok) {
			validRawOrder.push(entry);
		}
	}

	const sanityTeeth: RawVlmToothItem[] = rawTeeth.map((entry) => {
		const panelLabel = entry.panelId ?? entry.viewId;
		return {
			fdiCode: entry.fdiCode,
			...(entry.presenceStatus !== undefined ? { presenceStatus: entry.presenceStatus } : {}),
			...(entry.xNorm !== undefined ? { xNorm: entry.xNorm } : {}),
			...(entry.yNorm !== undefined ? { yNorm: entry.yNorm } : {}),
			...(entry.bboxNorm !== undefined ? { bboxNorm: entry.bboxNorm } : {}),
			...(panelLabel !== undefined ? { panelId: panelLabel } : {}),
		};
	});

	const edentulousZones: Array<string | RawVlmEdentulousZone> =
		envelope.edentulousZones !== undefined
			? envelope.edentulousZones.map((zone) =>
					typeof zone === "string"
						? zone
						: {
								zoneFdiRange: zone.zoneFdiRange,
								...(zone.xNorm !== undefined ? { xNorm: zone.xNorm } : {}),
								...(zone.yNorm !== undefined ? { yNorm: zone.yNorm } : {}),
								...(zone.bboxNorm !== undefined ? { bboxNorm: zone.bboxNorm } : {}),
								...(zone.panelId !== undefined ? { panelId: zone.panelId } : {}),
							},
				)
			: envelope.edentulousZonesRu
					.map((item) => item.trim())
					.filter((item) => BARE_FDI_ZONE_RE.test(item));

	const quadrants: Partial<
		Record<CbctVlmQuadrantKey, { declaredCount: number; teeth?: readonly (string | number)[] | undefined }>
	> = {};
	if (envelope.quadrants) {
		const qKeys: readonly CbctVlmQuadrantKey[] = ["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8"];
		for (const qKey of qKeys) {
			const qEntry = envelope.quadrants[qKey];
			if (qEntry !== undefined) {
				quadrants[qKey] = {
					declaredCount: qEntry.declaredCount,
					...(qEntry.teeth !== undefined ? { teeth: qEntry.teeth } : {}),
				};
			}
		}
	}

	const sanityInput: CbctVlmSanityInput = {
		patientRightIsImageLeft: true,
		...(envelope.selfCheckNoContradictions !== undefined
			? { selfCheckNoContradictions: envelope.selfCheckNoContradictions }
			: {}),
		teeth: sanityTeeth,
		...(edentulousZones.length > 0 ? { edentulousZones } : {}),
		...(Object.keys(quadrants).length > 0 ? { quadrants } : {}),
		...(envelope.echoBanners !== undefined ? { echoBanners: envelope.echoBanners } : {}),
	};

	const sanityReport = adaptSanityReportForTopology(
		runCbctVlmSanityGuard(sanityInput),
		req.jawTopologyHint,
	);

	const invalidCoordScale =
		sanityReport.coordScaleDetected === "mixed_invalid" ||
		sanityReport.coordScaleDetected === "out_of_range";

	const coordRefFrameByViewId: Record<string, CbctCoordRefFrame> = {};
	for (const frame of req.frames) {
		coordRefFrameByViewId[frame.viewId] =
			frame.coordRefFrame ??
			req.coordRefFrame ??
			resolveDefaultCoordRefFrame(frame.viewId, frame.jawFocus);
	}
	const coordRefFrameWarningsRu: string[] = [];
	const coordRefFramesByTooth: GuardedCoordRefToothEntry[] = [];
	const refsByPanel = new Map<string, Set<CbctCoordRefFrame>>();
	const recordPanelRef = (panelId: string, ref: CbctCoordRefFrame) => {
		const set = refsByPanel.get(panelId) ?? new Set<CbctCoordRefFrame>();
		set.add(ref);
		refsByPanel.set(panelId, set);
	};

	const teeth: ScoutDetectedTooth[] = [];
	let hasSupernumerary = false;
	let hasUncertainOmitted = false;

	for (let i = 0; i < sanityReport.parsedTeeth.length; i += 1) {
		const sanitized = sanityReport.parsedTeeth[i];
		const rawEntry = validRawOrder[i];
		if (!sanitized || !rawEntry) continue;
		if (sanitized.rawLabel !== String(rawEntry.fdiCode).trim()) continue;
		if (sanitized.isSupernumerary) hasSupernumerary = true;

		const mappedStatus = mapPresenceStatusForScout(rawEntry.presenceStatus);
		if (mappedStatus === null) {
			hasUncertainOmitted = true;
			continue;
		}
		if (!isValidNormRange(sanitized.xNorm) || !isValidNormRange(sanitized.yNorm)) {
			continue;
		}

		const findings = (rawEntry.findingsRu ?? [])
			.map((s) => sanitizeVisionClinicalText(s))
			.filter((s) => s.length > 0);
		if (sanitized.isSupernumerary) {
			findings.push(`Возможный сверхкомплектный элемент рядом с зубом ${sanitized.numericFdi}`);
		}
		if (mappedStatus.extraNoteRu) {
			findings.push(mappedStatus.extraNoteRu);
		}
		const trimmedFindings = findings.slice(0, 8);
		const viewId = resolveOptionalViewId(rawEntry.viewId, rawEntry.panelId);
		const validBbox = isValidBboxNorm(sanitized.bboxNorm) ? sanitized.bboxNorm : undefined;
		const resolvedPanelId = rawEntry.panelId ?? viewId ?? "unknown";
		const expectedFrameRef = viewId ? coordRefFrameByViewId[viewId] : req.coordRefFrame;
		let toothRefFrame: CbctCoordRefFrame | undefined = expectedFrameRef;
		if (rawEntry.coordRefFrame !== undefined) {
			const parsedRef = cbctCoordRefFrameSchema.safeParse(rawEntry.coordRefFrame);
			if (!parsedRef.success) {
				coordRefFrameWarningsRu.push(
					`Зуб ${sanitized.numericFdi}: неизвестная система координат «${rawEntry.coordRefFrame}».`,
				);
			} else {
				toothRefFrame = parsedRef.data;
				if (expectedFrameRef !== undefined && parsedRef.data !== expectedFrameRef) {
					coordRefFrameWarningsRu.push(
						`Зуб ${sanitized.numericFdi}: система координат «${parsedRef.data}» не совпадает с кадром ${viewId} («${expectedFrameRef}»).`,
					);
				}
			}
		}
		if (toothRefFrame !== undefined) {
			coordRefFramesByTooth.push({
				fdiCode: sanitized.numericFdi,
				panelId: resolvedPanelId,
				coordRefFrame: toothRefFrame,
			});
			recordPanelRef(resolvedPanelId, toothRefFrame);
		}

		const candidateTooth = scoutDetectedToothSchema.safeParse({
			fdiCode: sanitized.numericFdi,
			jaw: rawEntry.jaw ?? inferJawFromQuadrant(sanitized.quadrant),
			presenceStatus: mappedStatus.status,
			confidence: rawEntry.confidence ?? 0.5,
			xNorm: sanitized.xNorm,
			yNorm: sanitized.yNorm,
			...(viewId !== undefined ? { viewId } : {}),
			...(validBbox !== undefined ? { bboxNorm: validBbox } : {}),
			...(rawEntry.normalOffsetMm !== undefined ? { normalOffsetMm: rawEntry.normalOffsetMm } : {}),
			findingsRu: trimmedFindings,
			needsHighResSlicer: Boolean(rawEntry.needsHighResSlicer || mappedStatus.forceSlicer),
		});
		if (candidateTooth.success) {
			teeth.push(candidateTooth.data);
		}
	}

	const edentulousZonesStructured: GuardedEdentulousZoneEntry[] = [];
	const scaleFactor = sanityReport.coordScaleNormalized ? 1000 : 1;
	for (let zoneIdx = 0; zoneIdx < edentulousZones.length; zoneIdx += 1) {
		const rawZone = edentulousZones[zoneIdx];
		if (!rawZone) continue;
		const zoneLabel = typeof rawZone === "string" ? rawZone : rawZone.zoneFdiRange;
		const expanded = expandEdentulousZoneFdi(zoneLabel);
		const firstFdi = expanded.fdiCodes[0];
		if (firstFdi === undefined) continue;
		const panelId = typeof rawZone === "string" ? undefined : rawZone.panelId;
		const viewId = resolveOptionalViewId(undefined, panelId);
		const expectedFrameRef = viewId ? coordRefFrameByViewId[viewId] : req.coordRefFrame;
		const rawEnvelopeZone = envelope.edentulousZones?.[zoneIdx];
		const rawEntryZone =
			rawEnvelopeZone !== undefined && typeof rawEnvelopeZone !== "string"
				? rawEnvelopeZone
				: undefined;
		let zoneRefFrame: CbctCoordRefFrame | undefined = expectedFrameRef;
		if (rawEntryZone?.coordRefFrame !== undefined) {
			const parsedRef = cbctCoordRefFrameSchema.safeParse(rawEntryZone.coordRefFrame);
			if (!parsedRef.success) {
				coordRefFrameWarningsRu.push(
					`Беззубый участок ${zoneLabel}: неизвестная система координат «${rawEntryZone.coordRefFrame}».`,
				);
			} else {
				zoneRefFrame = parsedRef.data;
				if (expectedFrameRef !== undefined && parsedRef.data !== expectedFrameRef) {
					coordRefFrameWarningsRu.push(
						`Беззубый участок ${zoneLabel}: система координат «${parsedRef.data}» не совпадает с кадром ${viewId} («${expectedFrameRef}»).`,
					);
				}
			}
		}
		if (panelId && zoneRefFrame) {
			recordPanelRef(panelId, zoneRefFrame);
		}
		const xScaled =
			typeof rawZone === "string" || rawZone.xNorm === undefined
				? undefined
				: Math.round(rawZone.xNorm * scaleFactor);
		const yScaled =
			typeof rawZone === "string" || rawZone.yNorm === undefined
				? undefined
				: Math.round(rawZone.yNorm * scaleFactor);
		edentulousZonesStructured.push({
			zoneFdiRange: zoneLabel,
			fdiCodes: [...expanded.fdiCodes],
			jaw: inferJawFromQuadrant(Math.floor(firstFdi / 10)),
			...(viewId !== undefined ? { viewId } : {}),
			...(panelId !== undefined ? { panelId } : {}),
			...(isValidNormRange(xScaled) ? { xNorm: xScaled } : {}),
			...(isValidNormRange(yScaled) ? { yNorm: yScaled } : {}),
			...(zoneRefFrame !== undefined ? { coordRefFrame: zoneRefFrame } : {}),
		});
	}

	for (const [panelId, refs] of refsByPanel.entries()) {
		if (refs.size > 1) {
			coordRefFrameWarningsRu.push(
				`Панель ${panelId} смешивает разные системы координат (${Array.from(refs).join(", ")}) — вертикальная привязка требует проверки.`,
			);
		}
	}
	const hasCoordRefFrameMismatch = coordRefFrameWarningsRu.length > 0;

	const sanityNotesRu = [...sanityReport.notesRu, ...coordRefFrameWarningsRu];
	if (hasSupernumerary) {
		sanityNotesRu.push("Обнаружена метка возможного сверхкомплектного зуба — перепроверьте область по срезам.");
	}
	if (hasUncertainOmitted) {
		sanityNotesRu.push("Элементы с неопределённым статусом исключены из основной формулы и оставлены для ручной проверки.");
	}
	if (droppedMalformedEntries > 0) {
		sanityNotesRu.push(`Пропущено ${droppedMalformedEntries} неполных записей зубов — остальная разметка сохранена.`);
	}

	const hasSevereFlag = sanityReport.flags.some((flag) => SEVERE_SANITY_FLAGS.has(flag));
	const needsDoctorReview =
		sanityReport.needsReview ||
		hasSupernumerary ||
		hasUncertainOmitted ||
		droppedMalformedEntries > 0 ||
		hasCoordRefFrameMismatch;

	return {
		envelope,
		sanityReport,
		teeth,
		hasSupernumerary,
		droppedMalformedEntries,
		invalidCoordScale,
		hasSevereFlag,
		needsDoctorReview,
		sanityNotesRu,
		coordRefFrameByViewId,
		coordRefFramesByTooth,
		coordRefFrameWarningsRu,
		hasCoordRefFrameMismatch,
		edentulousZonesStructured,
		rawPass2Modules: envelope.pass2Modules,
	};
}

export function resolveOpgConfidenceScore(params: {
	readonly degradedFallback: boolean;
	readonly hasSevereSanityFlag: boolean;
	readonly needsDoctorReview: boolean;
}): string {
	if (params.hasSevereSanityFlag) return "0.450";
	if (params.degradedFallback) return "0.550";
	if (params.needsDoctorReview) return "0.620";
	return "0.860";
}
