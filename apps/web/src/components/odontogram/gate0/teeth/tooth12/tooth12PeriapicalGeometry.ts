/**
 * Periapical Pathology Geometry for Upper Lateral Incisor 12 (Wheeler 2.0 SSOT)
 */
import { buildGranulomaFromApex, buildRadicularCystFromApex } from "../../odontogramPeriapicalBuilder";
import { TOOTH12_ROOTS_GEOMETRY } from "./tooth12RootsGeometry";

const APEX = TOOTH12_ROOTS_GEOMETRY.lateralApex;

export const TOOTH12_PERIAPICAL_GEOMETRY = {
	granuloma: {
		lateral: buildGranulomaFromApex(APEX, true, 9.5, 8.5),
	},
	radicularCyst: {
		lateral: buildRadicularCystFromApex(APEX, true, 12.5, 10.5),
	},
} as const;
