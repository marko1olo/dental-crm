import { useEffect } from "react";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { subscribeClinicHashRoute } from "../../../router/hashRouteBus";

export interface UsePatientsRouteAndEventsOptions {
	setIsRecallsHubOpen?: ((open: boolean) => void) | undefined;
	setIsPatientCardModalOpen: (open: boolean) => void;
	handleSelectPatient: (patientId: string) => void;
	setIsFamilyWalletModalOpen?: (open: boolean) => void;
}

export function usePatientsRouteAndEvents({
	setIsRecallsHubOpen,
	setIsPatientCardModalOpen,
	handleSelectPatient,
	setIsFamilyWalletModalOpen,
}: UsePatientsRouteAndEventsOptions) {
	useEffect(() => {
		const unsubRoute = subscribeClinicHashRoute(
			(snap) => {
				const hash = snap.hash.toLowerCase();
				if (hash.includes("recall") || hash.includes("prevention")) {
					setIsRecallsHubOpen?.(true);
				}
				if (hash.includes("family-wallet") || hash.includes("family")) {
					setIsFamilyWalletModalOpen?.(true);
				}
			},
			{ immediate: true },
		);
		const unsubRecalls = onClinicEvent("patient:open-recalls-hub", () => {
			setIsRecallsHubOpen?.(true);
		});
		return () => {
			unsubRoute();
			unsubRecalls();
		};
	}, [setIsRecallsHubOpen, setIsFamilyWalletModalOpen]);

	useEffect(() => {
		const extractPatientId = (detail: unknown): string | undefined =>
			detail && typeof detail === "object" && "patientId" in detail && typeof detail.patientId === "string"
				? detail.patientId
				: undefined;

		const unsubOpenCard = onClinicEvent("patient:open-card-modal", (detail) => {
			const pid = extractPatientId(detail);
			if (pid) handleSelectPatient(pid);
			setIsPatientCardModalOpen(true);
		});
		const unsubBackoffice = onClinicEvent("radiology:open-backoffice-modal", (detail) => {
			if (detail && typeof detail === "object" && "modalId" in detail && detail.modalId === "patient_card") {
				const pid = extractPatientId(detail);
				if (pid) handleSelectPatient(pid);
				setIsPatientCardModalOpen(true);
			}
		});
		const unsubOpenFamily = onClinicEvent("patient:open-family-wallet", (detail) => {
			const pid = extractPatientId(detail);
			if (pid) handleSelectPatient(pid);
			setIsFamilyWalletModalOpen?.(true);
		});
		return () => {
			unsubOpenCard();
			unsubBackoffice();
			unsubOpenFamily();
		};
	}, [handleSelectPatient, setIsPatientCardModalOpen, setIsFamilyWalletModalOpen]);
}
