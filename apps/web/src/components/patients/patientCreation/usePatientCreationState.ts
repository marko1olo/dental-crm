import { useCallback, useEffect, useRef, useState } from "react";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { clientLogger } from "../../../services/logging/clientLogger";
import { fetchPatientFieldRequirementsApi } from "../../../services/patientsApi";
import { usePatientStore } from "../../../store/patientStore";
import {
	loadPatientFieldRequirements,
	savePatientFieldRequirements,
	type PatientFieldRequirements,
} from "../patientFieldRequirementsConfig";
import { DEFAULT_ADVERTISING_SOURCE } from "./constants";
import type { UsePatientCreationFormOptions } from "./types";
import { useShallow } from "zustand/react/shallow";

export function usePatientCreationState({
	isOpen,
	onClose,
	customRequirements,
	initialBirthDate,
	initialIsChild = false,
}: UsePatientCreationFormOptions) {
	const patientStore = usePatientStore(
		useShallow((s) => ({
			newPatientName: s.newPatientName,
			newPatientPhone: s.newPatientPhone,
			newPatientBirthDate: s.newPatientBirthDate,
			isPatientCreating: s.isPatientCreating,
			setNewPatientName: s.setNewPatientName,
			setNewPatientPhone: s.setNewPatientPhone,
			setNewPatientBirthDate: s.setNewPatientBirthDate,
			setSelectedPatientId: s.setSelectedPatientId,
			patientAdministrativeProfileDraft: s.patientAdministrativeProfileDraft,
			setPatientAdministrativeProfileDraft: s.setPatientAdministrativeProfileDraft,
		})),
	);
	const liveStore = usePatientStore.getState();

	const newPatientName = patientStore.newPatientName || liveStore.newPatientName;
	const newPatientPhone = patientStore.newPatientPhone || liveStore.newPatientPhone;
	const newPatientBirthDate = patientStore.newPatientBirthDate || liveStore.newPatientBirthDate;
	const isPatientCreating = patientStore.isPatientCreating ?? liveStore.isPatientCreating;
	const {
		setNewPatientName,
		setNewPatientPhone,
		setNewPatientBirthDate,
		setSelectedPatientId,
		patientAdministrativeProfileDraft,
		setPatientAdministrativeProfileDraft,
	} = patientStore;

	const appLogic = useOptionalAppLogicContext();
	const patients = appLogic?.dashboard?.patients ?? [];

	const [fieldRequirements, setFieldRequirements] = useState<PatientFieldRequirements>(() => {
		return customRequirements ?? loadPatientFieldRequirements();
	});

	useEffect(() => {
		if (!isOpen) return undefined;
		if (customRequirements) {
			setFieldRequirements(customRequirements);
			return undefined;
		}
		setFieldRequirements(loadPatientFieldRequirements());
		const controller = new AbortController();
		fetchPatientFieldRequirementsApi({ signal: controller.signal })
			.then((serverReqs) => {
				if (controller.signal.aborted || !serverReqs) return;
				savePatientFieldRequirements(serverReqs);
				setFieldRequirements(serverReqs);
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
					return;
				}
				clientLogger.warn(
					"[usePatientCreationState] Failed to hydrate patient field requirements from server; using cached requirements",
					err,
				);
			});
		return () => {
			controller.abort();
		};
	}, [isOpen, customRequirements]);

	const [advertisingSource, setAdvertisingSource] = useState<string>(
		patientAdministrativeProfileDraft.preferredAppointmentNote?.startsWith("src:")
			? patientAdministrativeProfileDraft.preferredAppointmentNote.replace("src:", "")
			: DEFAULT_ADVERTISING_SOURCE,
	);

	const [showDocFields, setShowDocFields] = useState(false);
	const [isEmergencyOrPrimary, setIsEmergencyOrPrimary] = useState(true);
	const [isSomaticNorm, setIsSomaticNorm] = useState(true);
	const [isChildManual, setIsChildManual] = useState(initialIsChild);

	const [parentRole, setParentRole] = useState<string>(
		patientAdministrativeProfileDraft.legalRepresentativeRelationship || "Мама",
	);
	const [parentName, setParentName] = useState<string>(
		patientAdministrativeProfileDraft.legalRepresentativeFullName || "",
	);
	const [parentPhone, setParentPhone] = useState<string>(
		patientAdministrativeProfileDraft.legalRepresentativePhone || "",
	);

	useEffect(() => {
		if (isOpen) {
			setParentRole(patientAdministrativeProfileDraft.legalRepresentativeRelationship || "Мама");
			setParentName(patientAdministrativeProfileDraft.legalRepresentativeFullName || "");
			setParentPhone(patientAdministrativeProfileDraft.legalRepresentativePhone || "");
		}
	}, [isOpen, patientAdministrativeProfileDraft]);

	const nameInputRef = useRef<HTMLInputElement>(null);

	const resetLocalState = useCallback(() => {
		setAdvertisingSource(DEFAULT_ADVERTISING_SOURCE);
		setShowDocFields(false);
		setIsEmergencyOrPrimary(true);
		setIsSomaticNorm(true);
		setIsChildManual(initialIsChild);
		setParentRole("Мама");
		setParentName("");
		setParentPhone("");
	}, [initialIsChild]);

	useEffect(() => {
		if (isOpen) {
			const timeout = setTimeout(() => nameInputRef.current?.focus(), 50);
			return () => clearTimeout(timeout);
		}
		return undefined;
	}, [isOpen]);

	useEffect(() => {
		if (!isOpen) return undefined;
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.preventDefault();
				onClose();
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [isOpen, onClose]);

	return {
		newPatientName, newPatientPhone, newPatientBirthDate, isPatientCreating,
		setNewPatientName, setNewPatientPhone, setNewPatientBirthDate, setSelectedPatientId,
		patientAdministrativeProfileDraft, setPatientAdministrativeProfileDraft,
		appLogic, patients, fieldRequirements, advertisingSource, setAdvertisingSource,
		showDocFields, setShowDocFields, isEmergencyOrPrimary, setIsEmergencyOrPrimary,
		isSomaticNorm, setIsSomaticNorm, isChildManual, setIsChildManual,
		parentRole, setParentRole, parentName, setParentName, parentPhone, setParentPhone,
		nameInputRef, initialBirthDate, resetLocalState,
	};
}
