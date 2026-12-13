/**
 * Anatomical Constants and Reference Geometry for Tooth 12 (Upper Right Lateral Incisor)
 * Wheeler 2.0: 18% narrower than 11, incisal edge 4px higher (Y=160), rounded disto-incisal corner,
 * parabolic CEJ (sag 11px), slender distally curved root (ratio 1.73x).
 */
import { TOOTH12_CUSPS, type Tooth12CuspDef } from "./tooth12CuspGeometry";
import { TOOTH12_ROOTS_GEOMETRY } from "./tooth12RootsGeometry";

export type { Tooth12CuspDef } from "./tooth12CuspGeometry";
export { TOOTH12_ROOTS_GEOMETRY } from "./tooth12RootsGeometry";

export const TOOTH12_GEOMETRY = {
	viewBox: "0 0 100 218",
	crownMonolithPath:
		"M 33.0,115.0 " +
		"C 29.0,124.5 26.8,136.5 27.0,147.0 " +
		"C 27.2,151.8 27.8,154.5 29.5,155.8 " +
		"C 36.0,158.5 44.0,159.6 51.0,159.8 " +
		"C 60.0,160.0 66.5,160.0 72.0,160.0 " +
		"C 73.2,150.5 73.5,138.0 72.5,128.5 " +
		"C 71.2,121.5 69.5,117.5 67.0,115.0 " +
		"C 61.0,107.2 55.5,104.0 50.0,104.0 " +
		"C 44.5,104.0 39.0,107.2 33.0,115.0 Z",
	crownMonolithPathWithAbfraction:
		"M 33.0,115.0 L 33.2,116.0 L 37.0,118.8 L 30.8,122.0 " +
		"C 28.5,130.0 26.8,139.0 27.0,147.0 " +
		"C 27.2,151.8 27.8,154.5 29.5,155.8 " +
		"C 36.0,158.5 44.0,159.6 51.0,159.8 " +
		"C 60.0,160.0 66.5,160.0 72.0,160.0 " +
		"C 73.2,150.5 73.5,138.0 72.5,128.5 " +
		"C 71.2,121.5 69.5,117.5 67.0,115.0 " +
		"C 61.0,107.2 55.5,104.0 50.0,104.0 " +
		"C 44.5,104.0 39.0,107.2 33.0,115.0 Z",
	palatalRootPath: TOOTH12_ROOTS_GEOMETRY.rootMonolithPath,
	buccalRootsMonolithPath: TOOTH12_ROOTS_GEOMETRY.rootMonolithPath,
	rootMonolithPath: TOOTH12_ROOTS_GEOMETRY.rootMonolithPath,
	combinedRootsSilhouette: TOOTH12_ROOTS_GEOMETRY.combinedRootsSilhouette,
	cejPath: "M 33.0,115.0 C 39.0,107.2 44.5,104.0 50.0,104.0 C 55.5,104.0 61.0,107.2 67.0,115.0",
	cejCurve: "M 33.0,115.0 C 39.0,107.2 44.5,104.0 50.0,104.0 C 55.5,104.0 61.0,107.2 67.0,115.0",
	saddleShadowPath: "",
	mbCastShadowPath: "",
	trifurcationShadowPath: "",
	bifurcationShadowPath: "",
	furcationApex: { x: 50.0, y: 104.0 },
	bifurcationCrotch: { x: 50.0, y: 104.0 },
	lateralApex: TOOTH12_ROOTS_GEOMETRY.lateralApex,
	singleApex: TOOTH12_ROOTS_GEOMETRY.lateralApex,
	palatalApex: TOOTH12_ROOTS_GEOMETRY.lateralApex,
	mesialApex: TOOTH12_ROOTS_GEOMETRY.lateralApex,
	distalApex: TOOTH12_ROOTS_GEOMETRY.lateralApex,
	apices: TOOTH12_ROOTS_GEOMETRY.apices,
	buccalCervicalRidge:
		"M 33.0,115.0 C 37.5,119.5 43.5,122.0 50.0,122.0 C 56.5,122.0 62.5,119.5 67.0,115.0 C 61.0,110.0 55.5,107.2 50.0,107.2 C 44.5,107.2 39.0,110.0 33.0,115.0 Z",
	cervicalRidgeHighlight: "M 34.5,116.5 C 39.5,111.5 44.5,109.0 50.0,109.0 C 55.5,109.0 60.5,111.5 65.5,116.5",
	fissures: {
		centralGroove: "M 50.5,159.5 C 50.5,147.0 50.2,135.0 50.0,124.0",
		sulcusMesialis: "M 72.0,160.0 L 72.0,145.0",
		sulcusDistalis: "M 29.5,155.8 C 36.0,158.5 44.0,159.6 51.0,159.8",
	},
	fissuresMaxillary: [
		{ id: "labial-ridge-crest", d: "M 50.5,159.5 C 50.5,147.0 50.2,135.0 50.0,124.0" },
	],
	fissuresY5: [
		{ id: "mamelon-mesial", d: "M 60.0,159.5 C 60.0,147.0 59.2,136.0 58.5,127.0" },
		{ id: "mamelon-distal", d: "M 40.5,157.5 C 40.5,146.0 41.2,136.0 42.0,126.0" },
	],
	cusps: TOOTH12_CUSPS,
	endoCanals: [
		{ id: "L", nameRu: "Магистральный канал латерального резца", apex: TOOTH12_ROOTS_GEOMETRY.lateralApex },
	],
} as const;
