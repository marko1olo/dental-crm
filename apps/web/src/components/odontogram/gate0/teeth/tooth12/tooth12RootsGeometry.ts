/**
 * Anatomical Root Geometry for Upper Lateral Incisor 12 (Wheeler 2.0 — Wave W57B)
 * Slender tapered root from parabolic CEJ (33..67, Y=115, vertex 104) with distal hook to (44.0, 18.0).
 */

export const TOOTH12_ROOTS_GEOMETRY = {
	lateralApex: { x: 44.0, y: 18.0 },
	singleApex: { x: 44.0, y: 18.0 },
	palatalApex: { x: 44.0, y: 18.0 },

	rootMonolithPath:
		"M 33.0,115.0 " +
		"C 34.0,92.0 36.2,64.0 39.2,40.0 " +
		"C 40.5,29.0 41.8,20.5 43.0,18.4 " +
		"C 43.8,17.8 45.2,17.8 46.2,18.6 " +
		"C 48.8,21.0 52.8,30.0 56.5,44.0 " +
		"C 62.0,66.0 66.0,92.0 67.0,115.0 " +
		"C 61.0,107.2 55.5,104.0 50.0,104.0 " +
		"C 44.5,104.0 39.0,107.2 33.0,115.0 Z",

	combinedRootsSilhouette:
		"M 33.0,115.0 " +
		"C 34.0,92.0 36.2,64.0 39.2,40.0 " +
		"C 40.5,29.0 41.8,20.5 43.0,18.4 " +
		"C 43.8,17.8 45.2,17.8 46.2,18.6 " +
		"C 48.8,21.0 52.8,30.0 56.5,44.0 " +
		"C 62.0,66.0 66.0,92.0 67.0,115.0 " +
		"C 61.0,107.2 55.5,104.0 50.0,104.0 " +
		"C 44.5,104.0 39.0,107.2 33.0,115.0 Z",

	mesialRadicularGroove: "M 61.0,104.0 C 57.5,80.0 52.5,52.0 47.0,28.0",
	distalRadicularGroove: "M 39.0,104.0 C 40.5,80.0 42.0,52.0 43.5,28.0",
	centralRootRidge: "M 50.0,104.0 C 48.8,76.0 46.8,48.0 44.4,22.0",

	saddleShadowPath: "",
	trifurcationShadowPath: "",
	mbCastShadowPath: "",
	bifurcationCrotch: { x: 50.0, y: 104.0 },

	apices: [
		{ id: "L", nameRu: "Верхушка бокового резца (дистальный изгиб)", x: 44.0, y: 18.0, r: 12 },
	],
} as const;
