/**
 * apps/web/src/components/odontogram/anatomicalPediatric/resorptionFallbackGeometries.ts
 *
 * DENTE Dental CRM — Pediatric Anterior Geometries (Wheeler 2.0, Wave W57B).
 * Bulbous deciduous crowns, parabolic CEJ (sag 10px), slender roots (ratio 1.59x-1.66x).
 */

import type { AnatomicalTemplateData } from "../anatomicalGeometriesTypes";

export const UPPER_CANINE_GEOMETRY: AnatomicalTemplateData = {
	crown:
		"M 27.0,108.0 " +
		"C 19.0,119.0 18.0,139.0 50.0,156.0 " +
		"C 82.0,139.0 81.0,119.0 73.0,108.0 " +
		"C 65.0,101.2 57.5,98.0 50.0,98.0 " +
		"C 42.5,98.0 35.0,101.2 27.0,108.0 Z",
	root:
		"M 27.0,108.0 " +
		"C 26.5,82.0 34.5,42.0 47.5,14.5 " +
		"C 48.8,12.0 51.2,12.0 52.5,14.5 " +
		"C 65.5,42.0 73.5,82.0 73.0,108.0 " +
		"C 65.0,101.2 57.5,98.0 50.0,98.0 " +
		"C 42.5,98.0 35.0,101.2 27.0,108.0 Z",
	cej: "M 27.0,108.0 C 35.0,101.2 42.5,98.0 50.0,98.0 C 57.5,98.0 65.0,101.2 73.0,108.0",
	fissures: "M 50,124 L 50,152",
	pulpChamber:
		"M 42,130 C 40,120 42,106 46,78 C 48,48 49,24 50,13 C 51,24 52,48 54,78 C 58,106 60,120 58,130 C 54,137 46,137 42,130 Z",
	canals: [
		{ id: "Main", nameRu: "Основной корневой канал", path: "M 50.0,124.0 C 50.0,92.0 50.0,52.0 50.0,13.0", apex: { x: 50.0, y: 13.0 }, defaultLengthMm: 19.0 },
	],
	apexHalos: [{ x: 50.0, y: 12.0 }],
	periodontal: {
		boneCrestNormal: "M 22,96 Q 50,90 78,96",
		boneResorptionMild: "M 22,82 Q 50,76 78,82",
		boneResorptionModerate: "M 22,64 Q 50,58 78,64",
		boneResorptionSevere: "M 22,40 Q 50,34 78,40",
		furcationSites: [],
	},
	surfaces: {
		O: "M 38,130 Q 50,134 62,130 L 50,156 Z",
		V: "M 27,108 C 38,102 62,102 73,108 L 62,130 Q 50,134 38,130 Z",
		L: "M 38,130 L 50,156 L 62,130 Q 50,140 38,130 Z",
		M: "M 27,108 L 38,130 L 50,156 C 28,142 20,122 27,108 Z",
		D: "M 73,108 C 80,122 72,142 50,156 L 62,130 Z",
		C: "M 27,108 C 35,101 42.5,98 50,98 C 57.5,98 65,101 73,108 L 68,118 Q 50,112 32,118 Z",
	},
	viewBox: { x: 0, y: 0, width: 100, height: 218 },
	standardWidthPx: 68,
	standardHeightPx: 150,
};

