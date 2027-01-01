/**
 * ctPlanningGeometry.ts — Re-export facade pointing to the single SSOT
 * in `utils/math/toothGeometry/dentalArchCurves.ts` (eliminates 124L 1:1 clone).
 */
export { buildCtPlanningGeometrySummary } from "./utils/math/toothGeometry/index.js";
export type {
	CtPlanningDistanceMeasurement,
	CtPlanningDistanceMeasurementRole,
	CtPlanningGeometryMetric,
	CtPlanningGeometrySummary,
} from "./utils/math/toothGeometry/index.js";
