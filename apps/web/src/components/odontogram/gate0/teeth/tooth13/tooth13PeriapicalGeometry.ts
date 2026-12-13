/**
 * Periapical Pathology Geometry for Upper Canine 13 (Wheeler 2.0 SSOT)
 */
import { buildGranulomaFromApex, buildRadicularCystFromApex } from "../../odontogramPeriapicalBuilder";
import { TOOTH13_ROOTS_GEOMETRY } from "./tooth13RootsGeometry";

const APEX = TOOTH13_ROOTS_GEOMETRY.canineApex;

export const TOOTH13_PERIAPICAL_GEOMETRY = {
	granuloma: {
		canine: buildGranulomaFromApex(APEX, true, 10.5, 9.0),
	},
	radicularCyst: {
		canine: buildRadicularCystFromApex(APEX, true, 13.5, 11.5),
	},
} as const;
