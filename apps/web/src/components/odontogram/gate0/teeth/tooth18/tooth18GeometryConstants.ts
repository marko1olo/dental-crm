/**
 * Anatomical Constants and Reference Geometry for Tooth 18 (Upper Right Third Molar)
 * Wheeler 2.0 (Wave W57B): Parabolic CEJ (24..76, Y=114 -> 105, sag 9px),
 * fused conical distally-hooked roots (ratio 1.59x), zero canal/apex X-drift.
 */
import { TOOTH18_CUSPS, type Tooth18CuspDef } from "./tooth18CuspGeometry";
import { TOOTH18_ROOTS_GEOMETRY } from "./tooth18RootsGeometry";

export type { Tooth18CuspDef } from "./tooth18CuspGeometry";
export { TOOTH18_ROOTS_GEOMETRY } from "./tooth18RootsGeometry";

export const TOOTH18_GEOMETRY = {
	viewBox: "0 0 100 218",
	crownMonolithPath:
		"M 24.0,114.0 " +
		"C 20.0,122.0 18.8,134.5 20.5,146.0 " +
		"C 22.5,153.0 28.0,158.0 35.5,159.0 " +
		"C 41.5,159.0 46.5,156.5 50.5,154.0 " +
		"C 55.0,156.0 60.0,156.5 64.5,155.5 " +
		"C 71.5,154.2 76.8,150.0 79.0,145.0 " +
		"C 81.2,134.5 80.0,122.0 76.0,114.0 " +
		"C 68.0,107.8 59.0,105.0 50.0,105.0 " +
		"C 41.0,105.0 32.0,107.8 24.0,114.0 Z",
	crownMonolithPathWithAbfraction:
		"M 24.0,114.0 L 24.2,115.0 L 28.5,118.0 L 21.5,121.5 " +
		"C 19.8,128.0 19.0,137.0 20.5,146.0 " +
		"C 22.5,153.0 28.0,158.0 35.5,159.0 " +
		"C 41.5,159.0 46.5,156.5 50.5,154.0 " +
		"C 55.0,156.0 60.0,156.5 64.5,155.5 " +
		"C 71.5,154.2 76.8,150.0 79.0,145.0 " +
		"C 81.2,134.5 80.0,122.0 76.0,114.0 " +
		"C 68.0,107.8 59.0,105.0 50.0,105.0 " +
		"C 41.0,105.0 32.0,107.8 24.0,114.0 Z",
	palatalRootPath: TOOTH18_ROOTS_GEOMETRY.palatalRootPath,
	buccalRootsMonolithPath: TOOTH18_ROOTS_GEOMETRY.buccalRootsMonolithPath,
	fusedConicalRootPath: TOOTH18_ROOTS_GEOMETRY.fusedConicalRootPath,
	rootMonolithPath: TOOTH18_ROOTS_GEOMETRY.combinedRootsSilhouette,
	combinedRootsSilhouette: TOOTH18_ROOTS_GEOMETRY.combinedRootsSilhouette,
	cejPath: "M 24.0,114.0 C 32.0,107.8 41.0,105.0 50.0,105.0 C 59.0,105.0 68.0,107.8 76.0,114.0",
	cejCurve: "M 24.0,114.0 C 32.0,107.8 41.0,105.0 50.0,105.0 C 59.0,105.0 68.0,107.8 76.0,114.0",
	saddleShadowPath: TOOTH18_ROOTS_GEOMETRY.saddleShadowPath,
	mbCastShadowPath: "",
	trifurcationShadowPath: TOOTH18_ROOTS_GEOMETRY.saddleShadowPath,
	bifurcationShadowPath: TOOTH18_ROOTS_GEOMETRY.saddleShadowPath,
	furcationApex: TOOTH18_ROOTS_GEOMETRY.trifurcationCrotch,
	bifurcationCrotch: TOOTH18_ROOTS_GEOMETRY.trifurcationCrotch,
	mesialApex: TOOTH18_ROOTS_GEOMETRY.mbApex,
	distalApex: TOOTH18_ROOTS_GEOMETRY.dbApex,
	palatalApex: TOOTH18_ROOTS_GEOMETRY.palatalApex,
	fusedClusterApex: TOOTH18_ROOTS_GEOMETRY.fusedClusterApex,
	apices: TOOTH18_ROOTS_GEOMETRY.apices,
	buccalCervicalRidge:
		"M 24.0,114.0 C 29.0,119.5 39.0,123.5 50.0,123.5 C 61.0,123.5 71.0,119.5 76.0,114.0 C 68.0,110.5 59.0,108.5 50.0,108.5 C 41.0,108.5 32.0,110.5 24.0,114.0 Z",
	cervicalRidgeHighlight: "M 26.0,115.8 C 32.0,111.5 40.5,110.0 50.0,110.0 C 59.5,110.0 68.0,111.5 74.0,115.8",
	fissures: {
		sulcusBuccalis: "M 50.5,154.0 C 50.8,148.0 50.6,142.0 50.5,136.5",
		buccalPit: { cx: 50.5, cy: 136.5, r: 1.0 },
		sulcusMesiobuccalis: "M 20.5,146.0 C 24.0,153.5 29.5,158.0 35.5,159.0",
		sulcusDistobuccalis: "M 64.5,155.5 C 70.5,154.5 76.0,150.5 79.0,145.0",
		sulcusCentralis: "M 35.5,159.0 C 41.5,159.0 46.5,156.5 50.5,154.0 C 55.0,156.0 60.0,156.5 64.5,155.5",
	},
	fissuresMaxillary: [
		{ id: "buccal-groove", d: "M 50.5,154.0 C 50.8,148.0 50.6,142.0 50.5,136.5" },
		{ id: "mesial-slope", d: "M 20.5,146.0 C 24.0,153.5 29.5,158.0 35.5,159.0" },
		{ id: "distal-slope", d: "M 64.5,155.5 C 70.5,154.5 76.0,150.5 79.0,145.0" },
		{ id: "central-crest", d: "M 35.5,159.0 C 41.5,159.0 46.5,156.5 50.5,154.0 C 55.0,156.0 60.0,156.5 64.5,155.5" },
	],
	fissuresY5: [
		{ id: "buccal-groove", d: "M 50.5,154.0 C 50.8,148.0 50.6,142.0 50.5,136.5" },
		{ id: "central-crest", d: "M 35.5,159.0 C 41.5,159.0 46.5,156.5 50.5,154.0 C 55.0,156.0 60.0,156.5 64.5,155.5" },
	],
	cusps: TOOTH18_CUSPS,
	endoCanals: [
		{ id: "P", nameRu: "Нёбный канал (слитная верхушка)", apex: TOOTH18_ROOTS_GEOMETRY.palatalApex },
		{ id: "MB1", nameRu: "Мезиобуккальный канал (сходящийся)", apex: TOOTH18_ROOTS_GEOMETRY.mbApex },
		{ id: "DB", nameRu: "Дистобуккальный канал (сходящийся)", apex: TOOTH18_ROOTS_GEOMETRY.dbApex },
	],
} as const;
