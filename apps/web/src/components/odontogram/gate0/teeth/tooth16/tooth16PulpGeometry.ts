/**
 * Anatomical Unified Endodontic System Geometry for Maxillary Molar 16 (Wheeler 2.0)
 * 4 canals (P, MB1, MB2, DB) strictly following the new slender root centerlines (>= 3px wall margin).
 */
import { TOOTH16_ROOTS_GEOMETRY } from "./tooth16RootsGeometry";

export interface Tooth16CanalAnatomy {
	id: "P" | "MB1" | "MB2" | "DB";
	nameRu: string;
	orifice: { x: number; y: number };
	apex: { x: number; y: number };
	centerLine: string;
	taperedLumen: string;
}

const P_APEX = TOOTH16_ROOTS_GEOMETRY.palatalApex;
const MB1_APEX = TOOTH16_ROOTS_GEOMETRY.mbApex;
const MB2_APEX = TOOTH16_ROOTS_GEOMETRY.apices[2];
const DB_APEX = TOOTH16_ROOTS_GEOMETRY.dbApex;

export const TOOTH16_PULP_GEOMETRY = {
	unifiedPulpSystemPath:
		`M ${DB_APEX.x + 0.6},${DB_APEX.y + 1.5} ` +
		"C 75.5,56.0 69.5,84.0 63.0,111.5 " +
		"C 63.5,118.5 62.8,125.0 61.5,129.5 " +
		"C 60.2,133.0 56.2,133.0 54.5,130.5 " +
		"C 50.5,126.5 44.5,126.5 41.8,131.5 " +
		"C 40.5,136.0 36.5,136.0 35.5,132.5 " +
		"C 34.2,127.0 33.4,119.0 34.0,111.5 " +
		`C 30.2,86.0 24.8,56.0 ${MB1_APEX.x - 0.6},${MB1_APEX.y + 1.5} L ${MB1_APEX.x + 0.6},${MB1_APEX.y + 1.5} ` +
		"C 26.8,56.0 32.8,86.0 37.5,112.0 " +
		"C 38.0,112.8 38.6,113.5 39.2,114.0 " +
		`C 34.5,86.0 29.2,58.0 ${MB2_APEX.x - 0.5},${MB2_APEX.y + 1.5} L ${MB2_APEX.x + 0.5},${MB2_APEX.y + 1.5} ` +
		"C 31.0,58.0 36.8,86.0 41.5,114.0 " +
		"C 44.0,116.0 47.0,116.0 48.4,113.0 " +
		`C 48.8,80.0 49.2,46.0 ${P_APEX.x - 0.6},${P_APEX.y + 1.5} L ${P_APEX.x + 0.6},${P_APEX.y + 1.5} ` +
		"C 50.8,46.0 51.2,80.0 51.6,113.0 " +
		"C 54.0,116.0 57.5,115.0 59.5,111.5 " +
		`C 67.2,84.0 73.8,56.0 ${DB_APEX.x - 0.6},${DB_APEX.y + 1.5} Z`,

	coronalPulpChamber:
		"M 34.0,111.5 " +
		"C 33.4,119.0 34.2,127.0 35.5,132.5 " +
		"C 36.5,136.0 40.5,136.0 41.8,131.5 " +
		"C 44.5,126.5 50.5,126.5 54.5,130.5 " +
		"C 56.2,133.0 60.2,133.0 61.5,129.5 " +
		"C 62.8,125.0 63.5,118.5 63.0,111.5 " +
		"C 57.8,115.0 54.2,116.0 50.0,116.0 " +
		"C 45.8,116.0 42.2,115.5 38.8,113.5 " +
		"C 37.2,112.5 35.5,112.0 34.0,111.5 Z",

	canals: [
		{
			id: "P",
			nameRu: "Нёбный канал (Palatal)",
			orifice: { x: 50.0, y: 113.5 },
			apex: P_APEX,
			centerLine: `M 50.0,113.5 C 50.0,80.0 50.0,46.0 ${P_APEX.x},${P_APEX.y}`,
			taperedLumen:
				`M 48.4,113.0 C 48.8,80.0 49.2,46.0 ${P_APEX.x - 0.6},${P_APEX.y + 1.5} ` +
				`L ${P_APEX.x + 0.6},${P_APEX.y + 1.5} C 50.8,46.0 51.2,80.0 51.6,113.0 Z`,
		},
		{
			id: "MB1",
			nameRu: "Мезиобуккальный 1 канал (MB1)",
			orifice: { x: 35.5, y: 111.5 },
			apex: MB1_APEX,
			centerLine: `M 35.5,111.5 C 31.2,86.0 25.5,56.0 ${MB1_APEX.x},${MB1_APEX.y}`,
			taperedLumen:
				`M 34.0,111.5 C 29.8,86.0 24.6,56.0 ${MB1_APEX.x - 0.6},${MB1_APEX.y + 1.5} ` +
				`L ${MB1_APEX.x + 0.6},${MB1_APEX.y + 1.5} C 26.6,56.0 32.8,86.0 37.2,112.0 Z`,
		},
		{
			id: "MB2",
			nameRu: "Мезиобуккальный 2 канал (MB2)",
			orifice: { x: 40.0, y: 113.5 },
			apex: MB2_APEX,
			centerLine: `M 40.0,113.5 C 35.2,86.0 29.5,58.0 ${MB2_APEX.x},${MB2_APEX.y}`,
			taperedLumen:
				`M 38.8,113.5 C 34.0,86.0 28.8,58.0 ${MB2_APEX.x - 0.5},${MB2_APEX.y + 1.5} ` +
				`L ${MB2_APEX.x + 0.5},${MB2_APEX.y + 1.5} C 30.6,58.0 36.4,86.0 41.2,113.5 Z`,
		},
		{
			id: "DB",
			nameRu: "Дистобуккальный канал (DB)",
			orifice: { x: 61.2, y: 111.5 },
			apex: DB_APEX,
			centerLine: `M 61.2,111.5 C 68.2,84.0 74.6,56.0 ${DB_APEX.x},${DB_APEX.y}`,
			taperedLumen:
				`M 59.5,111.5 C 67.0,84.0 73.8,56.0 ${DB_APEX.x - 0.6},${DB_APEX.y + 1.5} ` +
				`L ${DB_APEX.x + 0.6},${DB_APEX.y + 1.5} C 75.5,56.0 69.5,84.0 63.0,111.5 Z`,
		},
	] satisfies readonly Tooth16CanalAnatomy[],

	rostrumMap: {
		orifices: [
			{ id: "P", x: 50.0, y: 113.5, r: 1.4 },
			{ id: "MB1", x: 35.5, y: 111.5, r: 1.2 },
			{ id: "MB2", x: 40.0, y: 113.5, r: 1.0 },
			{ id: "DB", x: 61.2, y: 111.5, r: 1.2 },
		],
	},
} as const;
