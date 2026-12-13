/**
 * DENTE Dental CRM — Organic Caries & Cavitation Geometry for Tooth 48
 * Mandibular Third Molar: Class I (Crenulated Fissure), Class II (5 localizations x 4 depths), Class V.
 * Mandate 8b: Strictly <= 120 lines. ViewBox: "0 0 100 218".
 */

import { TOOTH48_CARIES_CLASS2_GEOMETRY } from "./tooth48CariesClass2Geometry";

export { TOOTH48_CARIES_CLASS2_GEOMETRY };

export const TOOTH48_CARIES_GEOMETRY = {
	// Class I Destructive: organic central occlusal table collapse
	destructiveCutout:
		"M 26,0 L 74,0 C 73,16 69,26 63,33 C 57,38 43,38 37,33 C 31,26 27,16 26,0 Z",

	destructive: {
		fractureMargin: "M 26,18 C 31,26 40,33 50,34 C 60,33 69,26 74,18",
		fractureSteps: [
			"M 31,22 C 37,28 43,32 50,32 C 57,32 63,28 69,22",
			"M 37,28 L 35,32",
			"M 63,28 L 65,32",
		],
	},

	// Class I Crenulated Fissure Pit Cavitation
	class1: {
		halo:
			"M 28,21.0 C 35,20.0 43,21.0 47,22.0 C 46,26.0 44,30.0 42,34.0 C 45,34.5 47,31.5 48,27.0 " +
			"C 50,23.0 52,22.5 54,22.0 C 55,18.5 56,15.5 56,13.0 C 53,13.0 52,17.5 51,20.5 " +
			"C 58,20.5 66,21.0 72,21.5 C 74,23.5 71,25.0 65,24.5 C 57,24.5 49,25.0 43,25.5 " +
			"C 37,25.0 29,24.5 27,23.0 C 26,21.5 27,21.2 28,21.0 Z",
		crater:
			"M 30,22.0 C 36,21.0 44,22.0 47,23.0 C 46,26.5 44.5,30.0 43,33.0 C 45,33.0 46.5,30.5 47.5,26.5 " +
			"C 50,23.5 52.5,23.0 54,22.5 C 54.5,19.5 55,17.0 55,14.5 C 53.5,14.8 52.5,18.2 51.5,21.2 " +
			"C 58,21.2 65,21.8 70,22.2 C 69,23.8 64,23.8 60,23.6 C 53,23.8 47,24.2 42,24.5 " +
			"C 37,24.0 31,23.2 30,22.0 Z",
		profunda:
			"M 39,22.5 C 45,22.5 51,22.5 55,22.8 C 53,24.5 49,24.8 45,24.8 C 42,24.8 40,24.0 39,22.5 Z " +
			"M 44,24.0 C 45,27.0 44.5,30.0 43.5,31.5 C 42.5,29.5 43,26.5 44,24.0 Z",
	},

	// Class V Cervical Buccal Margin aligned to parabolic CEJ (24..76, Y=64 -> 72)
	class5: {
		halo: "M 29.0,65.2 C 36.5,70.8 44.0,71.8 50.0,71.8 C 57.5,71.8 65.5,70.2 71.0,65.2 C 63.5,61.5 36.5,61.5 29.0,65.2 Z",
		crater: "M 33.0,65.6 C 39.0,69.8 45.0,70.6 50.0,70.6 C 56.5,70.6 63.5,69.2 67.5,65.6 C 61.5,62.6 39.0,62.6 33.0,65.6 Z",
		profunda: "M 37.5,66.0 C 42.5,68.8 46.5,69.4 50.0,69.4 C 55.0,69.4 60.5,68.4 63.5,66.0 C 58.5,63.8 42.0,63.8 37.5,66.0 Z",
		fractureMargin: "M 25.0,65.0 C 35.0,56.0 65.0,56.0 75.0,65.0",
		fractureSteps: [
			"M 25.0,65.0 C 35.0,56.0 65.0,56.0 75.0,65.0",
			"M 44.0,60.0 L 43.0,64.0",
			"M 56.0,60.0 L 57.0,64.0",
		],
		destructiveCutout: "M 25,65 C 35,56 65,56 75,65 C 65,73 35,73 25,65 Z",
	},

	...TOOTH48_CARIES_CLASS2_GEOMETRY,
} as const;
