/**
 * Anatomical Unified Endodontic System Geometry for Upper Second Molar 17 (Wheeler 2.0, Wave W57B)
 * - 4 Convergent canals sweeping DISTALLY TO THE LEFT (DB: 24.0, P: 46.0, MB2: 58.5, MB1: 62.0).
 * - Synchronized directly with TOOTH17_ROOTS_GEOMETRY apices and parabolic CEJ (Y=114->105).
 */
import { TOOTH17_ROOTS_GEOMETRY } from "./tooth17RootsGeometry";

export interface Tooth17CanalAnatomy {
	id: "P" | "MB1" | "MB2" | "DB";
	nameRu: string;
	orifice: { x: number; y: number };
	apex: { x: number; y: number };
	centerLine: string;
	taperedLumen: string;
}

const pApex = TOOTH17_ROOTS_GEOMETRY.palatalApex;
const dbApex = TOOTH17_ROOTS_GEOMETRY.dbApex;
const mb1Apex = TOOTH17_ROOTS_GEOMETRY.mbApex;
const mb2Apex = TOOTH17_ROOTS_GEOMETRY.apices[3];

export const TOOTH17_PULP_GEOMETRY = {
	unifiedPulpSystemPath:
		"M 23.4,30.0 " +
		"C 25.0,55.0 30.0,84.0 36.5,112.5 " +
		"C 36.2,118.0 37.0,124.0 38.8,128.0 " +
		"C 40.5,131.5 44.0,131.5 46.0,129.0 " +
		"C 49.5,125.0 54.5,125.0 57.0,129.5 " +
		"C 58.5,133.5 62.0,133.5 63.0,130.0 " +
		"C 64.2,125.0 64.8,118.0 64.0,112.5 " +
		"C 64.2,84.0 63.6,55.0 62.6,26.0 L 61.4,26.0 " +
		"C 61.6,55.0 61.8,84.0 61.5,112.5 " +
		"C 60.5,113.5 59.8,114.0 59.2,114.5 " +
		"C 59.5,85.0 59.2,56.0 59.0,29.0 L 58.0,29.0 " +
		"C 57.8,56.0 57.8,85.0 57.5,114.5 " +
		"C 54.5,116.5 51.0,116.5 49.0,114.5 " +
		"C 48.2,82.0 47.2,50.0 46.6,20.0 L 45.4,20.0 " +
		"C 45.6,50.0 46.2,82.0 46.8,114.5 " +
		"C 44.0,116.0 40.5,115.0 38.5,112.5 " +
		"C 32.0,84.0 27.0,55.0 24.6,30.0 L 23.4,30.0 Z",

	coronalPulpChamber:
		"M 36.5,112.5 " +
		"C 36.2,118.0 37.0,124.0 38.8,128.0 " +
		"C 40.5,131.5 44.0,131.5 46.0,129.0 " +
		"C 49.5,125.0 54.5,125.0 57.0,129.5 " +
		"C 58.5,133.5 62.0,133.5 63.0,130.0 " +
		"C 64.2,125.0 64.8,118.0 64.0,112.5 " +
		"C 59.5,115.5 55.5,116.5 50.5,116.5 " +
		"C 45.5,116.5 41.0,115.5 36.5,112.5 Z",

	canals: [
		{
			id: "P",
			nameRu: "Нёбный канал (наклон влево)",
			orifice: { x: 48.0, y: 114.5 },
			apex: pApex,
			centerLine: "M 48.0,114.5 C 47.4,82.0 46.8,50.0 46.0,20.0",
			taperedLumen:
				"M 46.8,114.5 C 46.2,82.0 45.6,50.0 45.4,20.0 " +
				"L 46.6,20.0 C 47.2,50.0 48.2,82.0 49.2,114.5 Z",
		},
		{
			id: "MB1",
			nameRu: "Медиально-щечный 1 канал (справа, сходящийся)",
			orifice: { x: 63.0, y: 112.5 },
			apex: mb1Apex,
			centerLine: "M 63.0,112.5 C 63.2,84.0 62.8,55.0 62.0,26.0",
			taperedLumen:
				"M 61.8,112.5 C 62.0,84.0 61.8,55.0 61.4,26.0 " +
				"L 62.6,26.0 C 63.6,55.0 64.2,84.0 64.2,112.5 Z",
		},
		{
			id: "MB2",
			nameRu: "Медиально-щечный 2 канал (MB2)",
			orifice: { x: 58.5, y: 114.5 },
			apex: mb2Apex,
			centerLine: "M 58.5,114.5 C 58.8,85.0 58.6,56.0 58.5,29.0",
			taperedLumen:
				"M 57.5,114.5 C 57.8,85.0 57.8,56.0 58.0,29.0 " +
				"L 59.0,29.0 C 59.2,56.0 59.5,85.0 59.5,114.5 Z",
		},
		{
			id: "DB",
			nameRu: "Дистально-щечный канал (слева, наклон влево)",
			orifice: { x: 37.5, y: 112.5 },
			apex: dbApex,
			centerLine: "M 37.5,112.5 C 31.0,84.0 26.0,55.0 24.0,30.0",
			taperedLumen:
				"M 36.5,112.5 C 30.0,84.0 25.0,55.0 23.4,30.0 " +
				"L 24.6,30.0 C 27.0,55.0 32.0,84.0 38.5,112.5 Z",
		},
	] satisfies readonly Tooth17CanalAnatomy[],

	rostrumMap: {
		orifices: [
			{ id: "P", x: 48.0, y: 114.5, r: 1.35 },
			{ id: "DB", x: 37.5, y: 112.5, r: 1.15 },
			{ id: "MB1", x: 63.0, y: 112.5, r: 1.15 },
			{ id: "MB2", x: 58.5, y: 114.5, r: 0.95 },
		],
	},
} as const;
