/**
 * DENTE Dental CRM — Hybrid 3D Odontogram Anchor Manifest (W57C / H-30)
 *
 * Calibrated directly to the 32 licensed photorealistic 3D WebP sprites in
 * apps/web/public/assets/odontogram/3d-v1/t{11..48}.webp (266.3 KB total, 0 external CDN).
 *
 * Scale-by-height invariant:
 * - Every sprite has natural height H = 576 inside viewBox vertical range [-60, 616] (height = 676).
 * - All 16 upper teeth align gingival endpoints at Y = 389.5; all 16 lower teeth align at Y = 185.5.
 * - Scaling strictly by height keeps the gingival margin, occlusal plane, and bridge bars dead-level
 *   across the entire arch regardless of individual Wheeler cell widths.
 */

export type OdontogramRenderMode = "raster3d" | "vector25d";

export interface Tooth3dApexSpec {
	readonly x: number;
	readonly y: number;
	readonly midX: number;
	readonly midY: number;
}

export interface Tooth3dSpriteSpec {
	readonly fdi: number;
	readonly spritePath: string;
	readonly w: number;
	readonly h: number;
	readonly lower: boolean;
	readonly top: number;
	readonly bottom: number;
	readonly crownEdge: number;
	readonly cejMean: number;
	readonly crownL: number;
	readonly crownR: number;
	readonly cej: readonly (readonly [number, number])[];
	readonly apices: readonly Tooth3dApexSpec[];
	readonly furcation?: { readonly x: number; readonly y: number } | undefined;
}

export interface Tooth3dSurfaceZone {
	readonly cx: number;
	readonly cy: number;
	readonly rx: number;
	readonly ry: number;
}

export type Tooth3dSurfaceLetter = "M" | "O" | "D" | "V" | "L" | "C";

export const RASTER_3D_VIEWBOX_TOP = -60;
export const RASTER_3D_VIEWBOX_HEIGHT = 676;
export const RASTER_3D_UPPER_BRIDGE_CONNECTOR_Y = 446;
export const RASTER_3D_LOWER_BRIDGE_CONNECTOR_Y = 128;
export const RASTER_3D_UPPER_BRIDGE_BRACKET_Y = 446;
export const RASTER_3D_LOWER_BRIDGE_BRACKET_Y = 128;

const CROWN_MM_UPPER = [0, 10.5, 9, 10, 8.5, 7.5, 7.5, 7, 6.5] as const;
const CROWN_MM_LOWER = [0, 9, 9.5, 11, 8.5, 8, 7.5, 7, 7] as const;

type RawSpriteData = Omit<Tooth3dSpriteSpec, "fdi" | "spritePath">;

