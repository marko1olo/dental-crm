import { useEffect } from "react";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { subscribeClinicHashRoute } from "../../../router/hashRouteBus";
import { resolveClinicRoute, extractClinicRouteQueryParams } from "../../../router/routeResolver";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";

export interface UsePatientsRouteAndEventsOptions {
	setIsPatientCardModalOpen: (open: boolean) => void;
	handleSelectPatient: (patientId: string) => void;
	setIsFamilyWalletModalOpen?: (open: boolean) => void;
}

export interface PatientsHashRouteFlags {
	readonly openRecalls: boolean;
	readonly openFamilyWallet: boolean;
	readonly patientId?: string | undefined;
}

export function resolvePatientsHashRouteFlags(hash: string, search = ""): PatientsHashRouteFlags {
	const route = resolveClinicRoute(search, hash);
	const params = extractClinicRouteQueryParams(search, hash);
	const subTab = route.subTab?.trim().toLowerCase() ?? "";
	const tab = params.get("tab")?.trim().toLowerCase() ?? "";
	const openRecalls =
		subTab === "recall" ||
		subTab === "recalls" ||
		subTab === "prevention" ||
		tab === "recall" ||
		tab === "recalls" ||
		tab === "prevention";
	const openFamilyWallet =
		subTab === "family-wallet" ||
		subTab === "family_wallet" ||
		subTab === "family" ||
		tab === "family-wallet" ||
		tab === "family_wallet" ||
		tab === "family";
	return {
		openRecalls,
		openFamilyWallet,
		...(route.entityId ? { patientId: route.entityId } : {}),
	};
}

function openRecallsInOrchestrator(patientId?: string): void {
	const store = useModalOrchestratorStore.getState();
	if (store.active?.kind === "recalls") {
		return;
	}
	store.open({
		kind: "recalls",
		...(patientId ? { patientId } : {}),
	});
}

export function usePatientsRouteAndEvents({
	setIsPatientCardModalOpen,
	handleSelectPatient,
	setIsFamilyWalletModalOpen,
}: UsePatientsRouteAndEventsOptions) {
	useEffect(() => {
		const unsubRoute = subscribeClinicHashRoute(
			(snap) => {
				const flags = resolvePatientsHashRouteFlags(snap.hash, snap.search);
				if (flags.openRecalls) {
					openRecallsInOrchestrator(flags.patientId);
				}
				if (flags.openFamilyWallet) {
					setIsFamilyWalletModalOpen?.(true);
				}
			},
			{ immediate: true },
		);
		const unsubRecalls = onClinicEvent("patient:open-recalls-hub", (detail) => {
			const pid =
				detail && typeof detail === "object" && "patientId" in detail && typeof detail.patientId === "string"
					? detail.patientId
					: undefined;
			openRecallsInOrchestrator(pid);
		});
		return () => {
			unsubRoute();
			unsubRecalls();
		};
	}, [setIsFamilyWalletModalOpen]);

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
