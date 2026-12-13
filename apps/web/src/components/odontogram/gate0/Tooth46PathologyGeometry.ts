/**
 * DENTE Dental CRM — Clinical Pathology Geometry for Tooth 46 (Wheeler 2.0, Wave W57B)
 * Synchronized with parabolic CEJ (20..80, Y=63 -> 72) and slender asymmetric roots (26,155 & 74,152).
 */

import { TOOTH46_IMPLANT_GEOMETRY } from "./Tooth46ImplantGeometry";
import { TOOTH46_GEOMETRY } from "./teeth/tooth46/tooth46GeometryConstants";

export const TOOTH46_PATHOLOGY_GEOMETRY = {
	abfraction: {
		notch:
			"M 17.2,55.5 L 24.8,59.2 L 20.0,62.2 C 18.6,60.2 17.6,57.8 17.2,55.5 Z",
		dentinFloor: "M 18.4,56.5 L 23.8,59.2 L 20.2,61.6 Z",
		stressApexLine: "M 17.2,55.5 L 24.8,59.2 L 20.0,62.2",
		enamelBevelHighlight: "M 17.2,55.5 L 24.8,59.2",
	},

	postAndCore: {
		postShaft:
			"M 59.0,50.0 C 60.0,58.5 60.6,64.5 60.6,68.5 C 65.2,85.0 69.8,106.0 72.0,124.0 L 73.8,124.0 C 71.6,106.0 66.8,85.0 62.2,68.5 C 62.2,64.5 62.0,58.5 61.6,50.0 Z",
		coreStump:
			"M 28,44 C 28,35 33,32.5 38,32.5 C 43,32.5 46,35 50,35 C 54,35 57,32.5 62,32.5 " +
			"C 67,32.5 72,35 72,44 C 70,52 67,56 63,56 C 58,56 54,55 50,55 " +
			"C 46,55 42,56 37,56 C 33,56 30,52 28,44 Z",
	},

	// Dental Calculus tucked cleanly inside cervical profile (22.5..77.5, Y=62 -> 72, zero lateral whiskers)
	calculus: {
		supragingival:
			"M 22.8,63.2 " +
			"C 26.5,61.6 31.0,63.0 35.5,64.8 " +
			"C 40.5,66.6 45.2,67.6 50.0,67.8 " +
			"C 54.8,67.6 59.5,66.6 64.5,64.8 " +
			"C 69.0,63.0 73.5,61.6 77.2,63.2 " +
			"C 71.5,67.0 61.5,71.6 50.0,71.8 " +
			"C 38.5,71.6 28.5,67.0 22.8,63.2 Z",
		subgingival:
			"M 24.5,65.2 C 28.0,67.5 32.5,69.6 37.5,70.5 C 33.5,70.4 28.5,68.8 24.5,65.2 Z " +
			"M 45.0,71.2 C 47.5,72.4 50.0,73.2 50.0,73.2 C 50.0,73.2 52.5,72.4 55.0,71.2 " +
			"C 52.5,71.6 47.5,71.6 45.0,71.2 Z " +
			"M 75.5,65.2 C 72.0,67.5 67.5,69.6 62.5,70.5 C 66.5,70.4 71.5,68.8 75.5,65.2 Z",
		nodularTexture: [
			"M 26.0,64.2 C 29.0,65.8 32.0,66.8 34.5,67.0",
			"M 37.5,67.8 C 40.5,68.8 43.5,69.3 46.0,69.4",
			"M 47.5,69.6 C 49.2,70.1 50.8,70.1 52.5,69.6",
			"M 54.0,69.4 C 56.5,69.3 59.5,68.8 62.5,67.8",
			"M 65.5,67.0 C 68.0,66.8 71.0,65.8 74.0,64.2",
		] as const,
	},

	crack: {
		mainLine:
			"M 52,22 L 57.5,24.2 L 63.8,28.5 L 68.0,36.0 L 71.2,44.5 L 73.0,54.5 L 74.2,63.0",
		branchLine: "M 68.0,36.0 L 65.5,40.2 L 63.8,46.5",
		shimmerLine: "M 52.5,22.2 L 58.0,24.4 L 64.2,28.7 L 68.4,36.2",
	},

	implant: {
		fixtureBody: TOOTH46_IMPLANT_GEOMETRY.fixture.coreBody,
		abutment: TOOTH46_IMPLANT_GEOMETRY.healingAbutment.body,
		collar: TOOTH46_IMPLANT_GEOMETRY.collar.platformSwitch,
		threads: TOOTH46_IMPLANT_GEOMETRY.fixture.macroThreadFlanks,
		microThreads: TOOTH46_IMPLANT_GEOMETRY.collar.microThreads,
		hexSocket: TOOTH46_IMPLANT_GEOMETRY.healingAbutment.hexSocket,
		specular: TOOTH46_IMPLANT_GEOMETRY.healingAbutment.specularHighlight,
		fluteLeft: TOOTH46_IMPLANT_GEOMETRY.fixture.apicalCuttingFluteLeft,
		fluteRight: TOOTH46_IMPLANT_GEOMETRY.fixture.apicalCuttingFluteRight,
		apexDome: TOOTH46_IMPLANT_GEOMETRY.fixture.domeApex,
		coverScrew: TOOTH46_IMPLANT_GEOMETRY.coverScrew,
		healingAbutment: TOOTH46_IMPLANT_GEOMETRY.healingAbutment,
		standardAbutment: TOOTH46_IMPLANT_GEOMETRY.standardAbutment,
		screwAccessHole: TOOTH46_IMPLANT_GEOMETRY.screwAccessHole,
		temporaryAbutment: TOOTH46_IMPLANT_GEOMETRY.temporaryAbutment,
		gingivalCuff: TOOTH46_IMPLANT_GEOMETRY.gingivalCuff,
		implantCrownShell: TOOTH46_IMPLANT_GEOMETRY.implantCrownShell,
	},

	missing: {
		crossLine1: "M 10,12 L 90,156",
		crossLine2: "M 90,12 L 10,156",
		socketGhost: TOOTH46_GEOMETRY.rootMonolithPath,
	},
} as const;
