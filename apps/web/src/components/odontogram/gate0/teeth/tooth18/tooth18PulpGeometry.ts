/**
 * Anatomical Unified Endodontic System Geometry for Upper Third Molar 18 (Wheeler 2.0, Wave W57B)
 * - 3 tightly convergent canals sweeping LEFT directly to TOOTH18_ROOTS_GEOMETRY apices:
 *   DB (38.0, 32.0), P (43.0, 28.0), MB1 (49.0, 31.0).
 */
import { TOOTH18_ROOTS_GEOMETRY } from "./tooth18RootsGeometry";

export interface Tooth18CanalAnatomy {
	id: "P" | "MB1" | "DB";
	nameRu: string;
	orifice: { x: number; y: number };
	apex: { x: number; y: number };
	centerLine: string;
	taperedLumen: string;
}

const pApex = TOOTH18_ROOTS_GEOMETRY.palatalApex;
const mbApex = TOOTH18_ROOTS_GEOMETRY.mbApex;
const dbApex = TOOTH18_ROOTS_GEOMETRY.dbApex;

export const TOOTH18_PULP_GEOMETRY = {
	unifiedPulpSystemPath:
		"M 37.4,32.0 " +
		"C 37.6,56.0 38.2,84.0 39.2,112.5 " +
		"C 38.5,117.5 38.8,123.5 40.0,127.0 " +
		"C 41.2,130.0 44.0,130.0 46.0,128.0 " +
		"C 48.5,124.5 52.8,124.5 55.2,128.0 " +
		"C 56.8,131.0 59.5,131.0 60.5,128.0 " +
		"C 61.5,124.0 61.8,118.0 61.0,112.5 " +
		"C 58.2,84.0 54.0,55.0 49.6,31.0 L 48.4,31.0 " +
		"C 51.8,55.0 55.2,84.0 57.2,112.5 " +
		"C 55.0,114.2 52.0,114.8 49.2,114.5 " +
		"C 47.4,84.0 45.2,55.0 43.6,28.0 L 42.4,28.0 " +
		"C 43.6,55.0 45.0,84.0 46.8,114.5 " +
		"C 44.5,115.2 42.0,114.5 40.8,112.5 " +
		"C 39.8,84.0 39.2,56.0 38.6,32.0 L 37.4,32.0 Z",

	coronalPulpChamber:
		"M 39.2,112.5 " +
		"C 38.5,117.5 38.8,123.5 40.0,127.0 " +
		"C 41.2,130.0 44.0,130.0 46.0,128.0 " +
		"C 48.5,124.5 52.8,124.5 55.2,128.0 " +
		"C 56.8,131.0 59.5,131.0 60.5,128.0 " +
		"C 61.5,124.0 61.8,118.0 61.0,112.5 " +
		"C 57.0,115.2 53.5,115.8 49.8,115.8 " +
		"C 46.0,115.8 42.5,115.2 39.2,112.5 Z",

	canals: [
		{
			id: "P",
			nameRu: "Нёбный канал (центральный слитный)",
			orifice: { x: 48.0, y: 114.5 },
			apex: pApex,
			centerLine: "M 48.0,114.5 C 46.4,84.0 44.6,55.0 43.0,28.0",
			taperedLumen:
				"M 46.8,114.5 C 45.2,84.0 43.6,55.0 42.4,28.0 " +
				"L 43.6,28.0 C 45.2,55.0 47.4,84.0 49.2,114.5 Z",
		},
		{
			id: "MB1",
			nameRu: "Мезиобуккальный канал (сходящийся влево)",
			orifice: { x: 58.5, y: 112.5 },
			apex: mbApex,
			centerLine: "M 58.5,112.5 C 56.0,84.0 52.5,55.0 49.0,31.0",
			taperedLumen:
				"M 57.3,112.5 C 55.0,84.0 51.8,55.0 48.4,31.0 " +
				"L 49.6,31.0 C 53.2,55.0 57.0,84.0 59.7,112.5 Z",
		},
		{
			id: "DB",
			nameRu: "Дистобуккальный канал (крючок влево)",
			orifice: { x: 40.0, y: 112.5 },
			apex: dbApex,
			centerLine: "M 40.0,112.5 C 39.2,84.0 38.6,56.0 38.0,32.0",
			taperedLumen:
				"M 39.0,112.5 C 38.4,84.0 37.8,56.0 37.4,32.0 " +
				"L 38.6,32.0 C 39.2,56.0 40.0,84.0 41.0,112.5 Z",
		},
	] satisfies readonly Tooth18CanalAnatomy[],

	rostrumMap: {
		orifices: [
			{ id: "P", x: 48.0, y: 114.5, r: 1.3 },
			{ id: "MB1", x: 58.5, y: 112.5, r: 1.1 },
			{ id: "DB", x: 40.0, y: 112.5, r: 1.1 },
		],
	},
} as const;
