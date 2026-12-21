/**
 * cbctColorizeFilter.ts — Calibration from CT HU Histogram, 2D Color LUTs, and 3x3 Unsharp Mask.
 */

export type CbctColorMapId =
	| "grayscale"
	| "warm_bone"
	| "enamel_dentin"
	| "bone_density"
	| "endo"
	| "inverted";

export interface HistogramWlCalibration {
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly gamma: number;
}

export interface CbctSliceQualityOptions {
	/** Display gamma curve (0.4 .. 2.4, default 1.0). <1 brightens midtones, >1 darkens. */
	readonly gamma?: number | undefined;
	/** Edge-preserving bilateral-like 3x3 denoising strength (0.0 .. 1.0, default 0.0). */
	readonly denoiseAmount?: number | undefined;
	/** Reduces bright metal beam-hardening bloom & adjacent dark streak bands (default false). */
	readonly metalArtifactReduction?: boolean | undefined;
	/** Inverts grayscale output (255 - v) before color LUT (default false). */
	readonly invert?: boolean | undefined;
}

/**
 * Calibrates initial Window Width / Window Level strictly from the CT volume's real HU histogram
 * (excluding ambient air <= -550 HU and metallic scatter spikes >= 3150 HU).
 * Ensures crisp bone, dentin, enamel, and canal contrast immediately upon volume load.
 */
export function calibrateWlFromVolumeData(
	data: Int16Array | null | undefined,
	fallbackWidth = 2600,
	fallbackLevel = 720,
): HistogramWlCalibration {
	if (!data || data.length === 0) {
		return { windowWidth: fallbackWidth, windowLevel: fallbackLevel, gamma: 1.05 };
	}

	const targetSamples = 24000;
	const stride = Math.max(1, Math.floor(data.length / targetSamples));
	const tissueSamples: number[] = [];

	for (let i = 0; i < data.length; i += stride) {
		const hu = data[i] ?? -1000;
		// Keep non-air tissue/bone/dentin/enamel, discard metallic streak spikes
		if (hu > -450 && hu < 3150) {
			tissueSamples.push(hu);
		}
	}

	if (tissueSamples.length < 64) {
		return { windowWidth: fallbackWidth, windowLevel: fallbackLevel, gamma: 1.05 };
	}

	tissueSamples.sort((a, b) => a - b);
	const n = tissueSamples.length;
	const p15 = tissueSamples[Math.floor(n * 0.15)] ?? -120;
	const p55 = tissueSamples[Math.floor(n * 0.55)] ?? 350;
	const p985 = tissueSamples[Math.min(n - 1, Math.floor(n * 0.985))] ?? 2200;

	// Edentulous / bone-only volume (no enamel >= 950 HU at 98.5th pct): tighten window so 450-650 HU ridge is bright & crisp
	if (p985 < 950) {
		const lowBound = Math.max(-350, Math.min(100, p15 - 140));
		const highBound = Math.max(780, p985 + 240);
		const rawWidth = Math.round(Math.max(920, Math.min(1500, highBound - lowBound)));
		const rawLevel = Math.round(Math.max(200, Math.min(480, (lowBound + highBound) * 0.48 + p55 * 0.08)));
		return { windowWidth: rawWidth, windowLevel: rawLevel, gamma: 1.05 };
	}

	// Standard dentate CT (ambient air + real enamel/bone): preserve exact canonical doctor default (2600 / 720)
	if (p15 <= 250 && p985 >= 950) {
		return { windowWidth: fallbackWidth, windowLevel: fallbackLevel, gamma: 1.05 };
	}

	const lowBound = Math.max(-400, Math.min(200, p15 - 140));
	const highBound = Math.max(1650, Math.min(3100, p985 + 220));
	const rawWidth = Math.round(Math.max(1700, Math.min(3200, highBound - lowBound)));
	const rawLevel = Math.round(Math.max(420, Math.min(920, (lowBound + highBound) * 0.48 + p55 * 0.08)));

	return {
		windowWidth: rawWidth,
		windowLevel: rawLevel,
		gamma: 1.05,
	};
}

