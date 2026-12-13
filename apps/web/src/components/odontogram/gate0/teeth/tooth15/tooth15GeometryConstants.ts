/**
 * Anatomical Constants and Reference Geometry for Tooth 15 (Upper Right Second Premolar)
 * Wheeler 2.0: Rounded crown (Y=106..162), parabolic CEJ (sag 9px), single oval root (ratio 1.71x).
 */
import { TOOTH15_CUSPS, type Tooth15CuspDef } from "./tooth15CuspGeometry";
import { TOOTH15_ROOTS_GEOMETRY } from "./tooth15RootsGeometry";

export type { Tooth15CuspDef } from "./tooth15CuspGeometry";
export { TOOTH15_ROOTS_GEOMETRY } from "./tooth15RootsGeometry";

export const TOOTH15_GEOMETRY = {
	viewBox: "0 0 100 218",
	crownMonolithPath:
		"M 27.0,115.0 " +
		"C 23.5,123.5 22.0,134.5 23.5,143.5 " +
		"C 25.5,151.0 33.5,158.0 50.0,162.0 " +
		"C 66.5,158.0 74.5,151.0 76.5,143.5 " +
		"C 78.0,134.5 76.5,123.5 73.0,115.0 " +
		"C 65.5,108.5 57.8,106.0 50.0,106.0 " +
		"C 42.2,106.0 34.5,108.5 27.0,115.0 Z",
	crownMonolithPathWithAbfraction:
		"M 27.0,115.0 L 27.2,116.0 L 31.5,118.8 L 25.0,122.0 " +
		"C 23.0,129.0 22.0,136.5 23.5,143.5 " +
		"C 25.5,151.0 33.5,158.0 50.0,162.0 " +
		"C 66.5,158.0 74.5,151.0 76.5,143.5 " +
		"C 78.0,134.5 76.5,123.5 73.0,115.0 " +
		"C 65.5,108.5 57.8,106.0 50.0,106.0 " +
		"C 42.2,106.0 34.5,108.5 27.0,115.0 Z",
	palatalRootPath: TOOTH15_ROOTS_GEOMETRY.rootMonolithPath,
	buccalRootsMonolithPath: TOOTH15_ROOTS_GEOMETRY.rootMonolithPath,
	rootMonolithPath: TOOTH15_ROOTS_GEOMETRY.rootMonolithPath,
	combinedRootsSilhouette: TOOTH15_ROOTS_GEOMETRY.combinedRootsSilhouette,
	cejPath: "M 27.0,115.0 C 34.5,108.5 42.2,106.0 50.0,106.0 C 57.8,106.0 65.5,108.5 73.0,115.0",
	cejCurve: "M 27.0,115.0 C 34.5,108.5 42.2,106.0 50.0,106.0 C 57.8,106.0 65.5,108.5 73.0,115.0",
	saddleShadowPath: "",
	mbCastShadowPath: "",
	trifurcationShadowPath: "",
	bifurcationShadowPath: "",
	furcationApex: { x: 50.0, y: 106.0 },
	bifurcationCrotch: { x: 50.0, y: 106.0 },
	mesialApex: TOOTH15_ROOTS_GEOMETRY.rootApex,
	distalApex: TOOTH15_ROOTS_GEOMETRY.rootApex,
	palatalApex: TOOTH15_ROOTS_GEOMETRY.rootApex,
	singleApex: TOOTH15_ROOTS_GEOMETRY.rootApex,
	apices: TOOTH15_ROOTS_GEOMETRY.apices,
	buccalCervicalRidge:
		"M 27.0,115.0 C 32.0,120.5 40.5,123.5 50.0,123.5 C 59.5,123.5 68.0,120.5 73.0,115.0 C 65.5,111.0 57.8,109.0 50.0,109.0 C 42.2,109.0 34.5,111.0 27.0,115.0 Z",
	cervicalRidgeHighlight: "M 28.5,116.5 C 34.5,112.0 42.0,110.5 50.0,110.5 C 58.0,110.5 65.5,112.0 71.5,116.5",
	fissures: {
		centralGroove: "M 50.0,162.0 C 50.0,152.0 50.0,142.0 50.0,132.0",
		sulcusMesialis: "M 23.5,143.5 C 31.5,152.0 40.5,158.5 50.0,162.0",
		sulcusDistalis: "M 50.0,162.0 C 59.5,158.5 68.5,152.0 76.5,143.5",
		mesialPit: { cx: 37.0, cy: 150.0, r: 0.90 },
		distalPit: { cx: 63.0, cy: 150.0, r: 0.90 },
	},
	fissuresMaxillary: [
		{ id: "mesial-depression", d: "M 37.0,150.0 C 36.5,142.0 36.5,134.0 37.5,127.0" },
		{ id: "distal-depression", d: "M 63.0,150.0 C 63.5,142.0 63.5,134.0 62.5,127.0" },
		{ id: "occlusal-sulcus", d: "M 42.0,157.5 C 46.5,159.5 50.0,160.0 54.0,159.0" },
	],
	fissuresY5: [
		{ id: "mesial-depression", d: "M 37.0,150.0 C 36.5,142.0 36.5,134.0 37.5,127.0" },
		{ id: "distal-depression", d: "M 63.0,150.0 C 63.5,142.0 63.5,134.0 62.5,127.0" },
		{ id: "occlusal-sulcus", d: "M 42.0,157.5 C 46.5,159.5 50.0,160.0 54.0,159.0" },
	],
	cusps: TOOTH15_CUSPS,
	endoCanals: [
		{ id: "P", nameRu: "Магистральный корневой канал", apex: TOOTH15_ROOTS_GEOMETRY.rootApex },
	],
} as const;
