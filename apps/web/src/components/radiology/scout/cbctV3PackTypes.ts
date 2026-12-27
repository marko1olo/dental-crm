/**
 * cbctV3PackTypes.ts — Layer 0/1 types & pure spatial/histogram helpers for V3.1 CBCT Diagnostic Pack.
 * Zero DOM/Node native imports.
 */

import { orientArchOutwardNormal } from "@dental/shared/radiology";
import type { CbctVoxelVolume } from "../cbctMprMath";
import type { DentalArchCurve } from "../dentalCurveEngine";

export type CbctV3PackPreset = "fast_4" | "deep_6";

export type CbctV3SheetId =
	| "OPG_MULTIWINDOW_02MM"
	| "OPG_BUCCAL_LINGUAL_SINUS"
	| "AXIAL_ZSTACK_4X2"
	| "CORONAL_STACK_2X2"
	| "ARCH_CROSS_SECTIONS_4X4"
	| "SCOUT_ARCH_MAP_CS_TICKS";

export interface CbctV3PanelHistogramStats {
	readonly id: string;
	readonly min: number;
	readonly p05: number;
	readonly p50: number;
	readonly p95: number;
	readonly max: number;
	readonly pctZero: number;
	readonly pctClip255: number;
}

export interface CbctV3CrossSectionStation {
	readonly idx: number;
	readonly sMm: number;
	readonly toothFdiHint: string;
	readonly xMm: number;
	readonly yMm: number;
	readonly buccalX: number;
	readonly buccalY: number;
}

export interface CbctV3DiagnosticSheet {
	readonly id: CbctV3SheetId;
	readonly index: number;
	readonly labelRu: string;
	readonly mimeType: "image/jpeg" | "image/png";
	readonly base64: string;
	readonly widthPx: number;
	readonly heightPx: number;
	readonly approxBytes: number;
	readonly mmPerPx: number;
	readonly gridCols: number;
	readonly gridRows: number;
	readonly panelStats: readonly CbctV3PanelHistogramStats[];
}

export interface CbctV3DiagnosticPack {
	readonly version: "v3.1";
	readonly preset: CbctV3PackPreset;
	readonly sheets: readonly CbctV3DiagnosticSheet[];
	readonly totalApproxBytes: number;
	readonly alignedOpgWidthPx: number;
	readonly alignedOpgHeightPx: number;
	readonly alignedOpgMmPerPx: number;
	readonly maxillaPlaneZMm: number | null;
	readonly mandiblePlaneZMm: number | null;
	readonly axialLevelsMm: readonly number[];
	readonly coronalLevelsMm: readonly number[];
	readonly crossSectionStations: readonly CbctV3CrossSectionStation[];
	readonly disclaimerRu: string;
}