const RAW_ADULT_32_SPECS: Readonly<Record<number, RawSpriteData>> = {
	11: {
		w: 180, h: 576, lower: false, top: 91, bottom: 542, crownEdge: 542, cejMean: 369.6, crownL: 4, crownR: 176,
		cej: [[0, 389.5], [14.9, 389.5], [29.8, 387], [44.8, 375], [59.7, 354.5], [74.6, 341], [89.5, 337.5], [104.4, 342], [119.3, 358], [134.2, 379], [149.2, 388.5], [164.1, 389.5], [179, 389.5]],
		apices: [{ x: 62, y: 91, midX: 79, midY: 230 }],
	},
	12: {
		w: 150, h: 576, lower: false, top: 136, bottom: 525, crownEdge: 525, cejMean: 370.4, crownL: 5, crownR: 142,
		cej: [[0, 389.5], [12.4, 389.5], [24.8, 380.5], [37.2, 360.5], [49.7, 342.5], [62.1, 337.5], [74.5, 341], [86.9, 357.5], [99.3, 377.5], [111.8, 388.5], [124.2, 389.5], [136.6, 389.5], [149, 389.5]],
		apices: [{ x: 40, y: 136, midX: 52, midY: 253 }],
	},
	13: {
		w: 180, h: 576, lower: false, top: 27, bottom: 557, crownEdge: 557, cejMean: 372.4, crownL: 1, crownR: 177,
		cej: [[0, 389.5], [14.9, 389.5], [29.8, 389.5], [44.8, 382], [59.7, 361], [74.6, 342.5], [89.5, 337.5], [104.4, 343.5], [119.3, 366.5], [134.2, 386], [149.2, 389.5], [164.1, 389.5], [179, 389.5]],
		apices: [{ x: 56, y: 27, midX: 77, midY: 199 }],
	},
	14: {
		w: 148, h: 576, lower: false, top: 39, bottom: 516, crownEdge: 516, cejMean: 370.5, crownL: 2, crownR: 144,
		cej: [[0, 389.5], [12.2, 389.5], [24.5, 388.5], [36.8, 377.5], [49, 357.5], [61.2, 342], [73.5, 337.5], [85.8, 342.5], [98, 361], [110.2, 381], [122.5, 389.5], [134.8, 389.5], [147, 389.5]],
		apices: [{ x: 55, y: 40, midX: 66.5, midY: 204 }],
	},
	15: {
		w: 142, h: 576, lower: false, top: 60, bottom: 515, crownEdge: 515, cejMean: 370.4, crownL: 2, crownR: 138,
		cej: [[0, 389.5], [11.8, 389.5], [23.5, 389], [35.2, 381.5], [47, 361], [58.8, 342.5], [70.5, 337.5], [82.2, 342], [94, 357.5], [105.8, 377.5], [117.5, 388.5], [129.2, 389.5], [141, 389.5]],
		apices: [{ x: 52, y: 60, midX: 64.5, midY: 215 }],
	},
	16: {
		w: 212, h: 576, lower: false, top: 48, bottom: 535, crownEdge: 535, cejMean: 379.8, crownL: 1, crownR: 207,
		cej: [[0, 389.5], [17.6, 389.5], [35.2, 389.5], [52.8, 385], [70.3, 375], [87.9, 365.5], [105.5, 363.5], [123.1, 365.5], [140.7, 373], [158.2, 383], [175.8, 388.5], [193.4, 389.5], [211, 389.5]],
		apices: [
			{ x: 45, y: 77, midX: 50.5, midY: 134 },
			{ x: 99, y: 48, midX: 105, midY: 134 },
			{ x: 134, y: 92, midX: 144, midY: 155 },
		],
		furcation: { x: 70, y: 148 },
	},
	17: {
		w: 196, h: 576, lower: false, top: 105, bottom: 516, crownEdge: 516, cejMean: 379.7, crownL: 1, crownR: 192,
		cej: [[0, 389.5], [16.2, 389.5], [32.5, 388.5], [48.8, 383], [65, 373], [81.2, 365.5], [97.5, 363.5], [113.8, 365.5], [130, 374], [146.2, 384.5], [162.5, 389], [178.8, 389.5], [195, 389.5]],
		apices: [{ x: 43, y: 121, midX: 48.5, midY: 154 }, { x: 81, y: 106, midX: 87.5, midY: 154 }, { x: 111, y: 118, midX: 122.5, midY: 154 }],
		furcation: { x: 64, y: 162 },
	},
	18: {
		w: 184, h: 576, lower: false, top: 115, bottom: 500, crownEdge: 500, cejMean: 377.4, crownL: 3, crownR: 182,
		cej: [[0, 389.5], [15.2, 388.5], [30.5, 385.5], [45.8, 377.5], [61, 369.5], [76.2, 364.5], [91.5, 363.5], [106.8, 365], [122, 370], [137.2, 378.5], [152.5, 385.5], [167.8, 389.5], [183, 389.5]],
		apices: [{ x: 95, y: 115, midX: 79, midY: 246 }],
	},
	21: {
		w: 180, h: 576, lower: false, top: 91, bottom: 542, crownEdge: 542, cejMean: 369.6, crownL: 3, crownR: 175,
		cej: [[0, 389.5], [14.9, 389.5], [29.8, 388.5], [44.8, 379], [59.7, 358.5], [74.6, 342], [89.5, 337.5], [104.4, 341], [119.3, 354.5], [134.2, 375], [149.2, 387], [164.1, 389.5], [179, 389.5]],
		apices: [{ x: 116, y: 91, midX: 100, midY: 230 }],
	},
	22: {
		w: 150, h: 576, lower: false, top: 136, bottom: 525, crownEdge: 525, cejMean: 370.4, crownL: 7, crownR: 144,
		cej: [[0, 389.5], [12.4, 389.5], [24.8, 389.5], [37.2, 388.5], [49.7, 377.5], [62.1, 357.5], [74.5, 342], [86.9, 337.5], [99.3, 342.5], [111.8, 360.5], [124.2, 380], [136.6, 389.5], [149, 389.5]],
		apices: [{ x: 108, y: 136, midX: 97, midY: 253 }],
	},
	23: {
		w: 180, h: 576, lower: false, top: 27, bottom: 557, crownEdge: 557, cejMean: 372.4, crownL: 2, crownR: 178,
		cej: [[0, 389.5], [14.9, 389.5], [29.8, 389.5], [44.8, 386], [59.7, 366.5], [74.6, 343.5], [89.5, 337.5], [104.4, 342], [119.3, 361], [134.2, 381.5], [149.2, 389.5], [164.1, 389.5], [179, 389.5]],
		apices: [{ x: 123, y: 27, midX: 102, midY: 199 }],
	},
	24: {
		w: 148, h: 576, lower: false, top: 39, bottom: 516, crownEdge: 516, cejMean: 370.5, crownL: 3, crownR: 145,
		cej: [[0, 389.5], [12.2, 389.5], [24.5, 389.5], [36.8, 381], [49, 361], [61.2, 342.5], [73.5, 337.5], [85.8, 342], [98, 357.5], [110.2, 377.5], [122.5, 388], [134.8, 389.5], [147, 389.5]],
		apices: [{ x: 91, y: 40, midX: 80.5, midY: 204 }],
	},
	25: {
		w: 142, h: 576, lower: false, top: 60, bottom: 515, crownEdge: 515, cejMean: 370.5, crownL: 3, crownR: 139,
		cej: [[0, 389.5], [11.8, 389.5], [23.5, 387.5], [35.2, 377.5], [47, 357.5], [58.8, 342], [70.5, 337.5], [82.2, 342.5], [94, 360.5], [105.8, 381], [117.5, 389.5], [129.2, 389.5], [141, 389.5]],
		apices: [{ x: 88, y: 60, midX: 76.5, midY: 215 }],
	},
	26: {
		w: 212, h: 576, lower: false, top: 48, bottom: 535, crownEdge: 535, cejMean: 379.8, crownL: 4, crownR: 210,
		cej: [[0, 389.5], [17.6, 389.5], [35.2, 388.5], [52.8, 383], [70.3, 373], [87.9, 365.5], [105.5, 363.5], [123.1, 365.5], [140.7, 375], [158.2, 385], [175.8, 389.5], [193.4, 389.5], [211, 389.5]],
		apices: [
			{ x: 78, y: 92, midX: 68, midY: 155 },
			{ x: 111, y: 48, midX: 107, midY: 134 },
			{ x: 165, y: 77, midX: 160.5, midY: 134 },
		],
		furcation: { x: 142, y: 148 },
	},
	27: {
		w: 196, h: 576, lower: false, top: 105, bottom: 516, crownEdge: 516, cejMean: 379.7, crownL: 3, crownR: 194,
		cej: [[0, 389.5], [16.2, 389.5], [32.5, 389.5], [48.8, 384.5], [65, 374], [81.2, 365.5], [97.5, 363.5], [113.8, 365.5], [130, 373], [146.2, 383], [162.5, 388.5], [178.8, 389.5], [195, 389.5]],
		apices: [{ x: 83, y: 118, midX: 72.5, midY: 154 }, { x: 113, y: 106, midX: 107.5, midY: 154 }, { x: 151, y: 121, midX: 146.5, midY: 154 }],
		furcation: { x: 132, y: 162 },
	},
	28: {
		w: 184, h: 576, lower: false, top: 115, bottom: 500, crownEdge: 500, cejMean: 377.3, crownL: 1, crownR: 180,
		cej: [[0, 389.5], [15.2, 389.5], [30.5, 386.5], [45.8, 378.5], [61, 370], [76.2, 365], [91.5, 363.5], [106.8, 364.5], [122, 369.5], [137.2, 377.5], [152.5, 385], [167.8, 388.5], [183, 389.5]],
		apices: [{ x: 87, y: 115, midX: 104, midY: 246 }],
	},
	31: {
		w: 180, h: 576, lower: true, top: 73, bottom: 443, crownEdge: 73, cejMean: 198.2, crownL: 35, crownR: 145,
		cej: [[0, 185.5], [14.9, 185.5], [29.8, 185.5], [44.8, 185.5], [59.7, 196.5], [74.6, 226.5], [89.5, 237.5], [104.4, 226.5], [119.3, 196.5], [134.2, 185.5], [149.2, 185.5], [164.1, 185.5], [179, 185.5]],
		apices: [{ x: 76, y: 443, midX: 88, midY: 320 }],
	},
	32: {
		w: 150, h: 576, lower: true, top: 76, bottom: 459, crownEdge: 76, cejMean: 201.1, crownL: 20, crownR: 132,
		cej: [[0, 185.5], [12.4, 185.5], [24.8, 185.5], [37.2, 187.5], [49.7, 206], [62.1, 229.5], [74.5, 237.5], [86.9, 230.5], [99.3, 208.5], [111.8, 188.5], [124.2, 185.5], [136.6, 185.5], [149, 185.5]],
		apices: [{ x: 31, y: 459, midX: 60.5, midY: 330 }],
	},
	33: {
		w: 180, h: 576, lower: true, top: 41, bottom: 504, crownEdge: 41, cejMean: 203.1, crownL: 19, crownR: 160,
		cej: [[0, 185.5], [14.9, 185.5], [29.8, 185.5], [44.8, 193.5], [59.7, 214], [74.6, 233], [89.5, 237.5], [104.4, 232], [119.3, 212.5], [134.2, 191.5], [149.2, 185.5], [164.1, 185.5], [179, 185.5]],
		apices: [{ x: 82, y: 503, midX: 87, midY: 353 }],
	},
	34: {
		w: 148, h: 576, lower: true, top: 55, bottom: 542, crownEdge: 55, cejMean: 205.9, crownL: 5, crownR: 144,
		cej: [[0, 185.5], [12.2, 185.5], [24.5, 189], [36.8, 203], [49, 221.5], [61.2, 234], [73.5, 237.5], [85.8, 232.5], [98, 216], [110.2, 195.5], [122.5, 186.5], [134.8, 185.5], [147, 185.5]],
		apices: [{ x: 57, y: 542, midX: 64, midY: 373 }],
	},
	35: {
		w: 142, h: 576, lower: true, top: 86, bottom: 540, crownEdge: 86, cejMean: 206.4, crownL: 2, crownR: 139,
		cej: [[0, 185.5], [11.8, 185.5], [23.5, 190], [35.2, 203], [47, 222], [58.8, 234], [70.5, 237.5], [82.2, 233], [94, 217.5], [105.8, 197.5], [117.5, 186.5], [129.2, 185.5], [141, 185.5]],
		apices: [{ x: 34, y: 540, midX: 56, midY: 373 }],
	},
	36: {
		w: 212, h: 576, lower: true, top: 77, bottom: 544, crownEdge: 77, cejMean: 197, crownL: 1, crownR: 210,
		cej: [[0, 185.5], [17.6, 185.5], [35.2, 187.5], [52.8, 195], [70.3, 204], [87.9, 209.5], [105.5, 211.5], [123.1, 210], [140.7, 204.5], [158.2, 196], [175.8, 188.5], [193.4, 185.5], [211, 185.5]],
		apices: [{ x: 55, y: 544, midX: 68.5, midY: 370 }, { x: 152, y: 528, midX: 163.5, midY: 370 }],
		furcation: { x: 109, y: 326 },
	},
	37: {
		w: 196, h: 576, lower: true, top: 95, bottom: 472, crownEdge: 95, cejMean: 196.4, crownL: 7, crownR: 194,
		cej: [[0, 185.5], [16.2, 185.5], [32.5, 187.5], [48.8, 194.5], [65, 204], [81.2, 209.5], [97.5, 211.5], [113.8, 209.5], [130, 203], [146.2, 193.5], [162.5, 187.5], [178.8, 185.5], [195, 185.5]],
		apices: [{ x: 15, y: 459, midX: 32.5, midY: 334 }, { x: 82, y: 468, midX: 112, midY: 334 }],
		furcation: { x: 72, y: 296 },
	},
	38: {
		w: 184, h: 576, lower: true, top: 103, bottom: 426, crownEdge: 103, cejMean: 196.8, crownL: 3, crownR: 180,
		cej: [[0, 185.5], [15.2, 185.5], [30.5, 187.5], [45.8, 195], [61, 204], [76.2, 209.5], [91.5, 211.5], [106.8, 209.5], [122, 204], [137.2, 195], [152.5, 188.5], [167.8, 185.5], [183, 185.5]],
		apices: [{ x: 68, y: 418, midX: 73.5, midY: 366 }, { x: 122, y: 425, midX: 131.5, midY: 366 }],
		furcation: { x: 95, y: 366 },
	},
	41: {
		w: 180, h: 576, lower: true, top: 73, bottom: 443, crownEdge: 73, cejMean: 198.2, crownL: 34, crownR: 144,
		cej: [[0, 185.5], [14.9, 185.5], [29.8, 185.5], [44.8, 185.5], [59.7, 196.5], [74.6, 226.5], [89.5, 237.5], [104.4, 226.5], [119.3, 196.5], [134.2, 185.5], [149.2, 185.5], [164.1, 185.5], [179, 185.5]],
		apices: [{ x: 102, y: 443, midX: 91, midY: 320 }],
	},
	42: {
		w: 150, h: 576, lower: true, top: 76, bottom: 459, crownEdge: 76, cejMean: 201.1, crownL: 17, crownR: 129,
		cej: [[0, 185.5], [12.4, 185.5], [24.8, 185.5], [37.2, 189], [49.7, 208.5], [62.1, 230.5], [74.5, 237.5], [86.9, 229.5], [99.3, 206], [111.8, 187.5], [124.2, 185.5], [136.6, 185.5], [149, 185.5]],
		apices: [{ x: 117, y: 459, midX: 88.5, midY: 330 }],
	},
	43: {
		w: 180, h: 576, lower: true, top: 41, bottom: 504, crownEdge: 41, cejMean: 203.1, crownL: 19, crownR: 160,
		cej: [[0, 185.5], [14.9, 185.5], [29.8, 185.5], [44.8, 191.5], [59.7, 212.5], [74.6, 232], [89.5, 237.5], [104.4, 232.5], [119.3, 214], [134.2, 193], [149.2, 185.5], [164.1, 185.5], [179, 185.5]],
		apices: [{ x: 97, y: 503, midX: 92, midY: 353 }],
	},
	44: {
		w: 148, h: 576, lower: true, top: 55, bottom: 542, crownEdge: 55, cejMean: 205.9, crownL: 3, crownR: 142,
		cej: [[0, 185.5], [12.2, 185.5], [24.5, 186.5], [36.8, 196], [49, 216], [61.2, 232.5], [73.5, 237.5], [85.8, 234], [98, 221.5], [110.2, 203], [122.5, 190], [134.8, 185.5], [147, 185.5]],
		apices: [{ x: 89, y: 542, midX: 83, midY: 373 }],
	},
	45: {
		w: 142, h: 576, lower: true, top: 86, bottom: 540, crownEdge: 86, cejMean: 206.4, crownL: 2, crownR: 139,
		cej: [[0, 185.5], [11.8, 185.5], [23.5, 187.5], [35.2, 197.5], [47, 217.5], [58.8, 233], [70.5, 237.5], [82.2, 234], [94, 222], [105.8, 203], [117.5, 189], [129.2, 185.5], [141, 185.5]],
		apices: [{ x: 106, y: 540, midX: 85, midY: 373 }],
	},
	46: {
		w: 212, h: 576, lower: true, top: 77, bottom: 544, crownEdge: 77, cejMean: 197, crownL: 1, crownR: 210,
		cej: [[0, 185.5], [17.6, 185.5], [35.2, 188.5], [52.8, 196], [70.3, 204.5], [87.9, 210.5], [105.5, 211.5], [123.1, 209.5], [140.7, 204], [158.2, 195], [175.8, 187.5], [193.4, 185.5], [211, 185.5]],
		apices: [{ x: 58, y: 528, midX: 47.5, midY: 370 }, { x: 155, y: 544, midX: 142.5, midY: 370 }],
		furcation: { x: 103, y: 326 },
	},
	47: {
		w: 196, h: 576, lower: true, top: 95, bottom: 472, crownEdge: 95, cejMean: 196.4, crownL: 1, crownR: 188,
		cej: [[0, 185.5], [16.2, 185.5], [32.5, 186.5], [48.8, 193.5], [65, 203], [81.2, 209.5], [97.5, 211.5], [113.8, 209.5], [130, 204], [146.2, 194.5], [162.5, 187.5], [178.8, 185.5], [195, 185.5]],
		apices: [{ x: 112, y: 468, midX: 83, midY: 334 }, { x: 179, y: 459, midX: 162.5, midY: 334 }],
		furcation: { x: 124, y: 296 },
	},
	48: {
		w: 184, h: 576, lower: true, top: 103, bottom: 426, crownEdge: 103, cejMean: 196.8, crownL: 3, crownR: 180,
		cej: [[0, 185.5], [15.2, 185.5], [30.5, 187.5], [45.8, 195], [61, 204], [76.2, 209.5], [91.5, 211.5], [106.8, 209.5], [122, 204], [137.2, 195], [152.5, 188.5], [167.8, 185.5], [183, 185.5]],
		apices: [{ x: 60, y: 425, midX: 51.5, midY: 366 }, { x: 114, y: 418, midX: 109.5, midY: 366 }],
		furcation: { x: 82, y: 366 },
	},
};

