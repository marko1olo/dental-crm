/**
 * Anatomical Constants and Reference Geometry for Tooth 14 (Upper Right First Premolar)
 * Wheeler 2.0: Ovoid crown with prominent buccal cusp + palatal cusp hint,
 * parabolic CEJ (27..73, Y=115 -> 106, sag 9px), 2 distinct slender roots (ratio 1.70x).
 */
import { TOOTH14_CUSPS, type Tooth14CuspDef } from "./tooth14CuspGeometry";
import { TOOTH14_ROOTS_GEOMETRY } from "./tooth14RootsGeometry";

export type { Tooth14CuspDef } from "./tooth14CuspGeometry";
export { TOOTH14_ROOTS_GEOMETRY } from "./tooth14RootsGeometry";

export const TOOTH14_GEOMETRY = {
	viewBox: "0 0 100 218",
	crownMonolithPath:
		"M 27.0,115.0 " +
		"C 23.0,124.0 21.0,134.5 22.5,143.5 " +
		"C 24.0,149.5 34.0,157.5 51.5,163.0 " +
		"C 66.5,157.5 75.5,149.5 77.5,142.5 " +
		"C 79.0,133.5 77.0,123.5 73.0,115.0 " +
		"C 65.5,108.5 57.8,106.0 50.0,106.0 " +
		"C 42.2,106.0 34.5,108.5 27.0,115.0 Z",
	crownMonolithPathWithAbfraction:
		"M 27.0,115.0 L 27.2,116.0 L 31.5,118.8 L 25.0,122.0 " +
		"C 22.5,129.0 21.0,136.5 22.5,143.5 " +
		"C 24.0,149.5 34.0,157.5 51.5,163.0 " +
		"C 66.5,157.5 75.5,149.5 77.5,142.5 " +
		"C 79.0,133.5 77.0,123.5 73.0,115.0 " +
		"C 65.5,108.5 57.8,106.0 50.0,106.0 " +
		"C 42.2,106.0 34.5,108.5 27.0,115.0 Z",
	palatalRootPath: TOOTH14_ROOTS_GEOMETRY.palatalRootPath,
	buccalRootsMonolithPath: TOOTH14_ROOTS_GEOMETRY.buccalRootMonolithPath,
	rootMonolithPath: TOOTH14_ROOTS_GEOMETRY.buccalRootMonolithPath,
	combinedRootsSilhouette: TOOTH14_ROOTS_GEOMETRY.combinedRootsSilhouette,
	saddleShadowPath: TOOTH14_ROOTS_GEOMETRY.saddleShadowPath,
	cejPath: "M 27.0,115.0 C 34.5,108.5 42.2,106.0 50.0,106.0 C 57.8,106.0 65.5,108.5 73.0,115.0",
	cejCurve: "M 27.0,115.0 C 34.5,108.5 42.2,106.0 50.0,106.0 C 57.8,106.0 65.5,108.5 73.0,115.0",
	mbCastShadowPath: "",
	trifurcationShadowPath: "",
	bifurcationShadowPath: TOOTH14_ROOTS_GEOMETRY.saddleShadowPath,
	furcationApex: TOOTH14_ROOTS_GEOMETRY.bifurcationCrotch,
	bifurcationCrotch: TOOTH14_ROOTS_GEOMETRY.bifurcationCrotch,
	buccalApex: TOOTH14_ROOTS_GEOMETRY.buccalApex,
	palatalApex: TOOTH14_ROOTS_GEOMETRY.palatalApex,
	mesialApex: TOOTH14_ROOTS_GEOMETRY.buccalApex,
	distalApex: TOOTH14_ROOTS_GEOMETRY.palatalApex,
	singleApex: TOOTH14_ROOTS_GEOMETRY.buccalApex,
	apices: TOOTH14_ROOTS_GEOMETRY.apices,
	buccalCervicalRidge:
		"M 27.0,115.0 C 32.0,120.5 40.5,123.5 50.0,123.5 C 59.5,123.5 68.0,120.5 73.0,115.0 C 65.5,111.0 57.8,109.0 50.0,109.0 C 42.2,109.0 34.5,111.0 27.0,115.0 Z",
	cervicalRidgeHighlight: "M 28.5,116.5 C 34.5,112.0 42.0,110.5 50.0,110.5 C 58.0,110.5 65.5,112.0 71.5,116.5",
	fissures: {
		centralGroove: "M 51.5,163.0 C 51.2,152.0 51.0,141.0 50.5,132.0",
		sulcusMesialis: "M 22.5,143.5 C 31.0,151.5 41.0,158.5 51.5,163.0",
		sulcusDistalis: "M 51.5,163.0 C 61.5,158.5 70.5,151.5 77.5,142.5",
		mesialPit: { cx: 36.0, cy: 150.0, r: 0.95 },
		distalPit: { cx: 66.5, cy: 148.0, r: 0.95 },
	},
	fissuresMaxillary: [
		{ id: "mesial-depression", d: "M 36.0,150.0 C 35.0,142.0 34.5,134.0 35.5,127.0" },
		{ id: "distal-depression", d: "M 66.5,148.0 C 67.5,140.0 68.0,133.0 67.0,127.0" },
		{ id: "occlusal-sulcus", d: "M 42.0,157.5 C 47.0,160.0 52.0,160.5 57.0,159.0" },
	],
	fissuresY5: [
		{ id: "mesial-depression", d: "M 36.0,150.0 C 35.0,142.0 34.5,134.0 35.5,127.0" },
		{ id: "distal-depression", d: "M 66.5,148.0 C 67.5,140.0 68.0,133.0 67.0,127.0" },
		{ id: "occlusal-sulcus", d: "M 42.0,157.5 C 47.0,160.0 52.0,160.5 57.0,159.0" },
	],
	cusps: TOOTH14_CUSPS,
	endoCanals: [
		{ id: "B", nameRu: "Щечный корневой канал", apex: TOOTH14_ROOTS_GEOMETRY.buccalApex },
		{ id: "P", nameRu: "Нёбный корневой канал", apex: TOOTH14_ROOTS_GEOMETRY.palatalApex },
	],
} as const;
