/**
 * Periapical Pathology Geometry for Upper First Premolar Tooth 14 (Wheeler 2.0 SSOT)
 */
import { buildGranulomaFromApex, buildRadicularCystFromApex } from "../../odontogramPeriapicalBuilder";
import { TOOTH14_ROOTS_GEOMETRY } from "./tooth14RootsGeometry";

export const TOOTH14_PERIAPICAL_GEOMETRY = {
	granuloma: {
		buccal: buildGranulomaFromApex(TOOTH14_ROOTS_GEOMETRY.buccalApex, true, 9.0, 8.0),
		palatal: buildGranulomaFromApex(TOOTH14_ROOTS_GEOMETRY.palatalApex, true, 9.5, 8.5),
	},
	radicularCyst: {
		buccal: buildRadicularCystFromApex(TOOTH14_ROOTS_GEOMETRY.buccalApex, true, 12.0, 10.5),
		palatal: buildRadicularCystFromApex(TOOTH14_ROOTS_GEOMETRY.palatalApex, true, 12.5, 11.0),
	},
} as const;
