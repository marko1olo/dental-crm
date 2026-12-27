/**
 * cbctCollagePngEncoder.ts — Pure TS RGBA-to-PNG encoder (zlib deflate via fflate)
 * + optional browser JPEG helper + publication-grade 0..1000 coordinate grid compositor.
 * Works identically in Browser Canvas, OffscreenCanvas WebWorkers, Vitest, and Node CLI
 * without external DOM dependencies or PII leaks.
 */

import { zlibSync } from "fflate";

export interface CollagePanelInput {
	readonly title: string;
	readonly rgba: Uint8ClampedArray;
	readonly srcWidth: number;
	readonly srcHeight: number;
	readonly drawGrid?: boolean | undefined;
	readonly gridCols?: number | undefined;
	readonly gridRows?: number | undefined;
	readonly leftLabel?: string | undefined;
	readonly rightLabel?: string | undefined;
	readonly topLabel?: string | undefined;
	readonly bottomLabel?: string | undefined;
	readonly mmPerPx?: number | undefined;
	readonly markerPointsNorm?: ReadonlyArray<{ readonly xNorm: number; readonly yNorm: number; readonly label: string }> | undefined;
}

export interface CollagePanelChromeMetrics {
	readonly textScale: number;
	readonly headerH: number;
	readonly axisTopH: number;
	readonly axisLeftW: number;
	readonly axisRightW: number;
	readonly footerH: number;
}

/** Returns dedicated gutter/strip pixel dimensions around each panel so labels never overlap the image or grid. */
export function getCollagePanelChromePx(cellW: number, drawGrid = true): CollagePanelChromeMetrics {
	const textScale = cellW >= 600 ? 2 : 1;
	const headerH = textScale >= 2 ? 28 : 16;
	const axisTopH = drawGrid ? (textScale >= 2 ? 18 : 11) : 2;
	const axisLeftW = drawGrid ? (textScale >= 2 ? 40 : 22) : 4;
	const axisRightW = drawGrid ? (textScale >= 2 ? 20 : 12) : 4;
	const footerH = textScale >= 2 ? 20 : 13;
	return { textScale, headerH, axisTopH, axisLeftW, axisRightW, footerH };
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) {
			c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		table[n] = c >>> 0;
	}
	return table;
})();

