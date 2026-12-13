/**
 * Anatomical Constants and Reference Geometry for Tooth 17 (Upper Right Second Molar)
 * Wheeler 2.0 (Wave W57B): Parabolic CEJ (22..78, Y=114 -> 105, sag 9px),
 * 3 convergent distally-swept slender roots (ratio 1.68x), gentle asymmetrical buccal cusps.
 */
import { TOOTH17_CUSPS, type Tooth17CuspDef } from "./tooth17CuspGeometry";
import { TOOTH17_ROOTS_GEOMETRY } from "./tooth17RootsGeometry";

export type { Tooth17CuspDef } from "./tooth17CuspGeometry";
export { TOOTH17_ROOTS_GEOMETRY } from "./tooth17RootsGeometry";

export const TOOTH17_GEOMETRY = {
	viewBox: "0 0 100 218",
	crownMonolithPath:
		"M 22.0,114.0 " +
		"C 17.5,123.0 16.0,135.0 18.0,146.5 " +
		"C 19.8,153.0 25.0,156.5 33.0,157.0 " +
		"C 39.0,157.0 44.0,156.2 48.5,155.5 " +
		"C 54.0,159.2 60.0,161.0 65.0,161.0 " +
		"C 73.0,160.0 79.5,154.0 82.0,147.0 " +
		"C 84.0,135.0 82.5,123.0 78.0,114.0 " +
		"C 70.0,107.8 60.0,105.0 50.0,105.0 " +
		"C 40.0,105.0 30.0,107.8 22.0,114.0 Z",
	crownMonolithPathWithAbfraction:
		"M 22.0,114.0 L 22.2,115.0 L 26.8,118.0 L 19.2,121.5 " +
		"C 17.2,128.5 16.2,137.5 18.0,146.5 " +
		"C 19.8,153.0 25.0,156.5 33.0,157.0 " +
		"C 39.0,157.0 44.0,156.2 48.5,155.5 " +
		"C 54.0,159.2 60.0,161.0 65.0,161.0 " +
		"C 73.0,160.0 79.5,154.0 82.0,147.0 " +
		"C 84.0,135.0 82.5,123.0 78.0,114.0 " +
		"C 70.0,107.8 60.0,105.0 50.0,105.0 " +
		"C 40.0,105.0 30.0,107.8 22.0,114.0 Z",
	palatalRootPath: TOOTH17_ROOTS_GEOMETRY.palatalRootPath,
	buccalRootsMonolithPath: TOOTH17_ROOTS_GEOMETRY.buccalRootsMonolithPath,
	rootMonolithPath: TOOTH17_ROOTS_GEOMETRY.combinedRootsSilhouette,
	combinedRootsSilhouette: TOOTH17_ROOTS_GEOMETRY.combinedRootsSilhouette,
	cejPath: "M 22.0,114.0 C 30.0,107.8 40.0,105.0 50.0,105.0 C 60.0,105.0 70.0,107.8 78.0,114.0",
	cejCurve: "M 22.0,114.0 C 30.0,107.8 40.0,105.0 50.0,105.0 C 60.0,105.0 70.0,107.8 78.0,114.0",
	saddleShadowPath: TOOTH17_ROOTS_GEOMETRY.saddleShadowPath,
	mbCastShadowPath: TOOTH17_ROOTS_GEOMETRY.mbCastShadowPath,
	trifurcationShadowPath: TOOTH17_ROOTS_GEOMETRY.saddleShadowPath,
	bifurcationShadowPath: TOOTH17_ROOTS_GEOMETRY.saddleShadowPath,
	furcationApex: TOOTH17_ROOTS_GEOMETRY.trifurcationCrotch,
	bifurcationCrotch: TOOTH17_ROOTS_GEOMETRY.trifurcationCrotch,
	mesialApex: TOOTH17_ROOTS_GEOMETRY.mbApex,
	distalApex: TOOTH17_ROOTS_GEOMETRY.dbApex,
	palatalApex: TOOTH17_ROOTS_GEOMETRY.palatalApex,
	apices: TOOTH17_ROOTS_GEOMETRY.apices,
	buccalCervicalRidge:
		"M 22.0,114.0 C 27.0,120.0 38.0,124.0 50.0,124.0 C 62.0,124.0 73.0,120.0 78.0,114.0 C 70.0,110.5 60.0,108.5 50.0,108.5 C 40.0,108.5 30.0,110.5 22.0,114.0 Z",
	cervicalRidgeHighlight: "M 24.0,115.8 C 30.5,111.5 39.5,110.0 50.0,110.0 C 60.5,110.0 69.5,111.5 76.0,115.8",
	fissures: {
		sulcusBuccalis: "M 48.5,155.5 C 48.5,149.0 48.5,142.5 48.5,136.5",
		buccalPit: { cx: 48.5, cy: 136.5, r: 1.05 },
		sulcusMesiobuccalis: "M 65.0,161.0 C 72.0,160.2 78.0,154.5 82.0,147.0",
		sulcusDistobuccalis: "M 18.0,146.5 C 22.0,152.5 27.5,156.5 33.0,157.0",
		sulcusCentralis: "M 33.0,157.0 C 39.0,157.0 44.0,156.2 48.5,155.5 C 54.0,159.2 60.0,161.0 65.0,161.0",
	},
	fissuresMaxillary: [
		{ id: "buccal-groove", d: "M 48.5,155.5 C 48.5,149.0 48.5,142.5 48.5,136.5" },
		{ id: "mesial-slope", d: "M 65.0,161.0 C 72.0,160.2 78.0,154.5 82.0,147.0" },
		{ id: "distal-slope", d: "M 18.0,146.5 C 22.0,152.5 27.5,156.5 33.0,157.0" },
		{ id: "central-crest", d: "M 33.0,157.0 C 39.0,157.0 44.0,156.2 48.5,155.5 C 54.0,159.2 60.0,161.0 65.0,161.0" },
	],
	fissuresY5: [
		{ id: "buccal-groove", d: "M 48.5,155.5 C 48.5,149.0 48.5,142.5 48.5,136.5" },
		{ id: "central-crest", d: "M 33.0,157.0 C 39.0,157.0 44.0,156.2 48.5,155.5 C 54.0,159.2 60.0,161.0 65.0,161.0" },
	],
	cusps: TOOTH17_CUSPS,
	endoCanals: [
		{ id: "P", nameRu: "Нёбный канал (дистальный наклон)", apex: TOOTH17_ROOTS_GEOMETRY.palatalApex },
		{ id: "DB", nameRu: "Дистально-щечный канал", apex: TOOTH17_ROOTS_GEOMETRY.dbApex },
		{ id: "MB1", nameRu: "Медиально-щечный 1 канал", apex: TOOTH17_ROOTS_GEOMETRY.mbApex },
		{ id: "MB2", nameRu: "Медиально-щечный 2 канал", apex: TOOTH17_ROOTS_GEOMETRY.apices[3] },
	],
} as const;
