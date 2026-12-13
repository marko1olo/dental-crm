/**
 * DENTE Dental CRM — Periapical Pathology Geometry for Tooth 46 (Wheeler 2.0, Wave W57B)
 * Computed directly from TOOTH46_GEOMETRY apices (26, 155) & (74, 152) — zero drift.
 */
import {
	buildDetailedRadicularCyst,
	buildGranulomaFromApex,
	buildLowerApicalResorption,
} from "./odontogramPeriapicalBuilder";
import { TOOTH46_GEOMETRY } from "./teeth/tooth46/tooth46GeometryConstants";

export const TOOTH46_PERIAPICAL_GEOMETRY = {
	granuloma: {
		mesial: buildGranulomaFromApex(TOOTH46_GEOMETRY.mesialApex, false, 9.5, 8.5),
		distal: buildGranulomaFromApex(TOOTH46_GEOMETRY.distalApex, false, 9.0, 8.2),
	},
	radicularCyst: buildDetailedRadicularCyst(TOOTH46_GEOMETRY.mesialApex, false, 10.5, 9.2),
	resorption: {
		mesial: buildLowerApicalResorption(TOOTH46_GEOMETRY.mesialApex),
		distal: buildLowerApicalResorption(TOOTH46_GEOMETRY.distalApex),
	},
} as const;
