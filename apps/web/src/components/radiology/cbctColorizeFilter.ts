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
 * Applies optional 3x3 Unsharp Mask (edge crispness) and 2D Color LUT directly in-place on an RGBA buffer.
 */
export function applyColorMapAndSharpenRgba(
	rgba: Uint8ClampedArray,
	width: number,
	height: number,
	colorMap?: string | number | undefined,
	sharpenAmount = 0,
): void {
	const lutTable = getRgbColorMapTable(colorMap);
	const doSharpen = sharpenAmount > 0.01 && width >= 3 && height >= 3;
	if (!lutTable && !doSharpen) return;

	let lumaCopy: Uint8Array | null = null;
	if (doSharpen) {
		const total = width * height;
		lumaCopy = new Uint8Array(total);
		for (let i = 0; i < total; i++) {
			lumaCopy[i] = rgba[i * 4] ?? 0;
		}
	}

	const strength = Math.max(0, Math.min(1.5, sharpenAmount * 1.15));

	for (let y = 0; y < height; y++) {
		const rowOff = y * width;
		for (let x = 0; x < width; x++) {
			const idx = rowOff + x;
			const p = idx * 4;
			let val = rgba[p] ?? 0;

			if (lumaCopy && x > 0 && x < width - 1 && y > 0 && y < height - 1) {
				const top = lumaCopy[idx - width] ?? val;
				const bottom = lumaCopy[idx + width] ?? val;
				const left = lumaCopy[idx - 1] ?? val;
				const right = lumaCopy[idx + 1] ?? val;
				const avg = (top + bottom + left + right) * 0.25;
				const sharpened = val + (val - avg) * strength;
				val = sharpened < 0 ? 0 : sharpened > 255 ? 255 : Math.round(sharpened);
			}

			if (lutTable) {
				const tOff = val * 3;
				rgba[p] = lutTable[tOff] ?? val;
				rgba[p + 1] = lutTable[tOff + 1] ?? val;
				rgba[p + 2] = lutTable[tOff + 2] ?? val;
			} else if (doSharpen) {
				rgba[p] = val;
				rgba[p + 1] = val;
				rgba[p + 2] = val;
			}
		}
	}
}
