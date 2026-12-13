/**
 * Anatomical Unified Endodontic System Geometry for Upper Canine 13 (Wheeler 2.0)
 * Tall pointed canine horn + massive single root canal reaching (46.5, 4.0).
 */
import { TOOTH13_ROOTS_GEOMETRY } from "./tooth13RootsGeometry";

export interface Tooth13CanalAnatomy {
	id: "C";
	nameRu: string;
	orifice: { x: number; y: number };
	apex: { x: number; y: number };
	centerLine: string;
	taperedLumen: string;
}

const APEX = TOOTH13_ROOTS_GEOMETRY.canineApex;

export const TOOTH13_PULP_GEOMETRY = {
	unifiedPulpSystemPath:
		`M ${APEX.x + 0.6},${APEX.y + 1.5} ` +
		"C 49.5,38.0 51.6,76.0 53.4,114.0 " +
		"C 54.6,125.0 53.8,136.0 51.4,146.5 " +
		"C 50.6,148.0 49.6,148.0 49.0,146.5 " +
		"C 46.5,136.0 45.6,125.0 46.8,114.0 " +
		`C 46.8,76.0 46.6,38.0 ${APEX.x - 0.6},${APEX.y + 1.5} Z`,

	coronalPulpChamber:
		"M 46.8,114.0 " +
		"C 45.6,125.0 46.5,136.0 49.0,146.5 " +
		"C 49.6,148.0 50.6,148.0 51.4,146.5 " +
		"C 53.8,136.0 54.6,125.0 53.4,114.0 " +
		"C 51.6,115.8 48.6,115.8 46.8,114.0 Z",

	canals: [
		{
			id: "C",
			nameRu: "Магистральный канал клыка",
			orifice: { x: 50.0, y: 114.0 },
			apex: APEX,
			centerLine: `M 50.0,114.0 C 49.4,78.0 48.0,40.0 ${APEX.x},${APEX.y}`,
			taperedLumen:
				`M 47.0,114.0 C 47.0,78.0 46.6,40.0 ${APEX.x - 0.6},${APEX.y + 1.5} ` +
				`L ${APEX.x + 0.6},${APEX.y + 1.5} C 49.5,40.0 51.6,78.0 53.2,114.0 Z`,
		},
	] satisfies readonly Tooth13CanalAnatomy[],

	rostrumMap: {
		orifices: [{ id: "C", x: 50.0, y: 114.0, r: 1.5 }],
	},
} as const;
