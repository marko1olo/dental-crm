/**
 * Anatomical 2.5D Fused Anomalous Root Geometry for Upper Third Molar 18 (Wheeler 2.0, Wave W57B)
 * Features:
 * 1. Fused conical roots converging into a distal hook sweeping LEFT (X < 50), root:crown = 1.59x.
 * 2. Parabolic CEJ (24..76, Y=114 -> 105, sag 9px), trifurcation crotch (44.0, 84.0) (35% of root length).
 * 3. Tightly clustered apices: P (43.0, 28.0), DB (38.0, 32.0), MB (49.0, 31.0) — spread = 11px (<= 15px).
 */

export const TOOTH18_ROOTS_GEOMETRY = {
	palatalApex: { x: 43.0, y: 28.0 },
	dbApex: { x: 38.0, y: 32.0 },
	mbApex: { x: 49.0, y: 31.0 },
	fusedClusterApex: { x: 43.0, y: 28.0 },
	trifurcationCrotch: { x: 44.0, y: 84.0 },

	// 1. Monolithic Fused Conical Root Mass with Distal Hook to the LEFT
	fusedConicalRootPath:
		"M 24.0,114.0 " +
		"C 25.0,96.0 27.5,74.0 31.5,54.0 " +
		"C 33.8,43.0 35.2,35.5 37.2,31.5 " +
		"C 39.2,27.8 42.5,27.2 45.2,28.2 " +
		"C 48.5,29.5 52.5,33.5 56.5,45.0 " +
		"C 62.5,62.0 69.0,84.0 74.5,103.0 " +
		"C 75.5,107.0 76.0,110.5 76.0,114.0 " +
		"C 68.0,107.8 59.0,105.0 50.0,105.0 " +
		"C 41.0,105.0 32.0,107.8 24.0,114.0 Z",

	palatalRootPath:
		"M 31.0,108.0 C 32.0,90.0 34.5,68.0 37.5,50.0 C 39.5,38.0 41.5,29.5 43.0,28.0 " +
		"C 45.0,27.5 48.0,29.5 51.0,36.0 C 56.0,48.0 61.5,68.0 66.5,88.0 C 68.5,98.0 70.0,108.0 70.0,108.0 Z",

	buccalRootsMonolithPath:
		"M 24.0,114.0 " +
		"C 25.0,96.0 27.5,74.0 31.5,54.0 " +
		"C 33.8,43.0 35.2,35.5 37.2,31.5 " +
		"C 39.2,27.8 42.5,27.2 45.2,28.2 " +
		"C 48.5,29.5 52.5,33.5 56.5,45.0 " +
		"C 62.5,62.0 69.0,84.0 74.5,103.0 " +
		"C 75.5,107.0 76.0,110.5 76.0,114.0 " +
		"C 68.0,107.8 59.0,105.0 50.0,105.0 " +
		"C 41.0,105.0 32.0,107.8 24.0,114.0 Z",

	combinedRootsSilhouette:
		"M 24.0,114.0 " +
		"C 25.0,96.0 27.5,74.0 31.5,54.0 " +
		"C 33.8,43.0 35.2,35.5 37.2,31.5 " +
		"C 39.2,27.8 42.5,27.2 45.2,28.2 " +
		"C 48.5,29.5 52.5,33.5 56.5,45.0 " +
		"C 62.5,62.0 69.0,84.0 74.5,103.0 " +
		"C 75.5,107.0 76.0,110.5 76.0,114.0 " +
		"C 68.0,107.8 59.0,105.0 50.0,105.0 " +
		"C 41.0,105.0 32.0,107.8 24.0,114.0 Z",

	// 2. 2.5D Deep Longitudinal Fusion Grooves
	distalFusionGroove: "M 36.0,106.0 C 36.5,86.0 37.2,62.0 39.0,34.0",
	mesialFusionGroove: "M 61.0,106.0 C 58.0,86.0 53.5,62.0 47.5,33.0",
	buccalTrunkGroove: "M 48.0,105.5 C 46.5,86.0 44.8,60.0 43.0,30.0",
	fusedCenterShadow: "M 48.0,105.5 C 46.5,86.0 44.8,60.0 43.0,30.0",
	mesialGrooveShadow: "M 59.0,106.0 C 56.5,86.0 52.0,62.0 46.5,33.0 L 48.5,33.0 C 54.0,62.0 58.5,86.0 61.0,106.0 Z",
	distalGrooveShadow: "M 35.0,106.0 C 35.5,86.0 36.2,62.0 38.0,34.0 L 40.0,34.0 C 38.0,62.0 37.5,86.0 37.0,106.0 Z",

	saddleShadowPath: "",
	trifurcationShadowPath: "",
	mbCastShadowPath: "",

	// 3. Clinical Periapical Apices
	apices: [
		{ id: "P", nameRu: "Нёбный апекс сросшегося монолита", x: 43.0, y: 28.0, r: 12 },
		{ id: "DB", nameRu: "Дистально-щечный крючок (влево)", x: 38.0, y: 32.0, r: 10 },
		{ id: "MB", nameRu: "Медиально-щечный апекс", x: 49.0, y: 31.0, r: 10 },
	],
} as const;
