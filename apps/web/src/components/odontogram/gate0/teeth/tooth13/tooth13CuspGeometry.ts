/**
 * Anatomical Cusp & Labial Ridge Geometry for Upper Canine 13 (Wheeler 2.0)
 * Canine Law: Mesial slope shorter than distal slope; cusp tip at (51.5, 167.0).
 */

export interface Tooth13CuspDef {
	id: "C" | "L";
	nameRu: string;
	apex: { x: number; y: number };
	ridgePath: string;
	mesialSlope: string;
	distalSlope: string;
	labialRidgePath?: string;
	labialMesialSlope?: string;
	labialDistalSlope?: string;
}

export const TOOTH13_CUSPS: readonly Tooth13CuspDef[] = [
	{
		id: "C",
		nameRu: "Рвущий бугор клыка (мезиальный скат короче дистального)",
		apex: { x: 51.5, y: 167.0 },
		ridgePath: "M 25.0,144.5 C 32.5,154.0 41.5,161.5 51.5,167.0 C 60.5,161.5 68.5,154.0 75.0,143.5",
		mesialSlope:
			"M 51.5,167.0 C 60.5,161.5 68.5,154.0 75.0,143.5 C 75.5,134.0 72.5,124.0 66.0,122.0 C 61.5,134.0 56.5,151.0 51.5,167.0 Z",
		distalSlope:
			"M 51.5,167.0 C 41.5,161.5 32.5,154.0 25.0,144.5 C 24.5,134.0 27.5,124.0 34.0,122.0 C 39.5,134.0 45.5,151.0 51.5,167.0 Z",
		labialRidgePath: "M 51.5,167.0 C 51.2,152.0 50.8,136.0 50.2,120.0",
		labialMesialSlope:
			"M 51.5,167.0 C 60.5,161.5 68.5,154.0 75.0,143.5 C 73.5,133.0 67.5,125.0 58.0,120.0 C 55.5,135.0 53.5,151.0 51.5,167.0 Z",
		labialDistalSlope:
			"M 51.5,167.0 C 41.5,161.5 32.5,154.0 25.0,144.5 C 26.5,133.0 33.0,125.0 42.5,120.0 C 45.5,135.0 48.5,151.0 51.5,167.0 Z",
	},
	{
		id: "L",
		nameRu: "Бугорок пояска (cingulum 2.5D глубина)",
		apex: { x: 50.5, y: 123.0 },
		ridgePath: "M 41.0,121.0 C 45.5,123.5 50.5,123.5 55.5,123.5 C 59.5,121.0 59.5,121.0 59.5,121.0",
		mesialSlope: "M 50.5,123.5 C 55.5,123.5 59.0,122.0 59.5,120.0 C 56.0,121.0 53.0,122.0 50.5,123.5 Z",
		distalSlope: "M 50.5,123.5 C 45.5,123.5 41.5,122.0 41.0,120.0 C 44.5,121.0 47.5,122.0 50.5,123.5 Z",
	},
];
