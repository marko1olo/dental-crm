/**
 * cbctV3DiagnosticPackBuilder.ts — Browser-safe V3.1 CBCT Diagnostic Sheet Pack builder.
 *
 * Produces either:
 * - `"fast_4"` (4 sheets): Multi-Window OPG (0.2 mm/px), Aligned Buccal/Lingual/MIP/Soft-Sinus,
 *   4×2 Axial Z-Stack, 2×2 Isotropic Coronal Stack.
 * - `"deep_6"` (6 sheets): All 4 fast sheets + 4×4 (16) orthogonal arch cross-sections (`28×54 mm`,
 *   1.8 mm 5-sample tangent slab) + 1×1 Axial Arch Map with numbered ticks `1..16`.
 *
 * Zero Node-only dependencies (`sharp`/`fs`). Uses `OffscreenCanvas` / `HTMLCanvasElement` JPEG
 * encoding (`q=0.90`) in browsers & workers, with automatic pure-TS `fflate` PNG fallback in Node.
 */

import { DEFAULT_CBCT_SCOUT_DISCLAIMER_RU } from "@dental/shared/radiology";
import {
	autoDetectDentalArch,
	calibrateVolumeFromCbct,
	extractAxialMIPSlab,
} from "../cbctAutoArchEngine";
import {
	DEFAULT_OBLIQUE_ROTATION,
	extractObliqueMprSlice,
	type CbctVoxelVolume,
} from "../cbctMprMath";
import {
	applyPanoramicLocalContrastRgba,
	calculateArchTangentsAndNormals,
	extractSingleCrossSectionSlice,
	reconstructPanoramicView,
	type DentalArchCurve,
} from "../dentalCurveEngine";
import {
	encodeRgbaToBase64Png,
	getCollagePanelChromePx,
	renderPanelsCollageRgba,
	type CollagePanelInput,
} from "./cbctCollagePngEncoder";
import { offsetArchAlongOutwardNormal } from "./opgMultimodalBatchBuilder";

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