export const TOOTH_3D_ANCHOR_MAP: ReadonlyMap<number, Tooth3dSpriteSpec> = new Map(
	Object.entries(RAW_ADULT_32_SPECS).map(([key, spec]) => {
		const fdi = Number(key);
		return [
			fdi,
			{
				...spec,
				fdi,
				spritePath: `/assets/odontogram/3d-v1/t${fdi}.webp`,
			},
		];
	}),
);

export function getTooth3dAnchor(fdi: number): Tooth3dSpriteSpec | null {
	return TOOTH_3D_ANCHOR_MAP.get(fdi) ?? null;
}

export function isPediatricFdi(fdi: number): boolean {
	return fdi >= 51 && fdi <= 85;
}

export function getAllCanonical3dSpriteUrls(): readonly string[] {
	const urls: string[] = [];
	for (const spec of TOOTH_3D_ANCHOR_MAP.values()) {
		urls.push(spec.spritePath);
	}
	return urls;
}

/** +1 for upper jaw (crown points downward in SVG Y), -1 for lower jaw (crown points upward). */
export function getCrownDirection(g: Tooth3dSpriteSpec): 1 | -1 {
	return g.crownEdge > g.cejMean ? 1 : -1;
}

export function getCrownHeightPx(g: Tooth3dSpriteSpec): number {
	return Math.abs(g.crownEdge - g.cejMean);
}

