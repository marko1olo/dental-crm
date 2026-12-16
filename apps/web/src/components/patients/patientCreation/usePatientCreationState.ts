import { useEffect, useRef, useState } from "react";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { usePatientStore } from "../../../store/patientStore";
import {
	fetchPatientFieldRequirementsFromServer,
	loadPatientFieldRequirements,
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
	const patientStore = usePatientStore(useShallow((s) => s));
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

	// R34 FR-5: источник правды для формы — СЕРВЕР (GET /api/marketing/patient-field-requirements),
	// а не localStorage этого устройства. localStorage остаётся только зеркалом/офлайн-fallback:
	// правки с другого устройства применяются при каждом открытии формы без ручной перезаписи кэша.
	// Серверный ответ парсится схемой целиком (5 полей, включая requireIdentityDocument) —
	// заодно закрыт R34 FR-7 (раньше ручной merge по 4 ключам терял пятое).
	useEffect(() => {
		if (!isOpen || customRequirements) return undefined;
		let isMounted = true;
		void fetchPatientFieldRequirementsFromServer().then((serverRequirements) => {
			if (isMounted) setFieldRequirements(serverRequirements);
		});
		return () => {
			isMounted = false;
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
		nameInputRef, initialBirthDate,
	};
}
