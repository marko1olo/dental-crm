/**
 * DENTE Dental CRM — Anatomical Restoration Geometry for Tooth 46
 * Light-cured composite filling (Class I) & monolithic multilayer zirconia crown.
 * Wheeler Dental Anatomy clinical morphology (Mandate 8b <= 120 lines).
 */

import { ZIRCONIA_CUSP_SLOPES } from "./Tooth46CrownCuspSlopes";

export const TOOTH46_RESTORATION_GEOMETRY = {
	// Class I Anatomical Composite Filling in occlusal table & triangular fossae
	compositeFilling:
		"M 27,20 C 31,18 36,18.5 41,19.5 C 45,16.5 49,16 53,16.5 C 56,19 60,19.5 64,20 " +
		"C 69,20 74,21 75,22 C 74,24 69,25 64,25 C 60,25.5 62,28.5 62,30 C 59,29 57,26 55,25.5 " +
		"C 50,25.5 45,26 42,26.5 C 40,29 38,32 36,32 C 35,30 35.5,27 37,25 C 33,25 29,23.5 26.5,22 C 26,20.8 26.5,20.2 27,20 Z",

	// Specular glaze reflection on cured composite restoration surface
	compositeGlazeHighlight:
		"M 29,20.5 C 34,19 40,19.2 46,20 C 50,18.5 54,18 58,19 C 63,19.5 68,20.5 73,21.5",

	// Composite restoration fissure anatomy (sculpted secondary anatomy)
	compositeSculptedFissures: [
		{ id: "cnt", d: "M 29,21 C 36,22 44,22.5 52,22 C 60,21.5 68,22 72,22.5" },
		{ id: "mb", d: "M 41,22.5 C 39,26 37.5,29 36.5,31.5" },
		{ id: "db", d: "M 57,22 C 58.5,24.5 59.8,27.5 60.5,29.5" },
		{ id: "lng", d: "M 52,22 C 51,19 49,17.5 48.5,17" },
	] as const,

	// Monolithic Multilayer Zirconia Crown Outer Shell (Parabolic CEJ 20..80, Y=63 -> 72)
	zirconiaCrownShell:
		"M 20.0,63.0 C 14.8,54.0 12.2,44.0 13.0,35.0 C 13.8,26.0 17.5,18.0 22.5,15.5 C 25.5,13.5 28.5,10.5 32.0,9.5 " +
		"C 38.0,10.5 44.0,13.0 47.0,13.0 C 52.0,12.0 57.0,10.5 62.0,10.5 C 68.0,11.5 73.0,14.5 76.0,16.5 C 79.0,18.5 82.0,21.0 83.2,23.5 " +
		"C 85.0,28.0 86.0,32.0 86.0,35.5 C 86.5,44.5 84.8,54.5 80.0,63.0 C 70.0,69.2 60.0,72.0 50.0,72.0 C 40.0,72.0 30.0,69.2 20.0,63.0 Z",

	// Specialized Anatomical Crown Shell on Implant (Authentic Tulip Emergence Profile to Y=70.0)
	implantCrownShell:
		"M 35,70.0 C 33.5,69.5 30.5,67.5 26.5,63.5 C 21.5,58.0 17.5,52.0 14.0,44.0 C 13.0,41.0 12.5,38.5 12.5,36.0 " +
		"C 13.5,26.5 17.5,18.5 22.5,15.5 C 25.5,13.5 28.5,10.5 32.0,9.5 C 38.0,10.5 44.0,13.0 47.0,13.0 C 52.0,12.0 57.0,10.5 62.0,10.5 " +
		"C 68.0,11.5 73.0,14.5 76.0,16.5 C 79.0,18.5 82.0,21.0 83.2,23.5 C 85.0,28.0 86.0,32.0 86.0,35.5 C 86.5,38.5 86.5,41.5 86.0,44.0 " +
		"C 82.5,52.0 78.5,58.0 73.5,63.5 C 69.5,67.5 66.5,69.5 65.0,70.0 L 35.0,70.0 Z",

	// Natural Tooth Cervical Shoulders & Collars hugging parabolic CEJ
	zirconiaCervicalShoulder:
		"M 20.0,63.0 C 30.0,69.2 40.0,72.0 50.0,72.0 C 60.0,72.0 70.0,69.2 80.0,63.0 " +
		"C 70.0,67.0 60.0,69.5 50.0,69.5 C 40.0,69.5 30.0,67.0 20.0,63.0 Z",
	pfmMetalCollar:
		"M 20.0,63.0 C 30.0,69.2 40.0,72.0 50.0,72.0 C 60.0,72.0 70.0,69.2 80.0,63.0 " +
		"C 70.0,66.2 60.0,68.8 50.0,68.8 C 40.0,68.8 30.0,66.2 20.0,63.0 Z",

	// Implant Platform Chamfer Shoulder & PFM Collar (Hermetic Fit at Y=70.0)
	implantCervicalShoulder:
		"M 35,70.0 C 42,71.0 58,71.0 65,70.0 C 60,69.2 40,69.2 35,70.0 Z",
	implantPfmMetalCollar:
		"M 35,70.0 C 42,71.0 58,71.0 65,70.0 C 59,69.5 41,69.5 35,70.0 Z",

	// CAD/CAM milled monolithic occlusal fissures (Dryopithecus Y-5 pattern)
	zirconiaMilledFissures: [
		{
			id: "cnt",
			d: "M 27,21.5 C 36,22.8 45,23.2 52,22.2 C 60,21.8 68,22.4 75,23.2",
		},
		{ id: "mb", d: "M 41,22.8 C 39,27 37,32 36,37" },
		{ id: "db", d: "M 59,22.2 C 61,26.5 62,31 63,36" },
		{ id: "lng", d: "M 52,22.2 C 51,17.5 50,14 49,11.5" },
	] as const,

	// Vestibular equator highlight contours
	crownEquatorHighlight: "M 17,50 C 32,55 52,56 83,50",
	implantEquatorHighlight: "M 16,48 C 32,52 52,53 84,48",

	// CAD/CAM milled anatomical cusp slopes (mesial light / distal shadow facets)
	zirconiaCuspSlopes: ZIRCONIA_CUSP_SLOPES,

	// High-luster specular light paths strictly inside 3D crown shell
	zirconiaSpecularRidges: [
		{ id: "mb", d: "M 24.5,17.2 C 28.0,19.0 32.8,20.8 38.0,22.5" },
		{ id: "ml", d: "M 33.4,11.4 C 36.2,14.6 39.2,18.4 42.0,21.8" },
		{ id: "db", d: "M 50.0,18.0 C 50.8,19.5 51.5,21.0 52.0,22.2" },
		{ id: "dl", d: "M 60.8,12.0 C 58.2,15.0 55.6,18.4 53.0,21.8" },
		{ id: "d", d: "M 74.5,21.5 C 72.8,22.0 70.8,22.4 68.0,22.6" },
	] as const,
} as const;
