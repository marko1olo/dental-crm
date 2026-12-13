/**
 * Anatomical Unified Endodontic System Geometry for Upper First Premolar 14 (Wheeler 2.0)
 * 2 canals strictly along separated Buccal (37, 22) and Palatal (63, 18) root axes.
 */
import { TOOTH14_ROOTS_GEOMETRY } from "./tooth14RootsGeometry";

export interface Tooth14CanalAnatomy {
	id: "B" | "P";
	nameRu: string;
	orifice: { x: number; y: number };
	apex: { x: number; y: number };
	centerLine: string;
	taperedLumen: string;
}

const B_APEX = TOOTH14_ROOTS_GEOMETRY.buccalApex;
const P_APEX = TOOTH14_ROOTS_GEOMETRY.palatalApex;

export const TOOTH14_PULP_GEOMETRY = {
	unifiedPulpSystemPath:
		`M ${B_APEX.x + 0.5},${B_APEX.y + 1.5} ` +
		"C 39.2,48.0 41.8,78.0 44.5,112.0 " +
		"C 43.2,123.0 44.5,134.0 50.5,139.0 " +
		"C 52.0,139.5 53.8,137.5 55.2,133.5 " +
		"C 56.8,126.0 56.6,118.0 55.5,112.0 " +
		`C 58.8,78.0 61.5,48.0 ${P_APEX.x + 0.5},${P_APEX.y + 1.5} ` +
		`L ${P_APEX.x - 0.5},${P_APEX.y + 1.5} ` +
		"C 59.8,48.0 56.5,78.0 53.0,111.5 " +
		"C 51.0,113.0 49.0,113.0 47.0,111.5 " +
		`C 43.5,78.0 39.8,48.0 ${B_APEX.x - 0.5},${B_APEX.y + 1.5} Z`,

	coronalPulpChamber:
		"M 44.0,112.0 " +
		"C 43.2,123.0 44.5,134.0 50.5,139.0 " +
		"C 52.0,139.5 53.8,137.5 55.2,133.5 " +
		"C 56.8,126.0 56.6,118.0 55.8,112.0 " +
		"C 53.0,114.0 51.0,114.5 49.5,113.0 " +
		"C 48.0,111.5 46.0,111.5 44.0,112.0 Z",

	canals: [
		{
			id: "B",
			nameRu: "Щечный корневой канал",
			orifice: { x: 44.5, y: 112.0 },
			apex: B_APEX,
			centerLine: `M 44.5,112.0 C 41.2,84.0 38.8,52.0 ${B_APEX.x},${B_APEX.y}`,
			taperedLumen:
				`M 43.0,112.0 C 39.8,84.0 37.8,52.0 ${B_APEX.x - 0.5},${B_APEX.y + 1.5} ` +
				`L ${B_APEX.x + 0.5},${B_APEX.y + 1.5} C 39.8,52.0 42.6,84.0 46.0,112.0 Z`,
		},
		{
			id: "P",
			nameRu: "Нёбный корневой канал",
			orifice: { x: 55.5, y: 112.0 },
			apex: P_APEX,
			centerLine: `M 55.5,112.0 C 58.8,84.0 61.2,50.0 ${P_APEX.x},${P_APEX.y}`,
			taperedLumen:
				`M 54.0,112.0 C 57.4,84.0 60.2,50.0 ${P_APEX.x - 0.5},${P_APEX.y + 1.5} ` +
				`L ${P_APEX.x + 0.5},${P_APEX.y + 1.5} C 62.2,50.0 60.2,84.0 57.0,112.0 Z`,
		},
	] satisfies readonly Tooth14CanalAnatomy[],

	rostrumMap: {
		orifices: [
			{ id: "B", x: 44.5, y: 112.0, r: 1.2 },
			{ id: "P", x: 55.5, y: 112.0, r: 1.3 },
		],
	},
} as const;
