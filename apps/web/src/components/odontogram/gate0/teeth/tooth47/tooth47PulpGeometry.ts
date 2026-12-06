/**
 * DENTE Dental CRM — Wheeler Ch. 11 Mandibular Second Molar (Tooth 47) Pulp & Canals
 * 4 Pulp Horns (MB, DB, ML, DL), 3 Parallel Radicular Canals (MB, ML, D).
 * Mandate 8b: Strictly <= 120 lines. ViewBox: "0 0 100 170".
 */

export interface Tooth47CanalAnatomy {
	id: "MB" | "ML" | "D";
	nameRu: string;
	orifice: { x: number; y: number };
	apex: { x: number; y: number };
	centerLine: string;
	taperedLumen: string;
}

export const TOOTH47_PULP_GEOMETRY = {
	coronalPulpChamber:
		"M 34.0,71.0 C 33.2,64.0 32.5,56.0 33.5,51.0 C 34.5,48.0 37.5,48.0 39.5,51.5 " +
		"C 43.0,54.5 47.0,54.5 50.0,54.0 C 53.0,54.5 57.0,54.5 60.5,51.5 " +
		"C 62.5,48.0 65.5,48.0 66.5,51.0 C 67.5,56.0 66.8,64.0 66.0,71.0 " +
		"C 60.0,71.0 54.0,69.5 50.0,68.0 C 46.0,68.0 40.0,69.5 34.0,71.0 Z",
	canals: [
		{
			id: "MB",
			nameRu: "Медиально-щечный канал",
			orifice: { x: 36.0, y: 71.0 },
			apex: { x: 23.5, y: 145.5 },
			centerLine:
				"M 36.0,71.0 C 33.0,88.0 27.0,115.0 24.5,128.0 C 24.0,137.0 23.5,142.0 23.5,145.5",
			taperedLumen:
				"M 34.5,71.0 C 31.5,88.0 25.5,115.0 23.0,128.0 C 22.5,137.0 22.5,142.0 22.7,145.5 " +
				"L 24.3,145.5 C 24.5,142.0 25.0,137.0 25.8,128.0 C 28.0,115.0 34.0,88.0 37.5,71.0 Z",
		},
		{
			id: "ML",
			nameRu: "Медиально-язычный канал",
			orifice: { x: 42.0, y: 68.5 },
			apex: { x: 25.0, y: 144.5 },
			centerLine:
				"M 42.0,68.5 C 38.0,84.0 31.0,110.0 27.5,124.0 C 26.0,132.0 25.2,138.0 25.0,144.5",
			taperedLumen:
				"M 40.8,68.5 C 36.8,84.0 29.8,110.0 26.3,124.0 C 25.0,132.0 24.3,138.0 24.3,144.5 " +
				"L 25.7,144.5 C 26.0,138.0 26.8,132.0 28.2,124.0 C 32.0,110.0 38.8,84.0 43.2,68.5 Z",
		},
		{
			id: "D",
			nameRu: "Дистальный канал",
			orifice: { x: 64.0, y: 71.0 },
			apex: { x: 58.0, y: 144.5 },
			centerLine:
				"M 64.0,71.0 C 63.0,88.0 61.0,115.0 59.5,128.0 C 59.0,137.0 58.5,142.0 58.0,144.5",
			taperedLumen:
				"M 62.5,71.0 C 61.5,88.0 59.5,115.0 58.0,128.0 C 57.8,137.0 57.2,142.0 57.2,144.5 " +
				"L 58.8,144.5 C 58.8,142.0 59.0,137.0 60.5,128.0 C 61.5,115.0 64.5,88.0 65.5,71.0 Z",
		},
	] satisfies readonly Tooth47CanalAnatomy[],
	rostrumMap: {
		grooves:
			"M 36.0,71.0 C 38.5,69.5 40.5,68.8 42.0,68.5 " +
			"M 42.0,68.5 C 48.0,69.5 56.0,70.5 64.0,71.0 " +
			"M 36.0,71.0 C 46.0,72.5 54.0,72.5 64.0,71.0",
		orifices: [
			{ id: "MB", x: 36.0, y: 71.0, r: 1.2 },
			{ id: "ML", x: 42.0, y: 68.5, r: 1.1 },
			{ id: "D", x: 64.0, y: 71.0, r: 1.5 },
		],
	},
	neuroPlexus: [
		{ id: "mesial_trunk", d: "M 38.0,50.0 C 37.5,56.0 36.8,63.0 36.0,71.0" },
		{ id: "distal_trunk", d: "M 62.0,50.0 C 62.5,56.0 63.2,63.0 64.0,71.0" },
	] as const,
} as const;