export interface BuildCbctV3PackOptions {
	readonly preset?: CbctV3PackPreset | undefined;
	readonly existingMaxillaArch?: DentalArchCurve | undefined;
	readonly existingMandibleArch?: DentalArchCurve | undefined;
	readonly opgPixelSpacingMm?: number | undefined;
	readonly jpegQuality?: number | undefined;
	readonly maxBytesPerSheet?: number | undefined;
	readonly preferPng?: boolean | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface SheetPanelSpec {
	readonly id: string;
	readonly titleRu: string;
	readonly titleAscii: string;
	readonly subtitle: string;
	readonly rgba: Uint8ClampedArray;
	readonly width: number;
	readonly height: number;
	readonly drawGrid: boolean;
	readonly leftLabel?: string | undefined;
	readonly rightLabel?: string | undefined;
	readonly mmPerPx?: number | undefined;
	readonly footerRightRu?: string | undefined;
	readonly footerRightAscii?: string | undefined;
}

export interface ArchMapOverlaySpec {
	readonly splinePointsMm: DentalArchCurve["splinePointsMm"];
	readonly stations: readonly CbctV3CrossSectionStation[];
	readonly roiMinX: number;
	readonly roiMinY: number;
	readonly roiSpanX: number;
	readonly roiSpanY: number;
}

export interface ComposeSheetInput {
	readonly sheetTitleRu: string;
	readonly sheetSubtitleRu: string;
	readonly columns: number;
	readonly rows: number;
	readonly cellWidthPx: number;
	readonly cellHeightPx: number;
	readonly compact?: boolean | undefined;
	readonly panels: readonly SheetPanelSpec[];
	readonly archMapOverlay?: ArchMapOverlaySpec | undefined;
	readonly jpegQuality: number;
	readonly maxBytesPerSheet: number;
	readonly preferPng: boolean;
}

export interface ComposedSheetImage {
	readonly base64: string;
	readonly mimeType: "image/jpeg" | "image/png";
	readonly widthPx: number;
	readonly heightPx: number;
	readonly approxBytes: number;
}

export const DEFAULT_MAX_SHEET_BYTES = 600 * 1024;
export const DEFAULT_JPEG_QUALITY = 0.9;

export function throwIfAborted(signal?: AbortSignal): void {
	if (signal?.aborted) {
		throw new DOMException("Формирование пакета срезов отменено", "AbortError");
	}
}

export function computePanelHistogramStats(id: string, rgba: Uint8ClampedArray): CbctV3PanelHistogramStats {
	const hist = new Int32Array(256);
	const total = Math.floor(rgba.length / 4);
	let min = 255;
	let max = 0;
	for (let i = 0; i < total; i++) {
		const v = rgba[i * 4] ?? 0;
		hist[v] = (hist[v] ?? 0) + 1;
		if (v < min) min = v;
		if (v > max) max = v;
	}
	const q = (frac: number): number => {
		const target = total * frac;
		let acc = 0;
		for (let i = 0; i < 256; i++) {
			acc += hist[i] ?? 0;
			if (acc >= target) return i;
		}
		return 255;
	};
	return {
		id,
		min,
		p05: q(0.05),
		p50: q(0.5),
		p95: q(0.95),
		max,
		pctZero: Number((((hist[0] ?? 0) * 100) / Math.max(1, total)).toFixed(2)),
		pctClip255: Number((((hist[255] ?? 0) * 100) / Math.max(1, total)).toFixed(2)),
	};
}

export function mipToGrayRgba(
	data: Float32Array,
	width: number,
	height: number,
	windowWidth: number,
	windowLevel: number,
	gamma = 1.0,
): Uint8ClampedArray {
	const rgba = new Uint8ClampedArray(width * height * 4);
	const low = windowLevel - windowWidth / 2;
	const invW = 1 / Math.max(1, windowWidth);
	for (let i = 0; i < width * height; i++) {
		const hu = data[i] ?? -1000;
		let t = Math.max(0, Math.min(1, (hu - low) * invW));
		if (gamma !== 1.0) t = Math.pow(t, gamma);
		const v = Math.round(t * 255);
		const o = i * 4;
		rgba[o] = v;
		rgba[o + 1] = v;
		rgba[o + 2] = v;
		rgba[o + 3] = 255;
	}
	return rgba;
}

export function cropRgba(
	src: Uint8ClampedArray,
	srcW: number,
	srcH: number,
	x0: number,
	y0: number,
	cropW: number,
	cropH: number,
): { rgba: Uint8ClampedArray; width: number; height: number } {
	const sx0 = Math.max(0, Math.min(srcW - 1, Math.round(x0)));
	const sy0 = Math.max(0, Math.min(srcH - 1, Math.round(y0)));
	const w = Math.max(1, Math.min(srcW - sx0, Math.round(cropW)));
	const h = Math.max(1, Math.min(srcH - sy0, Math.round(cropH)));
	const out = new Uint8ClampedArray(w * h * 4);
	for (let y = 0; y < h; y++) {
		const sOff = ((sy0 + y) * srcW + sx0) * 4;
		const dOff = y * w * 4;
		out.set(src.subarray(sOff, sOff + w * 4), dOff);
	}
	return { rgba: out, width: w, height: h };
}

export const orientOutwardNormal = orientArchOutwardNormal;

export function estimateBase64Bytes(base64: string): number {
	const pad = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
	return Math.max(0, Math.floor((base64.length * 3) / 4) - pad);
}

export function computeVolumeZBounds(volume: CbctVoxelVolume): { zLo: number; zHi: number; physZ: number } {
	const spZ = Math.abs(volume.spacingMm.z || 0.25);
	const zA = volume.originMm.z;
	const zB = volume.originMm.z + Math.max(0, volume.dimensions.depth - 1) * spZ;
	const zLo = Math.min(zA, zB);
	const zHi = Math.max(zA, zB);
	return { zLo, zHi, physZ: Math.max(1, zHi - zLo) };
}

export function computeDentalRoiBounds(volume: CbctVoxelVolume, arch: DentalArchCurve): {
	x0: number;
	y0: number;
	w: number;
	h: number;
	roiMinX: number;
	roiMinY: number;
	roiSpanX: number;
	roiSpanY: number;
} {
	const spX = volume.spacingMm.x || 0.25;
	const spY = volume.spacingMm.y || 0.25;
	const pts = arch.anchors.length > 0 ? arch.anchors.map((a) => a.positionMm) : arch.splinePointsMm;
	let minX = -52;
	let maxX = 52;
	let minY = -62;
	let maxY = 34;
	if (pts.length > 0) {
		let ax0 = Number.POSITIVE_INFINITY;
		let ax1 = Number.NEGATIVE_INFINITY;
		let ay0 = Number.POSITIVE_INFINITY;
		let ay1 = Number.NEGATIVE_INFINITY;
		for (const p of pts) {
			if (p.x < ax0) ax0 = p.x;
			if (p.x > ax1) ax1 = p.x;
			if (p.y < ay0) ay0 = p.y;
			if (p.y > ay1) ay1 = p.y;
		}
		const padX = Math.max(18, (104 - (ax1 - ax0)) * 0.5);
		const padY = Math.max(16, (96 - (ay1 - ay0)) * 0.5);
		minX = ax0 - padX;
		maxX = ax1 + padX;
		minY = ay0 - padY;
		maxY = ay1 + padY;
	}
	const volMinX = volume.originMm.x;
	const volMinY = volume.originMm.y;
	const x0 = Math.max(0, Math.min(volume.dimensions.width - 16, Math.round((minX - volMinX) / spX)));
	const y0 = Math.max(0, Math.min(volume.dimensions.height - 16, Math.round((minY - volMinY) / spY)));
	const x1 = Math.max(x0 + 16, Math.min(volume.dimensions.width, Math.round((maxX - volMinX) / spX)));
	const y1 = Math.max(y0 + 16, Math.min(volume.dimensions.height, Math.round((maxY - volMinY) / spY)));
	const w = x1 - x0;
	const h = y1 - y0;
	return {
		x0,
		y0,
		w,
		h,
		roiMinX: volMinX + x0 * spX,
		roiMinY: volMinY + y0 * spY,
		roiSpanX: w * spX,
		roiSpanY: h * spY,
	};
}

export function computeAdaptiveAxialLevels(volume: CbctVoxelVolume, occlusalMidZ: number): number[] {
	const { zLo, zHi, physZ } = computeVolumeZBounds(volume);
	const margin = Math.min(3.0, physZ * 0.08);
	const usableLo = zLo + margin;
	const usableHi = zHi - margin;
	const baseOffsets = [22, 18, 12, 7, 1, -5, -12, -20];
	const spanTarget = 42;
	const scale = Math.min(1, Math.max(0.35, (usableHi - usableLo) / spanTarget));
	return baseOffsets.map((off) => {
		const raw = occlusalMidZ + off * scale;
		return Number(Math.max(usableLo, Math.min(usableHi, raw)).toFixed(1));
	});
}

export function computeAdaptiveCoronalLevels(volume: CbctVoxelVolume, arch: DentalArchCurve): Array<{
	y: number;
	labelRu: string;
	labelAscii: string;
	noteRu: string;
}> {
	const spY = volume.spacingMm.y || 0.25;
	const volMinY = volume.originMm.y + 2.5;
	const volMaxY = volume.originMm.y + Math.max(1, volume.dimensions.height - 1) * spY - 2.5;
	const clampY = (y: number) => Number(Math.max(volMinY, Math.min(volMaxY, y)).toFixed(1));

	const byFdi = new Map<string, number>();
	for (const a of arch.anchors) {
		byFdi.set(a.toothFdi, a.positionMm.y);
	}
	const avg = (vals: readonly (number | undefined)[], fallback: number) => {
		const ok = vals.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
		return ok.length > 0 ? ok.reduce((s, v) => s + v, 0) / ok.length : fallback;
	};
	const allYs = arch.anchors.map((a) => a.positionMm.y);
	const yMin = allYs.length > 0 ? Math.min(...allYs) : -44;
	const yMax = allYs.length > 0 ? Math.max(...allYs) : 0;
	const span = Math.max(12, yMax - yMin);

	const frontY = clampY(avg([byFdi.get("42"), byFdi.get("32"), byFdi.get("12"), byFdi.get("22")], yMin + span * 0.08) + 1.5);
	const premolarY = clampY(avg([byFdi.get("45"), byFdi.get("35"), byFdi.get("15"), byFdi.get("25"), byFdi.get("44"), byFdi.get("34")], yMin + span * 0.45));
	const molarY = clampY(avg([byFdi.get("46"), byFdi.get("36"), byFdi.get("16"), byFdi.get("26")], yMin + span * 0.7));
	const distalY = clampY(avg([byFdi.get("47"), byFdi.get("37"), byFdi.get("17"), byFdi.get("27")], yMin + span * 0.88) + 2.5);

	return [
		{ y: frontY, labelRu: "1. Фронт", labelAscii: "1. FRONT", noteRu: "Резцы, полость носа" },
		{ y: premolarY, labelRu: "2. Премоляры", labelAscii: "2. PREMOLARS", noteRu: "Премоляры, ментальные отв." },
		{ y: molarY, labelRu: "3. Моляры", labelAscii: "3. MOLARS", noteRu: "Пазухи, 16/26, 46/36" },
		{ y: distalY, labelRu: "4. Дистал", labelAscii: "4. DISTAL", noteRu: "Дистальные моляры, ветви" },
	];
}
