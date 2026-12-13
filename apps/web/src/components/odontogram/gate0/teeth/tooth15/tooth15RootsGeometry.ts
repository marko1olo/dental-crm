/**
 * Anatomical Single Oval Root Geometry for Upper Second Premolar 15 (Wheeler 2.0 — Wave W57B)
 * Powerful single oval root with subtle distal tilt to (48.5, 19.0), Root:Crown = 1.71x.
 */

export const TOOTH15_ROOTS_GEOMETRY = {
	rootApex: { x: 48.5, y: 19.0 },
	palatalApex: { x: 48.5, y: 19.0 },
	singleApex: { x: 48.5, y: 19.0 },

	rootMonolithPath:
		"M 27.0,115.0 " +
		"C 28.0,92.0 32.0,62.0 38.0,38.0 " +
		"C 41.2,26.0 44.5,20.0 46.8,19.3 " +
		"C 47.8,18.8 49.4,18.8 50.6,19.5 " +
		"C 53.8,21.5 57.5,29.0 61.5,42.0 " +
		"C 67.5,64.0 71.8,92.0 73.0,115.0 " +
		"C 65.5,108.5 57.8,106.0 50.0,106.0 " +
		"C 42.2,106.0 34.5,108.5 27.0,115.0 Z",

	combinedRootsSilhouette:
		"M 27.0,115.0 " +
		"C 28.0,92.0 32.0,62.0 38.0,38.0 " +
		"C 41.2,26.0 44.5,20.0 46.8,19.3 " +
		"C 47.8,18.8 49.4,18.8 50.6,19.5 " +
		"C 53.8,21.5 57.5,29.0 61.5,42.0 " +
		"C 67.5,64.0 71.8,92.0 73.0,115.0 " +
		"C 65.5,108.5 57.8,106.0 50.0,106.0 " +
		"C 42.2,106.0 34.5,108.5 27.0,115.0 Z",

	mesialRadicularGroove: "M 34.0,106.0 C 36.5,82.0 40.5,54.0 45.2,30.0",
	distalRadicularGroove: "M 66.0,106.0 C 63.0,82.0 58.0,54.0 52.5,30.0",
	centralAxisLight: "M 50.0,106.0 C 49.6,78.0 49.0,48.0 48.6,23.0",

	apices: [
		{ id: "P", nameRu: "Верхушка корня второго премоляра", x: 48.5, y: 19.0, r: 14 },
	],
} as const;
