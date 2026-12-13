/**
 * DENTE Dental CRM — Wheeler 2.0 Mandibular Canine (Tooth 43) Pulp & Canal (Wave W57B)
 * Tall spear-like pulp horn & deepest mandibular root canal aligned to apex (45.0, 159.0).
 */
import { TOOTH43_GEOMETRY } from "./tooth43Geometry";

export interface Tooth43CanalAnatomy {
	id: "Main";
	nameRu: string;
	orifice: { x: number; y: number };
	apex: { x: number; y: number };
	centerLine: string;
	taperedLumen: string;
}

const rootApex = TOOTH43_GEOMETRY.apex;

export const TOOTH43_PULP_GEOMETRY = {
	coronalPulpChamber:
		"M 48.0,68.5 " +
		"C 45.8,65.5 44.5,56.5 44.5,48.0 " +
		"C 44.5,42.5 47.0,38.5 50.0,36.5 " +
		"C 53.0,38.5 55.5,42.5 55.5,48.0 " +
		"C 55.5,56.5 54.2,65.5 52.0,68.5 " +
		"C 51.0,70.0 49.0,70.0 48.0,68.5 Z",
	canals: [
		{
			id: "Main",
			nameRu: "Центральный корневой канал",
			orifice: { x: 50.0, y: 69.0 },
			apex: { x: rootApex.x + 0.1, y: rootApex.y - 1.0 },
			centerLine: "M 50.0,69.0 C 48.6,98.0 46.8,130.0 45.1,158.0",
			taperedLumen:
				"M 48.2,69.0 C 47.2,98.0 45.8,130.0 44.5,158.0 " +
				"L 45.7,158.0 C 47.8,130.0 50.2,98.0 51.8,69.0 Z",
		},
	] satisfies readonly Tooth43CanalAnatomy[],
	rostrumMap: {
		grooves: "M 48.0,68.5 C 49.0,70.0 51.0,70.0 52.0,68.5",
		orifices: [{ id: "Main", x: 50.0, y: 69.0, r: 1.2 }],
	},
	neuroPlexus: [
		{ id: "canine_trunk", d: "M 50.0,38.0 C 50.0,48.0 50.0,59.0 50.0,69.0" },
	] as const,
} as const;
