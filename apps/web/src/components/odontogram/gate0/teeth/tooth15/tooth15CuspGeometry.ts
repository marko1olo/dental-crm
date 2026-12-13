/**
 * Anatomical Cusp & Groove Geometry for Upper Right Second Premolar 15 (Wheeler 2.0)
 */

export interface Tooth15CuspDef {
	id: "B" | "L";
	nameRu: string;
	apex: { x: number; y: number };
	ridgePath: string;
	mesialSlope: string;
	distalSlope: string;
	buccalRidgePath?: string;
	buccalMesialSlope?: string;
	buccalDistalSlope?: string;
}

export const TOOTH15_CUSPS: readonly Tooth15CuspDef[] = [
	{
		id: "B",
		nameRu: "Щечный бугор (центральный, доминирующий)",
		apex: { x: 50, y: 162 },
		ridgePath: "M 23.5,143.5 C 31.5,152.0 40.5,158.5 50.0,162.0 C 59.5,158.5 68.5,152.0 76.5,143.5",
		mesialSlope:
			"M 50.0,162.0 C 40.5,158.5 31.5,152.0 23.5,143.5 C 22.5,134.0 25.0,124.5 32.5,122.5 C 37.5,134.5 43.5,148.5 50.0,162.0 Z",
		distalSlope:
			"M 50.0,162.0 C 59.5,158.5 68.5,152.0 76.5,143.5 C 77.5,134.0 75.0,124.5 67.5,122.5 C 62.5,134.5 56.5,148.5 50.0,162.0 Z",
		buccalRidgePath: "M 50.0,162.0 C 50.0,148.0 50.0,135.0 50.0,122.0",
		buccalMesialSlope:
			"M 50.0,162.0 C 40.5,158.5 31.5,152.0 23.5,143.5 C 26.0,133.5 32.5,126.0 42.0,121.0 C 45.0,134.0 48.0,148.0 50.0,162.0 Z",
		buccalDistalSlope:
			"M 50.0,162.0 C 59.5,158.5 68.5,152.0 76.5,143.5 C 74.0,133.5 67.5,126.0 58.0,121.0 C 55.0,134.0 52.0,148.0 50.0,162.0 Z",
	},
	{
		id: "L",
		nameRu: "Нёбный бугор (глубина 2.5D)",
		apex: { x: 50, y: 157.5 },
		ridgePath: "M 40,155 C 45,157 50,157.5 55,157 C 60,155 60,155 60,155",
		mesialSlope: "M 50,157.5 C 45,157 40,155 40,153 C 44,154 48,155 50,157.5 Z",
		distalSlope: "M 50,157.5 C 55,157 60,155 60,153 C 56,154 52,155 50,157.5 Z",
	},
];
