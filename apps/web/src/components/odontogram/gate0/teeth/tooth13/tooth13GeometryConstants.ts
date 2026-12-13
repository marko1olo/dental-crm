/**
 * Anatomical Constants and Reference Geometry for Tooth 13 (Upper Right Canine)
 * Wheeler 2.0: Pentagonal spear-shaped crown with prominent labial ridge and cusp tip at (51.5, 167.0),
 * parabolic CEJ (sag 12px), longest maxillary root (apex 46.5, 4.0 -> Root:Crown = 1.78x).
 */
import { TOOTH13_CUSPS, type Tooth13CuspDef } from "./tooth13CuspGeometry";
import { TOOTH13_ROOTS_GEOMETRY } from "./tooth13RootsGeometry";

export type { Tooth13CuspDef } from "./tooth13CuspGeometry";
export { TOOTH13_ROOTS_GEOMETRY } from "./tooth13RootsGeometry";

export const TOOTH13_GEOMETRY = {
	viewBox: "0 0 100 218",
	crownMonolithPath:
		"M 31.0,116.0 " +
		"C 26.8,125.0 24.0,136.0 25.0,144.5 " +
		"C 25.8,149.5 34.0,157.5 51.5,167.0 " +
		"C 66.5,158.0 73.8,150.5 75.0,143.5 " +
		"C 76.2,135.0 73.5,123.5 69.0,116.0 " +
		"C 62.5,107.5 56.2,104.0 50.0,104.0 " +
		"C 43.8,104.0 37.5,107.5 31.0,116.0 Z",
	crownMonolithPathWithAbfraction:
		"M 31.0,116.0 L 31.2,117.0 L 35.2,119.8 L 28.8,123.0 " +
		"C 26.2,130.0 24.0,137.5 25.0,144.5 " +
		"C 25.8,149.5 34.0,157.5 51.5,167.0 " +
		"C 66.5,158.0 73.8,150.5 75.0,143.5 " +
		"C 76.2,135.0 73.5,123.5 69.0,116.0 " +
		"C 62.5,107.5 56.2,104.0 50.0,104.0 " +
		"C 43.8,104.0 37.5,107.5 31.0,116.0 Z",
	palatalRootPath: TOOTH13_ROOTS_GEOMETRY.rootMonolithPath,
	buccalRootsMonolithPath: TOOTH13_ROOTS_GEOMETRY.rootMonolithPath,
	rootMonolithPath: TOOTH13_ROOTS_GEOMETRY.rootMonolithPath,
	combinedRootsSilhouette: TOOTH13_ROOTS_GEOMETRY.combinedRootsSilhouette,
	cejPath: "M 31.0,116.0 C 37.5,107.5 43.8,104.0 50.0,104.0 C 56.2,104.0 62.5,107.5 69.0,116.0",
	cejCurve: "M 31.0,116.0 C 37.5,107.5 43.8,104.0 50.0,104.0 C 56.2,104.0 62.5,107.5 69.0,116.0",
	saddleShadowPath: "",
	mbCastShadowPath: "",
	trifurcationShadowPath: "",
	bifurcationShadowPath: "",
	furcationApex: { x: 50.0, y: 104.0 },
	bifurcationCrotch: { x: 50.0, y: 104.0 },
	canineApex: TOOTH13_ROOTS_GEOMETRY.canineApex,
	singleApex: TOOTH13_ROOTS_GEOMETRY.canineApex,
	palatalApex: TOOTH13_ROOTS_GEOMETRY.canineApex,
	mesialApex: TOOTH13_ROOTS_GEOMETRY.canineApex,
	distalApex: TOOTH13_ROOTS_GEOMETRY.canineApex,
	apices: TOOTH13_ROOTS_GEOMETRY.apices,
	buccalCervicalRidge:
		"M 31.0,116.0 C 36.0,121.5 42.5,124.0 50.0,124.0 C 57.5,124.0 64.0,121.5 69.0,116.0 C 62.5,110.5 56.2,107.5 50.0,107.5 C 43.8,107.5 37.5,110.5 31.0,116.0 Z",
	cervicalRidgeHighlight: "M 32.5,117.5 C 38.0,112.0 44.0,109.5 50.0,109.5 C 56.0,109.5 62.0,112.0 67.5,117.5",
	fissures: {
		centralGroove: "M 51.5,167.0 C 51.2,153.0 50.8,140.0 50.2,126.0",
		sulcusMesialis: "M 51.5,167.0 C 60.5,161.5 68.5,154.0 75.0,143.5",
		sulcusDistalis: "M 25.0,144.5 C 32.5,154.0 41.5,161.5 51.5,167.0",
	},
	fissuresMaxillary: [
		{ id: "labial-ridge-crest", d: "M 51.5,167.0 C 51.2,152.0 50.8,137.0 50.2,122.0" },
		{ id: "mesial-slope", d: "M 51.5,167.0 C 60.5,161.5 68.5,154.0 75.0,143.5" },
		{ id: "distal-slope", d: "M 25.0,144.5 C 32.5,154.0 41.5,161.5 51.5,167.0" },
	],
	fissuresY5: [],
	cusps: TOOTH13_CUSPS,
	endoCanals: [
		{ id: "C", nameRu: "Магистральный канал клыка", apex: TOOTH13_ROOTS_GEOMETRY.canineApex },
	],
} as const;
