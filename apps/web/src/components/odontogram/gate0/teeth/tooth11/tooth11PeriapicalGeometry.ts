/**
 * Periapical Pathology Geometry for Upper Central Incisor 11 (Wheeler 2.0 SSOT)
 * Directly linked to TOOTH11_ROOTS_GEOMETRY.centralApex — zero drift.
 */
import { buildGranulomaFromApex, buildRadicularCystFromApex } from "../../odontogramPeriapicalBuilder";
import { TOOTH11_ROOTS_GEOMETRY } from "./tooth11RootsGeometry";

const APEX = TOOTH11_ROOTS_GEOMETRY.centralApex;

export const TOOTH11_PERIAPICAL_GEOMETRY = {
	granuloma: {
		central: buildGranulomaFromApex(APEX, true, 10.5, 9.0),
	},
	radicularCyst: {
		central: buildRadicularCystFromApex(APEX, true, 13.5, 11.5),
	},
} as const;
