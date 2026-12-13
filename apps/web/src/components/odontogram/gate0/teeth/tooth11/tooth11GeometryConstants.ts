/**
 * Anatomical Constants and Reference Geometry for Tooth 11 (Upper Right Central Incisor)
 * Wheeler 2.0 (Wave W57B): Shovel-shaped crown (+45% wider at equator than cervical neck),
 * parabolic CEJ (sag 12px: Y=116 -> 104), sharp 88 deg mesio-incisal angle (77, 164),
 * softly rounded disto-incisal angle (24.5, 161.5), conical root with subtle distal tilt (ratio 1.67x).
 */
import { TOOTH11_CUSPS, type Tooth11CuspDef } from "./tooth11CuspGeometry";
import { TOOTH11_ROOTS_GEOMETRY } from "./tooth11RootsGeometry";

export type { Tooth11CuspDef } from "./tooth11CuspGeometry";
export { TOOTH11_ROOTS_GEOMETRY } from "./tooth11RootsGeometry";

export const TOOTH11_GEOMETRY = {
	viewBox: "0 0 100 218",
	crownMonolithPath:
		"M 30.0,116.0 " +
		"C 25.5,126.0 21.8,139.0 22.0,150.5 " +
		"C 22.2,157.0 23.2,160.2 25.0,161.5 " +
		"C 33.5,163.2 42.5,163.8 50.5,163.8 " +
		"C 60.5,163.8 69.5,164.0 77.0,164.0 " +
		"C 78.0,154.0 78.5,141.0 77.5,131.0 " +
		"C 76.2,123.5 73.5,119.0 70.0,116.0 " +
		"C 63.0,107.5 56.5,104.0 50.0,104.0 " +
		"C 43.5,104.0 37.0,107.5 30.0,116.0 Z",
	crownMonolithPathWithAbfraction:
		"M 30.0,116.0 L 30.2,117.0 L 34.5,119.8 L 27.5,123.0 " +
		"C 24.5,131.0 21.8,141.0 22.0,150.5 " +
		"C 22.2,157.0 23.2,160.2 25.0,161.5 " +
		"C 33.5,163.2 42.5,163.8 50.5,163.8 " +
		"C 60.5,163.8 69.5,164.0 77.0,164.0 " +
		"C 78.0,154.0 78.5,141.0 77.5,131.0 " +
		"C 76.2,123.5 73.5,119.0 70.0,116.0 " +
		"C 63.0,107.5 56.5,104.0 50.0,104.0 " +
		"C 43.5,104.0 37.0,107.5 30.0,116.0 Z",
	// Roots
	palatalRootPath: TOOTH11_ROOTS_GEOMETRY.rootMonolithPath,
	buccalRootsMonolithPath: TOOTH11_ROOTS_GEOMETRY.rootMonolithPath,
	rootMonolithPath: TOOTH11_ROOTS_GEOMETRY.rootMonolithPath,
	combinedRootsSilhouette: TOOTH11_ROOTS_GEOMETRY.combinedRootsSilhouette,
	cejPath: "M 30.0,116.0 C 37.0,107.5 43.5,104.0 50.0,104.0 C 56.5,104.0 63.0,107.5 70.0,116.0",
	cejCurve: "M 30.0,116.0 C 37.0,107.5 43.5,104.0 50.0,104.0 C 56.5,104.0 63.0,107.5 70.0,116.0",
	saddleShadowPath: "",
	mbCastShadowPath: "",
	trifurcationShadowPath: "",
	bifurcationShadowPath: "",
	furcationApex: { x: 50.0, y: 104.0 },
	bifurcationCrotch: { x: 50.0, y: 104.0 },
	centralApex: TOOTH11_ROOTS_GEOMETRY.centralApex,
	singleApex: TOOTH11_ROOTS_GEOMETRY.centralApex,
	palatalApex: TOOTH11_ROOTS_GEOMETRY.centralApex,
	mesialApex: TOOTH11_ROOTS_GEOMETRY.centralApex,
	distalApex: TOOTH11_ROOTS_GEOMETRY.centralApex,
	apices: TOOTH11_ROOTS_GEOMETRY.apices,
	buccalCervicalRidge:
		"M 30.0,116.0 C 35.0,121.0 42.0,123.5 50.0,123.5 C 58.0,123.5 65.0,121.0 70.0,116.0 C 63.0,110.5 56.5,107.5 50.0,107.5 C 43.5,107.5 37.0,110.5 30.0,116.0 Z",
	cervicalRidgeHighlight: "M 31.5,117.5 C 37.0,112.0 43.5,109.5 50.0,109.5 C 56.5,109.5 63.0,112.0 68.5,117.5",
	fissures: {
		centralGroove: "M 50.0,163.5 C 50.0,151.0 50.0,138.0 50.0,126.0",
		sulcusMesialis: "M 63.0,163.5 C 63.0,152.0 62.0,140.0 61.0,130.0",
		sulcusDistalis: "M 37.0,162.5 C 37.0,152.0 38.0,140.0 39.0,130.0",
	},
	fissuresMaxillary: [
		{ id: "mamelon-mesial", d: "M 63.0,163.5 C 63.0,152.0 62.0,140.0 61.0,130.0" },
		{ id: "mamelon-distal", d: "M 37.0,162.5 C 37.0,152.0 38.0,140.0 39.0,130.0" },
	],
	fissuresY5: [
		{ id: "mamelon-mesial", d: "M 63.0,163.5 C 63.0,152.0 62.0,140.0 61.0,130.0" },
		{ id: "mamelon-distal", d: "M 37.0,162.5 C 37.0,152.0 38.0,140.0 39.0,130.0" },
	],
	cusps: TOOTH11_CUSPS,
	endoCanals: [
		{ id: "M", nameRu: "Магистральный канал центрального резца", apex: TOOTH11_ROOTS_GEOMETRY.centralApex },
	],
} as const;
