export type { DoctorSpecialtyTheme, ScheduleDensityMode } from "./appointmentCard/index";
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
	isAppointmentInChair,
	isAppointmentCito,
	getNormalizedAppointmentStatusLabel,
	getAppointmentStatusBadgeClasses,
	getCanonicalScheduleQuickAction,
	getDoctorSpecialtyTheme,
	getGridAppointmentCardContainerClasses,
	getAppointmentDurationMinutes,
	getAppointmentElapsedMinutes,
	calculateAppointmentSpan,
	calculateProportionalCardHeight,
	calculateAppointmentCardHeight,
	resolvePatientBalance,
	getPatientAllergyAlert,
	getPatientSomaticAlert,
	validateQuickBookingFields,
	buildLabOrderLookupMaps,
	findLabOrderO1,
} from "./appointmentCard/index";
export type {
	FormattedProcedureAndTeeth,
	LabOrderLookupMaps,
	ScheduleLabOrderRecord,
	CanonicalScheduleQuickAction,
	CanonicalScheduleQuickActionKind,
} from "./appointmentCard/index";

export type { ClinicalBadgeItem } from "./clinicalBadges/index";
export {
	resolveAppointmentLabStatus,
	resolveAppointmentClinicalBadges,
	sanitizeScheduleCardText,
	isRedundantScheduleComment,
	formatRussianAge,
} from "./clinicalBadges/index";
