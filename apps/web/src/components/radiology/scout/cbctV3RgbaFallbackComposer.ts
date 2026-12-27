/**
 * cbctV3RgbaFallbackComposer.ts — Pure-TS RGBA + `fflate` PNG fallback sheet composer
 * for headless/worker/Node contexts without Canvas2D. Zero Node native (`sharp`/`fs`) imports.
 */

import {
	encodeRgbaToBase64Png,
	getCollagePanelChromePx,
	renderPanelsCollageRgba,
	type CollagePanelInput,
} from "./cbctCollagePngEncoder";
import { composeSheetBrowserCanvas } from "./cbctV3Canvas2dComposer";
import {
	estimateBase64Bytes,
	type ArchMapOverlaySpec,
	type ComposeSheetInput,
	type ComposedSheetImage,
} from "./cbctV3PackTypes";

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

export function composeSheetPureTsFallback(input: ComposeSheetInput): ComposedSheetImage {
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

export async function composeDiagnosticSheet(
	input: ComposeSheetInput,
): Promise<ComposedSheetImage> {
	const browserOut = await composeSheetBrowserCanvas(input);
	if (browserOut) return browserOut;
	return composeSheetPureTsFallback(input);
}
