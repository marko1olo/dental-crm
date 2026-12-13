/**
 * Anatomical Incisal Edge & Angle Geometry for Upper Central Incisor 11 (Wheeler 2.0)
 * Mesio-incisal angle (right, facial midline): sharp ~88 deg corner at (77.0, 164.0).
 * Disto-incisal angle (left, towards 1.2): softly rounded corner at (25.0, 161.5).
 */

export interface Tooth11CuspDef {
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

export const TOOTH11_CUSPS: readonly Tooth11CuspDef[] = [
	{
		id: "I",
		nameRu: "Режущий край (строгий мезиальный угол, мягко скруглённый дистальный)",
		apex: { x: 77.0, y: 164.0 },
		ridgePath: "M 25.0,161.5 C 33.5,163.2 42.5,163.8 50.5,163.8 C 60.5,163.8 69.5,164.0 77.0,164.0",
		mesialSlope:
			"M 77.0,164.0 C 78.0,152.0 78.0,138.0 75.0,126.0 C 68.0,122.0 61.0,124.0 58.0,132.0 C 61.0,144.0 69.0,155.0 77.0,164.0 Z",
		distalSlope:
			"M 77.0,164.0 C 60.5,163.8 42.5,163.5 25.0,161.5 C 22.0,149.0 24.5,134.0 35.0,123.0 C 42.0,133.0 59.0,151.0 77.0,164.0 Z",
		labialRidgePath: "M 50.5,163.8 C 50.5,149.0 50.2,134.0 50.0,120.0",
		labialMesialSlope:
			"M 77.0,164.0 C 78.0,152.0 77.0,137.0 72.0,125.0 C 66.0,120.0 59.0,120.0 55.0,124.0 C 54.0,138.0 52.0,151.0 50.5,163.8 Z",
		labialDistalSlope:
			"M 50.5,163.8 C 42.5,163.5 32.0,162.8 25.0,161.5 C 23.0,148.0 27.0,132.0 37.0,122.0 C 43.0,134.0 47.0,149.0 50.5,163.8 Z",
	},
	{
		id: "L",
		nameRu: "Бугорок пояска (cingulum 2.5D глубина)",
		apex: { x: 50.0, y: 122.0 },
		ridgePath: "M 38.0,120.0 C 44.0,122.5 50.0,122.5 56.0,122.5 C 62.0,120.0 62.0,120.0 62.0,120.0",
		mesialSlope: "M 50.0,122.5 C 55.0,122.5 61.0,120.5 62.0,118.0 C 57.0,119.5 53.0,120.5 50.0,122.5 Z",
		distalSlope: "M 50.0,122.5 C 45.0,122.5 39.0,120.5 38.0,118.0 C 43.0,119.5 47.0,120.5 50.0,122.5 Z",
	},
];
