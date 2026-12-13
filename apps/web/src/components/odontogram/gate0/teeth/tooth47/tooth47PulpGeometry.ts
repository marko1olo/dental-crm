/**
 * DENTE Dental CRM — Wheeler 2.0 Mandibular Second Molar (Tooth 47) Pulp & Canals (Wave W57B)
 * 4 Pulp Horns, 3 Parallel Radicular Canals (MB, ML, D) locked to apices (27,150) & (61,148).
 */
import { TOOTH47_GEOMETRY } from "./tooth47Geometry";

export interface Tooth47CanalAnatomy {
	id: "MB" | "ML" | "D";
	nameRu: string;
	orifice: { x: number; y: number };
	apex: { x: number; y: number };
	centerLine: string;
	taperedLumen: string;
}

const mApex = TOOTH47_GEOMETRY.mesialApex;
const dApex = TOOTH47_GEOMETRY.distalApex;

export const TOOTH47_PULP_GEOMETRY = {
	coronalPulpChamber:
		"M 34.0,67.0 C 33.2,60.5 32.8,53.0 33.8,48.5 C 34.8,45.5 37.8,45.5 39.8,48.8 " +
		"C 43.0,51.5 47.0,51.5 50.0,51.0 C 53.0,51.5 57.0,51.5 60.2,48.8 " +
		"C 62.2,45.5 65.2,45.5 66.2,48.5 C 67.2,53.0 66.8,60.5 66.0,67.0 " +
		"C 60.0,67.5 54.0,66.0 50.0,65.0 C 46.0,65.0 40.0,66.0 34.0,67.0 Z",
	canals: [
		{
			id: "MB",
			nameRu: "Медиально-щечный канал",
			orifice: { x: 35.0, y: 67.5 },
			apex: { x: mApex.x - 0.2, y: mApex.y - 1.0 },
			centerLine:
				"M 35.0,67.5 C 31.0,88.0 27.5,115.0 26.8,132.0 C 26.6,140.0 26.7,145.0 26.8,149.0",
			taperedLumen:
				"M 33.6,67.5 C 29.6,88.0 26.2,115.0 25.6,132.0 C 25.5,140.0 25.8,145.0 26.1,149.0 " +
				"L 27.5,149.0 C 27.8,145.0 28.0,140.0 28.2,132.0 C 29.0,115.0 32.5,88.0 36.4,67.5 Z",
		},
		{
			id: "ML",
			nameRu: "Медиально-язычный канал",
			orifice: { x: 39.5, y: 66.0 },
			apex: { x: mApex.x + 0.8, y: mApex.y - 1.0 },
			centerLine:
				"M 39.5,66.0 C 35.5,86.0 31.2,112.0 29.0,130.0 C 28.2,139.0 27.9,144.0 27.8,149.0",
			taperedLumen:
				"M 38.4,66.0 C 34.4,86.0 30.2,112.0 28.0,130.0 C 27.3,139.0 27.2,144.0 27.2,149.0 " +
				"L 28.4,149.0 C 28.8,144.0 29.2,139.0 30.0,130.0 C 32.4,112.0 36.6,86.0 40.6,66.0 Z",
		},
		{
			id: "D",
			nameRu: "Дистальный канал",
			orifice: { x: 64.5, y: 67.5 },
			apex: { x: dApex.x, y: dApex.y - 1.0 },
			centerLine:
				"M 64.5,67.5 C 64.0,88.0 62.8,114.0 61.8,131.0 C 61.4,139.0 61.1,143.5 61.0,147.0",
			taperedLumen:
				"M 63.0,67.5 C 62.6,88.0 61.5,114.0 60.6,131.0 C 60.3,139.0 60.2,143.5 60.3,147.0 " +
				"L 61.7,147.0 C 61.9,143.5 62.4,139.0 63.0,131.0 C 64.2,114.0 65.4,88.0 66.0,67.5 Z",
		},
	] satisfies readonly Tooth47CanalAnatomy[],
	rostrumMap: {
		grooves:
			"M 35.0,67.5 C 36.8,66.5 38.2,66.2 39.5,66.0 " +
			"M 39.5,66.0 C 47.0,66.8 56.0,67.2 64.5,67.5 " +
			"M 35.0,67.5 C 45.0,69.0 55.0,69.0 64.5,67.5",
		orifices: [
			{ id: "MB", x: 35.0, y: 67.5, r: 1.2 },
			{ id: "ML", x: 39.5, y: 66.0, r: 1.1 },
			{ id: "D", x: 64.5, y: 67.5, r: 1.5 },
		],
	},
	neuroPlexus: [
		{ id: "mesial_trunk", d: "M 37.5,48.0 C 37.0,54.0 36.0,61.0 35.0,67.5" },
		{ id: "distal_trunk", d: "M 62.5,48.0 C 63.2,54.0 63.8,61.0 64.5,67.5" },
	] as const,
} as const;
