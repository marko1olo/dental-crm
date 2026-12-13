/**
 * DENTE Dental CRM — Advanced Clinical Pathology Geometry for Tooth 46 (Wheeler 2.0, Wave W57B)
 * Synchronized with slender asymmetric roots (26,155 & 74,152) and furcation (50, 91).
 */

export const TOOTH46_ADVANCED_PATHOLOGY_GEOMETRY = {
	resorcinol: {
		mesialCanalTrace: "M 34.5,72.0 C 30.0,92.0 25.0,118.0 25.6,152.0",
		distalCanalTrace: "M 61.0,72.0 C 65.5,92.0 70.5,118.0 74.0,150.0",
	},

	calcium: {
		cavitSeal:
			"M 34,42 C 44,40 56,40 66,42 C 68,52 67,62 64,68 C 54,70 46,70 36,68 C 33,62 32,52 34,42 Z",
		cavitLine: "M 36,55 C 46,54 54,54 64,55",
		mbPaste:
			"M 33.5,70.0 C 29.5,90.0 24.5,116.0 24.8,152.0 L 26.6,152.0 C 26.6,116.0 32.0,90.0 35.8,70.0 Z",
		mlPaste:
			"M 39.5,68.0 C 36.2,86.0 31.5,110.0 26.2,152.0 L 27.6,152.0 C 33.5,110.0 38.5,86.0 41.5,68.0 Z",
		distalPaste:
			"M 59.0,70.0 C 63.0,90.0 68.0,116.0 73.0,149.0 L 75.0,149.0 C 70.5,116.0 65.5,90.0 62.0,70.0 Z",
	},

	attrition: {
		plateauMask:
			"M 13.0,36 C 13.8,29 18.0,26 24,26 L 38,26 L 50,26 L 62,26 L 74,26 C 80.0,26 84.5,29 85.5,36 L 80,63 C 70,69.2 60,72 50,72 C 40,72 30,69.2 20,63 Z",
		facets: [
			{ id: "mb", cx: 25, cy: 26.8, rx: 4.8, ry: 2.2 },
			{ id: "db", cx: 50, cy: 26.8, rx: 5.0, ry: 2.2 },
			{ id: "d", cx: 73, cy: 27.2, rx: 4.2, ry: 2.0 },
			{ id: "ml", cx: 37, cy: 25.2, rx: 4.2, ry: 1.8 },
			{ id: "dl", cx: 63, cy: 25.2, rx: 4.2, ry: 1.8 },
		],
	},

	// Furcation perforation strictly anchored to new bifurcation crotch (50, 91)
	perforation: {
		pulpFloorDefect: "M 47,88 L 53,88 L 52,94 C 50,96 48,95 46,93 Z",
		extrudedSealer:
			"M 47.5,93 C 45.5,97 46.5,101 50,101 C 53.5,101 54.5,97 52.5,93 Z",
		furcationHalo:
			"M 41,99 C 44,92 56,92 59,99 C 61,106 39,106 41,99 Z",
	},

	ledge: {
		canalUpper: "M 34.5,72.0 C 31.5,88.0 27.8,104.0 26.0,114.0 L 21.5,116.0",
		ledgeShelf: "M 21.5,116.0 L 25.2,116.0",
		trueLumenGhost: "M 25.2,116.0 C 24.8,128.0 25.2,140.0 25.6,153.5",
		instrumentStop: "M 21.5,114.5 L 25.2,114.5 L 24.8,116.0 L 21.5,116.0 Z",
	},

	rootFracture: {
		mainCrack:
			"M 24.0,68.0 L 22.8,82.0 L 24.2,96.0 L 22.2,112.0 L 24.0,126.0 L 22.8,140.0 L 26.0,155.0",
		shimmerLine:
			"M 23.4,68.0 L 22.2,82.0 L 23.6,96.0 L 21.6,112.0 L 23.4,126.0 L 22.2,140.0 L 25.4,155.0",
		haloShadow:
			"M 21.0,80.0 C 19.5,102.0 19.5,124.0 22.5,148.0 C 26.5,148.0 28.0,124.0 27.0,102.0 C 26.0,80.0 23.0,80.0 21.0,80.0 Z",
	},
} as const;