export const UPPER_INCISOR_GEOMETRY: AnatomicalTemplateData = {
	crown:
		"M 28.0,108.0 " +
		"C 20.0,120.0 18.0,142.0 24.5,152.0 " +
		"C 36.5,154.5 63.5,154.5 75.5,152.0 " +
		"C 82.0,142.0 80.0,120.0 72.0,108.0 " +
		"C 64.5,101.2 57.2,98.0 50.0,98.0 " +
		"C 42.8,98.0 35.5,101.2 28.0,108.0 Z",
	root:
		"M 28.0,108.0 " +
		"C 28.0,82.0 36.5,46.0 47.8,20.5 " +
		"C 49.0,18.0 51.0,18.0 52.2,20.5 " +
		"C 63.5,46.0 72.0,82.0 72.0,108.0 " +
		"C 64.5,101.2 57.2,98.0 50.0,98.0 " +
		"C 42.8,98.0 35.5,101.2 28.0,108.0 Z",
	cej: "M 28.0,108.0 C 35.5,101.2 42.8,98.0 50.0,98.0 C 57.2,98.0 64.5,101.2 72.0,108.0",
	fissures: "M 34,148 L 66,148",
	pulpChamber:
		"M 40,128 C 38,120 40,106 46,80 C 48,52 49,30 50,19 C 51,30 52,52 54,80 C 60,106 62,120 60,128 C 56,132 44,132 40,128 Z",
	canals: [
		{ id: "Main", nameRu: "Центральный канал", path: "M 50.0,124.0 C 50.0,92.0 50.0,54.0 50.0,19.0", apex: { x: 50.0, y: 19.0 }, defaultLengthMm: 16.0 },
	],
	apexHalos: [{ x: 50.0, y: 18.0 }],
	periodontal: {
		boneCrestNormal: "M 22,96 Q 50,90 78,96",
		boneResorptionMild: "M 22,82 Q 50,76 78,82",
		boneResorptionModerate: "M 22,66 Q 50,60 78,66",
		boneResorptionSevere: "M 22,44 Q 50,38 78,44",
		furcationSites: [],
	},
	surfaces: {
		O: "M 32,140 L 68,140 L 75,152 L 25,152 Z",
		V: "M 28,108 C 38,102 62,102 72,108 L 68,140 L 32,140 Z",
		L: "M 32,140 L 68,140 L 60,150 L 40,150 Z",
		M: "M 28,108 L 32,140 L 25,152 C 19,140 21,118 28,108 Z",
		D: "M 72,108 C 79,118 81,140 75,152 L 68,140 Z",
		C: "M 28,108 C 35.5,101 42.8,98 50,98 C 57.2,98 64.5,101 72,108 L 68,118 Q 50,112 32,118 Z",
	},
	viewBox: { x: 0, y: 0, width: 100, height: 218 },
	standardWidthPx: 64,
	standardHeightPx: 150,
};

export const LOWER_CANINE_GEOMETRY: AnatomicalTemplateData = {
	crown:
		"M 28.0,64.0 " +
		"C 20.0,52.0 19.0,32.0 50.0,18.0 " +
		"C 81.0,32.0 80.0,52.0 72.0,64.0 " +
		"C 64.5,70.8 57.2,74.0 50.0,74.0 " +
		"C 42.8,74.0 35.5,70.8 28.0,64.0 Z",
	root:
		"M 28.0,64.0 " +
		"C 27.5,90.0 35.0,126.0 47.5,153.5 " +
		"C 48.8,156.0 51.2,156.0 52.5,153.5 " +
		"C 65.0,126.0 72.5,90.0 72.0,64.0 " +
		"C 64.5,70.8 57.2,74.0 50.0,74.0 " +
		"C 42.8,74.0 35.5,70.8 28.0,64.0 Z",
	cej: "M 28.0,64.0 C 35.5,70.8 42.8,74.0 50.0,74.0 C 57.2,74.0 64.5,70.8 72.0,64.0",
	fissures: "M 50,48 L 50,22",
	pulpChamber:
		"M 42,44 C 40,54 42,68 46,94 C 48,122 49,144 50,155 C 51,144 52,122 54,94 C 58,68 60,54 58,44 C 54,37 46,37 42,44 Z",
	canals: [
		{ id: "Main", nameRu: "Основной канал клыка", path: "M 50.0,48.0 C 50.0,80.0 50.0,120.0 50.0,155.0", apex: { x: 50.0, y: 155.0 }, defaultLengthMm: 18.0 },
	],
	apexHalos: [{ x: 50.0, y: 156.0 }],
	periodontal: {
		boneCrestNormal: "M 22,76 Q 50,82 78,76",
		boneResorptionMild: "M 22,90 Q 50,96 78,90",
		boneResorptionModerate: "M 22,108 Q 50,114 78,108",
		boneResorptionSevere: "M 22,130 Q 50,136 78,130",
		furcationSites: [],
	},
	surfaces: {
		O: "M 38,44 Q 50,40 62,44 L 50,18 Z",
		V: "M 28,64 C 38,70 62,70 72,64 L 62,44 Q 50,40 38,44 Z",
		L: "M 38,44 L 50,18 L 62,44 Q 50,32 38,44 Z",
		M: "M 28,64 L 38,44 L 50,18 C 28,30 22,50 28,64 Z",
		D: "M 72,64 C 78,50 72,30 50,18 L 62,44 Z",
		C: "M 28,64 C 35.5,71 42.8,74 50,74 C 57.2,74 64.5,71 72,64 L 68,54 Q 50,60 32,54 Z",
	},
	viewBox: { x: 0, y: 0, width: 100, height: 218 },
	standardWidthPx: 68,
	standardHeightPx: 150,
};

