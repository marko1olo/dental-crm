/**
 * Periapical Pathology Geometry for Upper Third Molar Tooth 18 (Wheeler 2.0, Wave W57B)
 * Computed directly from TOOTH18_ROOTS_GEOMETRY apices so cysts/granulomas never drift.
 */
import { buildGranulomaFromApex, buildRadicularCystFromApex } from "../../odontogramPeriapicalBuilder";
import { TOOTH18_ROOTS_GEOMETRY } from "./tooth18RootsGeometry";

export const TOOTH18_PERIAPICAL_GEOMETRY = {
	granuloma: {
		palatal: buildGranulomaFromApex(TOOTH18_ROOTS_GEOMETRY.palatalApex, true, 8.5, 7.5),
		mb: buildGranulomaFromApex(TOOTH18_ROOTS_GEOMETRY.mbApex, true, 7.2, 6.8),
		db: buildGranulomaFromApex(TOOTH18_ROOTS_GEOMETRY.dbApex, true, 7.2, 6.8),
	},
	radicularCyst: {
		palatal: buildRadicularCystFromApex(TOOTH18_ROOTS_GEOMETRY.palatalApex, true, 10.5, 9.0),
		mb: buildRadicularCystFromApex(TOOTH18_ROOTS_GEOMETRY.mbApex, true, 8.8, 8.0),
		db: buildRadicularCystFromApex(TOOTH18_ROOTS_GEOMETRY.dbApex, true, 8.8, 8.0),
	},
} as const;
