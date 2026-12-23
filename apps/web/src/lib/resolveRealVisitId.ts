/**
 * SSOT-резолвер реального `visitId` (защита от подстановки `appointment.id` вместо `visit.id`).
 *
 * Возвращает `activeVisit.id` ТОЛЬКО если он существует и не конфликтует с `activeAppointment`:
 * - если `activeAppointment?.id` задан и `activeVisit.appointmentId` задан — они обязаны совпадать;
 * - если `activeAppointment?.id` задан, но `activeVisit.appointmentId` отсутствует — проверяется совпадение `patientId` (если оба заданы);
 * - НИКОГДА не возвращает `activeAppointment.id` как `visitId`.
 */

import { isPlainRecord } from "./apiResponseHandler";

export interface VisitLikeForResolution {
	readonly id?: string | null | undefined;
	readonly appointmentId?: string | null | undefined;
	readonly patientId?: string | null | undefined;
}

export interface AppointmentLikeForResolution {
	readonly id?: string | null | undefined;
	readonly visitId?: string | null | undefined;
	readonly patientId?: string | null | undefined;
}

function readTrimmedString(obj: unknown, key: string): string | undefined {
	if (!isPlainRecord(obj)) return undefined;
	const value = Reflect.get(obj, key);
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function resolveRealVisitId(
	dashboard: unknown,
	activeAppointment?: AppointmentLikeForResolution | null | undefined,
): string | undefined {
	const apptId =
		typeof activeAppointment?.id === "string" && activeAppointment.id.trim()
			? activeAppointment.id.trim()
			: undefined;
	const explicitVisitIdOnAppt =
		typeof activeAppointment?.visitId === "string" && activeAppointment.visitId.trim()
			? activeAppointment.visitId.trim()
			: undefined;
	const apptPatientId =
		typeof activeAppointment?.patientId === "string" && activeAppointment.patientId.trim()
			? activeAppointment.patientId.trim()
			: undefined;

	const activeVisit = isPlainRecord(dashboard) ? Reflect.get(dashboard, "activeVisit") : undefined;
	const visitId = readTrimmedString(activeVisit, "id");
	const visitAppointmentId = readTrimmedString(activeVisit, "appointmentId");
	const visitPatientId = readTrimmedString(activeVisit, "patientId");

	if (visitId) {
		if (!apptId) {
			return visitId;
		}
		if (visitAppointmentId) {
			if (visitAppointmentId === apptId) {
				return visitId;
			}
			// activeVisit относится к другой записи — нельзя возвращать чужой visitId!
			return explicitVisitIdOnAppt && explicitVisitIdOnAppt !== apptId
				? explicitVisitIdOnAppt
				: undefined;
		}
		if (apptPatientId && visitPatientId && apptPatientId !== visitPatientId) {
			return explicitVisitIdOnAppt && explicitVisitIdOnAppt !== apptId
				? explicitVisitIdOnAppt
				: undefined;
		}
		return visitId;
	}

	if (explicitVisitIdOnAppt && explicitVisitIdOnAppt !== apptId) {
		return explicitVisitIdOnAppt;
	}

	return undefined;
}

const RFC_UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuidString(value: string | null | undefined): value is string {
	return typeof value === "string" && RFC_UUID_PATTERN.test(value.trim());
}
