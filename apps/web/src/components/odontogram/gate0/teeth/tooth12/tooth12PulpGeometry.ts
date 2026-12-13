/**
 * Anatomical Unified Endodontic System Geometry for Upper Lateral Incisor 12 (Wheeler 2.0)
 * Single slender canal following distally hooked root to (44.0, 18.0).
 */
import { TOOTH12_ROOTS_GEOMETRY } from "./tooth12RootsGeometry";

export interface Tooth12CanalAnatomy {
	id: "L";
	nameRu: string;
	orifice: { x: number; y: number };
	apex: { x: number; y: number };
	centerLine: string;
	taperedLumen: string;
}

const APEX = TOOTH12_ROOTS_GEOMETRY.lateralApex;

export const TOOTH12_PULP_GEOMETRY = {
	unifiedPulpSystemPath:
		`M ${APEX.x + 0.5},${APEX.y + 1.5} ` +
		"C 47.0,46.0 50.2,80.0 52.4,113.0 " +
		"C 53.8,121.0 54.0,130.0 52.6,136.5 " +
		"C 51.2,138.0 48.8,138.0 47.4,136.5 " +
		"C 46.0,130.0 46.2,121.0 47.6,113.0 " +
		`C 46.8,80.0 45.2,46.0 ${APEX.x - 0.5},${APEX.y + 1.5} Z`,

	coronalPulpChamber:
		"M 47.6,113.0 " +
		"C 46.2,121.0 46.0,130.0 47.4,136.5 " +
		"C 48.8,138.0 51.2,138.0 52.6,136.5 " +
		"C 54.0,130.0 53.8,121.0 52.4,113.0 " +
		"C 51.2,114.5 48.8,114.5 47.6,113.0 Z",

	canals: [
		{
			id: "L",
			nameRu: "Магистральный канал латерального резца",
			orifice: { x: 50.0, y: 113.0 },
			apex: APEX,
			centerLine: `M 50.0,113.0 C 48.8,82.0 46.4,48.0 ${APEX.x},${APEX.y}`,
			taperedLumen:
				`M 47.8,113.0 C 46.8,82.0 45.2,48.0 ${APEX.x - 0.5},${APEX.y + 1.5} ` +
				`L ${APEX.x + 0.5},${APEX.y + 1.5} C 47.0,48.0 50.2,82.0 52.2,113.0 Z`,
		},
	] satisfies readonly Tooth12CanalAnatomy[],

	rostrumMap: {
		orifices: [{ id: "L", x: 50.0, y: 113.0, r: 1.2 }],
	},
} as const;
