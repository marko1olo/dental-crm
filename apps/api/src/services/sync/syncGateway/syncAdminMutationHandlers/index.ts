/**
 * S16-F2: административные обработчики офлайн-синка, нарезанные по сущностям
 * (Extract & Port 1:1 из монолита syncAdministrativeHandlers.ts, снесённого
 * за порог >800L).
 */
export { handleAppointmentMutation } from "./appointmentMutationHandler.js";
export { handleInvoiceMutation } from "./invoiceMutationHandler.js";
export { handlePatientAdministrativeProfileMutation } from "./patientAdminProfileMutationHandler.js";
export { handlePatientMutation } from "./patientMutationHandler.js";
export { handlePaymentMutation } from "./paymentMutationHandler.js";
export {
	buildCashboxPayloadFromSync,
	insertClinicalTaskCompat,
	isFastifyBaseLogger,
	isValidUuid,
	normalizeSyncCashboxMethod,
} from "./syncAdminMutationHelpers.js";
