/**
 * DENTE Dental CRM — Mandibular Root Resorption Geometries (Wheeler 2.0, Wave W57B)
 * Synchronized with lower deciduous CEJ (Y=67 molars, Y=64 anteriors) & parabolic curve.
 */

import type {
	PhysiologicalResorptionGeometry,
	RootResorptionDetail,
	RootResorptionStage,
} from "../anatomicalGeometriesTypes";

export function getLowerResorptionGeometry(
	isMolar: boolean,
	stage: RootResorptionStage,
	stageInfo: RootResorptionDetail,
): PhysiologicalResorptionGeometry {
	if (isMolar) {
		if (stage === 25) {
			return {
				stage: 25, isResorbed: true,
				rootPath: "M 22,67 C 15,88 14,110 19,128 Q 27,128 32,116 C 38,104 44,98 50,94 C 56,98 62,104 68,116 Q 73,128 81,128 C 86,110 85,88 78,67 C 68.5,73.2 59.5,76 50,76 C 40.5,76 31.5,73.2 22,67 Z",
				resorptionLinePath: "M 19,128 Q 50,136 81,128",
				resorptionHatchAreaPath: "M 22,67 C 14,88 13,110 19,128 Q 50,136 81,128 C 87,110 86,88 78,67 C 68.5,73.2 59.5,76 50,76 C 40.5,76 31.5,73.2 22,67 Z",
				opacity: 0.9, showCanals: true,
				canals: [
					{ id: "M", nameRu: "M (25% резорбция)", path: "M 34,69 C 26,88 22,108 20,126", apex: { x: 20, y: 126 }, defaultLengthMm: 12.0 },
					{ id: "D", nameRu: "D (25% резорбция)", path: "M 66,69 C 74,88 78,108 80,126", apex: { x: 80, y: 126 }, defaultLengthMm: 12.0 },
				],
				stageInfo,
			};
		}
		if (stage === 50) {
			return {
				stage: 50, isResorbed: true,
				rootPath: "M 22,67 C 18,82 19,96 25,110 Q 36,110 42,98 C 45,102 47,106 50,112 C 53,106 55,102 58,98 Q 64,110 75,110 C 81,96 82,82 78,67 C 68.5,73.2 59.5,76 50,76 C 40.5,76 31.5,73.2 22,67 Z",
				resorptionLinePath: "M 25,110 Q 50,118 75,110",
				resorptionHatchAreaPath: "M 22,67 C 18,82 19,96 25,110 Q 50,118 75,110 C 81,96 82,82 78,67 C 68.5,73.2 59.5,76 50,76 C 40.5,76 31.5,73.2 22,67 Z",
				opacity: 0.65, showCanals: true,
				canals: [
					{ id: "M", nameRu: "M (50% резорбция)", path: "M 34,69 C 30,82 27,96 26,108", apex: { x: 26, y: 108 }, defaultLengthMm: 8.0 },
					{ id: "D", nameRu: "D (50% резорбция)", path: "M 66,69 C 70,82 73,96 74,108", apex: { x: 74, y: 108 }, defaultLengthMm: 8.0 },
				],
				stageInfo,
			};
		}
		return {
			stage: 75, isResorbed: true,
			rootPath: "M 22,67 C 22,76 26,88 32,88 Q 50,94 68,88 C 74,88 78,76 78,67 C 68.5,73.2 59.5,76 50,76 C 40.5,76 31.5,73.2 22,67 Z",
			resorptionLinePath: "M 32,88 Q 50,94 68,88",
			resorptionHatchAreaPath: "M 22,67 C 22,76 26,88 32,88 Q 50,94 68,88 C 74,88 78,76 78,67 C 68.5,73.2 59.5,76 50,76 C 40.5,76 31.5,73.2 22,67 Z",
			opacity: 0.35, showCanals: false, canals: [], stageInfo,
		};
	}
	if (stage === 25) {
		return {
			stage: 25, isResorbed: true,
			rootPath: "M 30,64 C 31,86 36,110 44,130 Q 50,134 56,130 C 64,110 69,86 70,64 C 63.5,70.8 56.8,74 50,74 C 43.2,74 36.5,70.8 30,64 Z",
			resorptionLinePath: "M 44,130 Q 50,134 56,130",
			resorptionHatchAreaPath: "M 30,64 C 31,86 36,110 44,130 Q 50,134 56,130 C 64,110 69,86 70,64 C 63.5,70.8 56.8,74 50,74 C 43.2,74 36.5,70.8 30,64 Z",
			opacity: 0.9, showCanals: true,
			canals: [{ id: "Main", nameRu: "Канал (25% резорбция)", path: "M 50,68 C 50,88 50,108 50,128", apex: { x: 50, y: 128 }, defaultLengthMm: 12.0 }],
			stageInfo,
		};
	}
	if (stage === 50) {
		return {
			stage: 50, isResorbed: true,
			rootPath: "M 30,64 C 31,80 36,96 42,108 Q 50,112 58,108 C 64,96 69,80 70,64 C 63.5,70.8 56.8,74 50,74 C 43.2,74 36.5,70.8 30,64 Z",
			resorptionLinePath: "M 42,108 Q 50,112 58,108",
			resorptionHatchAreaPath: "M 30,64 C 31,80 36,96 42,108 Q 50,112 58,108 C 64,96 69,80 70,64 C 63.5,70.8 56.8,74 50,74 C 43.2,74 36.5,70.8 30,64 Z",
			opacity: 0.65, showCanals: true,
			canals: [{ id: "Main", nameRu: "Канал (50% резорбция)", path: "M 50,68 C 50,82 50,96 50,106", apex: { x: 50, y: 106 }, defaultLengthMm: 8.0 }],
			stageInfo,
		};
	}
	return {
		stage: 75, isResorbed: true,
		rootPath: "M 30,64 C 32,74 36,82 42,86 Q 50,90 58,86 C 64,82 68,74 70,64 C 63.5,70.8 56.8,74 50,74 C 43.2,74 36.5,70.8 30,64 Z",
		resorptionLinePath: "M 42,86 Q 50,90 58,86",
		resorptionHatchAreaPath: "M 30,64 C 32,74 36,82 42,86 Q 50,90 58,86 C 64,82 68,74 70,64 C 63.5,70.8 56.8,74 50,74 C 43.2,74 36.5,70.8 30,64 Z",
		opacity: 0.35, showCanals: false, canals: [], stageInfo,
	};
}