interface SheetPanelSpec {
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

interface ArchMapOverlaySpec {
	readonly splinePointsMm: DentalArchCurve["splinePointsMm"];
	readonly stations: readonly CbctV3CrossSectionStation[];
	readonly roiMinX: number;
	readonly roiMinY: number;
	readonly roiSpanX: number;
	readonly roiSpanY: number;
}

interface ComposeSheetInput {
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

const DEFAULT_MAX_SHEET_BYTES = 600 * 1024;
const DEFAULT_JPEG_QUALITY = 0.9;

function throwIfAborted(signal?: AbortSignal): void {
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

function mipToGrayRgba(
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

function cropRgba(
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

function orientOutwardNormal(spline: DentalArchCurve["splinePointsMm"]): {
	refX: number;
	refY: number;
	antX: number;
	antY: number;
} {
	const p0 = spline[0] ?? { x: 0, y: 0 };
	const pLast = spline[spline.length - 1] ?? p0;
	const midEndX = 0.5 * (p0.x + pLast.x);
	const midEndY = 0.5 * (p0.y + pLast.y);
	const chordX = pLast.x - p0.x;
	const chordY = pLast.y - p0.y;
	const chordLen = Math.hypot(chordX, chordY) || 1;
	const nAx = -chordY / chordLen;
	const nAy = chordX / chordLen;
	let maxPos = 0;
	let maxNeg = 0;
	for (const pt of spline) {
		const proj = (pt.x - midEndX) * nAx + (pt.y - midEndY) * nAy;
		if (proj > maxPos) maxPos = proj;
		if (-proj > maxNeg) maxNeg = -proj;
	}
	const sagitta = Math.max(maxPos, maxNeg);
	const antSign = maxPos >= maxNeg ? 1 : -1;
	const antX = nAx * antSign;
	const antY = nAy * antSign;
	return {
		refX: sagitta >= 6 ? midEndX + antX * 2 : midEndX - antX * 15,
		refY: sagitta >= 6 ? midEndY + antY * 2 : midEndY - antY * 15,
		antX,
		antY,
	};
}

function estimateBase64Bytes(base64: string): number {
	const pad = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
	return Math.max(0, Math.floor((base64.length * 3) / 4) - pad);
}

function computeVolumeZBounds(volume: CbctVoxelVolume): { zLo: number; zHi: number; physZ: number } {
	const spZ = Math.abs(volume.spacingMm.z || 0.25);
	const zA = volume.originMm.z;
	const zB = volume.originMm.z + Math.max(0, volume.dimensions.depth - 1) * spZ;
	const zLo = Math.min(zA, zB);
	const zHi = Math.max(zA, zB);
	return { zLo, zHi, physZ: Math.max(1, zHi - zLo) };
}

function computeDentalRoiBounds(volume: CbctVoxelVolume, arch: DentalArchCurve): {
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

function computeAdaptiveAxialLevels(volume: CbctVoxelVolume, occlusalMidZ: number): number[] {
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

function computeAdaptiveCoronalLevels(volume: CbctVoxelVolume, arch: DentalArchCurve): Array<{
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

function drawRgbaLine(
	dst: Uint8ClampedArray,
	w: number,
	h: number,
	x0: number,
	y0: number,
	x1: number,
	y1: number,
	color: readonly [number, number, number],
	thickness = 1,
): void {
	const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
	const r = Math.max(0, Math.floor(thickness / 2));
	for (let s = 0; s <= steps; s++) {
		const cx = Math.round(x0 + ((x1 - x0) * s) / steps);
		const cy = Math.round(y0 + ((y1 - y0) * s) / steps);
		for (let dy = -r; dy <= r; dy++) {
			for (let dx = -r; dx <= r; dx++) {
				const px = cx + dx;
				const py = cy + dy;
				if (px < 0 || py < 0 || px >= w || py >= h) continue;
				const idx = (py * w + px) * 4;
				dst[idx] = color[0];
				dst[idx + 1] = color[1];
				dst[idx + 2] = color[2];
				dst[idx + 3] = 255;
			}
		}
	}
}

function drawRgbaDisc(
	dst: Uint8ClampedArray,
	w: number,
	h: number,
	cx: number,
	cy: number,
	radius: number,
	color: readonly [number, number, number],
): void {
	const r2 = radius * radius;
	for (let dy = -Math.ceil(radius); dy <= Math.ceil(radius); dy++) {
		for (let dx = -Math.ceil(radius); dx <= Math.ceil(radius); dx++) {
			if (dx * dx + dy * dy > r2) continue;
			const px = Math.round(cx + dx);
			const py = Math.round(cy + dy);
			if (px < 0 || py < 0 || px >= w || py >= h) continue;
			const idx = (py * w + px) * 4;
			dst[idx] = color[0];
			dst[idx + 1] = color[1];
			dst[idx + 2] = color[2];
			dst[idx + 3] = 255;
		}
	}
}

function paintArchMapTicksIntoRgba(
	srcRgba: Uint8ClampedArray,
	w: number,
	h: number,
	overlay: ArchMapOverlaySpec,
): Uint8ClampedArray {
	const out = new Uint8ClampedArray(srcRgba);
	const toPx = (wx: number, wy: number) => ({
		x: ((wx - overlay.roiMinX) / Math.max(1e-3, overlay.roiSpanX)) * w,
		y: ((wy - overlay.roiMinY) / Math.max(1e-3, overlay.roiSpanY)) * h,
	});
	for (let i = 1; i < overlay.splinePointsMm.length; i++) {
		const a = overlay.splinePointsMm[i - 1];
		const b = overlay.splinePointsMm[i];
		if (!a || !b) continue;
		const pA = toPx(a.x, a.y);
		const pB = toPx(b.x, b.y);
		drawRgbaLine(out, w, h, pA.x, pA.y, pB.x, pB.y, [20, 184, 166], 2);
	}
	for (const st of overlay.stations) {
		const pIn = toPx(st.xMm - st.buccalX * 4.5, st.yMm - st.buccalY * 4.5);
		const pOut = toPx(st.xMm + st.buccalX * 5.0, st.yMm + st.buccalY * 5.0);
		drawRgbaLine(out, w, h, pIn.x, pIn.y, pOut.x, pOut.y, [251, 191, 36], 2);
		drawRgbaDisc(out, w, h, pOut.x, pOut.y, 3, [34, 211, 238]);
	}
	return out;
}

async function blobToBase64(blob: Blob): Promise<string> {
	const buf = new Uint8Array(await blob.arrayBuffer());
	let binary = "";
	const chunk = 0x8000;
	for (let i = 0; i < buf.length; i += chunk) {
		binary += String.fromCharCode(...buf.subarray(i, Math.min(buf.length, i + chunk)));
	}
	return btoa(binary);
}

type BrowserCanvasHandle =
	| { readonly kind: "offscreen"; readonly canvas: OffscreenCanvas }
	| { readonly kind: "html"; readonly canvas: HTMLCanvasElement };

type Canvas2dContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function getCanvas2dContext(handle: BrowserCanvasHandle): Canvas2dContext | null {
	return handle.kind === "offscreen"
		? handle.canvas.getContext("2d")
		: handle.canvas.getContext("2d");
}

function createBrowserCanvas(width: number, height: number): BrowserCanvasHandle | null {
	if (typeof OffscreenCanvas !== "undefined") {
		return { kind: "offscreen", canvas: new OffscreenCanvas(width, height) };
	}
	if (typeof document !== "undefined" && typeof document.createElement === "function") {
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		return { kind: "html", canvas };
	}
	return null;
}

async function encodeCanvasWithBudget(
	handle: BrowserCanvasHandle,
	jpegQuality: number,
	maxBytesPerSheet: number,
	preferPng: boolean,
): Promise<{ base64: string; mimeType: "image/jpeg" | "image/png"; approxBytes: number }> {
	if (preferPng && handle.kind === "offscreen") {
		const blob = await handle.canvas.convertToBlob({ type: "image/png", quality: 1 });
		const base64 = await blobToBase64(blob);
		return { base64, mimeType: "image/png", approxBytes: blob.size };
	}
	const qualities = [jpegQuality, 0.86, 0.82, 0.78, 0.72]
		.map((q) => Math.max(0.55, Math.min(0.95, q)))
		.filter((q, idx, arr) => idx === 0 || q < (arr[idx - 1] ?? 1));
	let lastBase64 = "";
	let lastBytes = 0;
	for (const q of qualities) {
		if (handle.kind === "offscreen") {
			const blob = await handle.canvas.convertToBlob({ type: "image/jpeg", quality: q });
			const base64 = await blobToBase64(blob);
			lastBase64 = base64;
			lastBytes = blob.size;
			if (lastBytes <= maxBytesPerSheet) {
				return { base64, mimeType: "image/jpeg", approxBytes: lastBytes };
			}
		} else {
			const url = handle.canvas.toDataURL("image/jpeg", q);
			const comma = url.indexOf(",");
			if (url.startsWith("data:image/jpeg;base64,") && comma > 0) {
				lastBase64 = url.slice(comma + 1);
				lastBytes = estimateBase64Bytes(lastBase64);
				if (lastBytes <= maxBytesPerSheet) {
					return { base64: lastBase64, mimeType: "image/jpeg", approxBytes: lastBytes };
				}
			}
		}
	}
	return { base64: lastBase64, mimeType: "image/jpeg", approxBytes: lastBytes };
}

async function composeSheetBrowserCanvas(input: ComposeSheetInput): Promise<{
	base64: string;
	mimeType: "image/jpeg" | "image/png";
	widthPx: number;
	heightPx: number;
	approxBytes: number;
} | null> {
	const sheetPad = 12;
	const sheetHeaderH = 48;
	const gap = 10;
	const totalW = sheetPad * 2 + input.columns * input.cellWidthPx + (input.columns - 1) * gap;
	const totalH = sheetHeaderH + sheetPad + input.rows * input.cellHeightPx + (input.rows - 1) * gap + sheetPad;

	const mainHandle = createBrowserCanvas(totalW, totalH);
	if (!mainHandle) return null;
	const ctx = getCanvas2dContext(mainHandle);
	if (!ctx || typeof ImageData === "undefined") return null;

	const headerH = input.compact ? 24 : 30;
	const axisTopH = input.compact ? 0 : 20;
	const axisLeftW = input.compact ? 18 : 42;
	const axisRightW = input.compact ? 18 : 22;
	const footerH = input.compact ? 18 : 22;

	ctx.fillStyle = "#090d14";
	ctx.fillRect(0, 0, totalW, totalH);
	ctx.fillStyle = "#0f172a";
	ctx.fillRect(0, 0, totalW, sheetHeaderH);
	ctx.strokeStyle = "#1e293b";
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.moveTo(0, sheetHeaderH);
	ctx.lineTo(totalW, sheetHeaderH);
	ctx.stroke();

	ctx.fillStyle = "#f8fafc";
	ctx.font = "700 16px 'Segoe UI', Arial, sans-serif";
	ctx.textAlign = "left";
	ctx.fillText(input.sheetTitleRu, sheetPad + 4, 22);
	ctx.fillStyle = "#94a3b8";
	ctx.font = "400 11.5px 'Segoe UI', Arial, sans-serif";
	ctx.fillText(input.sheetSubtitleRu, sheetPad + 4, 39);

	for (let idx = 0; idx < input.panels.length; idx++) {
		const panel = input.panels[idx];
		if (!panel) continue;
		const col = idx % input.columns;
		const row = Math.floor(idx / input.columns);
		if (row >= input.rows) continue;
		const px0 = sheetPad + col * (input.cellWidthPx + gap);
		const py0 = sheetHeaderH + sheetPad + row * (input.cellHeightPx + gap);

		ctx.fillStyle = "#0d131d";
		ctx.fillRect(px0, py0, input.cellWidthPx, input.cellHeightPx);
		ctx.strokeStyle = "#243044";
		ctx.lineWidth = 1;
		ctx.strokeRect(px0 + 0.5, py0 + 0.5, input.cellWidthPx - 1, input.cellHeightPx - 1);

		ctx.fillStyle = "#131c2b";
		ctx.fillRect(px0 + 1, py0 + 1, input.cellWidthPx - 2, headerH);
		ctx.fillStyle = "#f1f5f9";
		ctx.font = input.compact ? "700 11px 'Segoe UI', Arial, sans-serif" : "700 13px 'Segoe UI', Arial, sans-serif";
		ctx.textAlign = "left";
		ctx.fillText(panel.titleRu, px0 + 10, py0 + (input.compact ? 16 : 20));
		if (panel.subtitle) {
			ctx.fillStyle = "#5eead4";
			ctx.font = input.compact ? "600 10px 'Segoe UI', Arial, sans-serif" : "600 11px 'Segoe UI', Arial, sans-serif";
			ctx.textAlign = "right";
			ctx.fillText(panel.subtitle, px0 + input.cellWidthPx - 10, py0 + (input.compact ? 16 : 20));
		}

		const imgAreaX = px0 + axisLeftW;
		const imgAreaY = py0 + headerH + (panel.drawGrid ? axisTopH : 4);
		const usableW = Math.max(20, input.cellWidthPx - axisLeftW - axisRightW);
		const usableH = Math.max(20, input.cellHeightPx - headerH - (panel.drawGrid ? axisTopH : 4) - footerH);
		const scale = Math.min(usableW / Math.max(1, panel.width), usableH / Math.max(1, panel.height));
		const drawW = Math.max(1, Math.round(panel.width * scale));
		const drawH = Math.max(1, Math.round(panel.height * scale));
		const offX = imgAreaX + Math.floor((usableW - drawW) / 2);
		const offY = imgAreaY + Math.floor((usableH - drawH) / 2);

		const tmpHandle = createBrowserCanvas(panel.width, panel.height);
		const tmpCtx = tmpHandle ? getCanvas2dContext(tmpHandle) : null;
		if (tmpHandle && tmpCtx) {
			const buf = new Uint8ClampedArray(panel.rgba.length);
			buf.set(panel.rgba);
			tmpCtx.putImageData(new ImageData(buf, panel.width, panel.height), 0, 0);
			ctx.imageSmoothingEnabled = true;
			ctx.imageSmoothingQuality = "high";
			ctx.drawImage(tmpHandle.canvas, offX, offY, drawW, drawH);
			tmpHandle.canvas.width = 0;
			tmpHandle.canvas.height = 0;
		}

		ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
		ctx.lineWidth = 1;
		ctx.strokeRect(offX - 0.5, offY - 0.5, drawW + 1, drawH + 1);

		if (panel.drawGrid) {
			for (let c = 1; c < 10; c++) {
				const gx = offX + (c / 10) * drawW;
				const isMajor = c % 2 === 0;
				ctx.strokeStyle = isMajor ? "rgba(20,184,166,0.48)" : "rgba(20,184,166,0.24)";
				ctx.lineWidth = isMajor ? 1.1 : 0.7;
				ctx.setLineDash(isMajor ? [5, 4] : [3, 5]);
				ctx.beginPath();
				ctx.moveTo(gx, offY);
				ctx.lineTo(gx, offY + drawH);
				ctx.stroke();
			}
			for (let r = 1; r < 10; r++) {
				const gy = offY + (r / 10) * drawH;
				const isMajor = r % 2 === 0;
				ctx.strokeStyle = isMajor ? "rgba(20,184,166,0.48)" : "rgba(20,184,166,0.24)";
				ctx.lineWidth = isMajor ? 1.1 : 0.7;
				ctx.setLineDash(isMajor ? [5, 4] : [3, 5]);
				ctx.beginPath();
				ctx.moveTo(offX, gy);
				ctx.lineTo(offX + drawW, gy);
				ctx.stroke();
			}
			ctx.setLineDash([]);
			ctx.fillStyle = "#5eead4";
			ctx.font = "700 11px 'Segoe UI', Arial, sans-serif";
			ctx.textAlign = "center";
			for (let c = 0; c < 10; c++) {
				ctx.fillText(String.fromCharCode(65 + c), offX + ((c + 0.5) / 10) * drawW, offY - 5);
			}
			ctx.font = "600 10.5px 'Segoe UI', Arial, sans-serif";
			ctx.textAlign = "right";
			for (const val of [0, 200, 400, 600, 800, 1000]) {
				const ty = offY + (val / 1000) * drawH;
				ctx.fillText(String(val), offX - 6, ty + 3.5);
			}
		}

		ctx.fillStyle = "#fbbf24";
		ctx.font = "700 11.5px 'Segoe UI', Arial, sans-serif";
		if (panel.leftLabel) {
			ctx.textAlign = "right";
			ctx.fillText(panel.leftLabel, offX - (panel.drawGrid ? 24 : 5), offY + drawH / 2 + 4);
		}
		if (panel.rightLabel) {
			ctx.textAlign = "left";
			ctx.fillText(panel.rightLabel, offX + drawW + 5, offY + drawH / 2 + 4);
		}

		// Separated footer: 10 мм anchored strictly left, metadata strictly right (zero overlap)
		const footerMidY = py0 + cellHFooterCenter(input.cellHeightPx, footerH);
		const barAnchorX = input.compact ? px0 + 10 : offX;
		const rightAnchorX = input.compact ? px0 + input.cellWidthPx - 10 : offX + drawW - 2;
		if (panel.mmPerPx && panel.mmPerPx > 0) {
			const barPx = Math.max(
				10,
				Math.min(Math.floor(input.compact ? input.cellWidthPx * 0.25 : drawW * 0.45), Math.round((10 / panel.mmPerPx) * scale)),
			);
			ctx.fillStyle = "#14b8a6";
			ctx.fillRect(barAnchorX, footerMidY - 1, barPx, 3);
			ctx.fillStyle = "#5eead4";
			ctx.font = input.compact ? "600 9.5px 'Segoe UI', Arial, sans-serif" : "600 10px 'Segoe UI', Arial, sans-serif";
			ctx.textAlign = "left";
			ctx.fillText("10 мм", barAnchorX + barPx + 5, footerMidY + 3.5);
		}
		if (panel.footerRightRu) {
			ctx.fillStyle = "#94a3b8";
			ctx.font = input.compact ? "400 9.5px 'Segoe UI', Arial, sans-serif" : "400 10px 'Segoe UI', Arial, sans-serif";
			ctx.textAlign = "right";
			ctx.fillText(panel.footerRightRu, rightAnchorX, footerMidY + 3.5);
		}

		if (input.archMapOverlay) {
			const ov = input.archMapOverlay;
			const toPx = (wx: number, wy: number) => ({
				x: offX + ((wx - ov.roiMinX) / Math.max(1e-3, ov.roiSpanX)) * drawW,
				y: offY + ((wy - ov.roiMinY) / Math.max(1e-3, ov.roiSpanY)) * drawH,
			});
			ctx.strokeStyle = "rgba(20, 184, 166, 0.88)";
			ctx.lineWidth = 2.2;
			ctx.beginPath();
			ov.splinePointsMm.forEach((p, i) => {
				const q = toPx(p.x, p.y);
				if (i === 0) ctx.moveTo(q.x, q.y);
				else ctx.lineTo(q.x, q.y);
			});
			ctx.stroke();

			for (const st of ov.stations) {
				const pIn = toPx(st.xMm - st.buccalX * 4.5, st.yMm - st.buccalY * 4.5);
				const pOut = toPx(st.xMm + st.buccalX * 5.0, st.yMm + st.buccalY * 5.0);
				const pLbl = toPx(st.xMm + st.buccalX * 9.0, st.yMm + st.buccalY * 9.0);
				ctx.strokeStyle = "#fbbf24";
				ctx.lineWidth = 2;
				ctx.beginPath();
				ctx.moveTo(pIn.x, pIn.y);
				ctx.lineTo(pOut.x, pOut.y);
				ctx.stroke();

				ctx.fillStyle = "#22d3ee";
				ctx.beginPath();
				ctx.arc(pOut.x, pOut.y, 2.6, 0, Math.PI * 2);
				ctx.fill();

				ctx.fillStyle = "rgba(15, 23, 42, 0.92)";
				ctx.strokeStyle = "#fbbf24";
				ctx.lineWidth = 1.4;
				ctx.beginPath();
				ctx.arc(pLbl.x, pLbl.y, 10.5, 0, Math.PI * 2);
				ctx.fill();
				ctx.stroke();

				ctx.fillStyle = "#fde68a";
				ctx.font = "700 11px 'Segoe UI', Arial, sans-serif";
				ctx.textAlign = "center";
				ctx.fillText(String(st.idx), pLbl.x, pLbl.y + 4);
			}
		}
	}

	const encoded = await encodeCanvasWithBudget(
		mainHandle,
		input.jpegQuality,
		input.maxBytesPerSheet,
		input.preferPng,
	);
	mainHandle.canvas.width = 0;
	mainHandle.canvas.height = 0;
	return {
		base64: encoded.base64,
		mimeType: encoded.mimeType,
		widthPx: totalW,
		heightPx: totalH,
		approxBytes: encoded.approxBytes,
	};
}

function cellHFooterCenter(cellHeightPx: number, footerH: number): number {
	return cellHeightPx - Math.floor(footerH / 2);
}

function composeSheetPureTsFallback(input: ComposeSheetInput): {
	base64: string;
	mimeType: "image/png";
	widthPx: number;
	heightPx: number;
	approxBytes: number;
} {
	const totalW = input.columns * input.cellWidthPx;
	const totalH = input.rows * input.cellHeightPx;
	const collagePanels: CollagePanelInput[] = input.panels.map((p) => {
		const rgba = input.archMapOverlay
			? paintArchMapTicksIntoRgba(p.rgba, p.width, p.height, input.archMapOverlay)
			: p.rgba;
		return {
			title: p.subtitle ? `${p.titleAscii} ${p.subtitle}` : p.titleAscii,
			rgba,
			srcWidth: p.width,
			srcHeight: p.height,
			drawGrid: p.drawGrid,
			gridCols: 10,
			gridRows: 10,
			leftLabel: p.leftLabel,
			rightLabel: p.rightLabel,
			mmPerPx: p.mmPerPx,
			bottomLabel: p.footerRightAscii,
		};
	});
	const outRgba = renderPanelsCollageRgba({
		panels: collagePanels,
		columns: input.columns,
		rows: input.rows,
		targetWidthPx: totalW,
		targetHeightPx: totalH,
	});
	// Validate chrome helper stays linked for layout metrics parity
	void getCollagePanelChromePx(input.cellWidthPx, !input.compact);
	const base64 = encodeRgbaToBase64Png(outRgba, totalW, totalH, 6);
	return {
		base64,
		mimeType: "image/png",
		widthPx: totalW,
		heightPx: totalH,
		approxBytes: estimateBase64Bytes(base64),
	};
}

async function composeDiagnosticSheet(input: ComposeSheetInput): Promise<{
	base64: string;
	mimeType: "image/jpeg" | "image/png";
	widthPx: number;
	heightPx: number;
	approxBytes: number;
}> {
	const browserOut = await composeSheetBrowserCanvas(input);
	if (browserOut) return browserOut;
	return composeSheetPureTsFallback(input);
}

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

	const sheets: CbctV3DiagnosticSheet[] = [];

	// ── Sheet 01: Multi-window OPG (0.2 mm/px, unified 10×10 0..1000 scale) ──
	const opgStd = reconstructPanoramicView(volume, mandibleArch, {
		centerZMm: alignedCenterZ,
		heightMm: fullHeightMm,
		widthPx: alignedWidthPx,
		heightPx: alignedHeightPx,
		pixelSpacingMm: alignedStepMm,
		focalTroughThicknessMm: 16,
		enableVariableTrough: true,
		projectionMode: "ray_sum",
		autoExposure: true,
		sharpenAmount: 0.25,
		localContrastAmount: 0.22,
	});
	const opgMetal = reconstructPanoramicView(volume, mandibleArch, {
		centerZMm: alignedCenterZ,
		heightMm: fullHeightMm,
		widthPx: alignedWidthPx,
		heightPx: alignedHeightPx,
		pixelSpacingMm: alignedStepMm,
		focalTroughThicknessMm: 10,
		enableVariableTrough: false,
		projectionMode: "mip",
		windowWidth: 3200,
		windowLevel: 1950,
		gamma: 0.95,
	});
	const opgBone = reconstructPanoramicView(volume, mandibleArch, {
		centerZMm: alignedCenterZ,
		heightMm: fullHeightMm,
		widthPx: alignedWidthPx,
		heightPx: alignedHeightPx,
		pixelSpacingMm: alignedStepMm,
		focalTroughThicknessMm: 10,
		enableVariableTrough: false,
		projectionMode: "average",
		autoExposure: false,
		windowWidth: 2900,
		windowLevel: 500,
		airCutoffHU: -1000,
		gamma: 1.0,
	});
	applyPanoramicLocalContrastRgba(opgBone.pixelData, opgBone.widthPx, opgBone.heightPx, 0.5, {
		radius: 8,
		maxDeltaLuma: 30,
		sinusProtectLow: 6,
		sinusProtectHigh: 28,
	});
	// Continuous photographic negative mapped cleanly into [14..242] (zero torn #000 holes in #FFF sinuses)
	const opgInvertPos = reconstructPanoramicView(volume, mandibleArch, {
		centerZMm: alignedCenterZ,
		heightMm: fullHeightMm,
		widthPx: alignedWidthPx,
		heightPx: alignedHeightPx,
		pixelSpacingMm: alignedStepMm,
		focalTroughThicknessMm: 12,
		enableVariableTrough: true,
		projectionMode: "average",
		autoExposure: false,
		windowWidth: 2600,
		windowLevel: 480,
		airCutoffHU: -1000,
		gamma: 1.0,
		invert: false,
	});
	const opgInvertRgba = new Uint8ClampedArray(opgInvertPos.pixelData.length);
	for (let i = 0; i < opgInvertPos.pixelData.length; i += 4) {
		const gPos = opgInvertPos.pixelData[i] ?? 0;
		const gInv = Math.round(242 - (gPos / 255) * 228);
		opgInvertRgba[i] = gInv;
		opgInvertRgba[i + 1] = gInv;
		opgInvertRgba[i + 2] = gInv;
		opgInvertRgba[i + 3] = 255;
	}
	const s1Panels: SheetPanelSpec[] = [
		{ id: "STD_16MM", titleRu: "1. Стандартная ОПТГ", titleAscii: "1. STD OPG", subtitle: "T=16MM AUTO", rgba: opgStd.pixelData, width: opgStd.widthPx, height: opgStd.heightPx, drawGrid: true, leftLabel: "R", rightLabel: "L", mmPerPx: alignedStepMm, footerRightRu: `Z=${alignedCenterZ} мм`, footerRightAscii: `Z=${alignedCenterZ}` },
		{ id: "METAL_ENDO", titleRu: "2. Металл и каналы", titleAscii: "2. ENDO/METAL", subtitle: "MIP WL=1950 WW=3200", rgba: opgMetal.pixelData, width: opgMetal.widthPx, height: opgMetal.heightPx, drawGrid: true, leftLabel: "R", rightLabel: "L", mmPerPx: alignedStepMm, footerRightRu: "Штифты и пломбы" },
		{ id: "HIGH_BONE", titleRu: "3. Кость и апексы", titleAscii: "3. BONE/APEX", subtitle: "WL=500 WW=2900", rgba: opgBone.pixelData, width: opgBone.widthPx, height: opgBone.heightPx, drawGrid: true, leftLabel: "R", rightLabel: "L", mmPerPx: alignedStepMm, footerRightRu: "Очаги и пазухи" },
		{ id: "INVERT_NEG", titleRu: "4. Плавный негатив", titleAscii: "4. INVERT SMOOTH", subtitle: "WL=480 WW=2600", rgba: opgInvertRgba, width: opgInvertPos.widthPx, height: opgInvertPos.heightPx, drawGrid: true, leftLabel: "R", rightLabel: "L", mmPerPx: alignedStepMm, footerRightRu: "Непрерывный контраст" },
	];
	const s1Img = await composeDiagnosticSheet({
		sheetTitleRu: `01 · Мультиоконная ОПТГ (${alignedStepMm} мм/px)`,
		sheetSubtitleRu: `Единая сетка ${alignedWidthPx}×${alignedHeightPx} px · Координаты A..J × 0..1000 совпадают во всех 4 окнах`,
		columns: 2,
		rows: 2,
		cellWidthPx: 890,
		cellHeightPx: 465,
		panels: s1Panels,
		jpegQuality,
		maxBytesPerSheet,
		preferPng,
	});
	sheets.push({
		id: "OPG_MULTIWINDOW_02MM",
		index: 1,
		labelRu: "Мультиоконная ОПТГ",
		...s1Img,
		mmPerPx: alignedStepMm,
		gridCols: 10,
		gridRows: 10,
		panelStats: s1Panels.map((p) => computePanelHistogramStats(p.id, p.rgba)),
	});
	throwIfAborted(options.signal);

	// ── Sheet 02: Aligned Buccal / Lingual / MIP / Soft-Sinus ──
	const buccArch = offsetArchAlongOutwardNormal(mandibleArch, 3.5, volume);
	const lingArch = offsetArchAlongOutwardNormal(mandibleArch, -3.5, volume);
	const opgBucc = reconstructPanoramicView(volume, buccArch, {
		centerZMm: alignedCenterZ,
		heightMm: fullHeightMm,
		widthPx: alignedWidthPx,
		heightPx: alignedHeightPx,
		pixelSpacingMm: alignedStepMm,
		focalTroughThicknessMm: 7,
		enableVariableTrough: false,
		projectionMode: "ray_sum",
		autoExposure: true,
		sharpenAmount: 0.25,
		localContrastAmount: 0.22,
	});
	const opgLing = reconstructPanoramicView(volume, lingArch, {
		centerZMm: alignedCenterZ,
		heightMm: fullHeightMm,
		widthPx: alignedWidthPx,
		heightPx: alignedHeightPx,
		pixelSpacingMm: alignedStepMm,
		focalTroughThicknessMm: 7,
		enableVariableTrough: false,
		projectionMode: "ray_sum",
		autoExposure: true,
		sharpenAmount: 0.25,
		localContrastAmount: 0.22,
	});
	const opgMip = reconstructPanoramicView(volume, mandibleArch, {
		centerZMm: alignedCenterZ,
		heightMm: fullHeightMm,
		widthPx: alignedWidthPx,
		heightPx: alignedHeightPx,
		pixelSpacingMm: alignedStepMm,
		focalTroughThicknessMm: 14,
		enableVariableTrough: false,
		projectionMode: "mip",
		windowWidth: 4200,
		windowLevel: 1350,
		gamma: 1.1,
	});
	const opgSinus = reconstructPanoramicView(volume, mandibleArch, {
		centerZMm: alignedCenterZ,
		heightMm: fullHeightMm,
		widthPx: alignedWidthPx,
		heightPx: alignedHeightPx,
		pixelSpacingMm: alignedStepMm,
		focalTroughThicknessMm: 14,
		enableVariableTrough: false,
		projectionMode: "average",
		autoExposure: false,
		windowWidth: 2400,
		windowLevel: 260,
		airCutoffHU: -1000,
		gamma: 0.92,
	});
	const s2Panels: SheetPanelSpec[] = [
		{ id: "V2_BUCC_ALIGNED", titleRu: "1. Щёчный слой (+3.5 мм)", titleAscii: "1. V2+BUCC", subtitle: "T=7MM AUTO", rgba: opgBucc.pixelData, width: opgBucc.widthPx, height: opgBucc.heightPx, drawGrid: true, leftLabel: "R", rightLabel: "L", mmPerPx: alignedStepMm, footerRightRu: "Вестибулярный срез" },
		{ id: "V3_LING_ALIGNED", titleRu: "2. Язычный слой (−3.5 мм)", titleAscii: "2. V3-LING", subtitle: "T=7MM AUTO", rgba: opgLing.pixelData, width: opgLing.widthPx, height: opgLing.heightPx, drawGrid: true, leftLabel: "R", rightLabel: "L", mmPerPx: alignedStepMm, footerRightRu: "Нёбный и язычный срез" },
		{ id: "V1_MIP", titleRu: "3. Плотный максимум", titleAscii: "3. V1 MIP", subtitle: "T=14MM WL=1350 WW=4200", rgba: opgMip.pixelData, width: opgMip.widthPx, height: opgMip.heightPx, drawGrid: true, leftLabel: "R", rightLabel: "L", mmPerPx: alignedStepMm, footerRightRu: "Эмаль, склероз, металл" },
		{ id: "SOFT_SINUS_14MM", titleRu: "4. Пазухи и мягкие ткани", titleAscii: "4. SOFT/SINUS", subtitle: "T=14MM WL=260 WW=2400", rgba: opgSinus.pixelData, width: opgSinus.widthPx, height: opgSinus.heightPx, drawGrid: true, leftLabel: "R", rightLabel: "L", mmPerPx: alignedStepMm, footerRightRu: "Слизистая пазух и дно" },
	];
	const s2Img = await composeDiagnosticSheet({
		sheetTitleRu: "02 · Слои 4-в-1: щёчно, язычно, максимум и пазухи",
		sheetSubtitleRu: `Выровненная сетка ${alignedWidthPx}×${alignedHeightPx} px (${alignedStepMm} мм/px)`,
		columns: 2,
		rows: 2,
		cellWidthPx: 890,
		cellHeightPx: 465,
		panels: s2Panels,
		jpegQuality,
		maxBytesPerSheet,
		preferPng,
	});
	sheets.push({
		id: "OPG_BUCCAL_LINGUAL_SINUS",
		index: 2,
		labelRu: "Выровненные слои ОПТГ",
		...s2Img,
		mmPerPx: alignedStepMm,
		gridCols: 10,
		gridRows: 10,
		panelStats: s2Panels.map((p) => computePanelHistogramStats(p.id, p.rgba)),
	});
	throwIfAborted(options.signal);

	// ── Sheet 03: Axial Z-Stack (4×2, slab 3.2 mm, dental ROI crop, 0 draft dots) ──
	const roi = computeDentalRoiBounds(volume, mandibleArch);
	const axialLevelsMm = computeAdaptiveAxialLevels(volume, occlusalMidZ);
	const s3Panels: SheetPanelSpec[] = axialLevelsMm.map((zMm) => {
		const isOcclusion = Math.abs(zMm - occlusalMidZ) <= 3.5;
		const ww = isOcclusion ? 4600 : 3200;
		const wl = isOcclusion ? 1200 : 750;
		const slab = extractAxialMIPSlab(volume, zMm, 3.2, "mip", { suppressMetalArtifacts: true, calibration });
		const fullRgba = mipToGrayRgba(slab.data, slab.width, slab.height, ww, wl, 1.05);
		const cropped = cropRgba(fullRgba, slab.width, slab.height, roi.x0, roi.y0, roi.w, roi.h);
		const zLabel = zMm >= 0 ? `+${zMm.toFixed(1)}` : zMm.toFixed(1);
		return {
			id: `AXIAL_Z_${zLabel}`,
			titleRu: `Z = ${zLabel} мм`,
			titleAscii: `Z=${zLabel}MM`,
			subtitle: `WL=${wl} WW=${ww}`,
			rgba: cropped.rgba,
			width: cropped.width,
			height: cropped.height,
			drawGrid: true,
			leftLabel: "R",
			rightLabel: "L",
			mmPerPx: slab.spacingMm.x,
			footerRightRu: "Плита 3.2 мм",
		};
	});
	const s3Img = await composeDiagnosticSheet({
		sheetTitleRu: `03 · Аксиальный стек Z (${axialLevelsMm[0]} → ${axialLevelsMm[axialLevelsMm.length - 1]} мм)`,
		sheetSubtitleRu: `Зубная зона ${Math.round(roi.roiSpanX)}×${Math.round(roi.roiSpanY)} мм · Плита 3.2 мм · Чистая сетка 0..1000`,
		columns: 4,
		rows: 2,
		cellWidthPx: 465,
		cellHeightPx: 430,
		panels: s3Panels,
		jpegQuality,
		maxBytesPerSheet,
		preferPng,
	});
	sheets.push({
		id: "AXIAL_ZSTACK_4X2",
		index: 3,
		labelRu: "Аксиальный стек 4×2",
		...s3Img,
		mmPerPx: volume.spacingMm.x || 0.25,
		gridCols: 10,
		gridRows: 10,
		panelStats: s3Panels.map((p) => computePanelHistogramStats(p.id, p.rgba)),
	});
	throwIfAborted(options.signal);

	// ── Sheet 04: Coronal Stack (2×2 isotropic, slab 4.0 mm) ──
	const coronalSpecs = computeAdaptiveCoronalLevels(volume, mandibleArch);
	const coronalLevelsMm = coronalSpecs.map((c) => c.y);
	const s4Panels: SheetPanelSpec[] = coronalSpecs.map((lv) => {
		const slice = extractObliqueMprSlice(
			volume,
			"coronal",
			{ x: 0, y: lv.y, z: 0 },
			DEFAULT_OBLIQUE_ROTATION,
			{ windowWidth: 3400, windowLevel: 780, slabMode: "average", slabThicknessMm: 4.0, interpolation: "trilinear" },
		);
		const cx0 = Math.max(0, Math.round((roi.roiMinX - volume.originMm.x) / slice.metadata.pixelSpacingX));
		const cw = Math.max(16, Math.min(slice.metadata.widthPx - cx0, Math.round(roi.roiSpanX / slice.metadata.pixelSpacingX)));
		const cropped = cropRgba(slice.data, slice.metadata.widthPx, slice.metadata.heightPx, cx0, 0, cw, slice.metadata.heightPx);
		return {
			id: `CORONAL_Y_${lv.y}`,
			titleRu: `${lv.labelRu} (Y=${lv.y} мм)`,
			titleAscii: `${lv.labelAscii} Y=${lv.y}`,
			subtitle: "4MM WL=780",
			rgba: cropped.rgba,
			width: cropped.width,
			height: cropped.height,
			drawGrid: true,
			leftLabel: "R",
			rightLabel: "L",
			mmPerPx: slice.metadata.pixelSpacingX,
			footerRightRu: lv.noteRu,
		};
	});
	const s4Img = await composeDiagnosticSheet({
		sheetTitleRu: "04 · Корональные срезы Y (изотропные, плита 4.0 мм)",
		sheetSubtitleRu: `Ширина зоны ${Math.round(roi.roiSpanX)} мм × высота ${Math.round(physZ)} мм`,
		columns: 2,
		rows: 2,
		cellWidthPx: 760,
		cellHeightPx: 500,
		panels: s4Panels,
		jpegQuality,
		maxBytesPerSheet,
		preferPng,
	});
	sheets.push({
		id: "CORONAL_STACK_2X2",
		index: 4,
		labelRu: "Корональные срезы 2×2",
		...s4Img,
		mmPerPx: volume.spacingMm.x || 0.25,
		gridCols: 10,
		gridRows: 10,
		panelStats: s4Panels.map((p) => computePanelHistogramStats(p.id, p.rgba)),
	});

	const crossSectionStations: CbctV3CrossSectionStation[] = [];
	if (preset === "deep_6") {
		throwIfAborted(options.signal);
		// ── Sheet 05: 16 orthogonal cross-sections (4×4, 28×54 mm, 1.8 mm 5-sample tangent slab) ──
		const vf = calculateArchTangentsAndNormals(mandibleArch.splinePointsMm);
		const orient = orientOutwardNormal(mandibleArch.splinePointsMm);
		const totalLen = Math.max(10, mandibleArch.totalArcLengthMm || 120);
		const csWidthMm = 28;
		const csHeightMm = Math.min(54, Math.max(24, physZ * 0.92));
		const csCenterZ = Number(
			Math.max(zLo + csHeightMm * 0.5, Math.min(zHi - csHeightMm * 0.5, occlusalMidZ - 0.8)).toFixed(2),
		);
		const csCount = 16;
		const s5Panels: SheetPanelSpec[] = [];

		for (let k = 0; k < csCount; k++) {
			const distMm = ((k + 0.5) / csCount) * totalLen;
			let best = vf[0];
			for (const node of vf) {
				if (node.distanceAlongArchMm >= distMm) {
					best = node;
					break;
				}
				best = node;
			}
			if (!best) continue;
			let bx = best.normal.x;
			let by = best.normal.y;
			const dotRef = bx * (best.point.x - orient.refX) + by * (best.point.y - orient.refY);
			if (Math.abs(dotRef) > 1e-3 ? dotRef < 0 : bx * orient.antX + by * orient.antY < 0) {
				bx = -bx;
				by = -by;
			}
			let nearFdi = "";
			let nearDist = Number.POSITIVE_INFINITY;
			for (const a of mandibleArch.anchors) {
				const d = Math.hypot(a.positionMm.x - best.point.x, a.positionMm.y - best.point.y);
				if (d < nearDist) {
					nearDist = d;
					nearFdi = a.toothFdi;
				}
			}
			crossSectionStations.push({
				idx: k + 1,
				sMm: Number(distMm.toFixed(1)),
				toothFdiHint: nearFdi,
				xMm: Number(best.point.x.toFixed(2)),
				yMm: Number(best.point.y.toFixed(2)),
				buccalX: bx,
				buccalY: by,
			});
			const anchor = mandibleArch.anchors.find((a) => a.toothFdi === nearFdi) ?? mandibleArch.anchors[0];
			if (!anchor) continue;
			// Negated buccal normal places B (buccal) on left and L (lingual) on right per basisMath convention
			const cs = extractSingleCrossSectionSlice(
				volume,
				{ x: best.point.x, y: best.point.y, z: csCenterZ },
				{ x: -bx, y: -by },
				k + 1,
				distMm,
				anchor,
				{
					widthMm: csWidthMm,
					heightMm: csHeightMm,
					pixelSpacingMm: 0.25,
					slabMode: "average",
					slabThicknessMm: 1.8,
					windowWidth: 3400,
					windowLevel: 800,
					gamma: 1.05,
					useGpu: false,
				},
			);
			s5Panels.push({
				id: `CS_${k + 1}`,
				titleRu: `Срез #${String(k + 1).padStart(2, "0")} · ${distMm.toFixed(0)} мм`,
				titleAscii: `CS#${String(k + 1).padStart(2, "0")}`,
				subtitle: nearFdi ? `~#${nearFdi}` : "",
				rgba: cs.pixelData,
				width: cs.widthPx,
				height: cs.heightPx,
				drawGrid: false,
				leftLabel: "B",
				rightLabel: "L",
				mmPerPx: cs.pixelSpacingMm,
				footerRightRu: `1.8 мм · ${csWidthMm}×${Math.round(csHeightMm)} мм`,
				footerRightAscii: `${csWidthMm}X${Math.round(csHeightMm)}`,
			});
		}

		const firstSt = crossSectionStations[0];
		const lastSt = crossSectionStations[crossSectionStations.length - 1];
		const s5Img = await composeDiagnosticSheet({
			sheetTitleRu: "05 · 16 поперечных срезов вдоль дуги НЧ (4×4)",
			sheetSubtitleRu: `Дуга s=${firstSt?.sMm.toFixed(0) ?? 0}..${lastSt?.sMm.toFixed(0) ?? 0} мм · B = щёчно, L = язычно · Плита 1.8 мм`,
			columns: 4,
			rows: 4,
			cellWidthPx: 290,
			cellHeightPx: 332,
			compact: true,
			panels: s5Panels,
			jpegQuality,
			maxBytesPerSheet,
			preferPng,
		});
		sheets.push({
			id: "ARCH_CROSS_SECTIONS_4X4",
			index: 5,
			labelRu: "16 поперечных срезов",
			...s5Img,
			mmPerPx: 0.25,
			gridCols: 4,
			gridRows: 4,
			panelStats: s5Panels.map((p) => computePanelHistogramStats(p.id, p.rgba)),
		});
		throwIfAborted(options.signal);

		// ── Sheet 06: Clean Axial Arch Map with numbered ticks 1..16 ──
		const mapSlab = extractAxialMIPSlab(volume, occlusalMidZ, 6.0, "mip", {
			suppressMetalArtifacts: true,
			calibration,
		});
		const mapFull = mipToGrayRgba(mapSlab.data, mapSlab.width, mapSlab.height, 4200, 1000, 1.05);
		const mapCrop = cropRgba(mapFull, mapSlab.width, mapSlab.height, roi.x0, roi.y0, roi.w, roi.h);
		const s6Panel: SheetPanelSpec = {
			id: "CS_MAP",
			titleRu: "Карта дуги НЧ · позиции #01..16",
			titleAscii: "ARCH MAP CS 1..16",
			subtitle: `${Math.round(roi.roiSpanX)}×${Math.round(roi.roiSpanY)} MM`,
			rgba: mapCrop.rgba,
			width: mapCrop.width,
			height: mapCrop.height,
			drawGrid: true,
			leftLabel: "R",
			rightLabel: "L",
			mmPerPx: mapSlab.spacingMm.x,
			footerRightRu: "Номера совпадают с листом 05",
		};
		const s6Img = await composeDiagnosticSheet({
			sheetTitleRu: "06 · Карта дуги НЧ с позициями срезов 1..16",
			sheetSubtitleRu: "Бирюзовая точка отмечает щёчную сторону (B)",
			columns: 1,
			rows: 1,
			cellWidthPx: 940,
			cellHeightPx: 880,
			panels: [s6Panel],
			archMapOverlay: {
				splinePointsMm: mandibleArch.splinePointsMm,
				stations: crossSectionStations,
				roiMinX: roi.roiMinX,
				roiMinY: roi.roiMinY,
				roiSpanX: roi.roiSpanX,
				roiSpanY: roi.roiSpanY,
			},
			jpegQuality,
			maxBytesPerSheet,
			preferPng,
		});
		sheets.push({
			id: "SCOUT_ARCH_MAP_CS_TICKS",
			index: 6,
			labelRu: "Карта дуги с тиками",
			...s6Img,
			mmPerPx: mapSlab.spacingMm.x,
			gridCols: 10,
			gridRows: 10,
			panelStats: [computePanelHistogramStats(s6Panel.id, s6Panel.rgba)],
		});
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
		axialLevelsMm,
		coronalLevelsMm,
		crossSectionStations,
		disclaimerRu: DEFAULT_CBCT_SCOUT_DISCLAIMER_RU,
	};
}
