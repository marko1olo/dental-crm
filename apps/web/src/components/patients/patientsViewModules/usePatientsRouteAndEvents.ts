import { useEffect } from "react";
import { onClinicEvent } from "../../../lib/clinicEventBus";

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
		const checkRoute = () => {
			const hash =
				typeof window !== "undefined"
					? window.location.hash.toLowerCase()
					: "";
			if (hash.includes("recall") || hash.includes("prevention")) {
				setIsRecallsHubOpen?.(true);
			}
			if (hash.includes("family-wallet") || hash.includes("family")) {
				setIsFamilyWalletModalOpen?.(true);
			}
		};
		checkRoute();
		window.addEventListener("hashchange", checkRoute);
		const unsubRecalls = onClinicEvent("patient:open-recalls-hub", () => {
			setIsRecallsHubOpen?.(true);
		});
		return () => {
			window.removeEventListener("hashchange", checkRoute);
			unsubRecalls();
		};
	}, [setIsRecallsHubOpen]);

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