function buildRgbLut(mode: CbctColorMapId): Uint8Array | null {
	if (mode === "grayscale") return null;
	const table = new Uint8Array(256 * 3);

	for (let v = 0; v < 256; v++) {
		const t = v / 255;
		let r = v;
		let g = v;
		let b = v;

		if (mode === "warm_bone") {
			// Ez3D / Romexis warm ivory-amber radiograph tone
			r = Math.min(255, Math.round(Math.pow(t, 0.92) * 255));
			g = Math.min(255, Math.round(Math.pow(t, 1.02) * 238));
			b = Math.min(255, Math.round(Math.pow(t, 1.22) * 198));
		} else if (mode === "enamel_dentin") {
			// Subtle clinical sapphire-gold: dark background -> cool bone -> ivory dentin -> crisp white enamel
			if (t < 0.28) {
				const k = t / 0.28;
				r = Math.round(k * 36);
				g = Math.round(k * 72);
				b = Math.round(k * 108);
			} else if (t < 0.65) {
				const k = (t - 0.28) / 0.37;
				r = Math.round(36 + k * (212 - 36));
				g = Math.round(72 + k * (194 - 72));
				b = Math.round(108 + k * (142 - 108));
			} else {
				const k = (t - 0.65) / 0.35;
				r = Math.round(212 + k * (255 - 212));
				g = Math.round(194 + k * (252 - 194));
				b = Math.round(142 + k * (245 - 142));
			}
		} else if (mode === "bone_density") {
			// Misch D1..D4 HU spectrum (D4 soft blue -> D3 teal -> D2 amber -> D1 crisp white)
			if (t < 0.22) {
				const k = t / 0.22;
				r = Math.round(k * 20);
				g = Math.round(k * 90);
				b = Math.round(k * 160);
			} else if (t < 0.5) {
				const k = (t - 0.22) / 0.28;
				r = Math.round(20 + k * 24);
				g = Math.round(90 + k * 125);
				b = Math.round(160 - k * 25);
			} else if (t < 0.78) {
				const k = (t - 0.5) / 0.28;
				r = Math.round(44 + k * 200);
				g = Math.round(215 - k * 40);
				b = Math.round(135 - k * 95);
			} else {
				const k = (t - 0.78) / 0.22;
				r = Math.round(244 + k * 11);
				g = Math.round(175 + k * 80);
				b = Math.round(40 + k * 215);
			}
		} else if (mode === "endo") {
			// Crisp S-curve high-clarity bone + cool ice enamel for MB2/apices
			const s = t * t * (3 - 2 * t);
			const c = Math.min(1, s * 1.06);
			r = Math.round(c * 238);
			g = Math.round(c * 248);
			b = Math.min(255, Math.round(c * 255));
		} else if (mode === "inverted") {
			const inv = 255 - v;
			r = inv;
			g = inv;
			b = inv;
		}

		table[v * 3] = r;
		table[v * 3 + 1] = g;
		table[v * 3 + 2] = b;
	}

	return table;
}

const RGB_LUT_CACHE = new Map<string, Uint8Array | null>();
const GAMMA_LUT_CACHE = new Map<number, Uint8Array>();
const MAX_GAMMA_LUT_CACHE = 32;

function getGammaLut(gamma: number): Uint8Array | null {
	if (!Number.isFinite(gamma)) return null;
	const clamped = Math.max(0.4, Math.min(2.4, gamma));
	if (Math.abs(clamped - 1.0) <= 0.01) return null;
	const key = Math.round(clamped * 100);
	const cached = GAMMA_LUT_CACHE.get(key);
	if (cached) return cached;
	const table = new Uint8Array(256);
	for (let i = 0; i < 256; i++) {
		if (i === 0) table[i] = 0;
		else if (i === 255) table[i] = 255;
		else table[i] = Math.min(255, Math.max(0, Math.round(Math.pow(i / 255, clamped) * 255)));
	}
	if (GAMMA_LUT_CACHE.size >= MAX_GAMMA_LUT_CACHE) {
		const oldest = GAMMA_LUT_CACHE.keys().next().value;
		if (oldest !== undefined) GAMMA_LUT_CACHE.delete(oldest);
	}
	GAMMA_LUT_CACHE.set(key, table);
	return table;
}

const METAL_HIGH_THRESHOLD = 245;

const isLittleEndianSystem = (() => {
	const buf = new ArrayBuffer(4);
	new Uint8Array(buf)[0] = 1;
	return new Uint32Array(buf)[0] === 1;
})();

const MAX_COLORIZE_SCRATCH_PIXELS = 1024 * 1024;
let lumaScratch: Uint8Array | null = null;
let marNearMetalScratch: Uint8Array | null = null;
let marDstScratch: Uint8Array | null = null;
let denoiseDstScratch: Uint8Array | null = null;

