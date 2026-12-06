import type { Patient } from "@dental/shared";
import type { RefObject } from "react";
import { useRegisterHotkeys } from "../../../lib/hotkeys/HotkeyScopeRegistry";
import { handlePatientArrowNavigation } from "./patientArrowNavigation";

export interface UsePatientsKeyboardShortcutsOptions {
	searchInputRef: RefObject<HTMLInputElement | null>;
	isPatientCardModalOpen: boolean;
	setIsPatientCardModalOpen: (open: boolean) => void;
	isCreateModalOpen: boolean;
	setIsCreateModalOpen: (open: boolean) => void;
	isLoyaltyModalOpen: boolean;
	setIsLoyaltyModalOpen: (open: boolean) => void;
	localQuery: string;
	query: string;
	handleClearSearch: () => void;
	displayPatients: Patient[];
	selectedPatientId: string | null;
	patientPagination: {
		limit: number;
		loadMore: (count?: number) => void;
	};
	handleSelectPatient: (patientId: string) => void;
}

export function usePatientsKeyboardShortcuts({
	searchInputRef,
	isPatientCardModalOpen,
	setIsPatientCardModalOpen,
	isCreateModalOpen,
	setIsCreateModalOpen,
	isLoyaltyModalOpen,
	setIsLoyaltyModalOpen,
	localQuery,
	query,
	handleClearSearch,
	displayPatients,
	selectedPatientId,
	patientPagination,
	handleSelectPatient,
}: UsePatientsKeyboardShortcutsOptions) {
	useRegisterHotkeys([
		{
			id: "patients-focus-search-slash",
			combo: "/",
			scope: "view",
			title: "Поиск по картотеке пациентов",
			category: "visit",
			context: "Пациенты",
			displayKeys: ["/"],
			handler: () => {
				searchInputRef.current?.focus();
			},
		},
		{
			id: "patients-escape",
			combo: "escape",
			scope: "view",
			allowInInputs: true,
			handler: () => {
				if (isPatientCardModalOpen) {
					setIsPatientCardModalOpen(false);
					return true;
				}
				if (isCreateModalOpen) {
					setIsCreateModalOpen(false);
					return true;
				}
				if (isLoyaltyModalOpen) {
					setIsLoyaltyModalOpen(false);
					return true;
				}
				if (
					typeof document !== "undefined" &&
					document.activeElement === searchInputRef.current
				) {
					if (localQuery || query) {
						handleClearSearch();
					} else {
						searchInputRef.current?.blur();
					}
					return true;
				}
				return false;
			},
		},
		{
			id: "patients-arrow-down",
			combo: "arrowdown",
			scope: "view",
			allowInInputs: true,
			handler: () => {
				if (
					typeof document !== "undefined" &&
					document.activeElement &&
					document.activeElement !== searchInputRef.current &&
					["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)
				) {
					return false;
				}
				handlePatientArrowNavigation(
					"ArrowDown",
					displayPatients,
					selectedPatientId,
					patientPagination,
					handleSelectPatient,
				);
				return true;
			},
		},
		{
			id: "patients-arrow-up",
			combo: "arrowup",
			scope: "view",
			allowInInputs: true,
			handler: () => {
				if (
					typeof document !== "undefined" &&
					document.activeElement &&
					document.activeElement !== searchInputRef.current &&
					["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)
				) {
					return false;
				}
				handlePatientArrowNavigation(
					"ArrowUp",
					displayPatients,
					selectedPatientId,
					patientPagination,
					handleSelectPatient,
				);
				return true;
			},
		},
	]);
}
