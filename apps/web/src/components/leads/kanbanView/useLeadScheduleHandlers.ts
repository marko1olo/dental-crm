/**
 * DENTE Dental CRM — Leads Schedule & Convert Handlers
 * Mandate 8e, Mandate 8n, Mandate 8b (<= 120 lines)
 */

import { dateInputValuePlusDays } from "../../../AppHelpers";
import type {
	ConvertLeadResult,
	ConvertLeadToAppointmentPayload,
	Lead,
} from "../../../store/leadsStore";
import { showToast } from "../../GlobalToast";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";
import {
	type BookableChair,
	type BookableDoctor,
	FALLBACK_DEFAULT_CHAIR,
	FALLBACK_SOLO_DOCTOR,
	resolveLeadBookingChairs,
	resolveLeadBookingStaff,
	resolveLeadVisitMinutes,
	toApiUuidOrUndefined,
} from "../leadsKanbanTypes";
import type { PendingBookingInfo } from "./useLeadBookingNavigation";

interface ScheduleHandlersOptions {
	leads: Lead[];
	staff: BookableDoctor[];
	chairs: BookableChair[];
	selectedDoctorId: string;
	selectedChairId: string;
	appointmentDate: string;
	appointmentTime: string;
	visitMinutes: number | null | undefined;
	clinicTimeZone: string | null | undefined;
	convertLeadToAppointment: (
		id: string,
		payload: ConvertLeadToAppointmentPayload,
	) => Promise<ConvertLeadResult>;
	fetchLeads: () => void;
	navigateToScheduleWithBooking: (b: PendingBookingInfo) => void;
}

export function useLeadScheduleHandlers(opts: ScheduleHandlersOptions) {
	const handleQuickSchedule = async (leadId: string) => {
		const targetDate =
			opts.appointmentDate || dateInputValuePlusDays(1, opts.clinicTimeZone);
		const startDateTime = new Date(
			`${targetDate}T${opts.appointmentTime || "10:00"}:00`,
		);
		const effectiveVisitMins = resolveLeadVisitMinutes(opts.visitMinutes);
		const endDateTime = new Date(
			startDateTime.getTime() + effectiveVisitMins * 60000,
		);

		const effectiveStaff = resolveLeadBookingStaff(opts.staff);
		const effectiveChairs = resolveLeadBookingChairs(opts.chairs);
		const doctorIdToBook =
			opts.selectedDoctorId || effectiveStaff[0]?.id || FALLBACK_SOLO_DOCTOR.id;
		const chairIdToBook =
			opts.selectedChairId ||
			effectiveChairs[0]?.id ||
			FALLBACK_DEFAULT_CHAIR.id;

		const targetLead = opts.leads.find((l) => l.id === leadId);
		const quickReason =
			targetLead &&
			Array.isArray(targetLead.clinicalTags) &&
			targetLead.clinicalTags.length > 0
				? `Первичная консультация: ${targetLead.clinicalTags.join(", ")}`
				: targetLead?.notes
					? `Первичная консультация: ${targetLead.notes.slice(0, 100)}`
					: "Первичная консультация";

		const apiDoctorId = toApiUuidOrUndefined(doctorIdToBook);
		const apiChairId = toApiUuidOrUndefined(chairIdToBook);

		try {
			const res = await opts.convertLeadToAppointment(leadId, {
				appointmentStart: startDateTime.toISOString(),
				appointmentEnd: endDateTime.toISOString(),
				...(apiChairId ? { chairId: apiChairId } : {}),
				...(apiDoctorId ? { doctorId: apiDoctorId } : {}),
				reason: quickReason,
				comment: targetLead?.notes || null,
			});
			const successMsg = targetLead?.existingPatient
				? `Создан приём в расписании для постоянного пациента: ${targetLead.existingPatient.fullName}`
				: "Создан первичный приём в расписании и карта пациента";
			showToast(successMsg, "success");
			await opts.fetchLeads();

			const pat = isPlainRecord(res?.patient) ? res.patient : null;
			opts.navigateToScheduleWithBooking({
				patientId:
					readOptionalStringProp(pat, "id") || targetLead?.existingPatient?.id || null,
				patientName:
					readOptionalStringProp(pat, "fullName") ||
					targetLead?.existingPatient?.fullName ||
					targetLead?.name ||
					null,
				patientPhone: readOptionalStringProp(pat, "phone") || targetLead?.phone || null,
				dateKey: targetDate,
				reason: quickReason,
				doctorUserId: doctorIdToBook || null,
				chairId: chairIdToBook || null,
				source: targetLead?.source || null,
				comment: targetLead?.source
					? `Источник: ${targetLead.source}${targetLead?.notes ? ` | ${targetLead.notes}` : ""}`
					: targetLead?.notes || undefined,
			});
		} catch (err: unknown) {
			const text =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось записать пациента на приём.";
			showToast(text, "error");
		}
	};

	return { handleQuickSchedule };
}