function acquireScratch(current: Uint8Array | null, total: number): Uint8Array {
	if (total <= MAX_COLORIZE_SCRATCH_PIXELS) {
		if (!current || current.length < total) {
			return new Uint8Array(total);
		}
		return current;
	}
	return new Uint8Array(total);
}

/**
 * Releases reusable pixel filter scratch buffers to reclaim RAM immediately on CBCT close.
 */
export function releaseCbctFilterScratchBuffers(): void {
	lumaScratch = null;
	marNearMetalScratch = null;
	marDstScratch = null;
	denoiseDstScratch = null;
	DENOISE_WEIGHT_LUT_CACHE.clear();
}

/**
 * Damps bright metal cores/halos and adjacent dark beam-hardening streak bands
 * relative to local non-metal tissue statistics. Returns `null` when no metal exists (zero-GC).
 */
function applyMetalArtifactReduction(src: Uint8Array, width: number, height: number): Uint8Array | null {
	const total = width * height;
	let hasMetal = false;
	for (let i = 0; i < total; i++) {
		if ((src[i] ?? 0) >= METAL_HIGH_THRESHOLD) {
			hasMetal = true;
			break;
		}
	}
	if (!hasMetal) return null;

	const nearMetal = acquireScratch(marNearMetalScratch, total);
	if (total <= MAX_COLORIZE_SCRATCH_PIXELS) marNearMetalScratch = nearMetal;
	nearMetal.fill(0, 0, total);
	const radius = 2;
	for (let y = 0; y < height; y++) {
		const row = y * width;
		const yMin = y - radius > 0 ? y - radius : 0;
		const yMax = y + radius < height - 1 ? y + radius : height - 1;
		for (let x = 0; x < width; x++) {
			if ((src[row + x] ?? 0) < METAL_HIGH_THRESHOLD) continue;
			const xMin = x - radius > 0 ? x - radius : 0;
			const xMax = x + radius < width - 1 ? x + radius : width - 1;
			for (let ny = yMin; ny <= yMax; ny++) {
				const nRow = ny * width;
				for (let nx = xMin; nx <= xMax; nx++) {
					nearMetal[nRow + nx] = 1;
				}
			}
		}
	}

	const dst = acquireScratch(marDstScratch, total);
	if (total <= MAX_COLORIZE_SCRATCH_PIXELS) marDstScratch = dst;
	dst.set(total === src.length ? src : src.subarray(0, total));
	for (let y = 0; y < height; y++) {
		const row = y * width;
		const yMin = y - 2 > 0 ? y - 2 : 0;
		const yMax = y + 2 < height - 1 ? y + 2 : height - 1;
		for (let x = 0; x < width; x++) {
			const idx = row + x;
			if (nearMetal[idx] !== 1) continue;
			const center = src[idx] ?? 0;

			// Compute trimmed local reference excluding metal peaks and severe photon-starvation lows
			let normalSum = 0;
			let normalCount = 0;
			let nonMetalSum = 0;
			let nonMetalCount = 0;
			const xMin = x - 2 > 0 ? x - 2 : 0;
			const xMax = x + 2 < width - 1 ? x + 2 : width - 1;
			for (let ny = yMin; ny <= yMax; ny++) {
				const nRow = ny * width;
				for (let nx = xMin; nx <= xMax; nx++) {
					if (nx === x && ny === y) continue;
					const v = src[nRow + nx] ?? 0;
					if (v < METAL_HIGH_THRESHOLD) {
						nonMetalSum += v;
						nonMetalCount++;
						if (v > 20) {
							normalSum += v;
							normalCount++;
						}
					}
				}
			}
			const ref = normalCount > 0 ? normalSum / normalCount : nonMetalCount > 0 ? nonMetalSum / nonMetalCount : center;

			if (center >= METAL_HIGH_THRESHOLD) {
				const damped = ref + (center - ref) * 0.3;
				dst[idx] = damped <= 0 ? 0 : damped >= 228 ? 228 : Math.round(damped);
			} else if (center < ref - 45) {
				const lifted = center + (ref - center) * 0.72;
				dst[idx] = lifted <= 0 ? 0 : lifted >= 255 ? 255 : Math.round(lifted);
			} else if (center > ref + 70) {
				const damped = ref + (center - ref) * 0.45;
				dst[idx] = damped <= 0 ? 0 : damped >= 255 ? 255 : Math.round(damped);
			}
		}
	}
	return dst;
}

