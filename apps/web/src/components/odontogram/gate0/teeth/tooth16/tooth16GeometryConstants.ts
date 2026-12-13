/**
 * Anatomical Constants and Reference Geometry for Tooth 16 (Upper Right First Molar)
 * Wheeler 2.0 (Wave W57B): Gentle physiological buccal cusps (3.5px shallow valley — zero deep "butt" cleft),
 * parabolic CEJ (20..80, Y=114 -> 105, sag 9px), 3 slender divergent roots (ratio 1.72x).
 */
import { TOOTH16_CUSPS, type Tooth16CuspDef } from "./tooth16CuspGeometry";
import { TOOTH16_ROOTS_GEOMETRY } from "./tooth16RootsGeometry";

export type { Tooth16CuspDef } from "./tooth16CuspGeometry";
export { TOOTH16_ROOTS_GEOMETRY } from "./tooth16RootsGeometry";

export const TOOTH16_GEOMETRY = {
	viewBox: "0 0 100 218",
	crownMonolithPath:
		"M 20.0,114.0 " +
		"C 15.8,123.0 13.8,134.5 15.0,145.5 " +
		"C 16.2,153.5 22.0,160.5 32.5,163.0 " +
		"C 39.5,163.2 46.5,161.2 51.5,159.5 " +
		"C 56.5,161.0 62.5,162.2 68.5,161.8 " +
		"C 77.5,160.5 83.2,153.5 84.8,145.0 " +
		"C 86.2,134.0 84.2,123.0 80.0,114.0 " +
		"C 70.0,107.8 60.0,105.0 50.0,105.0 " +
		"C 40.0,105.0 30.0,107.8 20.0,114.0 Z",
	crownMonolithPathWithAbfraction:
		"M 20.0,114.0 L 20.2,115.0 L 25.0,118.0 L 17.5,121.5 " +
		"C 15.2,128.5 13.8,137.0 15.0,145.5 " +
		"C 16.2,153.5 22.0,160.5 32.5,163.0 " +
		"C 39.5,163.2 46.5,161.2 51.5,159.5 " +
		"C 56.5,161.0 62.5,162.2 68.5,161.8 " +
		"C 77.5,160.5 83.2,153.5 84.8,145.0 " +
		"C 86.2,134.0 84.2,123.0 80.0,114.0 " +
		"C 70.0,107.8 60.0,105.0 50.0,105.0 " +
		"C 40.0,105.0 30.0,107.8 20.0,114.0 Z",
	palatalRootPath: TOOTH16_ROOTS_GEOMETRY.palatalRootPath,
	buccalRootsMonolithPath: TOOTH16_ROOTS_GEOMETRY.buccalRootsMonolithPath,
	rootMonolithPath: TOOTH16_ROOTS_GEOMETRY.combinedRootsSilhouette,
	combinedRootsSilhouette: TOOTH16_ROOTS_GEOMETRY.combinedRootsSilhouette,
	cejPath: "M 20.0,114.0 C 30.0,107.8 40.0,105.0 50.0,105.0 C 60.0,105.0 70.0,107.8 80.0,114.0",
	cejCurve: "M 20.0,114.0 C 30.0,107.8 40.0,105.0 50.0,105.0 C 60.0,105.0 70.0,107.8 80.0,114.0",
	saddleShadowPath: TOOTH16_ROOTS_GEOMETRY.saddleShadowPath,
	mbCastShadowPath: TOOTH16_ROOTS_GEOMETRY.mbCastShadowPath,
	trifurcationShadowPath: TOOTH16_ROOTS_GEOMETRY.saddleShadowPath,
	bifurcationShadowPath: TOOTH16_ROOTS_GEOMETRY.saddleShadowPath,
	furcationApex: TOOTH16_ROOTS_GEOMETRY.trifurcationCrotch,
	bifurcationCrotch: TOOTH16_ROOTS_GEOMETRY.trifurcationCrotch,
	mesialApex: TOOTH16_ROOTS_GEOMETRY.mbApex,
	distalApex: TOOTH16_ROOTS_GEOMETRY.dbApex,
	palatalApex: TOOTH16_ROOTS_GEOMETRY.palatalApex,
	apices: TOOTH16_ROOTS_GEOMETRY.apices,
	buccalCervicalRidge:
		"M 20.0,114.0 C 26.0,120.5 38.0,124.5 50.0,124.5 C 62.0,124.5 74.0,120.5 80.0,114.0 C 70.0,110.5 60.0,108.5 50.0,108.5 C 40.0,108.5 30.0,110.5 20.0,114.0 Z",
	cervicalRidgeHighlight: "M 22.0,115.8 C 29.0,111.5 39.0,110.0 50.0,110.0 C 61.0,110.0 71.0,111.5 78.0,115.8",
	fissures: {
		sulcusBuccalis: "M 51.5,159.5 C 51.8,152.0 51.6,144.0 51.5,137.5",
		buccalPit: { cx: 51.5, cy: 137.5, r: 1.05 },
		sulcusMesiobuccalis: "M 16.5,147.0 C 21.0,155.5 26.5,161.0 32.5,163.0",
		sulcusDistobuccalis: "M 68.5,161.8 C 75.5,160.0 81.0,154.0 84.0,147.0",
		sulcusCentralis: "M 32.5,163.0 C 39.5,163.0 46.5,161.2 51.5,159.5 C 56.5,161.0 62.5,162.2 68.5,161.8",
	},
	fissuresMaxillary: [
		{ id: "buccal-groove", d: "M 51.5,159.5 C 51.8,152.0 51.6,144.0 51.5,137.5" },
		{ id: "mesial-slope", d: "M 16.5,147.0 C 21.0,155.5 26.5,161.0 32.5,163.0" },
		{ id: "distal-slope", d: "M 68.5,161.8 C 75.5,160.0 81.0,154.0 84.0,147.0" },
		{ id: "central-crest", d: "M 32.5,163.0 C 39.5,163.0 46.5,161.2 51.5,159.5 C 56.5,161.0 62.5,162.2 68.5,161.8" },
	],
	fissuresY5: [
		{ id: "buccal-groove", d: "M 51.5,159.5 C 51.8,152.0 51.6,144.0 51.5,137.5" },
		{ id: "central-crest", d: "M 32.5,163.0 C 39.5,163.0 46.5,161.2 51.5,159.5 C 56.5,161.0 62.5,162.2 68.5,161.8" },
	],
	cusps: TOOTH16_CUSPS,
	endoCanals: [
		{ id: "P", nameRu: "Нёбный канал", apex: TOOTH16_ROOTS_GEOMETRY.palatalApex },
		{ id: "MB1", nameRu: "Мезиобуккальный 1 канал", apex: TOOTH16_ROOTS_GEOMETRY.mbApex },
		{ id: "MB2", nameRu: "Мезиобуккальный 2 канал", apex: TOOTH16_ROOTS_GEOMETRY.apices[2] },
		{ id: "DB", nameRu: "Дистобуккальный канал", apex: TOOTH16_ROOTS_GEOMETRY.dbApex },
	],
} as const;
