/**
 * Anatomical Root Geometry for Upper Central Incisor 11 (Wheeler 2.0 — Wave W57B)
 * - Smooth conical root from parabolic CEJ (30..70, Y=116, vertex Y=104) to rounded apex (48.5, 16.0)
 * - Subtle physiological distal curve, Root:Crown = 1.67x, zero pencil tip.
 */

export const TOOTH11_ROOTS_GEOMETRY = {
	centralApex: { x: 48.5, y: 16.0 },
	singleApex: { x: 48.5, y: 16.0 },
	palatalApex: { x: 48.5, y: 16.0 },

	// 1. Conical Root Monolith with Rounded Apex (R=5) & Subtle Distal Tilt
	rootMonolithPath:
		"M 30.0,116.0 " +
		"C 30.8,94.0 33.8,64.0 38.8,38.0 " +
		"C 41.2,26.0 44.2,17.8 46.8,16.4 " +
		"C 47.8,15.8 49.4,15.8 50.6,16.5 " +
		"C 53.5,18.2 56.5,26.5 59.5,39.0 " +
		"C 65.2,64.0 69.0,94.0 70.0,116.0 " +
		"C 63.0,107.5 56.5,104.0 50.0,104.0 " +
		"C 43.5,104.0 37.0,107.5 30.0,116.0 Z",

	// 2. Combined Root Silhouette for Clipping
	combinedRootsSilhouette:
		"M 30.0,116.0 " +
		"C 30.8,94.0 33.8,64.0 38.8,38.0 " +
		"C 41.2,26.0 44.2,17.8 46.8,16.4 " +
		"C 47.8,15.8 49.4,15.8 50.6,16.5 " +
		"C 53.5,18.2 56.5,26.5 59.5,39.0 " +
		"C 65.2,64.0 69.0,94.0 70.0,116.0 " +
		"C 63.0,107.5 56.5,104.0 50.0,104.0 " +
		"C 43.5,104.0 37.0,107.5 30.0,116.0 Z",

	// 3. Subtle Longitudinal Developmental Grooves
	mesialRadicularGroove: "M 63.0,104.0 C 60.0,80.0 55.5,52.0 51.5,26.0",
	distalRadicularGroove: "M 37.0,104.0 C 39.5,80.0 43.0,52.0 46.2,26.0",
	centralRootRidge: "M 50.0,104.0 C 49.8,76.0 49.2,46.0 48.6,20.0",

	saddleShadowPath: "",
	trifurcationShadowPath: "",
	mbCastShadowPath: "",
	bifurcationCrotch: { x: 50.0, y: 104.0 },

	// 4. Clinical Periapical Apex SSOT
	apices: [
		{ id: "M", nameRu: "Верхушка центрального резца (округлый конус)", x: 48.5, y: 16.0, r: 13 },
	],
} as const;