function crc32(bytes: Uint8Array): number {
	let c = 0xffffffff;
	for (let i = 0; i < bytes.length; i++) {
		c = (CRC_TABLE[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
	}
	return (c ^ 0xffffffff) >>> 0;
}

function writeU32BE(buf: Uint8Array, offset: number, val: number): void {
	buf[offset] = (val >>> 24) & 0xff;
	buf[offset + 1] = (val >>> 16) & 0xff;
	buf[offset + 2] = (val >>> 8) & 0xff;
	buf[offset + 3] = val & 0xff;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
	const chunk = new Uint8Array(12 + data.length);
	writeU32BE(chunk, 0, data.length);
	chunk[4] = type.charCodeAt(0);
	chunk[5] = type.charCodeAt(1);
	chunk[6] = type.charCodeAt(2);
	chunk[7] = type.charCodeAt(3);
	chunk.set(data, 8);
	const crc = crc32(chunk.subarray(4, 8 + data.length));
	writeU32BE(chunk, 8 + data.length, crc);
	return chunk;
}

function bytesToBase64(bytes: Uint8Array): string {
	if (typeof Buffer !== "undefined") {
		return Buffer.from(bytes).toString("base64");
	}
	let binary = "";
	const chunkSize = 0x8000;
	for (let i = 0; i < bytes.length; i += chunkSize) {
		const slice = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
		binary += String.fromCharCode(...slice);
	}
	return btoa(binary);
}

/**
 * Encodes RGBA buffer as a valid base64 PNG using zlib deflate (level 6, filter 0).
 * Pure TS (zero DOM), keeps exact RGBA scanline compatibility for decoders and tests.
 */
export function encodeRgbaToBase64Png(
	rgba: Uint8ClampedArray,
	width: number,
	height: number,
	compressionLevel: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 = 6,
): string {
	const w = Math.max(1, Math.floor(width));
	const h = Math.max(1, Math.floor(height));
	const rawScanlines = new Uint8Array(h * (1 + w * 4));
	for (let y = 0; y < h; y++) {
		const rowOut = y * (1 + w * 4);
		rawScanlines[rowOut] = 0;
		const srcOff = y * w * 4;
		rawScanlines.set(rgba.subarray(srcOff, srcOff + w * 4), rowOut + 1);
	}

	const compressed = zlibSync(rawScanlines, { level: compressionLevel });

	const ihdr = new Uint8Array(13);
	writeU32BE(ihdr, 0, w);
	writeU32BE(ihdr, 4, h);
	ihdr[8] = 8;
	ihdr[9] = 6;
	ihdr[10] = 0;
	ihdr[11] = 0;
	ihdr[12] = 0;

	const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
	const cIhdr = makePngChunk("IHDR", ihdr);
	const cIdat = makePngChunk("IDAT", compressed);
	const cIend = makePngChunk("IEND", new Uint8Array(0));

	const full = new Uint8Array(sig.length + cIhdr.length + cIdat.length + cIend.length);
	let o = 0;
	full.set(sig, o);
	o += sig.length;
	full.set(cIhdr, o);
	o += cIhdr.length;
	full.set(cIdat, o);
	o += cIdat.length;
	full.set(cIend, o);
	return bytesToBase64(full);
}

/**
 * Encodes RGBA buffer to JPEG base64 via browser Canvas when available,
 * falling back cleanly to deflate-compressed PNG in headless/worker/Node contexts.
 */
export function encodeRgbaToBase64JpegIfAvailable(
	rgba: Uint8ClampedArray,
	width: number,
	height: number,
	quality = 0.9,
): { readonly base64: string; readonly mimeType: "image/jpeg" | "image/png" } {
	const w = Math.max(1, Math.floor(width));
	const h = Math.max(1, Math.floor(height));
	if (typeof document !== "undefined" && typeof document.createElement === "function") {
		const canvas = document.createElement("canvas");
		canvas.width = w;
		canvas.height = h;
		const ctx = canvas.getContext("2d");
		if (ctx && typeof ImageData !== "undefined") {
			const clamped = new Uint8ClampedArray(rgba.length);
			clamped.set(rgba);
			ctx.putImageData(new ImageData(clamped, w, h), 0, 0);
			const dataUrl = canvas.toDataURL("image/jpeg", Math.max(0.5, Math.min(0.98, quality)));
			const commaIdx = dataUrl.indexOf(",");
			if (dataUrl.startsWith("data:image/jpeg;base64,") && commaIdx > 0) {
				return { base64: dataUrl.slice(commaIdx + 1), mimeType: "image/jpeg" };
			}
		}
	}
	return { base64: encodeRgbaToBase64Png(rgba, w, h), mimeType: "image/png" };
}

const FONT_3X5: Record<string, readonly string[]> = {
	"0": ["111", "101", "101", "101", "111"],
	"1": ["010", "110", "010", "010", "111"],
	"2": ["111", "001", "111", "100", "111"],
	"3": ["111", "001", "111", "001", "111"],
	"4": ["101", "101", "111", "001", "001"],
	"5": ["111", "100", "111", "001", "111"],
	"6": ["111", "100", "111", "101", "111"],
	"7": ["111", "001", "010", "010", "010"],
	"8": ["111", "101", "111", "101", "111"],
	"9": ["111", "101", "111", "001", "111"],
	"A": ["010", "101", "111", "101", "101"],
	"B": ["110", "101", "110", "101", "110"],
	"C": ["011", "100", "100", "100", "011"],
	"D": ["110", "101", "101", "101", "110"],
	"E": ["111", "100", "110", "100", "111"],
	"F": ["111", "100", "110", "100", "100"],
	"G": ["011", "100", "101", "101", "011"],
	"H": ["101", "101", "111", "101", "101"],
	"I": ["111", "010", "010", "010", "111"],
	"J": ["001", "001", "001", "101", "010"],
	"K": ["101", "101", "110", "101", "101"],
	"L": ["100", "100", "100", "100", "111"],
	"M": ["101", "111", "101", "101", "101"],
	"N": ["110", "101", "101", "101", "101"],
	"O": ["010", "101", "101", "101", "010"],
	"P": ["110", "101", "110", "100", "100"],
	"R": ["110", "101", "110", "101", "101"],
	"S": ["011", "100", "010", "001", "110"],
	"T": ["111", "010", "010", "010", "010"],
	"U": ["101", "101", "101", "101", "111"],
	"V": ["101", "101", "101", "101", "010"],
	"W": ["101", "101", "101", "111", "101"],
	"X": ["101", "101", "010", "101", "101"],
	"Y": ["101", "101", "010", "010", "010"],
	"Z": ["111", "001", "010", "100", "111"],
	"-": ["000", "000", "111", "000", "000"],
	"+": ["000", "010", "111", "010", "000"],
	".": ["000", "000", "000", "000", "010"],
	":": ["000", "010", "000", "010", "000"],
	"=": ["000", "111", "000", "111", "000"],
	"/": ["001", "001", "010", "100", "100"],
	" ": ["000", "000", "000", "000", "000"],
};

function setPixel(
	dst: Uint8ClampedArray,
	w: number,
	h: number,
	x: number,
	y: number,
	r: number,
	g: number,
	b: number,
	alpha = 1,
): void {
	if (x < 0 || y < 0 || x >= w || y >= h) return;
	const idx = (y * w + x) * 4;
	if (alpha >= 0.99) {
		dst[idx] = r;
		dst[idx + 1] = g;
		dst[idx + 2] = b;
		dst[idx + 3] = 255;
		return;
	}
	const inv = 1 - alpha;
	dst[idx] = Math.round((dst[idx] ?? 0) * inv + r * alpha);
	dst[idx + 1] = Math.round((dst[idx + 1] ?? 0) * inv + g * alpha);
	dst[idx + 2] = Math.round((dst[idx + 2] ?? 0) * inv + b * alpha);
	dst[idx + 3] = 255;
}

function measureBitmapTextWidth(text: string, scale: number): number {
	if (!text) return 0;
	return Math.max(0, text.length * 4 * scale - scale);
}

function drawBitmapText(
	dst: Uint8ClampedArray,
	w: number,
	h: number,
	text: string,
	startX: number,
	startY: number,
	scale: number,
	color: readonly [number, number, number],
): void {
	const upper = text.toUpperCase();
	let cursorX = Math.round(startX);
	const y0 = Math.round(startY);
	for (let i = 0; i < upper.length; i++) {
		const ch = upper[i] ?? " ";
		const glyph = FONT_3X5[ch] ?? FONT_3X5[" "];
		if (!glyph) continue;
		for (let gy = 0; gy < 5; gy++) {
			const row = glyph[gy] ?? "000";
			for (let gx = 0; gx < 3; gx++) {
				if (row[gx] === "1") {
					for (let sy = 0; sy < scale; sy++) {
						for (let sx = 0; sx < scale; sx++) {
							setPixel(dst, w, h, cursorX + gx * scale + sx, y0 + gy * scale + sy, color[0], color[1], color[2], 0.96);
						}
					}
				}
			}
		}
		cursorX += 4 * scale;
	}
}

function drawRectFill(
	dst: Uint8ClampedArray,
	w: number,
	h: number,
	rx: number,
	ry: number,
	rw: number,
	rh: number,
	color: readonly [number, number, number],
	alpha = 1,
): void {
	const xEnd = Math.min(w, Math.round(rx + rw));
	const yEnd = Math.min(h, Math.round(ry + rh));
	for (let y = Math.max(0, Math.round(ry)); y < yEnd; y++) {
		for (let x = Math.max(0, Math.round(rx)); x < xEnd; x++) {
			setPixel(dst, w, h, x, y, color[0], color[1], color[2], alpha);
		}
	}
}

/**
 * Composites 1 or more panels onto an RGBA buffer with dedicated header, X-axis (A..J),
 * Y-axis (0..1000), orientation gutters, uniform 10×10 0..1000 coordinate grid, and 10 mm scale bar.
 * Panel chrome sits strictly outside the image box so zero text overlaps grid ticks or anatomy.
 */
export function renderPanelsCollageRgba(params: {
	readonly panels: readonly CollagePanelInput[];
	readonly columns: number;
	readonly rows: number;
	readonly targetWidthPx: number;
	readonly targetHeightPx: number;
}): Uint8ClampedArray {
	const { panels, columns, rows, targetWidthPx, targetHeightPx } = params;
	const out = new Uint8ClampedArray(targetWidthPx * targetHeightPx * 4);
	// Dark radiological background (#0a0d12)
	for (let i = 0; i < out.length; i += 4) {
		out[i] = 10;
		out[i + 1] = 13;
		out[i + 2] = 18;
		out[i + 3] = 255;
	}

	const cellW = Math.floor(targetWidthPx / Math.max(1, columns));
	const cellH = Math.floor(targetHeightPx / Math.max(1, rows));

	panels.forEach((panel, idx) => {
		const col = idx % columns;
		const row = Math.floor(idx / columns);
		if (row >= rows) return;
		const px0 = col * cellW;
		const py0 = row * cellH;
		const drawGrid = panel.drawGrid !== false;
		const chrome = getCollagePanelChromePx(cellW, drawGrid);
		const { textScale, headerH, axisTopH, axisLeftW, axisRightW, footerH } = chrome;
		const glyphH = 5 * textScale;

		// Header strip strictly above the X-axis ruler & image
		drawRectFill(out, targetWidthPx, targetHeightPx, px0, py0, cellW, headerH, [15, 23, 42], 0.96);
		drawRectFill(out, targetWidthPx, targetHeightPx, px0, py0 + headerH - 1, cellW, 1, [45, 55, 72], 0.9);

		const maxTitleChars = Math.max(4, Math.floor((cellW - 24) / (4 * textScale)));
		const clippedTitle = panel.title.length > maxTitleChars ? panel.title.slice(0, maxTitleChars) : panel.title;
		drawBitmapText(
			out,
			targetWidthPx,
			targetHeightPx,
			clippedTitle,
			px0 + 8,
			py0 + Math.floor((headerH - glyphH) / 2),
			textScale,
			[248, 250, 252],
		);

		// Optional compact axis hint on the right edge of header bar (if space permits)
		const topOrientation = panel.topLabel ? `TOP:${panel.topLabel}` : "";
		const rightHeaderHint = drawGrid
			? (topOrientation ? `${topOrientation} 0-1000` : "0-1000")
			: topOrientation;
		if (rightHeaderHint) {
			const hintW = measureBitmapTextWidth(rightHeaderHint, textScale);
			const titleW = measureBitmapTextWidth(clippedTitle, textScale);
			if (titleW + hintW + 24 < cellW) {
				drawBitmapText(
					out,
					targetWidthPx,
					targetHeightPx,
					rightHeaderHint,
					px0 + cellW - hintW - 8,
					py0 + Math.floor((headerH - glyphH) / 2),
					textScale,
					[148, 163, 184],
				);
			}
		}

		// Usable image box strictly inside reserved gutters
		const imgAreaX = px0 + axisLeftW;
		const imgAreaY = py0 + headerH + axisTopH;
		const usableW = Math.max(16, cellW - axisLeftW - axisRightW);
		const usableH = Math.max(16, cellH - headerH - axisTopH - footerH);

		// Fit source image preserving aspect ratio inside usable box
		const scale = Math.min(usableW / Math.max(1, panel.srcWidth), usableH / Math.max(1, panel.srcHeight));
		const drawW = Math.max(1, Math.round(panel.srcWidth * scale));
		const drawH = Math.max(1, Math.round(panel.srcHeight * scale));
		const offX = imgAreaX + Math.floor((usableW - drawW) / 2);
		const offY = imgAreaY + Math.floor((usableH - drawH) / 2);

		for (let y = 0; y < drawH; y++) {
			const sy = Math.min(panel.srcHeight - 1, Math.floor((y / drawH) * panel.srcHeight));
			for (let x = 0; x < drawW; x++) {
				const sx = Math.min(panel.srcWidth - 1, Math.floor((x / drawW) * panel.srcWidth));
				const sIdx = (sy * panel.srcWidth + sx) * 4;
				const dIdx = ((offY + y) * targetWidthPx + (offX + x)) * 4;
				out[dIdx] = panel.rgba[sIdx] ?? 0;
				out[dIdx + 1] = panel.rgba[sIdx + 1] ?? 0;
				out[dIdx + 2] = panel.rgba[sIdx + 2] ?? 0;
				out[dIdx + 3] = 255;
			}
		}

		// Crisp outer frame around the image box (0..1000 boundary)
		drawRectFill(out, targetWidthPx, targetHeightPx, offX - 1, offY - 1, drawW + 2, 1, [56, 189, 248], 0.45);
		drawRectFill(out, targetWidthPx, targetHeightPx, offX - 1, offY + drawH, drawW + 2, 1, [56, 189, 248], 0.45);
		drawRectFill(out, targetWidthPx, targetHeightPx, offX - 1, offY, 1, drawH, [56, 189, 248], 0.45);
		drawRectFill(out, targetWidthPx, targetHeightPx, offX + drawW, offY, 1, drawH, [56, 189, 248], 0.45);

		// Panel cell border
		drawRectFill(out, targetWidthPx, targetHeightPx, px0, py0, cellW, 1, [45, 55, 72], 0.9);
		drawRectFill(out, targetWidthPx, targetHeightPx, px0, py0, 1, cellH, [45, 55, 72], 0.9);

		// Uniform 0..1000 coordinate grid (default 10x10 = exact 100-unit step on both X and Y)
		if (drawGrid) {
			const gCols = Math.max(2, Math.round(panel.gridCols ?? 10));
			const gRows = Math.max(2, Math.round(panel.gridRows ?? 10));

			for (let c = 1; c < gCols; c++) {
				const gx = offX + Math.round((c / gCols) * drawW);
				const isMajor = c % 2 === 0;
				const alpha = isMajor ? 0.5 : 0.28;
				const stride = isMajor ? 5 : 7;
				for (let y = offY; y < offY + drawH; y += stride) {
					setPixel(out, targetWidthPx, targetHeightPx, gx, y, 20, 184, 166, alpha);
					setPixel(out, targetWidthPx, targetHeightPx, gx, y + 1, 20, 184, 166, alpha);
					if (isMajor && textScale >= 2 && y + 2 < offY + drawH) {
						setPixel(out, targetWidthPx, targetHeightPx, gx, y + 2, 20, 184, 166, alpha);
					}
				}
			}

			for (let r = 1; r < gRows; r++) {
				const gy = offY + Math.round((r / gRows) * drawH);
				const isMajor = r % 2 === 0;
				const alpha = isMajor ? 0.5 : 0.28;
				const stride = isMajor ? 5 : 7;
				for (let x = offX; x < offX + drawW; x += stride) {
					setPixel(out, targetWidthPx, targetHeightPx, x, gy, 20, 184, 166, alpha);
					setPixel(out, targetWidthPx, targetHeightPx, x + 1, gy, 20, 184, 166, alpha);
					if (isMajor && textScale >= 2 && x + 2 < offX + drawW) {
						setPixel(out, targetWidthPx, targetHeightPx, x + 2, gy, 20, 184, 166, alpha);
					}
				}
			}

			// Top X-axis labels A..J centered inside each 100-unit column in the dedicated top ruler strip
			const topLabelY = offY - glyphH - Math.max(3, Math.floor((axisTopH - glyphH) / 2));
			for (let c = 0; c < gCols; c++) {
				const ch = String.fromCharCode(65 + (c % 26));
				const charW = measureBitmapTextWidth(ch, textScale);
				const tx = offX + Math.round(((c + 0.5) / gCols) * drawW - charW / 2);
				drawBitmapText(out, targetWidthPx, targetHeightPx, ch, tx, Math.max(py0 + headerH + 1, topLabelY), textScale, [94, 234, 212]);
				// Small tick mark at left edge of each column
				const tickX = offX + Math.round((c / gCols) * drawW);
				drawRectFill(out, targetWidthPx, targetHeightPx, tickX, offY - 3, 1, 2, [94, 234, 212], 0.85);
			}
			drawRectFill(out, targetWidthPx, targetHeightPx, offX + drawW, offY - 3, 1, 2, [94, 234, 212], 0.85);

			// Left Y-axis numeric labels (0, 200, 400, 600, 800, 1000) in dedicated left gutter
			const yTicks = drawH >= 50 ? [0, 200, 400, 600, 800, 1000] : [0, 500, 1000];
			for (const val of yTicks) {
				const tyRaw = offY + Math.round((val / 1000) * drawH);
				const label = String(val);
				const labelW = measureBitmapTextWidth(label, textScale);
				const labelX = Math.max(px0 + 2, offX - labelW - 4);
				const labelY = Math.max(offY, Math.min(offY + drawH - glyphH, tyRaw - Math.floor(glyphH / 2)));
				drawBitmapText(out, targetWidthPx, targetHeightPx, label, labelX, labelY, textScale, [94, 234, 212]);
				drawRectFill(out, targetWidthPx, targetHeightPx, offX - 3, Math.min(offY + drawH - 1, tyRaw), 2, 1, [94, 234, 212], 0.85);
			}
		}

		// Optional marker points (disabled by default for clean VLM input)
		if (panel.markerPointsNorm && panel.markerPointsNorm.length > 0) {
			for (const mp of panel.markerPointsNorm) {
				const mx = offX + Math.round((Math.max(0, Math.min(1000, mp.xNorm)) / 1000) * drawW);
				const my = offY + Math.round((Math.max(0, Math.min(1000, mp.yNorm)) / 1000) * drawH);
				drawRectFill(out, targetWidthPx, targetHeightPx, mx - 3, my - 3, 7, 7, [245, 158, 11], 0.95);
				drawBitmapText(out, targetWidthPx, targetHeightPx, mp.label, mx + 5, my - 4, 1, [252, 211, 77]);
			}
		}

		// Orientation tags placed cleanly in gutters outside the image (Y=500 avoids Y-ticks 400/600)
		if (panel.leftLabel) {
			const lw = measureBitmapTextWidth(panel.leftLabel, textScale);
			const lx = drawGrid ? Math.max(px0 + 3, offX - lw - 5) : px0 + 4;
			drawBitmapText(
				out,
				targetWidthPx,
				targetHeightPx,
				panel.leftLabel,
				lx,
				offY + Math.floor(drawH / 2 - glyphH / 2),
				textScale,
				[251, 191, 36],
			);
		}
		if (panel.rightLabel) {
			const rx = Math.min(px0 + cellW - measureBitmapTextWidth(panel.rightLabel, textScale) - 3, offX + drawW + 5);
			drawBitmapText(
				out,
				targetWidthPx,
				targetHeightPx,
				panel.rightLabel,
				rx,
				offY + Math.floor(drawH / 2 - glyphH / 2),
				textScale,
				[251, 191, 36],
			);
		}

		// Footer strip outside image for 10mm calibrated ruler & bottom orientation label
		const footerTopY = py0 + cellH - footerH;
		if (panel.mmPerPx && panel.mmPerPx > 0) {
			const px10mm = Math.max(8, Math.min(Math.floor(drawW * 0.45), Math.round((10 / panel.mmPerPx) * scale)));
			const barY = footerTopY + Math.floor(footerH / 2);
			const barX = offX;
			drawRectFill(out, targetWidthPx, targetHeightPx, barX, barY, px10mm, textScale >= 2 ? 3 : 2, [20, 184, 166], 0.95);
			drawBitmapText(
				out,
				targetWidthPx,
				targetHeightPx,
				"10MM",
				barX + px10mm + 5,
				footerTopY + Math.floor((footerH - glyphH) / 2),
				textScale,
				[94, 234, 212],
			);
		}
		if (panel.bottomLabel) {
			const bw = measureBitmapTextWidth(panel.bottomLabel, textScale);
			drawBitmapText(
				out,
				targetWidthPx,
				targetHeightPx,
				panel.bottomLabel,
				offX + Math.floor(drawW / 2 - bw / 2),
				footerTopY + Math.floor((footerH - glyphH) / 2),
				textScale,
				[148, 163, 184],
			);
		}
	});

	return out;
}