/** Clinical millimeter-to-SVG-pixel scale for periodontal recession & pocket probing depth. */
export function getPxPerMm(fdi: number, g: Tooth3dSpriteSpec): number {
	const pos = fdi % 10;
	const table = g.lower ? CROWN_MM_LOWER : CROWN_MM_UPPER;
	const mm = table[pos] ?? 8;
	return getCrownHeightPx(g) / mm;
}

/** Right quadrants (1, 4, 5, 8) have mesial surface facing right (+X); left quadrants (2, 3, 6, 7) face left (-X). */
export function isRightQuadrantFdi(fdi: number): boolean {
	const q = Math.floor(fdi / 10);
	return q === 1 || q === 4 || q === 5 || q === 8;
}

/** Interpolate exact CEJ Y coordinate at horizontal position x in [0, g.w]. */
export function sampleCejY(g: Tooth3dSpriteSpec, x: number): number {
	const pts = g.cej;
	const first = pts[0];
	const last = pts[pts.length - 1];
	if (!first || !last) return g.cejMean;
	if (x <= first[0]) return first[1];
	if (x >= last[0]) return last[1];
	for (let i = 1; i < pts.length; i++) {
		const a = pts[i - 1];
		const b = pts[i];
		if (a && b && x <= b[0]) {
			const t = (x - a[0]) / Math.max(1e-6, b[0] - a[0]);
			return a[1] + (b[1] - a[1]) * t;
		}
	}
	return g.cejMean;
}

