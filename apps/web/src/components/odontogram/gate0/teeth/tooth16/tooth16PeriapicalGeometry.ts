/**
 * Periapical Pathology Geometry for Maxillary First Molar Tooth 16 (Wheeler 2.0 SSOT)
 */
import { buildGranulomaFromApex, buildRadicularCystFromApex } from "../../odontogramPeriapicalBuilder";
import { TOOTH16_ROOTS_GEOMETRY } from "./tooth16RootsGeometry";

export const TOOTH16_PERIAPICAL_GEOMETRY = {
	granuloma: {
		palatal: buildGranulomaFromApex(TOOTH16_ROOTS_GEOMETRY.palatalApex, true, 8.5, 7.5),
		mb: buildGranulomaFromApex(TOOTH16_ROOTS_GEOMETRY.mbApex, true, 7.5, 7.0),
		db: buildGranulomaFromApex(TOOTH16_ROOTS_GEOMETRY.dbApex, true, 7.5, 7.0),
	},
	radicularCyst: {
		palatal: buildRadicularCystFromApex(TOOTH16_ROOTS_GEOMETRY.palatalApex, true, 10.5, 9.0),
		mb: buildRadicularCystFromApex(TOOTH16_ROOTS_GEOMETRY.mbApex, true, 9.0, 8.2),
	},
} as const;
