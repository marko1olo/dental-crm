/**
 * DENTE Dental CRM — Leads Convert Modal Submit Hook
 * Mandate 8e, Mandate 8n, Mandate 8b (<= 120 lines)
 */

import { dateInputValuePlusDays } from "../../../AppHelpers";
import { logger } from "../../../utils/logger";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";
import { showToast } from "../../GlobalToast";
import type { LeadConvertSubmitOptions } from "../LeadConvertModal";
import {
	FALLBACK_DEFAULT_CHAIR,
	FALLBACK_SOLO_DOCTOR,
	resolveLeadBookingChairs,
	resolveLeadBookingStaff,
	resolveLeadVisitMinutes,
	toApiUuidOrUndefined,
} from "../leadsKanbanTypes";
import { submitPatientOnlyConversion } from "./submitPatientOnlyConversion";
import type { ConvertSubmitOptions } from "./convertSubmitTypes";

export type { ConvertSubmitOptions };

export function useLeadConvertModalSubmit(opts: ConvertSubmitOptions) {
	const handleConvertSubmit = async (e: React.FormEvent, options?: LeadConvertSubmitOptions) => {
		e.preventDefault();
		if (!opts.convertingLeadId || opts.isBooking) return;

		if (options?.mode === "patient_only") {
			await submitPatientOnlyConversion({
				convertingLeadId: opts.convertingLeadId,
				options,
				leads: opts.leads,
				convertLeadToAppointment: opts.convertLeadToAppointment,
				fetchLeads: opts.fetchLeads,
				setIsConvertOpen: opts.setIsConvertOpen,
				setConvertingLeadId: opts.setConvertingLeadId,
				setIsBooking: opts.setIsBooking,
			});
			return;
		}

		const targetDate = opts.appointmentDate || dateInputValuePlusDays(1, opts.clinicTimeZone);
		const targetTime = opts.appointmentTime || "10:00";
		const startDateTime = new Date(`${targetDate}T${targetTime}:00`);
		if (Number.isNaN(startDateTime.getTime())) {
			showToast("Проверьте дату и время приема", "error");
			return;
		}
		const effectiveVisitMins = resolveLeadVisitMinutes(opts.visitMinutes);
		const endDateTime = new Date(startDateTime.getTime() + effectiveVisitMins * 60000);
		const doctorIdToBook =
			opts.selectedDoctorId || resolveLeadBookingStaff(opts.staff)[0]?.id || FALLBACK_SOLO_DOCTOR.id;
		const chairIdToBook =
			opts.selectedChairId || resolveLeadBookingChairs(opts.chairs)[0]?.id || FALLBACK_DEFAULT_CHAIR.id;

		const apiDoctorId = toApiUuidOrUndefined(doctorIdToBook);
		const apiChairId = toApiUuidOrUndefined(chairIdToBook);

		opts.setIsBooking(true);
		try {
			const res = await opts.convertLeadToAppointment(opts.convertingLeadId, {
				appointmentStart: startDateTime.toISOString(),
				appointmentEnd: endDateTime.toISOString(),
				...(apiChairId ? { chairId: apiChairId } : {}),
				...(apiDoctorId ? { doctorId: apiDoctorId } : {}),
				reason: options?.reason,
				comment: options?.comment,
				consentMedical: options?.consentMedical,
				consentMarketing: options?.consentMarketing,
			});
			const activeLead = opts.leads.find((l) => l.id === opts.convertingLeadId);
			const msg = activeLead?.existingPatient
				? `Пациент ${activeLead.existingPatient.fullName} записан на приём`
				: `Пациент успешно записан на приём, создана карта`;
			showToast(msg, "success");
			opts.setIsConvertOpen(false);
			opts.setConvertingLeadId(null);
			await opts.fetchLeads();

			const pat = isPlainRecord(res?.patient) ? res.patient : null;
			opts.navigateToScheduleWithBooking({
				patientId: readOptionalStringProp(pat, "id") || activeLead?.existingPatient?.id || null,
				patientName: readOptionalStringProp(pat, "fullName") || activeLead?.existingPatient?.fullName || activeLead?.name || null,
				patientPhone: readOptionalStringProp(pat, "phone") || activeLead?.phone || null,
				dateKey: targetDate,
				reason: options?.reason || "Первичная консультация",
				doctorUserId: doctorIdToBook || null,
				chairId: chairIdToBook || null,
				source: activeLead?.source || null,
				comment: options?.comment || (activeLead?.source ? `Источник: ${activeLead.source}` : undefined),
			});
		} catch (err: unknown) {
			logger.error(err);
			showToast(err instanceof Error && err.message.trim() ? err.message : "Запись не создана", "error");
		} finally {
			opts.setIsBooking(false);
		}
	};

	return { handleConvertSubmit };
}
