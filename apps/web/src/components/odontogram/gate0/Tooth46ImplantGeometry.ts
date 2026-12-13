/**
 * DENTE Dental CRM — Authentic Grade-5 Titanium Implant Geometry for Tooth 46
 * Pure implant with cover screw, healing abutment, custom abutment & screw access hole.
 * Mandate 8b <= 120 lines. ViewBox: "0 0 100 170".
 */

export const TOOTH46_IMPLANT_GEOMETRY = {
	// 1. Cover Screw (Submerged 2-stage healing at bone crest Y=68.5..71, aligned to CEJ)
	coverScrew: {
		cap: "M 36,70.0 C 36,68.5 41,67.8 50,67.8 C 59,67.8 64,68.5 64,70.0 L 63.5,71.0 L 36.5,71.0 Z",
		hexSlot:
			"M 47,68.5 L 53,68.5 L 54.5,69.3 L 53,70.1 L 47,70.1 L 45.5,69.3 Z",
		centerSlot: "M 47.5,69.3 L 52.5,69.3",
		chamfer: "M 37,70.3 L 63,70.3",
	},

	// 2. Healing Abutment / Gingival Former (Polished flare from Y=70.0 to Y=55, dome to Y=47)
	healingAbutment: {
		body:
			"M 38,47 L 62,47 C 66,47 68.5,51 68,55 C 67.5,60 66,65 64.5,70.0 " +
			"L 35.5,70.0 C 34,65 32.5,60 32,55 C 31.5,51 34,47 38,47 Z",
		topCap: "M 38,47 L 62,47 L 60.5,49.5 L 39.5,49.5 Z",
		hexSocket:
			"M 46,47.8 L 54,47.8 L 56.5,50.2 L 53,52.6 L 47,52.6 L 43.5,50.2 Z",
		specularHighlight: "M 39,48 C 35,53 36,61 38,69",
		chamferCollar: "M 35.5,68.0 L 64.5,68.0 L 64,70.0 L 36,70.0 Z",
	},

	// 3. Custom Anatomical Abutment for Cemented Crown (Y=37..70.0, chamfer margin Y=60)
	standardAbutment: {
		stump:
			"M 31,60.5 L 38,37 C 38.5,36 40,35.5 42,35.5 L 58,35.5 C 60,35.5 61.5,36 62,37 L 69,60.5 Z",
		shoulder:
			"M 35.5,70.0 C 33,66.5 29.5,63.5 27,60 L 73,60 C 70.5,63.5 67,66.5 64.5,70.0 Z",
		finishLine: "M 27,60 L 73,60",
		screwTunnel: "M 46.5,37 L 53.5,37 L 53.5,70.0 L 46.5,70.0 Z",
		screwHead: "M 47,54 L 53,54 L 53,58 L 47,58 Z",
	},

	// 4. Screw Access Hole on Occlusal Fossa (Screw-retained crown with composite plug)
	screwAccessHole: {
		outerRim:
			"M 44.5,22.5 C 44.5,19.2 47.0,17.0 50,17.0 C 53.0,17.0 55.5,19.2 55.5,22.5 C 55.5,25.8 53.0,28.0 50,28.0 C 47.0,28.0 44.5,25.8 44.5,22.5 Z",
		compositePlug:
			"M 45.5,22.5 C 45.5,19.8 47.5,17.8 50,17.8 C 52.5,17.8 54.5,19.8 54.5,22.5 C 54.5,25.2 52.5,27.2 50,27.2 C 47.5,27.2 45.5,25.2 45.5,22.5 Z",
		plugMargin: "M 46.2,20.0 C 48.0,18.8 52.0,18.8 53.8,20.0",
		hexScrewGhost: "M 48,21 L 52,21 L 53.5,22.5 L 52,24 L 48,24 L 46.5,22.5 Z",
		shaftTunnel: "M 46.5,26 L 46.5,72 M 53.5,26 L 53.5,72",
	},

	// 5. Temporary Titanium Abutment for PMMA Provisional Crown (Retention grooves)
	temporaryAbutment: {
		stump:
			"M 31,60.5 L 38,37 C 38.5,36 40,35.5 42,35.5 L 58,35.5 C 60,35.5 61.5,36 62,37 L 69,60.5 Z",
		shoulder:
			"M 35.5,70.0 C 33,66.5 29.5,63.5 27,60 L 73,60 C 70.5,63.5 67,66.5 64.5,70.0 Z",
		retentionGrooves: [
			"M 34,54 L 66,54",
			"M 36,47 L 64,47",
			"M 37.5,41 L 62.5,41",
		] as const,
	},

	// 6. Peri-implant Gingival Cuff aligned to new parabolic CEJ (Y=60..66)
	gingivalCuff: {
		margin: "M 20,60 C 30,63.5 40,66.5 50,66.5 C 60,66.5 70,63.5 80,60",
		sulcusShadow:
			"M 25,62 C 33,65.0 41,67.5 50,67.5 C 59,67.5 67,65.0 75,62",
		band:
			"M 20,60 C 24,65 30,69 35.5,70.0 L 64.5,70.0 C 70,69 76,65 80,60 " +
			"C 70,63.5 60,66.5 50,66.5 C 40,66.5 30,63.5 20,60 Z",
		suture: "M 44,66.0 L 56,66.0 M 46,64.5 L 48,67.5 M 52,64.5 L 54,67.5",
	},

	// 7. Specialized Crown Shell on Implant (Authentic Tulip Emergence Profile to Y=70.0)
	implantCrownShell:
		"M 35,70.0 C 33.5,69.5 30.5,67.5 26.5,63.5 C 21.5,58.0 17.5,52.0 14.0,44.0 C 13.0,41.0 12.5,38.5 12.5,36.0 " +
		"C 13.5,26.5 17.5,18.5 22.5,15.5 C 25.5,13.5 28.5,10.5 32.0,9.5 C 38.0,10.5 44.0,13.0 47.0,13.0 C 52.0,12.0 57.0,10.5 62.0,10.5 " +
		"C 68.0,11.5 73.0,14.5 76.0,16.5 C 79.0,18.5 82.0,21.0 83.2,23.5 C 85.0,28.0 86.0,32.0 86.0,35.5 C 86.5,38.5 86.5,41.5 86.0,44.0 " +
		"C 82.5,52.0 78.5,58.0 73.5,63.5 C 69.5,67.5 66.5,69.5 65.0,70.0 L 35.0,70.0 Z",

	// Platform Switching & Cervical Micro-Threads (Y=70..82)
	collar: {
		platformSwitch: "M 36,70.0 L 64,70.0 L 65.5,72.5 L 34.5,72.5 Z",
		microThreads: [
			"M 34.2,74.2 L 65.8,74.2",
			"M 34.0,76.2 L 66.0,76.2",
			"M 33.8,78.2 L 66.2,78.2",
			"M 33.5,80.2 L 66.5,80.2",
		] as const,
	},

	// Conical Tapered Fixture Body with Progressive Macro-Threads (Y=81..150)
	fixture: {
		coreBody:
			"M 33.5,81 L 66.5,81 L 64.5,108 C 63.5,124 60.5,138 55.5,147 " +
			"C 54,149 52,150 50,150 C 48,150 46,149 44.5,147 C 39.5,138 36.5,124 35.5,108 L 33.5,81 Z",
		macroThreadFlanks: [
			"M 32.5,84.5 L 67.5,84.5 L 66.2,86.8 L 33.8,86.8 Z",
			"M 32.8,91.5 L 67.2,91.5 L 65.8,94.0 L 34.2,94.0 Z",
			"M 33.2,99.5 L 66.8,99.5 L 65.2,102.5 L 34.8,102.5 Z",
			"M 33.8,108.0 L 66.2,108.0 L 64.5,111.5 L 35.5,111.5 Z",
			"M 34.5,117.0 L 65.5,117.0 L 63.6,121.0 L 36.4,121.0 Z",
			"M 35.4,126.5 L 64.6,126.5 L 62.4,131.0 L 37.6,131.0 Z",
			"M 36.8,136.5 L 63.2,136.5 L 60.8,141.5 L 39.2,141.5 Z",
		] as const,
		apicalCuttingFluteLeft:
			"M 39.5,134 C 41,138 41.5,143.5 42,147.2 L 43.5,146.8 C 43,142.5 42,137.5 40.5,134 Z",
		apicalCuttingFluteRight:
			"M 60.5,134 C 59,138 58.5,143.5 58,147.2 L 56.5,146.8 C 57,142.5 58,137.5 59.5,134 Z",
		domeApex: "M 44.5,147 C 47,150 53,150 55.5,147 Z",
	},

	// Backward-compatible alias for existing callers
	get abutment() {
		return this.healingAbutment;
	},
} as const;
