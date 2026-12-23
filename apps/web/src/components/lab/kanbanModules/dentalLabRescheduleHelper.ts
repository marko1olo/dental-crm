import { clientLogger } from "../../../services/logging/clientLogger";
import type { DentalLabWorkflowOrder } from "../dentalLabWorkflowEngine";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";

export function triggerLabOrderReschedule(
	order: DentalLabWorkflowOrder,
	onRescheduleAppointment?: (order: DentalLabWorkflowOrder) => void,
) {
	if (onRescheduleAppointment) {
		onRescheduleAppointment(order);
	} else if (typeof window !== "undefined") {
		const rescheduleDraft = {
			patientId: order.patientId,
			patientName: order.patientName,
			orderNumber: order.orderNumber,
			dueDate: order.expectedLabDateIso,
			reason: "Перенос приема из-за задержки лаборатории",
		};
		try {
			window.localStorage.setItem(
				"dente_schedule_quick_booking_draft",
				JSON.stringify(rescheduleDraft),
			);
			useModalOrchestratorStore.getState().openStudio({ kind: "quick_booking" });
			navigateClinicHash({
				view: "schedule",
				...(order.patientId ? { patientId: order.patientId } : {}),
				preserveParams: true,
			});
		} catch (err) {
			clientLogger.warn("[dentalLabRescheduleHelper] Failed to trigger lab order reschedule draft", err, { module: "DentalLab" });
		}
	}
}
