/**
 * Periapical Pathology Geometry for Maxillary Second Molar Tooth 17 (Wheeler 2.0, Wave W57B)
 * Computed directly from TOOTH17_ROOTS_GEOMETRY apices so cysts/granulomas never drift.
 */
import { buildGranulomaFromApex, buildRadicularCystFromApex } from "../../odontogramPeriapicalBuilder";
import { TOOTH17_ROOTS_GEOMETRY } from "./tooth17RootsGeometry";

export const TOOTH17_PERIAPICAL_GEOMETRY = {
	granuloma: {
		palatal: buildGranulomaFromApex(TOOTH17_ROOTS_GEOMETRY.palatalApex, true, 8.5, 7.5),
		mb: buildGranulomaFromApex(TOOTH17_ROOTS_GEOMETRY.mbApex, true, 7.5, 7.0),
		db: buildGranulomaFromApex(TOOTH17_ROOTS_GEOMETRY.dbApex, true, 7.5, 7.0),
	},
	radicularCyst: {
		palatal: buildRadicularCystFromApex(TOOTH17_ROOTS_GEOMETRY.palatalApex, true, 10.5, 9.0),
		mb: buildRadicularCystFromApex(TOOTH17_ROOTS_GEOMETRY.mbApex, true, 9.0, 8.2),
		db: buildRadicularCystFromApex(TOOTH17_ROOTS_GEOMETRY.dbApex, true, 9.0, 8.2),
	},
} as const;
