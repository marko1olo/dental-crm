/**
 * DENTE Dental CRM — Maxillary Root Resorption Geometries (Wheeler 2.0, Wave W57B)
 * Synchronized with upper deciduous CEJ (Y=105 molars, Y=108 anteriors) & parabolic curve.
 */

import type {
	PhysiologicalResorptionGeometry,
	RootResorptionDetail,
	RootResorptionStage,
} from "../anatomicalGeometriesTypes";

export function getUpperResorptionGeometry(
	isMolar: boolean,
	stage: RootResorptionStage,
	stageInfo: RootResorptionDetail,
): PhysiologicalResorptionGeometry {
	if (isMolar) {
		if (stage === 25) {
			return {
				stage: 25, isResorbed: true,
				rootPath: "M 22,105 C 15,84 14,62 19,42 Q 26,42 31,56 C 35,68 37,74 40,78 C 44,64 47,48 50,36 Q 53,48 56,64 C 60,74 65,68 69,56 Q 74,42 81,42 C 86,62 85,84 78,105 C 68.5,98.8 59.5,96 50,96 C 40.5,96 31.5,98.8 22,105 Z",
				resorptionLinePath: "M 19,42 Q 50,32 81,42",
				resorptionHatchAreaPath: "M 19,42 C 13,62 14,84 22,105 C 31.5,98.8 40.5,96 50,96 C 59.5,96 68.5,98.8 78,105 C 86,84 87,62 81,42 Q 50,32 19,42 Z",
				opacity: 0.9, showCanals: true,
				canals: [
					{ id: "MB", nameRu: "MB (25% резорбция)", path: "M 35,103 C 28,82 23,62 20,44", apex: { x: 20, y: 44 }, defaultLengthMm: 12.0 },
					{ id: "P", nameRu: "P (25% резорбция)", path: "M 50,102 C 50,82 50,60 50,38", apex: { x: 50, y: 38 }, defaultLengthMm: 13.0 },
					{ id: "DB", nameRu: "DB (25% резорбция)", path: "M 65,103 C 72,82 77,62 80,44", apex: { x: 80, y: 44 }, defaultLengthMm: 12.0 },
				],
				stageInfo,
			};
		}
		if (stage === 50) {
			return {
				stage: 50, isResorbed: true,
				rootPath: "M 22,105 C 18,90 19,76 25,62 Q 36,62 42,76 C 45,70 47,64 50,58 Q 53,64 58,76 C 64,62 75,62 75,62 C 81,76 82,90 78,105 C 68.5,98.8 59.5,96 50,96 C 40.5,96 31.5,98.8 22,105 Z",
				resorptionLinePath: "M 25,62 Q 50,54 75,62",
				resorptionHatchAreaPath: "M 25,62 C 19,76 18,90 22,105 C 31.5,98.8 40.5,96 50,96 C 59.5,96 68.5,98.8 78,105 C 82,90 81,76 75,62 Q 50,54 25,62 Z",
				opacity: 0.65, showCanals: true,
				canals: [
					{ id: "MB", nameRu: "MB (50% резорбция)", path: "M 35,103 C 31,90 28,76 26,64", apex: { x: 26, y: 64 }, defaultLengthMm: 8.0 },
					{ id: "P", nameRu: "P (50% резорбция)", path: "M 50,102 C 50,90 50,74 50,60", apex: { x: 50, y: 60 }, defaultLengthMm: 8.5 },
					{ id: "DB", nameRu: "DB (50% резорбция)", path: "M 65,103 C 69,90 72,76 74,64", apex: { x: 74, y: 64 }, defaultLengthMm: 8.0 },
				],
				stageInfo,
			};
		}
		return {
			stage: 75, isResorbed: true,
			rootPath: "M 22,105 C 22,96 26,84 32,84 Q 50,78 68,84 C 74,84 78,96 78,105 C 68.5,98.8 59.5,96 50,96 C 40.5,96 31.5,98.8 22,105 Z",
			resorptionLinePath: "M 32,84 Q 50,78 68,84",
			resorptionHatchAreaPath: "M 32,84 C 26,84 22,96 22,105 C 31.5,98.8 40.5,96 50,96 C 59.5,96 68.5,98.8 78,105 C 78,96 74,84 68,84 Q 50,78 32,84 Z",
			opacity: 0.35, showCanals: false, canals: [], stageInfo,
		};
	}
	if (stage === 25) {
		return {
			stage: 25, isResorbed: true,
			rootPath: "M 28,108 C 29,84 36,58 44,40 Q 50,36 56,40 C 64,58 71,84 72,108 C 64.5,101.2 57.2,98 50,98 C 42.8,98 35.5,101.2 28,108 Z",
			resorptionLinePath: "M 44,40 Q 50,36 56,40",
			resorptionHatchAreaPath: "M 44,40 C 36,58 29,84 28,108 C 35.5,101.2 42.8,98 50,98 C 57.2,98 64.5,101.2 72,108 C 71,84 64,58 56,40 Q 50,36 44,40 Z",
			opacity: 0.9, showCanals: true,
			canals: [{ id: "Main", nameRu: "Канал (25% резорбция)", path: "M 50,104 C 50,84 50,62 50,40", apex: { x: 50, y: 40 }, defaultLengthMm: 12.0 }],
			stageInfo,
		};
	}
	if (stage === 50) {
		return {
			stage: 50, isResorbed: true,
			rootPath: "M 28,108 C 30,90 36,74 42,62 Q 50,58 58,62 C 64,74 70,90 72,108 C 64.5,101.2 57.2,98 50,98 C 42.8,98 35.5,101.2 28,108 Z",
			resorptionLinePath: "M 42,62 Q 50,58 58,62",
			resorptionHatchAreaPath: "M 42,62 C 36,74 30,90 28,108 C 35.5,101.2 42.8,98 50,98 C 57.2,98 64.5,101.2 72,108 C 70,90 64,74 58,62 Q 50,58 42,62 Z",
			opacity: 0.65, showCanals: true,
			canals: [{ id: "Main", nameRu: "Канал (50% резорбция)", path: "M 50,104 C 50,90 50,76 50,62", apex: { x: 50, y: 62 }, defaultLengthMm: 8.0 }],
			stageInfo,
		};
	}
	return {
		stage: 75, isResorbed: true,
		rootPath: "M 28,108 C 30,96 36,86 42,84 Q 50,80 58,84 C 64,86 70,96 72,108 C 64.5,101.2 57.2,98 50,98 C 42.8,98 35.5,101.2 28,108 Z",
		resorptionLinePath: "M 42,84 Q 50,80 58,84",
		resorptionHatchAreaPath: "M 42,84 C 36,86 30,96 28,108 C 35.5,101.2 42.8,98 50,98 C 57.2,98 64.5,101.2 72,108 C 70,96 64,86 58,84 Q 50,80 42,84 Z",
		opacity: 0.35, showCanals: false, canals: [], stageInfo,
	};
}
