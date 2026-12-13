/**
 * DENTE Dental CRM — Wheeler 2.0 Mandibular Lateral Incisor (Tooth 42) Pulp & Canal (Wave W57B)
 * Flattened pulp chamber & slender single canal aligned to apex (46.0, 152.0).
 */
import { TOOTH42_GEOMETRY } from "./tooth42Geometry";

export interface Tooth42CanalAnatomy {
	id: "Main";
	nameRu: string;
	orifice: { x: number; y: number };
	apex: { x: number; y: number };
	centerLine: string;
	taperedLumen: string;
}

const rootApex = TOOTH42_GEOMETRY.apex;

export const TOOTH42_PULP_GEOMETRY = {
	coronalPulpChamber:
		"M 48.5,68.5 " +
		"C 47.0,65.5 46.4,57.0 46.4,49.0 " +
		"C 46.4,44.0 47.2,41.5 47.8,39.5 " +
		"C 48.8,41.0 49.5,40.0 50.0,40.0 " +
		"C 50.8,40.0 51.5,41.5 52.5,40.5 " +
		"C 53.0,43.5 53.6,48.5 53.6,56.5 " +
		"C 53.6,65.5 53.0,65.5 51.5,68.5 " +
		"C 50.8,69.8 49.2,69.8 48.5,68.5 Z",
	canals: [
		{
			id: "Main",
			nameRu: "Центральный корневой канал",
			orifice: { x: 50.0, y: 69.0 },
			apex: { x: rootApex.x + 0.1, y: rootApex.y - 0.8 },
			centerLine: "M 50.0,69.0 C 49.2,95.0 47.8,124.0 46.1,151.2",
			taperedLumen:
				"M 48.6,69.0 C 47.9,95.0 46.7,124.0 45.6,151.2 " +
				"L 46.6,151.2 C 48.6,124.0 50.6,95.0 51.4,69.0 Z",
		},
	] satisfies readonly Tooth42CanalAnatomy[],
	rostrumMap: {
		grooves: "M 48.5,68.5 C 49.2,69.8 50.8,69.8 51.5,68.5",
		orifices: [{ id: "Main", x: 50.0, y: 69.0, r: 0.9 }],
	},
	neuroPlexus: [
		{ id: "incisor_trunk", d: "M 50.0,41.0 C 50.0,50.0 50.0,60.0 50.0,69.0" },
	] as const,
} as const;
