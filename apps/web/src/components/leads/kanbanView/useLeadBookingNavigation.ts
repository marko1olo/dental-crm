/**
 * DENTE Dental CRM — Leads Kanban Booking Navigation Hook
 * Mandate 8e (Doctor Autonomy) & Mandate 8b (<= 120 lines)
 */

import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useAppStore } from "../../../store/appStore";
import { clientLogger } from "../../../services/logging/clientLogger";
import { usePatientStore } from "../../../store/patientStore";
import { useScheduleStore } from "../../../store/scheduleStore";

export interface PendingBookingInfo {
	patientId?: string | null | undefined;
	patientName?: string | null | undefined;
	patientPhone?: string | null | undefined;
	dateKey?: string | undefined;
	startTime?: string | undefined;
	startsAt?: string | undefined;
	endsAt?: string | undefined;
	reason?: string | undefined;
	comment?: string | null | undefined;
	source?: string | null | undefined;
	doctorUserId?: string | null | undefined;
	chairId?: string | null | undefined;
}

export function useLeadBookingNavigation() {
	const navigateToScheduleWithBooking = (booking: PendingBookingInfo) => {
		try {
			if (booking.patientId)
				usePatientStore.getState().setSelectedPatientId(booking.patientId);
			if (booking.dateKey)
				useScheduleStore.getState().setScheduleDateFilter(booking.dateKey);

			const finalComment =
				booking.comment ||
				(booking.source ? `Источник: ${booking.source}` : undefined);

			useScheduleStore.getState().setPendingStageBooking?.({
				...booking,
				comment: finalComment,
			});
			useAppStore.getState().setCurrentView("schedule");
			navigateClinicHash({
				view: "schedule",
				...(booking.patientId ? { patientId: booking.patientId } : {}),
				preserveParams: true,
			});
		} catch (err: unknown) {
			clientLogger.warn("[useLeadBookingNavigation] Failed to navigate to schedule booking", err);
		}
	};

	const handleOpenPatientCard = (patientId: string) => {
		usePatientStore.getState().setSelectedPatientId(patientId);
		useAppStore.getState().setCurrentView("patients");
		navigateClinicHash({ view: "patients", patientId, preserveParams: true });
	};

	return { navigateToScheduleWithBooking, handleOpenPatientCard };
}
