/**
 * DENTE Dental CRM — Wheeler 2.0 Mandibular Central Incisor (Tooth 41) Pulp & Canal (Wave W57B)
 * Symmetrical narrow pulp chamber & slender single canal aligned to apex (47.5, 150.0).
 */
import { TOOTH41_GEOMETRY } from "./tooth41Geometry";

export interface Tooth41CanalAnatomy {
	id: "Main";
	nameRu: string;
	orifice: { x: number; y: number };
	apex: { x: number; y: number };
	centerLine: string;
	taperedLumen: string;
}

const rootApex = TOOTH41_GEOMETRY.apex;

export const TOOTH41_PULP_GEOMETRY = {
	coronalPulpChamber:
		"M 48.5,68.5 " +
		"C 47.2,65.5 46.8,57.0 46.8,49.0 " +
		"C 46.8,44.0 47.6,41.5 48.2,39.5 " +
		"C 49.0,41.0 49.5,40.0 50.0,40.0 " +
		"C 50.5,40.0 51.0,41.0 51.8,39.5 " +
		"C 52.4,41.5 53.2,44.0 53.2,49.0 " +
		"C 53.2,57.0 52.8,65.5 51.5,68.5 " +
		"C 50.8,69.8 49.2,69.8 48.5,68.5 Z",
	canals: [
		{
			id: "Main",
			nameRu: "Центральный корневой канал",
			orifice: { x: 50.0, y: 69.0 },
			apex: { x: rootApex.x, y: rootApex.y - 0.8 },
			centerLine: "M 50.0,69.0 C 49.5,95.0 48.6,123.0 47.5,149.2",
			taperedLumen:
				"M 48.6,69.0 C 48.2,95.0 47.6,123.0 47.0,149.2 " +
				"L 48.0,149.2 C 49.4,123.0 50.8,95.0 51.4,69.0 Z",
		},
	] satisfies readonly Tooth41CanalAnatomy[],
	rostrumMap: {
		grooves: "M 48.5,68.5 C 49.2,69.8 50.8,69.8 51.5,68.5",
		orifices: [{ id: "Main", x: 50.0, y: 69.0, r: 0.9 }],
	},
	neuroPlexus: [
		{ id: "central_incisor_trunk", d: "M 50.0,41.0 C 50.0,50.0 50.0,60.0 50.0,69.0" },
	] as const,
} as const;
