/**
 * Anatomical 2.5D Bifurcated Root Geometry for Upper First Premolar 14 (Wheeler 2.0 — Wave W57B)
 * - 2 distinct slender roots: Buccal (37.0, 22.0) foreground + Palatal (63.0, 18.0) recessed depth.
 * - Bifurcation crotch at (50.0, 82.0) (~34% of root length from parabolic CEJ Y=115 -> 106).
 * - Root:Crown = 1.70x.
 */

export const TOOTH14_ROOTS_GEOMETRY = {
	buccalApex: { x: 37.0, y: 22.0 },
	palatalApex: { x: 63.0, y: 18.0 },
	bifurcationCrotch: { x: 50.0, y: 82.0 },

	// 1. BACKGROUND LAYER: Palatal Root in Lingual Depth (Apex at 63.0, 18.0)
	palatalRootPath:
		"M 44.0,84.0 " +
		"C 46.5,66.0 52.0,42.0 58.0,22.0 " +
		"C 60.0,17.8 64.5,17.5 66.5,21.5 " +
		"C 70.5,34.0 73.0,60.0 73.5,84.0 " +
		"C 73.8,98.0 73.5,108.0 73.0,115.0 " +
		"C 65.5,108.5 57.8,106.0 50.0,106.0 " +
		"C 42.2,106.0 34.5,108.5 27.0,115.0 " +
		"C 32.0,102.0 39.0,92.0 44.0,84.0 Z",

	// 2. FOREGROUND LAYER: Buccal Root & Root Trunk (Apex at 37.0, 22.0)
	buccalRootMonolithPath:
		"M 27.0,115.0 " +
		"C 26.8,94.0 28.5,64.0 32.0,38.0 " +
		"C 33.8,26.0 35.2,22.0 37.0,22.0 " +
		"C 39.2,22.0 41.2,27.0 43.2,39.0 " +
		"C 46.0,55.0 48.0,70.0 50.0,82.0 " +
		"C 56.5,92.0 64.5,103.0 73.0,115.0 " +
		"C 65.5,108.5 57.8,106.0 50.0,106.0 " +
		"C 42.2,106.0 34.5,108.5 27.0,115.0 Z",

	// 3. Combined Two-Root Silhouette for Clipping
	combinedRootsSilhouette:
		"M 27.0,115.0 " +
		"C 26.8,94.0 28.5,64.0 32.0,38.0 " +
		"C 33.8,26.0 35.2,22.0 37.0,22.0 " +
		"C 39.2,22.0 41.2,27.0 43.2,39.0 " +
		"C 46.0,55.0 48.0,70.0 50.0,82.0 " +
		"C 52.0,68.0 54.5,48.0 58.2,26.0 " +
		"C 60.0,18.0 64.5,17.5 66.5,22.0 " +
		"C 70.5,35.0 72.8,62.0 73.2,86.0 " +
		"C 73.5,99.0 73.5,108.0 73.0,115.0 " +
		"C 65.5,108.5 57.8,106.0 50.0,106.0 " +
		"C 42.2,106.0 34.5,108.5 27.0,115.0 Z",

	// 4. Saddle Contact Ambient Shadow at Bifurcation Crotch (Y=82)
	saddleShadowPath:
		"M 43.5,66.0 " +
		"C 46.0,74.0 48.5,81.5 50.0,82.0 " +
		"C 52.0,81.5 54.5,74.0 56.5,66.0 " +
		"C 54.0,71.0 51.5,75.0 50.0,75.0 " +
		"C 48.5,75.0 46.0,71.0 43.5,66.0 Z",

	mesialRadicularGroove: "M 32.5,108.0 C 33.0,88.0 34.5,64.0 36.2,38.0",
	distalRadicularGroove: "M 67.5,108.0 C 67.0,88.0 65.8,64.0 64.2,36.0",
	buccalTrunkRidge: "M 50.0,82.0 C 50.0,90.0 50.0,98.0 50.0,105.0",

	apices: [
		{ id: "B", nameRu: "Щечный корень/канал", x: 37.0, y: 22.0, r: 12 },
		{ id: "P", nameRu: "Нёбный корень/канал", x: 63.0, y: 18.0, r: 13 },
	],
} as const;
