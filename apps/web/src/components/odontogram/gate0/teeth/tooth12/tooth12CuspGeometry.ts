/**
 * Anatomical Incisal Edge & Angle Geometry for Upper Lateral Incisor 12 (Wheeler 2.0)
 */

export interface Tooth12CuspDef {
	id: "I" | "L";
	nameRu: string;
	apex: { x: number; y: number };
	ridgePath: string;
	mesialSlope: string;
	distalSlope: string;
	labialRidgePath?: string;
	labialMesialSlope?: string;
	labialDistalSlope?: string;
}

export const TOOTH12_CUSPS: readonly Tooth12CuspDef[] = [
	{
		id: "I",
		nameRu: "Режущий край (острый мезиальный угол, скруглённый дистальный)",
		apex: { x: 72.0, y: 160.0 },
		ridgePath: "M 29.5,155.8 C 36.0,158.5 44.0,159.6 51.0,159.8 C 60.0,160.0 66.5,160.0 72.0,160.0",
		mesialSlope:
			"M 72.0,160.0 C 73.0,149.0 73.0,136.0 70.0,125.0 C 64.5,121.5 59.5,123.5 57.5,131.0 C 60.0,142.0 66.0,152.0 72.0,160.0 Z",
		distalSlope:
			"M 72.0,160.0 C 60.0,160.0 44.0,159.5 29.5,155.8 C 27.5,145.0 29.5,131.0 37.5,122.0 C 43.0,132.0 57.0,149.0 72.0,160.0 Z",
		labialRidgePath: "M 51.0,159.8 C 50.8,146.0 50.4,134.0 50.0,121.0",
		labialMesialSlope:
			"M 72.0,160.0 C 73.0,149.0 72.0,136.0 68.0,125.0 C 63.0,120.5 57.0,120.0 54.0,124.0 C 53.2,136.0 52.0,148.0 51.0,159.8 Z",
		labialDistalSlope:
			"M 51.0,159.8 C 44.0,159.5 35.0,158.0 29.5,155.8 C 28.5,144.0 32.0,130.0 40.5,122.0 C 45.0,133.0 48.0,147.0 51.0,159.8 Z",
	},
	{
		id: "L",
		nameRu: "Бугорок пояска (cingulum 2.5D глубина)",
		apex: { x: 50.0, y: 121.0 },
		ridgePath: "M 41.0,119.5 C 45.5,121.5 50.0,121.5 54.5,121.5 C 59.0,119.5 59.0,119.5 59.0,119.5",
		mesialSlope: "M 50.0,121.5 C 54.5,121.5 58.5,120.0 59.0,118.0 C 55.5,119.0 52.5,120.0 50.0,121.5 Z",
		distalSlope: "M 50.0,121.5 C 45.5,121.5 41.5,120.0 41.0,118.0 C 44.5,119.0 47.5,120.0 50.0,121.5 Z",
	},
];
