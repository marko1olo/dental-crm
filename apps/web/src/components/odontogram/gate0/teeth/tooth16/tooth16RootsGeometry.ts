/**
 * Anatomical 2.5D Multi-Root Trifurcation Geometry for Maxillary Molar 16 (Wheeler 2.0 — Wave W57B)
 * - Replaces wide bloated "tulip" roots with 3 slender anatomically divergent roots:
 *   1. Background Palatal root (longest, apex 50.0, 14.0 -> Root:Crown = 1.72x)
 *   2. Distally curved Mesiobuccal root (apex 24.0, 24.0)
 *   3. Slender straighter Distobuccal root (apex 77.0, 28.0)
 * - Trifurcation crotch at (50.0, 79.0) = 35% of root length from parabolic CEJ (20..80, Y=114 -> 105).
 */

export const TOOTH16_ROOTS_GEOMETRY = {
	palatalApex: { x: 50.0, y: 14.0 },
	mbApex: { x: 24.0, y: 24.0 },
	dbApex: { x: 77.0, y: 28.0 },
	trifurcationCrotch: { x: 50.0, y: 79.0 },

	// 1. BACKGROUND LAYER: Slender Long Palatal Root in Lingual Depth (Apex 50, 14)
	palatalRootPath:
		"M 34.0,92.0 " +
		"C 34.5,72.0 37.5,52.0 41.5,35.0 " +
		"C 44.0,24.0 46.5,15.5 48.2,14.3 " +
		"C 49.4,13.8 50.6,13.8 51.8,14.3 " +
		"C 53.5,15.5 56.0,24.0 58.5,35.0 " +
		"C 62.5,52.0 65.5,72.0 66.0,92.0 " +
		"C 58.0,90.0 42.0,90.0 34.0,92.0 Z",

	// 2. FOREGROUND LAYER: Slender Divergent Buccal Roots (MB + DB) & Compact Root Trunk
	buccalRootsMonolithPath:
		"M 20.0,114.0 " +
		"C 17.5,96.0 16.5,72.0 18.0,52.0 " +
		"C 19.0,39.0 20.5,27.5 23.0,24.4 " +
		"C 24.2,23.6 26.2,24.2 27.6,27.5 " +
		"C 31.0,37.0 35.0,54.0 40.5,68.0 " +
		"C 44.5,76.5 47.5,79.0 50.0,79.0 " +
		"C 52.5,79.0 55.5,76.5 59.5,68.0 " +
		"C 64.5,56.0 68.5,41.0 72.0,31.5 " +
		"C 73.8,27.8 76.0,27.4 77.6,28.4 " +
		"C 80.0,30.2 81.5,40.0 82.2,54.0 " +
		"C 83.0,74.0 82.0,96.0 80.0,114.0 " +
		"C 70.0,107.8 60.0,105.0 50.0,105.0 " +
		"C 40.0,105.0 30.0,107.8 20.0,114.0 Z",

	// 3. Combined 3-Root Silhouette for Clipping (0 canals outside!)
	combinedRootsSilhouette:
		"M 20.0,114.0 " +
		"C 17.5,96.0 16.5,72.0 18.0,52.0 " +
		"C 19.0,39.0 20.5,27.5 23.0,24.4 " +
		"C 24.2,23.6 26.2,24.2 27.6,27.5 " +
		"C 31.0,37.0 35.0,54.0 39.0,63.0 " +
		"C 41.0,45.0 44.0,24.0 48.2,14.3 " +
		"C 49.4,13.8 50.6,13.8 51.8,14.3 " +
		"C 56.0,24.0 59.0,45.0 61.0,63.0 " +
		"C 65.0,54.0 68.5,41.0 72.0,31.5 " +
		"C 73.8,27.8 76.0,27.4 77.6,28.4 " +
		"C 80.0,30.2 81.5,40.0 82.2,54.0 " +
		"C 83.0,74.0 82.0,96.0 80.0,114.0 " +
		"C 70.0,107.8 60.0,105.0 50.0,105.0 " +
		"C 40.0,105.0 30.0,107.8 20.0,114.0 Z",

	// 4. Warm Saddle Contact Ambient Shadow at Trifurcation (Y=79)
	saddleShadowPath:
		"M 38.0,61.0 " +
		"C 42.0,70.5 46.5,78.5 50.0,78.5 " +
		"C 53.5,78.5 58.0,70.5 62.0,61.0 " +
		"C 58.5,67.0 54.0,72.5 50.0,72.5 " +
		"C 46.0,72.5 41.5,67.0 38.0,61.0 Z",

	// 5. Directional Cast Shadow on Palatal Root from MB Inner Flank
	mbCastShadowPath: "M 36.0,68.0 C 39.0,53.0 43.0,38.0 47.0,24.0 C 45.2,33.0 41.5,50.0 39.0,70.0 Z",

	// 6. Clinical Developmental Grooves
	mbSulcusLongitudinalis: "M 25.5,104.0 C 23.5,82.0 22.0,56.0 24.0,32.0",
	dbDevelopmentalGroove: "M 75.0,102.0 C 76.0,80.0 76.5,58.0 76.8,36.0",
	buccalTrunkGroove: "M 50.0,79.0 C 50.0,86.0 49.8,94.0 49.8,102.0",

	// 7. Clinical Periapical Apices for all 4 canals (SSOT)
	apices: [
		{ id: "P", nameRu: "Нёбный канал/апекс", x: 50.0, y: 14.0, r: 14 },
		{ id: "MB1", nameRu: "Мезиобуккальный 1 апекс", x: 24.0, y: 24.0, r: 13 },
		{ id: "MB2", nameRu: "Мезиобуккальный 2 апекс", x: 26.2, y: 26.0, r: 12 },
		{ id: "DB", nameRu: "Дистобуккальный апекс", x: 77.0, y: 28.0, r: 13 },
	],
} as const;
