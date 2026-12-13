/**
 * Anatomical Unified Endodontic System Geometry for Upper Central Incisor 11 (Wheeler 2.0)
 * - Centered coronal pulp chamber (Y=114..141) with 3 subtle mamelon micro-horns (>= 12% enamel clearance).
 * - Single root canal strictly following root centerline from orifice (50, 114) to apex (48.5, 16.0).
 */
import { TOOTH11_ROOTS_GEOMETRY } from "./tooth11RootsGeometry";

export interface Tooth11CanalAnatomy {
	id: "M";
	nameRu: string;
	orifice: { x: number; y: number };
	apex: { x: number; y: number };
	centerLine: string;
	taperedLumen: string;
}

const APEX = TOOTH11_ROOTS_GEOMETRY.centralApex;

export const TOOTH11_PULP_GEOMETRY = {
	unifiedPulpSystemPath:
		`M ${APEX.x + 0.6},${APEX.y + 1.5} ` +
		"C 50.8,44.0 52.0,80.0 53.2,114.0 " +
		"C 55.2,123.0 56.0,132.5 54.4,140.0 " +
		"C 53.2,142.0 51.2,141.2 50.0,139.5 " +
		"C 48.8,141.2 46.8,142.0 45.6,140.0 " +
		"C 44.0,132.5 44.8,123.0 46.8,114.0 " +
		`C 47.2,80.0 47.6,44.0 ${APEX.x - 0.6},${APEX.y + 1.5} Z`,

	coronalPulpChamber:
		"M 46.8,114.0 " +
		"C 44.8,123.0 44.0,132.5 45.6,140.0 " +
		"C 46.8,142.0 48.8,141.2 50.0,139.5 " +
		"C 51.2,141.2 53.2,142.0 54.4,140.0 " +
		"C 56.0,132.5 55.2,123.0 53.2,114.0 " +
		"C 51.6,115.8 48.4,115.8 46.8,114.0 Z",

	canals: [
		{
			id: "M",
			nameRu: "Магистральный канал центрального резца",
			orifice: { x: 50.0, y: 114.0 },
			apex: APEX,
			centerLine: `M 50.0,114.0 C 49.8,82.0 49.2,48.0 ${APEX.x},${APEX.y}`,
			taperedLumen:
				`M 47.0,114.0 C 47.4,82.0 47.7,48.0 ${APEX.x - 0.6},${APEX.y + 1.5} ` +
				`L ${APEX.x + 0.6},${APEX.y + 1.5} C 50.8,48.0 52.0,82.0 53.0,114.0 Z`,
		},
	] satisfies readonly Tooth11CanalAnatomy[],

	rostrumMap: {
		orifices: [{ id: "M", x: 50.0, y: 114.0, r: 1.4 }],
	},
} as const;
