export type { DoctorSpecialtyTheme, ScheduleDensityMode } from "./types";
export {
	extractTeethList,
	formatPatientDisplayFio,
	formatDoctorShortName,
	formatTeethCompactLabel,
	formatTeethNumericChipLabel,
	formatTeethTooltip,
	formatCompactProcedureLabel,
	formatProcedureAndTeethDisplay,
	parseTeethInput,
	mergeReasonAndTeethForPayload,
	type FormattedProcedureAndTeeth,
} from "./nameFormatters";
export {
	isAppointmentInChair,
	isAppointmentCito,
	getNormalizedAppointmentStatusLabel,
	getAppointmentStatusBadgeClasses,
	getCanonicalScheduleQuickAction,
	type CanonicalScheduleQuickAction,
	type CanonicalScheduleQuickActionKind,
} from "./statusHelpers";
export {
	getDoctorSpecialtyTheme,
	getGridAppointmentCardContainerClasses,
} from "./specialtyThemes";
export {
	getAppointmentDurationMinutes,
	getAppointmentElapsedMinutes,
	calculateAppointmentSpan,
	calculateProportionalCardHeight,
	calculateAppointmentCardHeight,
} from "./dimensionsCalculator";
export {
	resolvePatientBalance,
	getPatientAllergyAlert,
	getPatientSomaticAlert,
} from "./patientAlerts";
export { validateQuickBookingFields } from "./quickBookingValidator";
export {
	buildLabOrderLookupMaps,
	findLabOrderO1,
	type LabOrderLookupMaps,
	type ScheduleLabOrderRecord,
} from "./labOrderLookup";
