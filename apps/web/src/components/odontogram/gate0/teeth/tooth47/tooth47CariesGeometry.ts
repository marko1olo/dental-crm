/**
 * DENTE Dental CRM — Organic Caries & Cavitation Geometry for Tooth 47
 * Mandibular Second Molar: Class I (Cruciform Fissure), Class II (5 localizations x 4 depths), Class V.
 * Mandate 8b: Strictly <= 120 lines. ViewBox: "0 0 100 218".
 */

import { TOOTH47_CARIES_CLASS2_GEOMETRY } from "./tooth47CariesClass2Geometry";

export { TOOTH47_CARIES_CLASS2_GEOMETRY };

export const TOOTH47_CARIES_GEOMETRY = {
	// Class I Destructive: organic central occlusal table collapse
	destructiveCutout:
		"M 24,0 L 76,0 C 75,16 71,26 64,33 C 58,38 42,38 36,33 C 29,26 25,16 24,0 Z",

	destructive: {
		fractureMargin: "M 25,18 C 30,26 40,33 50,34 C 60,33 70,26 75,18",
		fractureSteps: [
			"M 30,22 C 36,28 43,32 50,32 C 57,32 64,28 70,22",
			"M 36,28 L 34,32",
			"M 64,28 L 66,32",
		],
	},

	// Class I Organic Dendritic Cavity along Cruciform Fissure
	class1: {
		halo:
			"M 26,19.5 C 34,19.0 42,20.0 46,21.0 C 45,25.0 43,29.5 41,33.5 C 44,34.0 46,31.0 47,26.5 " +
			"C 49,22.0 51,21.5 53,21.0 C 54,17.5 55,14.5 55,12.0 C 52,12.0 51,16.5 50,19.5 " +
			"C 57,19.5 65,20.0 73,20.5 C 75,22.5 72,24.0 66,23.5 C 58,23.5 50,24.0 44,24.5 " +
			"C 36,24.0 28,23.5 25,22.0 C 24,20.5 25,20.0 26,19.5 Z",
		crater:
			"M 28,20.5 C 35,20.0 43,21.2 46,22.0 C 45,25.5 43.5,29.0 42,32.0 C 44,32.0 45.5,29.5 46.5,25.5 " +
			"C 49,22.5 51.5,22.0 53,21.5 C 53.5,18.5 54,16.0 54,13.5 C 52.5,13.8 51.5,17.2 50.5,20.2 " +
			"C 57,20.2 64,20.8 71,21.2 C 70,22.8 65,22.8 61,22.6 C 54,22.8 48,23.2 43,23.5 " +
			"C 36,23.0 30,22.2 28,20.5 Z",
		profunda:
			"M 38,21.5 C 44,21.5 50,21.5 54,21.8 C 52,23.5 48,23.8 44,23.8 C 41,23.8 39,23.0 38,21.5 Z " +
			"M 43,23.0 C 44,26.0 43.5,29.0 42.5,30.5 C 41.5,28.5 42,25.5 43,23.0 Z",
	},

	// Class V Cervical Buccal Margin aligned to parabolic CEJ (22..78, Y=63 -> 72)
	class5: {
		halo: "M 28.0,64.8 C 36.0,70.8 44.0,71.8 50.0,71.8 C 58.0,71.8 66.0,70.2 72.0,64.8 C 64.0,60.8 36.0,60.8 28.0,64.8 Z",
		crater: "M 32.0,65.2 C 38.5,69.8 45.0,70.6 50.0,70.6 C 57.0,70.6 64.0,69.2 68.5,65.2 C 62.0,62.0 38.5,62.0 32.0,65.2 Z",
		profunda: "M 36.5,65.5 C 42.0,68.8 46.5,69.4 50.0,69.4 C 55.5,69.4 61.0,68.4 64.5,65.5 C 59.0,63.2 41.5,63.2 36.5,65.5 Z",
		fractureMargin: "M 24.0,64.5 C 34.0,55.0 66.0,55.0 76.0,64.5",
		fractureSteps: [
			"M 24.0,64.5 C 34.0,55.0 66.0,55.0 76.0,64.5",
			"M 44.0,59.0 L 43.0,63.0",
			"M 56.0,59.0 L 57.0,63.0",
		],
		destructiveCutout: "M 24,64.5 C 34,55 66,55 76,64.5 C 66,73 34,73 24,64.5 Z",
	},

	...TOOTH47_CARIES_CLASS2_GEOMETRY,
} as const;
