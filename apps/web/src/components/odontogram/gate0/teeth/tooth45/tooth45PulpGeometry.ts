/**
 * DENTE Dental CRM — Wheeler 2.0 Mandibular Second Premolar (Tooth 45) Pulp & Canal (Wave W57B)
 * Synchronized directly with TOOTH45_GEOMETRY apex (46.0, 153.0) & parabolic CEJ (Y=62 -> 71).
 */
import { TOOTH45_GEOMETRY } from "./tooth45Geometry";

export interface Tooth45CanalAnatomy {
	id: "Main";
	nameRu: string;
	orifice: { x: number; y: number };
	apex: { x: number; y: number };
	centerLine: string;
	taperedLumen: string;
}

const rootApex = TOOTH45_GEOMETRY.apex;

export const TOOTH45_PULP_GEOMETRY = {
	coronalPulpChamber:
		"M 48.4,68.0 " +
		"C 46.0,65.5 44.8,57.5 44.8,50.5 " +
		"C 44.8,43.5 45.5,39.0 46.8,36.5 " +
		"C 48.2,38.5 49.0,39.5 49.8,37.8 " +
		"C 51.5,39.5 53.0,39.0 54.2,37.0 " +
		"C 54.5,44.0 54.8,58.5 52.0,65.5 " +
		"C 51.2,68.0 49.5,68.5 48.4,68.0 Z",
	canals: [
		{
			id: "Main",
			nameRu: "Центральный корневой канал",
			orifice: { x: 50.0, y: 68.5 },
			apex: { x: rootApex.x + 0.1, y: rootApex.y - 1.0 },
			centerLine: "M 50.0,68.5 C 49.0,96.0 47.6,125.0 46.1,152.0",
			taperedLumen:
				"M 48.4,68.5 C 47.4,96.0 46.4,125.0 45.5,152.0 " +
				"L 46.7,152.0 C 48.6,125.0 50.6,96.0 51.6,68.5 Z",
		},
	] satisfies readonly Tooth45CanalAnatomy[],
	rostrumMap: {
		grooves: "M 48.4,68.0 C 49.5,69.5 51.0,69.5 52.0,68.0",
		orifices: [{ id: "Main", x: 50.0, y: 68.5, r: 1.1 }],
	},
	neuroPlexus: [
		{ id: "buccal_trunk", d: "M 49.8,38.0 C 50.0,48.0 50.0,58.0 50.0,68.5" },
	] as const,
} as const;