/**
 * Smooth quadratic spline along the measured CEJ curve, shifted apically by `apicalShiftPx`
 * and extended horizontally by `extendX` beyond [0..g.w] for 0px seamless gingival continuity.
 * When `taperToPapilla` is true (gingival recession), interdental papilla endpoints stay anchored
 * to the neighboring teeth so the gum margin sweeps seamlessly without vertical cell steps.
 */
export function buildCejCurvePath(
	g: Tooth3dSpriteSpec,
	apicalShiftPx = 0,
	extendX = 0,
	taperToPapilla = false,
	laneBounds?: { readonly left: number; readonly right: number } | undefined,
): string {
	const dir = getCrownDirection(g);
	const spanLeft = laneBounds?.left ?? 0;
	const spanRight = laneBounds?.right ?? g.w;
	const spanWidth = Math.max(1, spanRight - spanLeft);
	const shifted = g.cej.map(([x, y]) => {
		const norm = Math.max(0, Math.min(1, (x - spanLeft) / spanWidth));
		const weight = taperToPapilla ? Math.pow(Math.sin(norm * Math.PI), 1.1) : 1;
		return [x, y - dir * apicalShiftPx * weight] as const;
	});
	const first = shifted[0];
	const last = shifted[shifted.length - 1];
	if (!first || !last) return "";
	let d = `M ${(first[0] - extendX).toFixed(1)} ${first[1].toFixed(1)} L ${first[0].toFixed(1)} ${first[1].toFixed(1)}`;
	for (let i = 1; i < shifted.length; i++) {
		const prev = shifted[i - 1];
		const curr = shifted[i];
		if (!prev || !curr) continue;
		const mx = (prev[0] + curr[0]) * 0.5;
		const my = (prev[1] + curr[1]) * 0.5;
		d += ` Q ${prev[0].toFixed(1)} ${prev[1].toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
	}
	d += ` L ${last[0].toFixed(1)} ${last[1].toFixed(1)} L ${(last[0] + extendX).toFixed(1)} ${last[1].toFixed(1)}`;
	return d;
}

/** Smooth flattened edentulous alveolar ridge curve for missing teeth & bridge pontics (0 acute root scallop). */
export function buildEdentulousRidgePath(
	g: Tooth3dSpriteSpec,
	extendX = 0,
	apicalDipPx = 10,
): string {
	const first = g.cej[0];
	const last = g.cej[g.cej.length - 1];
	const baseY = first?.[1] ?? g.cejMean;
	const endY = last?.[1] ?? baseY;
	const dir = getCrownDirection(g);
	const ridgeY = (baseY + endY) * 0.5 - dir * apicalDipPx;
	return (
		`M ${(-extendX).toFixed(1)} ${baseY.toFixed(1)} ` +
		`L 0.0 ${baseY.toFixed(1)} ` +
		`C ${(g.w * 0.28).toFixed(1)} ${ridgeY.toFixed(1)}, ${(g.w * 0.72).toFixed(1)} ${ridgeY.toFixed(1)}, ${g.w.toFixed(1)} ${endY.toFixed(1)} ` +
		`L ${(g.w + extendX).toFixed(1)} ${endY.toFixed(1)}`
	);
}

/** Anatomical dashed socket outline for missing/extracted teeth (08K §3.3.3 Layer 1). */
export function buildMissingSocketOutlinePath(g: Tooth3dSpriteSpec): string {
	const dir = getCrownDirection(g);
	const cx = (g.crownL + g.crownR) * 0.5;
	const crownW = g.crownR - g.crownL;
	const hwCrown = crownW * 0.34;
	const hwNeck = crownW * 0.27;
	const hwApex = Math.max(7, crownW * 0.11);
	const occY = g.crownEdge - dir * 10;
	const neckY = g.cejMean;

	const sortedApices = [...g.apices].sort((a, b) => a.x - b.x);
	const leftApex = sortedApices[0];
	const rightApex = sortedApices[sortedApices.length - 1];
	if (leftApex && rightApex && sortedApices.length >= 2 && rightApex.x - leftApex.x >= crownW * 0.25) {
		const hwRootTip = Math.max(7, crownW * 0.085);
		const furcX = g.furcation?.x ?? (leftApex.x + rightApex.x) * 0.5;
		const furcY = g.furcation?.y ?? (neckY - dir * 56);
		return (
			`M ${(cx - hwCrown).toFixed(1)} ${occY.toFixed(1)} ` +
			`Q ${(cx - hwNeck).toFixed(1)} ${neckY.toFixed(1)} ${(leftApex.x - hwRootTip).toFixed(1)} ${leftApex.y.toFixed(1)} ` +
			`Q ${leftApex.x.toFixed(1)} ${(leftApex.y - dir * 12).toFixed(1)} ${(leftApex.x + hwRootTip).toFixed(1)} ${leftApex.y.toFixed(1)} ` +
			`Q ${(furcX - hwRootTip * 0.8).toFixed(1)} ${((leftApex.y + furcY) * 0.5).toFixed(1)} ${furcX.toFixed(1)} ${furcY.toFixed(1)} ` +
			`Q ${(furcX + hwRootTip * 0.8).toFixed(1)} ${((rightApex.y + furcY) * 0.5).toFixed(1)} ${(rightApex.x - hwRootTip).toFixed(1)} ${rightApex.y.toFixed(1)} ` +
			`Q ${rightApex.x.toFixed(1)} ${(rightApex.y - dir * 12).toFixed(1)} ${(rightApex.x + hwRootTip).toFixed(1)} ${rightApex.y.toFixed(1)} ` +
			`Q ${(cx + hwNeck).toFixed(1)} ${neckY.toFixed(1)} ${(cx + hwCrown).toFixed(1)} ${occY.toFixed(1)} ` +
			`Q ${cx.toFixed(1)} ${(occY + dir * 14).toFixed(1)} ${(cx - hwCrown).toFixed(1)} ${occY.toFixed(1)} Z`
		);
	}

	const primaryApex = getPrimaryApex(g);
	const apexY = primaryApex ? primaryApex.y : (dir === 1 ? g.top + 12 : g.bottom - 12);
	const apexX = primaryApex ? primaryApex.x : cx;
	return (
		`M ${(cx - hwCrown).toFixed(1)} ${occY.toFixed(1)} ` +
		`Q ${(cx - hwNeck).toFixed(1)} ${neckY.toFixed(1)} ${(apexX - hwApex).toFixed(1)} ${apexY.toFixed(1)} ` +
		`Q ${apexX.toFixed(1)} ${(apexY - dir * 14).toFixed(1)} ${(apexX + hwApex).toFixed(1)} ${apexY.toFixed(1)} ` +
		`Q ${(cx + hwNeck).toFixed(1)} ${neckY.toFixed(1)} ${(cx + hwCrown).toFixed(1)} ${occY.toFixed(1)} ` +
		`Q ${cx.toFixed(1)} ${(occY + dir * 14).toFixed(1)} ${(cx - hwCrown).toFixed(1)} ${occY.toFixed(1)} Z`
	);
}

/** Closed clip path enclosing ONLY the anatomical crown (from CEJ to occlusal edge). Cuts off roots cleanly for implants & pontics. */
export function buildCrownClipPath(g: Tooth3dSpriteSpec, cejOffsetPx = 4): string {
	const dir = getCrownDirection(g);
	const cejCurve = buildCejCurvePath(g, cejOffsetPx, 2);
	const farY = dir === 1 ? g.h + 40 : -40;
	return `${cejCurve} L ${g.w + 2} ${farY} L -2 ${farY} Z`;
}

/** Anatomical crown perimeter path ending strictly at the real occlusal edge (never overshooting to farY). */
export function buildPlannedCrownOutlinePath(g: Tooth3dSpriteSpec): string {
	const dir = getCrownDirection(g);
	const cx = (g.crownL + g.crownR) * 0.5;
	const crownW = g.crownR - g.crownL;
	const inset = crownW * 0.08;
	const occY = g.crownEdge + dir * 2;
	const cejY = g.cejMean;
	const midY = (cejY + occY) * 0.5;
	return (
		`M ${(g.crownL + inset).toFixed(1)} ${cejY.toFixed(1)} ` +
		`Q ${(g.crownL + inset * 0.45).toFixed(1)} ${midY.toFixed(1)} ${(g.crownL + inset * 1.4).toFixed(1)} ${occY.toFixed(1)} ` +
		`Q ${cx.toFixed(1)} ${(occY + dir * 6).toFixed(1)} ${(g.crownR - inset * 1.4).toFixed(1)} ${occY.toFixed(1)} ` +
		`Q ${(g.crownR - inset * 0.45).toFixed(1)} ${midY.toFixed(1)} ${(g.crownR - inset).toFixed(1)} ${cejY.toFixed(1)} Z`
	);
}

/** Closed clip path enclosing ONLY the anatomical roots (from CEJ toward root apices). */
export function buildRootClipPath(g: Tooth3dSpriteSpec, cejOffsetPx = 2): string {
	const dir = getCrownDirection(g);
	const cejCurve = buildCejCurvePath(g, -cejOffsetPx, 2);
	const farY = dir === 1 ? -40 : g.h + 40;
	return `${cejCurve} L ${g.w + 2} ${farY} L -2 ${farY} Z`;
}

/** Jagged broken-crown clip path for residual root (state="Root"). */
export function buildBrokenRootEdgePath(g: Tooth3dSpriteSpec): string {
	const dir = getCrownDirection(g);
	const crownH = getCrownHeightPx(g);
	const cejCurve = buildCejCurvePath(g, 6, 2);
	const steps = 9;
	let jag = "";
	for (let i = steps; i >= 0; i--) {
		const x = -2 + ((g.w + 4) * i) / steps;
		const frac = i % 2 === 0 ? 0.14 : 0.28;
		const y = sampleCejY(g, Math.min(g.w, Math.max(0, x))) + dir * crownH * frac;
		jag += ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
	}
	return `${cejCurve}${jag} Z`;
}

/** Translucent gingival mist polygon extending seamlessly ±400px beyond cell boundaries (clipped to lane). */
export function buildGingivaMistPath(
	g: Tooth3dSpriteSpec,
	apicalShiftPx: number,
	bandDepthPx: number,
	laneBounds?: { readonly left: number; readonly right: number } | undefined,
	edentulous = false,
): string {
	const dir = getCrownDirection(g);
	const curve = edentulous
		? buildEdentulousRidgePath(g, 400, 10)
		: buildCejCurvePath(g, apicalShiftPx, 400, true, laneBounds);
	const farY = g.cejMean - dir * (apicalShiftPx + bandDepthPx);
	return `${curve} L ${g.w + 400} ${farY.toFixed(1)} L -400 ${farY.toFixed(1)} Z`;
}

/** Surface ellipse zones (M, O, D, V, L, C) calibrated to crown width & mesial/distal quadrant orientation. */
export function getSurfaceZones(fdi: number, g: Tooth3dSpriteSpec): Readonly<Record<Tooth3dSurfaceLetter, Tooth3dSurfaceZone>> {
	const dir = getCrownDirection(g);
	const crownH = getCrownHeightPx(g);
	const crownW = g.crownR - g.crownL;
	const cxMid = (g.crownL + g.crownR) * 0.5;
	const yAt = (frac: number) => g.cejMean + dir * frac * crownH;
	const rightQuad = isRightQuadrantFdi(fdi);
	const xSide = (isMesial: boolean) => (isMesial === rightQuad ? g.crownR - crownW * 0.17 : g.crownL + crownW * 0.17);

	return {
		M: { cx: xSide(true), cy: yAt(0.5), rx: crownW * 0.19, ry: crownH * 0.3 },
		D: { cx: xSide(false), cy: yAt(0.5), rx: crownW * 0.19, ry: crownH * 0.3 },
		O: { cx: cxMid, cy: yAt(0.86), rx: crownW * 0.36, ry: crownH * 0.15 },
		C: { cx: cxMid, cy: yAt(0.14), rx: crownW * 0.24, ry: crownH * 0.14 },
		V: { cx: cxMid, cy: yAt(0.5), rx: crownW * 0.24, ry: crownH * 0.22 },
		L: { cx: cxMid, cy: yAt(0.55), rx: crownW * 0.17, ry: crownH * 0.16 },
	};
}

/** Pulp chamber center inside crown. */
export function getPulpChamberCenter(g: Tooth3dSpriteSpec): { readonly x: number; readonly y: number } {
	const dir = getCrownDirection(g);
	return {
		x: (g.crownL + g.crownR) * 0.5,
		y: g.cejMean + dir * getCrownHeightPx(g) * 0.16,
	};
}

/** Quadratic Bezier canal path strictly following the measured 3D root axis from pulp orifice to apex. */
export function buildCanalPath(g: Tooth3dSpriteSpec, apex: Tooth3dApexSpec): string {
	const orifice = getPulpChamberCenter(g);
	const dir = getCrownDirection(g);
	const stopY = apex.y + dir * 10;
	return `M ${orifice.x.toFixed(1)} ${orifice.y.toFixed(1)} Q ${apex.midX.toFixed(1)} ${apex.midY.toFixed(1)} ${apex.x.toFixed(1)} ${stopY.toFixed(1)}`;
}

/** Longest / deepest root apex (for implant depth & apicoectomy cut level). */
export function getPrimaryApex(g: Tooth3dSpriteSpec): Tooth3dApexSpec | null {
	const dir = getCrownDirection(g);
	let best: Tooth3dApexSpec | null = null;
	for (const ap of g.apices) {
		if (!best || (dir === 1 ? ap.y < best.y : ap.y > best.y)) {
			best = ap;
		}
	}
	return best;
}

/** Exact furcation crotch point between roots for multi-rooted teeth. */
export function getFurcationPoint(fdi: number, g: Tooth3dSpriteSpec): { readonly x: number; readonly y: number } | null {
	if (g.apices.length < 2) return null;
	if (g.furcation) return g.furcation;
	const dir = getCrownDirection(g);
	const xAvg = g.apices.reduce((sum, ap) => sum + ap.midX, 0) / g.apices.length;
	return {
		x: xAvg,
		y: sampleCejY(g, xAvg) - dir * 4 * getPxPerMm(fdi, g),
	};
}

/** Natural pixel width of the tooth sprite when scaled strictly by height at given zoom. */
export function getNaturalScaledWidthPx(fdi: number, zoom = 0.76): number {
	const g = getTooth3dAnchor(fdi);
	if (!g) return 0;
	return (g.w * 218 * zoom) / RASTER_3D_VIEWBOX_HEIGHT;
}

export const WHEELER_COMPACT_BREAKPOINT_PX = 640;

export interface Vector25dCejSpec {
	readonly papillaY: number;
	readonly zenithY: number;
	readonly neckLeftX: number;
	readonly neckRightX: number;
}

const VECTOR_25D_UPPER_CEJ: Readonly<Record<number, Vector25dCejSpec>> = {
	1: { papillaY: 148, zenithY: 136, neckLeftX: 30, neckRightX: 70 },
	2: { papillaY: 147, zenithY: 136, neckLeftX: 33, neckRightX: 67 },
	3: { papillaY: 148, zenithY: 136, neckLeftX: 31, neckRightX: 69 },
	4: { papillaY: 147, zenithY: 138, neckLeftX: 27, neckRightX: 73 },
	5: { papillaY: 147, zenithY: 138, neckLeftX: 27, neckRightX: 73 },
	6: { papillaY: 146, zenithY: 137, neckLeftX: 20, neckRightX: 80 },
	7: { papillaY: 146, zenithY: 137, neckLeftX: 22, neckRightX: 78 },
	8: { papillaY: 146, zenithY: 137, neckLeftX: 24, neckRightX: 76 },
};

const VECTOR_25D_LOWER_CEJ: Readonly<Record<number, Vector25dCejSpec>> = {
	1: { papillaY: 62, zenithY: 72, neckLeftX: 34, neckRightX: 66 },
	2: { papillaY: 62, zenithY: 72, neckLeftX: 33, neckRightX: 67 },
	3: { papillaY: 61, zenithY: 72, neckLeftX: 30, neckRightX: 70 },
	4: { papillaY: 62, zenithY: 71, neckLeftX: 29, neckRightX: 71 },
	5: { papillaY: 62, zenithY: 71, neckLeftX: 28, neckRightX: 72 },
	6: { papillaY: 63, zenithY: 72, neckLeftX: 20, neckRightX: 80 },
	7: { papillaY: 63, zenithY: 72, neckLeftX: 22, neckRightX: 78 },
	8: { papillaY: 64, zenithY: 72, neckLeftX: 24, neckRightX: 76 },
};

const VECTOR_25D_PED_UPPER_INCISOR: Vector25dCejSpec = { papillaY: 140, zenithY: 130, neckLeftX: 27, neckRightX: 73 };
const VECTOR_25D_PED_UPPER_CANINE: Vector25dCejSpec = { papillaY: 140, zenithY: 130, neckLeftX: 28, neckRightX: 72 };
const VECTOR_25D_PED_UPPER_MOLAR: Vector25dCejSpec = { papillaY: 137, zenithY: 128, neckLeftX: 22, neckRightX: 78 };
const VECTOR_25D_PED_LOWER_INCISOR: Vector25dCejSpec = { papillaY: 64, zenithY: 74, neckLeftX: 28, neckRightX: 72 };
const VECTOR_25D_PED_LOWER_CANINE: Vector25dCejSpec = { papillaY: 64, zenithY: 74, neckLeftX: 30, neckRightX: 70 };
const VECTOR_25D_PED_LOWER_MOLAR: Vector25dCejSpec = { papillaY: 67, zenithY: 76, neckLeftX: 22, neckRightX: 78 };

/** Exact CEJ coordinates in 100x218 Wheeler 2.0 SVG space (includes upper translate(0, 32)). */
export function getVector25dCejSpec(fdi: number): Vector25dCejSpec {
	const pos = fdi % 10;
	const isUpper = fdi < 30 || (fdi >= 50 && fdi < 70);
	if (isPediatricFdi(fdi)) {
		if (isUpper) {
			if (pos === 4 || pos === 5) return VECTOR_25D_PED_UPPER_MOLAR;
			if (pos === 3) return VECTOR_25D_PED_UPPER_CANINE;
			return VECTOR_25D_PED_UPPER_INCISOR;
		}
		if (pos === 4 || pos === 5) return VECTOR_25D_PED_LOWER_MOLAR;
		if (pos === 3) return VECTOR_25D_PED_LOWER_CANINE;
		return VECTOR_25D_PED_LOWER_INCISOR;
	}
	const table = isUpper ? VECTOR_25D_UPPER_CEJ : VECTOR_25D_LOWER_CEJ;
	return table[pos] ?? (isUpper ? VECTOR_25D_UPPER_CEJ[6] : VECTOR_25D_LOWER_CEJ[6]) ?? {
		papillaY: isUpper ? 146 : 63,
		zenithY: isUpper ? 137 : 72,
		neckLeftX: 24,
		neckRightX: 76,
	};
}

/** Cell width matching getWheelerToothWidthClass() across desktop (>=640px) and mobile (<640px). */
export function getCanonicalCellWidthPx(fdi: number, isCompactViewport = false): number {
	const pos = fdi % 10;
	const isUpper = fdi < 30 || (fdi >= 50 && fdi < 70);
	if (isCompactViewport) {
		if (pos === 1 || pos === 2) {
			if (isUpper) return pos === 1 ? 46 : 40;
			return 42;
		}
		if (pos === 3) return isUpper ? 44 : 42;
		if (pos === 4 || pos === 5) return 50;
		return 56;
	}
	if (pos === 1 || pos === 2) {
		if (isUpper) return pos === 1 ? 42 : 38;
		return 32;
	}
	if (pos === 3) return 40;
	if (pos === 4 || pos === 5) return 46;
	return 60;
}

/** Sagittal midline divider gap in px (mx-1/mx-1.5 + 2px bar + row gap-0.5 on both sides). */
export function getCanonicalArchMidlineGapPx(isCompactViewport = false): number {
	return isCompactViewport ? 14 : 18;
}
