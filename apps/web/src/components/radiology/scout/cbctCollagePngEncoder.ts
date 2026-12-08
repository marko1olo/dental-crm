/**
 * cbctCollagePngEncoder.ts — Pure TS RGBA-to-PNG encoder + 0..1000 coordinate grid compositor.
 * Works identically in Browser Canvas, OffscreenCanvas WebWorkers, Vitest, and Node CLI
 * without external dependencies or PII leaks.
 */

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

function adler32(bytes: Uint8Array): number {
	let a = 1;
	let b = 0;
	for (let i = 0; i < bytes.length; i++) {
		a = (a + (bytes[i] ?? 0)) % 65521;
		b = (b + a) % 65521;
	}
	return ((b << 16) | a) >>> 0;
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

/** Encodes RGBA buffer as a valid base64 PNG (no DOM required). */
export function encodeRgbaToBase64Png(
	rgba: Uint8ClampedArray,
	width: number,
	height: number,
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

	const maxBlock = 65535;
	const blockCount = Math.max(1, Math.ceil(rawScanlines.length / maxBlock));
	const zlibPayload = new Uint8Array(2 + rawScanlines.length + blockCount * 5 + 4);
	zlibPayload[0] = 0x78;
	zlibPayload[1] = 0x01;
	let pos = 2;
	let srcPos = 0;
	for (let b = 0; b < blockCount; b++) {
		const len = Math.min(maxBlock, rawScanlines.length - srcPos);
		const isLast = b === blockCount - 1 ? 1 : 0;
		zlibPayload[pos++] = isLast;
		zlibPayload[pos++] = len & 0xff;
		zlibPayload[pos++] = (len >>> 8) & 0xff;
		const nlen = (~len) & 0xffff;
		zlibPayload[pos++] = nlen & 0xff;
		zlibPayload[pos++] = (nlen >>> 8) & 0xff;
		zlibPayload.set(rawScanlines.subarray(srcPos, srcPos + len), pos);
		pos += len;
		srcPos += len;
	}
	writeU32BE(zlibPayload, pos, adler32(rawScanlines));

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
	const cIdat = makePngChunk("IDAT", zlibPayload.subarray(0, pos + 4));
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
							setPixel(dst, w, h, cursorX + gx * scale + sx, y0 + gy * scale + sy, color[0], color[1], color[2], 0.95);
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
 * Composites 1 or more panels onto an RGBA buffer with bilinear scaling,
 * dashed 0..1000 coordinate grid, R/L/A/P tags, 10 mm calibrated ruler, and marker overlays.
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
	const textScale = cellW >= 600 ? 2 : 1;

	panels.forEach((panel, idx) => {
		const col = idx % columns;
		const row = Math.floor(idx / columns);
		if (row >= rows) return;
		const px0 = col * cellW;
		const py0 = row * cellH;
		const usableW = Math.max(16, cellW - 4);
		const usableH = Math.max(16, cellH - 4);

		// Fit source image preserving aspect inside panel cell
		const scale = Math.min(usableW / Math.max(1, panel.srcWidth), usableH / Math.max(1, panel.srcHeight));
		const drawW = Math.max(1, Math.round(panel.srcWidth * scale));
		const drawH = Math.max(1, Math.round(panel.srcHeight * scale));
		const offX = px0 + Math.floor((cellW - drawW) / 2);
		const offY = py0 + Math.floor((cellH - drawH) / 2);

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

		// Panel border
		drawRectFill(out, targetWidthPx, targetHeightPx, px0, py0, cellW, 1, [45, 55, 72], 0.9);
		drawRectFill(out, targetWidthPx, targetHeightPx, px0, py0, 1, cellH, [45, 55, 72], 0.9);

		// Dashed 0..1000 coordinate grid
		if (panel.drawGrid !== false) {
			const gCols = panel.gridCols ?? 10;
			const gRows = panel.gridRows ?? 6;
			for (let c = 1; c < gCols; c++) {
				const gx = offX + Math.round((c / gCols) * drawW);
				for (let y = offY; y < offY + drawH; y += 6) {
					setPixel(out, targetWidthPx, targetHeightPx, gx, y, 20, 184, 166, 0.35);
					setPixel(out, targetWidthPx, targetHeightPx, gx, y + 1, 20, 184, 166, 0.35);
				}
			}
			for (let r = 1; r < gRows; r++) {
				const gy = offY + Math.round((r / gRows) * drawH);
				for (let x = offX; x < offX + drawW; x += 6) {
					setPixel(out, targetWidthPx, targetHeightPx, x, gy, 20, 184, 166, 0.35);
					setPixel(out, targetWidthPx, targetHeightPx, x + 1, gy, 20, 184, 166, 0.35);
				}
			}
			// Top column ticks A..J (0..1000)
			for (let c = 0; c < gCols; c++) {
				const tx = offX + Math.round(((c + 0.45) / gCols) * drawW);
				drawBitmapText(out, targetWidthPx, targetHeightPx, String.fromCharCode(65 + c), tx, offY + 3, textScale, [94, 234, 212]);
			}
		}

		// Marker points (analytics initial sketch)
		if (panel.markerPointsNorm && panel.markerPointsNorm.length > 0) {
			for (const mp of panel.markerPointsNorm) {
				const mx = offX + Math.round((Math.max(0, Math.min(1000, mp.xNorm)) / 1000) * drawW);
				const my = offY + Math.round((Math.max(0, Math.min(1000, mp.yNorm)) / 1000) * drawH);
				drawRectFill(out, targetWidthPx, targetHeightPx, mx - 3, my - 3, 7, 7, [245, 158, 11], 0.95);
				drawBitmapText(out, targetWidthPx, targetHeightPx, mp.label, mx + 5, my - 4, 1, [252, 211, 77]);
			}
		}

		// Title pill + R/L/A/P orientation + 10mm scale bar
		drawRectFill(out, targetWidthPx, targetHeightPx, px0 + 6, py0 + 6, Math.min(cellW - 12, panel.title.length * 4 * textScale + 12), 8 * textScale + 6, [15, 23, 42], 0.85);
		drawBitmapText(out, targetWidthPx, targetHeightPx, panel.title, px0 + 10, py0 + 9, textScale, [248, 250, 252]);
		if (panel.leftLabel) {
			drawBitmapText(out, targetWidthPx, targetHeightPx, panel.leftLabel, px0 + 8, py0 + Math.floor(cellH / 2), textScale, [94, 234, 212]);
		}
		if (panel.rightLabel) {
			drawBitmapText(out, targetWidthPx, targetHeightPx, panel.rightLabel, px0 + cellW - 18, py0 + Math.floor(cellH / 2), textScale, [94, 234, 212]);
		}
		if (panel.topLabel) {
			drawBitmapText(out, targetWidthPx, targetHeightPx, panel.topLabel, px0 + Math.floor(cellW / 2), py0 + 22, textScale, [148, 163, 184]);
		}
		if (panel.bottomLabel) {
			drawBitmapText(out, targetWidthPx, targetHeightPx, panel.bottomLabel, px0 + Math.floor(cellW / 2), py0 + cellH - 14, textScale, [148, 163, 184]);
		}
		if (panel.mmPerPx && panel.mmPerPx > 0) {
			const px10mm = Math.max(8, Math.round((10 / panel.mmPerPx) * scale));
			const barY = py0 + cellH - 12;
			const barX = px0 + 12;
			drawRectFill(out, targetWidthPx, targetHeightPx, barX, barY, px10mm, 2, [20, 184, 166], 0.95);
			drawBitmapText(out, targetWidthPx, targetHeightPx, "10MM", barX + px10mm + 4, barY - 3, 1, [20, 184, 166]);
		}
	});

	return out;
}
