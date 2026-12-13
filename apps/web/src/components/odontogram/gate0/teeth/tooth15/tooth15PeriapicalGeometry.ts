/**
 * Periapical Pathology Geometry for Upper Second Premolar Tooth 15 (Wheeler 2.0 SSOT)
 */
import { buildGranulomaFromApex, buildRadicularCystFromApex } from "../../odontogramPeriapicalBuilder";
import { TOOTH15_ROOTS_GEOMETRY } from "./tooth15RootsGeometry";

const APEX = TOOTH15_ROOTS_GEOMETRY.rootApex;

export const TOOTH15_PERIAPICAL_GEOMETRY = {
	granuloma: {
		palatal: buildGranulomaFromApex(APEX, true, 10.0, 9.0),
		mb: { core: "", capsuleRim: "" },
		db: { core: "", capsuleRim: "" },
	},
	radicularCyst: {
		palatal: buildRadicularCystFromApex(APEX, true, 13.5, 11.5),
		mb: { lumen: "", corticalRim: "" },
	},
} as const;
