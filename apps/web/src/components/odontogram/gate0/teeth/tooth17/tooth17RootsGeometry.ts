/**
 * Anatomical 2.5D Multi-Root Trifurcation Geometry for Upper Second Molar 17 (Wheeler 2.0, Wave W57B)
 * Features:
 * 1. Convergent slender roots sweeping DISTALLY TO THE LEFT (X < 50), root:crown = 1.68x.
 * 2. Parabolic CEJ (22..78, Y=114 -> 105, sag 9px), trifurcation crotch at (45.0, 81.0) (35% of root length).
 * 3. Apices: P (46.0, 20.0), DB (24.0, 30.0), MB1 (62.0, 26.0), MB2 (58.5, 29.0) — spread = 38px (< 52px).
 */

export const TOOTH17_ROOTS_GEOMETRY = {
	palatalApex: { x: 46.0, y: 20.0 },
	dbApex: { x: 24.0, y: 30.0 },
	mbApex: { x: 62.0, y: 26.0 },
	trifurcationCrotch: { x: 45.0, y: 81.0 },

	// 1. BACKGROUND LAYER: Slender Palatal Root Sweeping Left (Apex at 46.0, 20.0)
	palatalRootPath:
		"M 31.0,104.0 " +
		"C 32.0,84.0 34.5,64.0 38.0,46.0 " +
		"C 40.5,33.0 43.0,22.0 45.2,20.2 " +
		"C 46.0,19.8 47.0,19.8 47.8,20.5 " +
		"C 50.5,24.0 53.5,35.0 56.0,48.0 " +
		"C 59.5,66.0 62.5,85.0 65.0,104.0 " +
		"C 55.0,102.0 42.0,102.0 31.0,104.0 Z",

	// 2. FOREGROUND LAYER: Convergent Slender Buccal Roots Sweeping Left (38px spread)
	buccalRootsMonolithPath:
		"M 22.0,114.0 " +
		"C 20.0,96.0 19.5,76.0 20.5,56.0 " +
		"C 21.2,43.0 22.2,32.5 23.6,30.2 " +
		"C 24.5,29.8 25.8,31.0 27.2,36.0 " +
		"C 31.0,50.0 36.0,68.0 41.5,78.5 " +
		"C 43.2,81.0 46.8,81.0 48.5,78.5 " +
		"C 52.0,70.0 54.0,55.0 56.5,40.0 " +
		"C 58.2,30.5 60.2,26.0 62.0,26.0 " +
		"C 63.8,26.0 65.8,31.0 67.5,42.0 " +
		"C 71.0,63.0 74.5,88.0 78.0,114.0 " +
		"C 70.0,107.8 60.0,105.0 50.0,105.0 " +
		"C 40.0,105.0 30.0,107.8 22.0,114.0 Z",

	// 3. Combined Root Silhouette for Clipping (encloses all 4 canals P, DB, MB1, MB2)
	combinedRootsSilhouette:
		"M 22.0,114.0 " +
		"C 20.0,96.0 19.5,76.0 20.5,56.0 " +
		"C 21.2,43.0 22.2,32.5 23.6,30.2 " +
		"C 24.5,29.8 25.8,31.0 27.2,36.0 " +
		"C 30.5,48.0 34.0,60.0 36.8,52.0 " +
		"C 39.5,39.0 42.5,23.5 45.2,20.2 " +
		"C 46.0,19.8 47.0,19.8 47.8,20.5 " +
		"C 50.5,24.0 53.0,37.0 54.8,52.0 " +
		"C 56.0,45.0 57.2,36.0 58.2,30.5 " +
		"C 59.5,27.0 60.8,26.0 62.0,26.0 " +
		"C 63.8,26.0 65.8,31.0 67.5,42.0 " +
		"C 71.0,63.0 74.5,88.0 78.0,114.0 " +
		"C 70.0,107.8 60.0,105.0 50.0,105.0 " +
		"C 40.0,105.0 30.0,107.8 22.0,114.0 Z",

	// 4. Saddle Contact Shadow Tracing the High Trifurcation V-crotch (Y=81.0)
	saddleShadowPath:
		"M 35.5,64.0 " +
		"C 38.5,73.0 42.5,80.0 45.0,80.0 " +
		"C 47.5,80.0 51.0,73.0 54.0,64.0 " +
		"C 51.0,68.5 47.5,74.5 45.0,74.5 " +
		"C 42.5,74.5 39.0,68.5 35.5,64.0 Z",

	// 5. Directional Cast Shadow on Palatal Root from Inner Flank
	mbCastShadowPath: "M 34.5,72.0 C 37.0,56.0 40.0,40.0 43.5,28.0 C 42.2,37.0 39.2,54.0 36.2,74.0 Z",

	// 6. Clinical Developmental Grooves (Distal sweep)
	mbSulcusLongitudinalis: "M 69.0,105.0 C 66.5,84.0 64.5,58.0 62.5,33.0",
	dbDevelopmentalGroove: "M 27.0,105.0 C 26.0,84.0 25.0,58.0 24.5,37.0",
	buccalTrunkGroove: "M 45.0,81.0 C 46.0,88.0 47.5,95.0 49.0,102.0",

	// 7. Clinical Periapical Apices for all 4 canals
	apices: [
		{ id: "P", nameRu: "Нёбный апекс (наклон влево)", x: 46.0, y: 20.0, r: 12 },
		{ id: "DB", nameRu: "Дистально-щечный апекс (влево)", x: 24.0, y: 30.0, r: 10 },
		{ id: "MB1", nameRu: "Медиально-щечный 1 апекс", x: 62.0, y: 26.0, r: 10 },
		{ id: "MB2", nameRu: "Медиально-щечный 2 апекс", x: 58.5, y: 29.0, r: 9 },
	],
} as const;