const DENOISE_WEIGHT_LUT_CACHE = new Map<number, Float32Array>();

function getDenoiseWeightLut(clampedAmount: number): Float32Array {
	const key = Math.round(clampedAmount * 128);
	const cached = DENOISE_WEIGHT_LUT_CACHE.get(key);
	if (cached) return cached;
	const rangeThreshold = 26 + clampedAmount * 28;
	const invThreshold = 1 / rangeThreshold;
	const lut = new Float32Array(256);
	for (let d = 0; d < 256; d++) {
		lut[d] = d < rangeThreshold ? 1.0 - d * invThreshold : 0.0;
	}
	if (DENOISE_WEIGHT_LUT_CACHE.size >= 16) {
		const oldest = DENOISE_WEIGHT_LUT_CACHE.keys().next().value;
		if (oldest !== undefined) DENOISE_WEIGHT_LUT_CACHE.delete(oldest);
	}
	DENOISE_WEIGHT_LUT_CACHE.set(key, lut);
	return lut;
}

/**
 * Edge-preserving 3x3 bilateral-like denoise: averages small quantum noise (< rangeThreshold)
 * while leaving high-contrast cortical bone/air/canal edges untouched.
 */
function applyEdgePreservingDenoise(src: Uint8Array, width: number, height: number, amount: number): Uint8Array {
	const clamped = amount < 0 ? 0 : amount > 1 ? 1 : amount;
	const wLut = getDenoiseWeightLut(clamped);
	const total = width * height;
	const dst = acquireScratch(denoiseDstScratch, total);
	if (total <= MAX_COLORIZE_SCRATCH_PIXELS) denoiseDstScratch = dst;
	// Copy border rows/cols only where interior loop does not overwrite
	dst.set(total === src.length ? src : src.subarray(0, total));

	for (let y = 1; y < height - 1; y++) {
		const row = y * width;
		for (let x = 1; x < width - 1; x++) {
			const idx = row + x;
			const center = src[idx] ?? 0;

			// 4 orthogonal neighbors (spatial weight 1.0) — branchless integer LUT lookup
			const n0 = src[idx - width] ?? 0;
			const w0 = wLut[n0 > center ? n0 - center : center - n0] ?? 0;
			const n1 = src[idx + width] ?? 0;
			const w1 = wLut[n1 > center ? n1 - center : center - n1] ?? 0;
			const n2 = src[idx - 1] ?? 0;
			const w2 = wLut[n2 > center ? n2 - center : center - n2] ?? 0;
			const n3 = src[idx + 1] ?? 0;
			const w3 = wLut[n3 > center ? n3 - center : center - n3] ?? 0;

			// 4 diagonal neighbors (spatial weight 0.7)
			const n4 = src[idx - width - 1] ?? 0;
			const w4 = wLut[n4 > center ? n4 - center : center - n4] ?? 0;
			const n5 = src[idx - width + 1] ?? 0;
			const w5 = wLut[n5 > center ? n5 - center : center - n5] ?? 0;
			const n6 = src[idx + width - 1] ?? 0;
			const w6 = wLut[n6 > center ? n6 - center : center - n6] ?? 0;
			const n7 = src[idx + width + 1] ?? 0;
			const w7 = wLut[n7 > center ? n7 - center : center - n7] ?? 0;

			const orthoW = w0 + w1 + w2 + w3;
			const diagW = w4 + w5 + w6 + w7;
			const weightSum = 2.0 + orthoW + 0.7 * diagW;
			const valueSum =
				center * 2.0 +
				(n0 * w0 + n1 * w1 + n2 * w2 + n3 * w3) +
				0.7 * (n4 * w4 + n5 * w5 + n6 * w6 + n7 * w7);

			const filtered = valueSum / weightSum;
			const blended = center + (filtered - center) * clamped;
			dst[idx] = blended <= 0 ? 0 : blended >= 255 ? 255 : (blended + 0.5) | 0;
		}
	}
	return dst;
}

export function normalizeColorMapId(mode: string | number | undefined): CbctColorMapId {
	if (typeof mode === "number") {
		switch (mode) {
			case 1:
				return "bone_density";
			case 2:
				return "endo";
			case 3:
				return "inverted";
			case 4:
				return "warm_bone";
			case 5:
				return "enamel_dentin";
			default:
				return "grayscale";
		}
	}
	switch (mode) {
		case "warm_bone":
		case "enamel_dentin":
		case "bone_density":
		case "endo":
		case "inverted":
			return mode;
		default:
			return "grayscale";
	}
}