export const LOWER_INCISOR_GEOMETRY: AnatomicalTemplateData = {
	crown:
		"M 30.0,64.0 " +
		"C 23.0,52.0 21.0,30.0 26.5,21.0 " +
		"C 38.0,19.5 62.0,19.5 73.5,21.0 " +
		"C 79.0,30.0 77.0,52.0 70.0,64.0 " +
		"C 63.5,70.8 56.8,74.0 50.0,74.0 " +
		"C 43.2,74.0 36.5,70.8 30.0,64.0 Z",
	root:
		"M 30.0,64.0 " +
		"C 30.0,88.0 37.5,122.0 47.8,147.5 " +
		"C 49.0,150.0 51.0,150.0 52.2,147.5 " +
		"C 62.5,122.0 70.0,88.0 70.0,64.0 " +
		"C 63.5,70.8 56.8,74.0 50.0,74.0 " +
		"C 43.2,74.0 36.5,70.8 30.0,64.0 Z",
	cej: "M 30.0,64.0 C 36.5,70.8 43.2,74.0 50.0,74.0 C 56.8,74.0 63.5,70.8 70.0,64.0",
	fissures: "M 34,24 L 66,24",
	pulpChamber:
		"M 42,46 C 40,54 42,68 46,94 C 48,120 49,140 50,149 C 51,140 52,120 54,94 C 58,68 60,54 58,46 C 54,40 46,40 42,46 Z",
	canals: [
		{ id: "Main", nameRu: "Центральный канал", path: "M 50.0,48.0 C 50.0,80.0 50.0,116.0 50.0,149.0", apex: { x: 50.0, y: 149.0 }, defaultLengthMm: 15.0 },
	],
	apexHalos: [{ x: 50.0, y: 150.0 }],
	periodontal: {
		boneCrestNormal: "M 24,76 Q 50,82 76,76",
		boneResorptionMild: "M 24,88 Q 50,94 76,88",
		boneResorptionModerate: "M 24,104 Q 50,110 76,104",
		boneResorptionSevere: "M 24,126 Q 50,132 76,126",
		furcationSites: [],
	},
	surfaces: {
		O: "M 32,32 L 68,32 L 73,21 L 27,21 Z",
		V: "M 30,64 C 38,70 62,70 70,64 L 68,32 L 32,32 Z",
		L: "M 32,32 L 68,32 L 60,22 L 40,22 Z",
		M: "M 30,64 L 32,32 L 27,21 C 21,32 23,52 30,64 Z",
		D: "M 70,64 C 77,52 79,32 73,21 L 68,32 Z",
		C: "M 30,64 C 36.5,71 43.2,74 50,74 C 56.8,74 63.5,71 70,64 L 66,54 Q 50,60 34,54 Z",
	},
	viewBox: { x: 0, y: 0, width: 100, height: 218 },
	standardWidthPx: 60,
	standardHeightPx: 150,
};
