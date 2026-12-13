/**
 * Anatomical Root Geometry for Upper Canine 13 (Wheeler 2.0 — Wave W57B)
 * LONGEST AND STRONGEST ROOT IN MAXILLA: apex at (46.5, 4.0) (Y_screen=36, 12-16px taller than neighbors),
 * Root:Crown = 1.78x, rounded organic apex, parabolic CEJ (31..69, Y=116 -> 104).
 */

export const TOOTH13_ROOTS_GEOMETRY = {
	canineApex: { x: 46.5, y: 4.0 },
	singleApex: { x: 46.5, y: 4.0 },
	palatalApex: { x: 46.5, y: 4.0 },

	rootMonolithPath:
		"M 31.0,116.0 " +
		"C 31.5,92.0 34.0,58.0 38.5,30.0 " +
		"C 40.5,17.5 42.8,7.0 44.8,4.6 " +
		"C 45.8,3.8 47.4,3.8 48.6,4.7 " +
		"C 51.4,7.2 54.6,18.0 58.0,32.0 " +
		"C 64.0,60.0 68.2,92.0 69.0,116.0 " +
		"C 62.5,107.5 56.2,104.0 50.0,104.0 " +
		"C 43.8,104.0 37.5,107.5 31.0,116.0 Z",

	combinedRootsSilhouette:
		"M 31.0,116.0 " +
		"C 31.5,92.0 34.0,58.0 38.5,30.0 " +
		"C 40.5,17.5 42.8,7.0 44.8,4.6 " +
		"C 45.8,3.8 47.4,3.8 48.6,4.7 " +
		"C 51.4,7.2 54.6,18.0 58.0,32.0 " +
		"C 64.0,60.0 68.2,92.0 69.0,116.0 " +
		"C 62.5,107.5 56.2,104.0 50.0,104.0 " +
		"C 43.8,104.0 37.5,107.5 31.0,116.0 Z",

	mesialRadicularGroove: "M 62.5,104.0 C 59.0,76.0 54.0,42.0 49.0,16.0",
	distalRadicularGroove: "M 37.5,104.0 C 39.5,76.0 42.2,42.0 44.8,16.0",
	centralRootRidge: "M 50.0,104.0 C 49.2,72.0 48.0,38.0 46.8,10.0",

	saddleShadowPath: "",
	trifurcationShadowPath: "",
	mbCastShadowPath: "",
	bifurcationCrotch: { x: 50.0, y: 104.0 },

	apices: [
		{ id: "C", nameRu: "Верхушка клыка (самый длинный корень)", x: 46.5, y: 4.0, r: 14 },
	],
} as const;
