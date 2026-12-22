import type { Appointment, Dashboard } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import { openVisitForAppointment } from "../../../services/scheduleApi";
import { playIntercomChime } from "../../../lib/intercomSound";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";

function isActiveVisitObject(value: unknown): value is NonNullable<Dashboard["activeVisit"]> {
	return typeof value === "object" && value !== null && "id" in value && typeof value.id === "string";
}

export async function openVisitWithBackendSync(
	appointment: Appointment,
	appointmentPatient: { id?: string | null | undefined } | null | undefined,
	onOpenVisit?: (() => void) | null | undefined,
): Promise<void> {
	const pid = appointmentPatient?.id || appointment.patientId;
	if (pid) {
		usePatientStore.getState().setSelectedPatientId(pid);
	}
	let syncedVisitId: string | undefined;
	if (appointment.id) {
		try {
			const data = await openVisitForAppointment(appointment.id);
			if (isActiveVisitObject(data.visit)) {
				const syncedVisit = data.visit;
				syncedVisitId = syncedVisit.id;
				useAppStore.setState((state) => ({
					dashboard: state.dashboard
						? { ...state.dashboard, activeVisit: syncedVisit }
						: state.dashboard,
				}));
			}
		} catch (err) {
			clientLogger.warn("network fallback", err, { module: "openVisitWithBackendSync" });
		}
	}
	navigateClinicHash({
		view: "visit",
		patientId: pid ?? undefined,
		visitId: syncedVisitId ?? appointment.id ?? undefined,
		preserveParams: true,
	});
	if (onOpenVisit) {
		onOpenVisit();
	} else {
		useAppStore.getState().setCurrentView("visit");
	}
}

export async function handleStartTreatmentAndOpenVisit(
	appointment: Appointment,
	appointmentPatient: { id?: string | null | undefined } | null | undefined,
	handleQuickStatusChange: (status: Appointment["status"]) => Promise<void> | void,
	onOpenVisit?: (() => void) | null | undefined,
): Promise<void> {
	playIntercomChime("normal");
	void handleQuickStatusChange("in_treatment");
	await openVisitWithBackendSync(appointment, appointmentPatient, onOpenVisit);
	showToast("Пациент в кресле: открыта медицинская карта", "success");
}
