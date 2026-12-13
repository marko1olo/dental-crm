/**
 * Anatomical Unified Endodontic System Geometry for Upper Second Premolar 15 (Wheeler 2.0)
 */
import { TOOTH15_ROOTS_GEOMETRY } from "./tooth15RootsGeometry";

export interface Tooth15CanalAnatomy {
	id: "P";
	nameRu: string;
	orifice: { x: number; y: number };
	apex: { x: number; y: number };
	centerLine: string;
	taperedLumen: string;
}

const APEX = TOOTH15_ROOTS_GEOMETRY.rootApex;

export const TOOTH15_PULP_GEOMETRY = {
	unifiedPulpSystemPath:
		`M ${APEX.x + 0.6},${APEX.y + 1.5} ` +
		"C 50.6,48.0 52.0,82.0 52.5,113.0 " +
		"C 53.5,121.5 53.2,130.5 51.5,139.0 " +
		"C 50.8,140.5 49.2,140.5 48.5,139.0 " +
		"C 46.8,130.5 46.5,121.5 47.5,113.0 " +
		`C 47.5,82.0 47.8,48.0 ${APEX.x - 0.6},${APEX.y + 1.5} Z`,

	coronalPulpChamber:
		"M 47.5,113.0 " +
		"C 46.5,121.5 46.8,130.5 48.5,139.0 " +
		"C 49.2,140.5 50.8,140.5 51.5,139.0 " +
		"C 53.2,130.5 53.5,121.5 52.5,113.0 " +
		"C 51.2,114.8 48.8,114.8 47.5,113.0 Z",

	canals: [
		{
			id: "P",
			nameRu: "Магистральный корневой канал",
			orifice: { x: 50.0, y: 113.0 },
			apex: APEX,
			centerLine: `M 50.0,113.0 C 49.6,82.0 49.0,50.0 ${APEX.x},${APEX.y}`,
			taperedLumen:
				`M 47.8,113.0 C 47.8,82.0 47.9,50.0 ${APEX.x - 0.6},${APEX.y + 1.5} ` +
				`L ${APEX.x + 0.6},${APEX.y + 1.5} C 50.6,50.0 51.8,82.0 52.2,113.0 Z`,
		},
	] satisfies readonly Tooth15CanalAnatomy[],

	rostrumMap: {
		orifices: [{ id: "P", x: 50.0, y: 113.0, r: 1.4 }],
	},
} as const;