export function getRgbColorMapTable(mode: string | number | undefined): Uint8Array | null {
	const id = normalizeColorMapId(mode);
	if (id === "grayscale") return null;
	let cached = RGB_LUT_CACHE.get(id);
	if (!cached) {
		cached = buildRgbLut(id);
		RGB_LUT_CACHE.set(id, cached);
	}
	return cached;
}

/**
 * Applies optional Metal Artifact Reduction, edge-preserving 3x3 denoising, 3x3 Unsharp Mask,
 * O(1) Gamma LUT, inversion, and 2D Color LUT directly in-place on an RGBA buffer.
 */
export function applyColorMapAndSharpenRgba(
	rgba: Uint8ClampedArray,
	width: number,
	height: number,
	colorMap?: string | number | undefined,
	sharpenAmount = 0,
	quality?: CbctSliceQualityOptions | undefined,
): void {
	const lutTable = getRgbColorMapTable(colorMap);
	const gammaLut = quality?.gamma !== undefined ? getGammaLut(quality.gamma) : null;
	const doInvert = Boolean(quality?.invert);
	const doMar = Boolean(quality?.metalArtifactReduction) && width >= 3 && height >= 3;
	const denoiseAmount = quality?.denoiseAmount ?? 0;
	const doDenoise = denoiseAmount > 0.01 && width >= 3 && height >= 3;
	const doSharpen = sharpenAmount > 0.01 && width >= 3 && height >= 3;
	if (!lutTable && !gammaLut && !doInvert && !doMar && !doDenoise && !doSharpen) return;

	const total = width * height;
	const needLumaBuffer = doMar || doDenoise || doSharpen;
	let luma: Uint8Array | null = null;
	if (needLumaBuffer) {
		luma = acquireScratch(lumaScratch, total);
		if (total <= MAX_COLORIZE_SCRATCH_PIXELS) lumaScratch = luma;
		for (let i = 0; i < total; i++) {
			luma[i] = rgba[i * 4] ?? 0;
		}
		if (doMar) {
			const reduced = applyMetalArtifactReduction(luma, width, height);
			if (reduced) luma = reduced;
		}
		if (doDenoise) {
			luma = applyEdgePreservingDenoise(luma, width, height, denoiseAmount);
		}
	}

	const strength = Math.max(0, Math.min(1.5, sharpenAmount * 1.15));
	const rgba32 =
		!lutTable && isLittleEndianSystem && rgba.byteOffset % 4 === 0 && rgba.length >= total * 4
			? new Uint32Array(rgba.buffer, rgba.byteOffset, total)
			: null;

	for (let y = 0; y < height; y++) {
		const rowOff = y * width;
		const isInnerY = y > 0 && y < height - 1;
		for (let x = 0; x < width; x++) {
			const idx = rowOff + x;
			const p = idx * 4;
			let val = luma ? (luma[idx] ?? 0) : (rgba[p] ?? 0);

			if (doSharpen && luma && isInnerY && x > 0 && x < width - 1) {
				const top = luma[idx - width] ?? 0;
				const bottom = luma[idx + width] ?? 0;
				const left = luma[idx - 1] ?? 0;
				const right = luma[idx + 1] ?? 0;
				const avg = (top + bottom + left + right) * 0.25;
				const sharpened = val + (val - avg) * strength;
				val = sharpened <= 0 ? 0 : sharpened >= 255 ? 255 : (sharpened + 0.5) | 0;
			}

			if (gammaLut) {
				val = gammaLut[val] ?? val;
			}
			if (doInvert) {
				val = 255 - val;
			}

			if (rgba32) {
				const alpha = (rgba32[idx] ?? 0) & 0xff000000;
				rgba32[idx] = val | (val << 8) | (val << 16) | alpha;
			} else if (lutTable) {
				const tOff = val * 3;
				rgba[p] = lutTable[tOff] ?? val;
				rgba[p + 1] = lutTable[tOff + 1] ?? val;
				rgba[p + 2] = lutTable[tOff + 2] ?? val;
			} else {
				rgba[p] = val;
				rgba[p + 1] = val;
				rgba[p + 2] = val;
			}
		}
	}
}
