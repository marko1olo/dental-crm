/**
 * cbctV3DiagnosticPackBuilder.ts — Layer 5 Facade for Browser-safe V3.1 CBCT Diagnostic Sheet Pack.
 *
 * Produces either:
 * - `"fast_4"` (4 sheets): Multi-Window OPG (0.2 mm/px), Aligned Buccal/Lingual/MIP/Soft-Sinus,
 *   4×2 Axial Z-Stack, 2×2 Isotropic Coronal Stack.
 * - `"deep_6"` (6 sheets): All 4 fast sheets + 4×4 (16) orthogonal arch cross-sections (`28×54 mm`,
 *   1.8 mm 5-sample tangent slab) + 1×1 Axial Arch Map with numbered ticks `1..16`.
 *
 * Zero Node-only dependencies (`sharp`/`fs`). Decomposed per `/decomposer` into strict DAG modules:
 * `cbctV3PackTypes` -> `cbctV3Canvas2dComposer` -> `cbctV3RgbaFallbackComposer` -> `cbctV3SheetBuilders`.
 */

import { DEFAULT_CBCT_SCOUT_DISCLAIMER_RU } from "@dental/shared/radiology";
import { autoDetectDentalArch, calibrateVolumeFromCbct } from "../cbctAutoArchEngine";
import type { CbctVoxelVolume } from "../cbctMprMath";
import {
	DEFAULT_JPEG_QUALITY,
	DEFAULT_MAX_SHEET_BYTES,
	computeDentalRoiBounds,
	computePanelHistogramStats,
	computeVolumeZBounds,
	throwIfAborted,
	type BuildCbctV3PackOptions,
	type CbctV3CrossSectionStation,
	type CbctV3DiagnosticPack,
	type CbctV3DiagnosticSheet,
	type CbctV3PackPreset,
} from "./cbctV3PackTypes";
import {
	buildAxialZStackSheet,
	buildCoronalStackSheet,
	buildCrossSectionsAndArchMapSheets,
	buildOpgBuccalLingualSinusSheet,
	buildOpgMultiwindowSheet,
	type V3SheetRenderContext,
} from "./cbctV3SheetBuilders";

export type {
	BuildCbctV3PackOptions,
	CbctV3CrossSectionStation,
	CbctV3DiagnosticPack,
	CbctV3DiagnosticSheet,
	CbctV3PackPreset,
	CbctV3PanelHistogramStats,
	CbctV3SheetId,
} from "./cbctV3PackTypes";
export { computePanelHistogramStats };

/**
 * Builds the approved V3.1 CBCT diagnostic pack (`fast_4` or `deep_6`) strictly in-memory
 * without Node native dependencies (`sharp`). Reuses all SSOT CBCT reconstruction engines.
 */
export async function buildCbctV3DiagnosticPack(
	volume: CbctVoxelVolume,
	options: BuildCbctV3PackOptions = {},
): Promise<CbctV3DiagnosticPack> {
	throwIfAborted(options.signal);
	const preset: CbctV3PackPreset = options.preset ?? "fast_4";
	const jpegQuality = options.jpegQuality ?? DEFAULT_JPEG_QUALITY;
	const maxBytesPerSheet = options.maxBytesPerSheet ?? DEFAULT_MAX_SHEET_BYTES;
	const preferPng = options.preferPng === true;

	const calibration = calibrateVolumeFromCbct(volume);
	const maxillaArch = options.existingMaxillaArch ?? autoDetectDentalArch(volume, "maxilla");
	const mandibleArch = options.existingMandibleArch ?? autoDetectDentalArch(volume, "mandible");
	throwIfAborted(options.signal);

	const { zLo, zHi, physZ } = computeVolumeZBounds(volume);
	const rawMaxZ = maxillaArch.planeZMm ?? zLo + physZ * 0.62;
	const rawMandZ = mandibleArch.planeZMm ?? zLo + physZ * 0.38;
	const occlusalMidZ = Number(((Math.max(rawMaxZ, rawMandZ) + Math.min(rawMaxZ, rawMandZ)) * 0.5).toFixed(2));

	const alignedStepMm = options.opgPixelSpacingMm ?? 0.2;
	const fullHeightMm = Math.min(74, Math.max(24, physZ * 0.95));
	const alignedCenterZ = Number(
		Math.max(zLo + fullHeightMm * 0.5, Math.min(zHi - fullHeightMm * 0.5, occlusalMidZ)).toFixed(2),
	);
	const alignedWidthPx = Math.max(
		320,
		Math.min(860, Math.round((Math.max(40, mandibleArch.totalArcLengthMm) + 28) / alignedStepMm)),
	);
	const alignedHeightPx = Math.max(120, Math.round(fullHeightMm / alignedStepMm));

	const ctx: V3SheetRenderContext = {
		volume,
		mandibleArch,
		calibration,
		zLo,
		zHi,
		physZ,
		occlusalMidZ,
		alignedStepMm,
		fullHeightMm,
		alignedCenterZ,
		alignedWidthPx,
		alignedHeightPx,
		jpegQuality,
		maxBytesPerSheet,
		preferPng,
	};

	const sheets: CbctV3DiagnosticSheet[] = [];
	sheets.push(await buildOpgMultiwindowSheet(ctx));
	throwIfAborted(options.signal);

	sheets.push(await buildOpgBuccalLingualSinusSheet(ctx));
	throwIfAborted(options.signal);

	const roi = computeDentalRoiBounds(volume, mandibleArch);
	const axial = await buildAxialZStackSheet(ctx, roi);
	sheets.push(axial.sheet);
	throwIfAborted(options.signal);

	const coronal = await buildCoronalStackSheet(ctx, roi);
	sheets.push(coronal.sheet);

	let crossSectionStations: CbctV3CrossSectionStation[] = [];
	if (preset === "deep_6") {
		throwIfAborted(options.signal);
		const deep = await buildCrossSectionsAndArchMapSheets(ctx, roi, throwIfAborted, options.signal);
		crossSectionStations = deep.crossSectionStations;
		sheets.push(deep.crossSectionsSheet);
		sheets.push(deep.archMapSheet);
	}

	const totalApproxBytes = sheets.reduce((sum, s) => sum + s.approxBytes, 0);
	return {
		version: "v3.1",
		preset,
		sheets,
		totalApproxBytes,
		alignedOpgWidthPx: alignedWidthPx,
		alignedOpgHeightPx: alignedHeightPx,
		alignedOpgMmPerPx: alignedStepMm,
		maxillaPlaneZMm: maxillaArch.planeZMm ?? null,
		mandiblePlaneZMm: mandibleArch.planeZMm ?? null,
		axialLevelsMm: axial.axialLevelsMm,
		coronalLevelsMm: coronal.coronalLevelsMm,
		crossSectionStations,
		disclaimerRu: DEFAULT_CBCT_SCOUT_DISCLAIMER_RU,
	};
}
