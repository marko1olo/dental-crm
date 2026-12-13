/**
 * DENTE Dental CRM — Organic Caries & Cavitation Geometry for Tooth 44
 * Mandibular First Premolar: Class I (Snake-Eyes), Class II (5 localizations x 4 depths), Class V.
 * Mandate 8b: Strictly <= 120 lines. ViewBox: "0 0 100 218".
 */

import { TOOTH44_CARIES_CLASS2_GEOMETRY } from "./tooth44CariesClass2Geometry";

export { TOOTH44_CARIES_CLASS2_GEOMETRY };

export const TOOTH44_CARIES_GEOMETRY = {
	// Class I Destructive: organic central occlusal table collapse
	destructiveCutout:
		"M 32,0 L 68,0 C 68,14 65,22 60,28 C 55,33 45,33 40,28 C 35,22 32,14 32,0 Z",

	destructive: {
		fractureMargin: "M 33,20 C 37,26 43,30 50,30 C 57,30 63,26 67,20",
		fractureSteps: [
			"M 33,20 C 37,26 43,30 50,30 C 57,30 63,26 67,20",
			"M 40,28 L 38,32",
			"M 60,28 L 62,32",
		],
	},

	// Class I Snake-Eyes Occlusal Pits across Crista Transversa
	class1: {
		mesial: {
			halo: "M 35.0,21.5 C 36.0,19.0 41.0,19.0 43.5,20.5 C 45.5,22.5 45.0,26.5 42.5,28.0 C 39.0,28.8 35.5,26.5 35.0,21.5 Z",
			crater: "M 36.5,22.2 C 37.5,20.5 40.5,20.5 42.2,21.5 C 43.8,23.0 43.2,25.8 41.2,26.8 C 38.5,27.2 36.8,25.5 36.5,22.2 Z",
			profunda: "M 38.0,23.0 C 38.8,22.0 40.5,22.0 41.2,22.8 C 42.0,23.8 41.8,25.0 40.5,25.5 C 39.0,25.8 38.2,24.8 38.0,23.0 Z",
		},
		distal: {
			halo: "M 56.5,21.5 C 57.5,19.0 62.5,19.0 64.5,21.0 C 66.0,23.0 65.5,26.8 63.0,28.0 C 59.5,28.8 56.0,26.5 56.5,21.5 Z",
			crater: "M 57.8,22.2 C 58.5,20.5 61.8,20.5 63.2,21.8 C 64.5,23.2 64.0,25.8 62.0,26.8 C 59.5,27.2 58.0,25.5 57.8,22.2 Z",
			profunda: "M 59.0,23.0 C 59.8,22.0 61.5,22.0 62.2,22.8 C 62.8,23.8 62.5,25.0 61.2,25.5 C 60.0,25.8 59.2,24.8 59.0,23.0 Z",
		},
	},

	// Class V Cervical Buccal Margin aligned to parabolic CEJ (29..71, Y=62 -> 71)
	class5: {
		halo: "M 32.5,64.2 C 39.0,70.2 50.0,70.8 56.0,70.2 C 62.0,69.5 67.5,66.5 70.0,63.2 C 62.0,59.8 40.5,59.8 32.5,64.2 Z",
		crater: "M 35.5,64.5 C 41.0,69.0 50.0,69.6 56.0,69.0 C 61.0,68.4 65.0,66.0 67.5,63.8 C 60.5,61.0 42.5,61.0 35.5,64.5 Z",
		profunda: "M 40.0,64.8 C 44.5,68.0 51.0,68.4 56.0,68.0 C 59.5,67.5 62.5,65.8 64.5,64.2 C 59.0,62.2 46.0,62.2 40.0,64.8 Z",
		necrotic: "M 40.0,64.8 C 44.5,68.0 51.0,68.4 56.0,68.0 C 59.5,67.5 62.5,65.8 64.5,64.2 C 59.0,62.2 46.0,62.2 40.0,64.8 Z",
		fractureMargin: "M 29.0,64.0 C 38.0,54.0 62.0,54.0 71.0,64.0",
		fractureSteps: [
			"M 29.0,64.0 C 38.0,54.0 62.0,54.0 71.0,64.0",
			"M 44.0,58.0 L 43.0,62.5",
			"M 56.0,58.0 L 57.0,62.5",
		],
		destructiveCutout: "M 29,64 C 38,54 62,54 71,64 C 63,72 37,72 29,64 Z",
	},

	...TOOTH44_CARIES_CLASS2_GEOMETRY,
} as const;
