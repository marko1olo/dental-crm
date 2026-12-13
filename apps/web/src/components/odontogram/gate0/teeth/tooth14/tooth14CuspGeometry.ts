/**
 * Anatomical Cusp & Ridge Geometry for Upper First Premolar 14 (Wheeler 2.0)
 */

export interface Tooth14CuspDef {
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

export const TOOTH14_CUSPS: readonly Tooth14CuspDef[] = [
	{
		id: "B",
		nameRu: "Щечный бугор (мезиальный скат длиннее дистального)",
		apex: { x: 51.5, y: 163.0 },
		ridgePath: "M 22.5,143.5 C 31.0,151.5 41.0,158.5 51.5,163.0 C 61.5,158.5 70.5,151.5 77.5,142.5",
		mesialSlope:
			"M 51.5,163.0 C 41.0,158.5 31.0,151.5 22.5,143.5 C 21.5,134.0 24.5,124.0 32.0,122.0 C 37.5,134.0 44.5,148.0 51.5,163.0 Z",
		distalSlope:
			"M 51.5,163.0 C 61.5,158.5 70.5,151.5 77.5,142.5 C 78.5,133.0 75.5,124.0 68.0,122.0 C 63.0,134.0 57.0,148.0 51.5,163.0 Z",
		buccalRidgePath: "M 51.5,163.0 C 51.2,149.0 51.0,136.0 50.5,122.0",
		buccalMesialSlope:
			"M 51.5,163.0 C 41.0,158.5 31.0,151.5 22.5,143.5 C 25.0,133.0 32.0,125.0 42.0,120.5 C 45.5,134.0 49.0,148.0 51.5,163.0 Z",
		buccalDistalSlope:
			"M 51.5,163.0 C 61.5,158.5 70.5,151.5 77.5,142.5 C 74.5,133.0 67.5,125.0 58.0,121.0 C 55.5,134.0 53.0,148.0 51.5,163.0 Z",
	},
	{
		id: "L",
		nameRu: "Нёбный бугор (глубина 2.5D)",
		apex: { x: 52.0, y: 158.0 },
		ridgePath: "M 41.0,155.5 C 46.0,157.5 52.0,158.0 57.0,157.5 C 61.5,155.5 61.5,155.5 61.5,155.5",
		mesialSlope: "M 52.0,158.0 C 46.0,157.5 41.0,155.5 41.0,153.5 C 45.0,154.5 49.0,155.5 52.0,158.0 Z",
		distalSlope: "M 52.0,158.0 C 57.0,157.5 61.5,155.5 61.5,153.5 C 58.0,154.5 54.5,155.5 52.0,158.0 Z",
	},
];
