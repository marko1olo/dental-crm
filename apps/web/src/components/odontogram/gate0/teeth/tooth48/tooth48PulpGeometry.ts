/**
 * DENTE Dental CRM — Wheeler 2.0 Mandibular Third Molar (Tooth 48) Pulp & Canals (Wave W57B)
 * 4 Pulp Horns, C-shaped Radicular Floor & 2 Converging Distally-Curved Canals locked to (39.0, 146.5).
 */
import { TOOTH48_GEOMETRY } from "./tooth48Geometry";

export interface Tooth48CanalAnatomy {
	id: "M" | "D";
	nameRu: string;
	orifice: { x: number; y: number };
	apex: { x: number; y: number };
	centerLine: string;
	taperedLumen: string;
}

const fusedApex = TOOTH48_GEOMETRY.apex;

export const TOOTH48_PULP_GEOMETRY = {
	coronalPulpChamber:
		"M 34.0,67.0 C 33.5,60.5 33.0,54.0 34.0,49.5 C 35.0,46.8 38.0,46.8 40.0,50.0 " +
		"C 43.2,52.5 46.8,52.5 50.0,52.0 C 53.2,52.5 56.8,52.5 60.0,50.0 " +
		"C 62.0,46.8 65.0,46.8 66.0,49.5 C 67.0,54.0 66.5,60.5 66.0,67.0 " +
		"C 60.0,67.5 54.5,66.2 50.0,65.2 C 45.5,65.2 40.0,66.2 34.0,67.0 Z",
	canals: [
		{
			id: "M",
			nameRu: "Медиально-сходящийся C-образный тракт",
			orifice: { x: 38.5, y: 67.5 },
			apex: { x: fusedApex.x - 0.7, y: fusedApex.y - 1.0 },
			centerLine: "M 38.5,67.5 C 36.8,92.0 36.5,118.0 38.3,145.5",
			taperedLumen:
				"M 37.2,67.5 C 35.5,92.0 35.2,118.0 37.4,145.5 " +
				"L 39.2,145.5 C 37.8,118.0 38.2,92.0 39.8,67.5 Z",
		},
		{
			id: "D",
			nameRu: "Дистально-сходящийся канал",
			orifice: { x: 61.5, y: 67.5 },
			apex: { x: fusedApex.x + 0.5, y: fusedApex.y - 1.0 },
			centerLine: "M 61.5,67.5 C 57.5,92.0 48.0,118.0 39.5,145.5",
			taperedLumen:
				"M 60.2,67.5 C 56.2,92.0 46.8,118.0 38.6,145.5 " +
				"L 40.4,145.5 C 49.4,118.0 58.8,92.0 62.8,67.5 Z",
		},
	] satisfies readonly Tooth48CanalAnatomy[],
	cShapedIsthmus:
		"M 36.5,96.0 C 42.0,97.5 50.0,97.5 56.5,96.0 C 56.5,97.5 50.0,99.0 42.0,99.0 C 36.5,99.0 36.5,97.5 36.5,96.0 Z",
	rostrumMap: {
		grooves:
			"M 38.5,67.5 C 40.5,69.5 45.0,70.5 50.0,70.5 C 55.0,70.5 59.5,69.5 61.5,67.5 " +
			"M 38.5,67.5 C 45.0,66.2 55.0,66.2 61.5,67.5",
		orifices: [
			{ id: "M", x: 38.5, y: 67.5, r: 1.4 },
			{ id: "D", x: 61.5, y: 67.5, r: 1.3 },
			{ id: "C_center", x: 50.0, y: 70.0, r: 0.9 },
		],
	},
	neuroPlexus: [
		{ id: "mesial_trunk", d: "M 39.0,49.5 C 38.8,55.5 38.6,61.5 38.5,67.5" },
		{ id: "distal_trunk", d: "M 61.0,49.5 C 61.2,55.5 61.4,61.5 61.5,67.5" },
	] as const,
} as const;
