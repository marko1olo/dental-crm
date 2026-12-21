/**
 * usePrescriptionWorkspaceState.ts — Canonical SSOT State & Clinical Logic Hook
 * DENTE Dental CRM (Doctor Autonomy Mandates 8e, 8n, 8x, 8y & Apple HIG).
 * Strictly 150–250 lines Sweet Spot (Mandate 8b). Zero decree numbers in UI.
 */

import { useState, useMemo, useCallback } from "react";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard } from "../../ui/CopyableValue";
import { clientLogger } from "../../../services/logging/clientLogger";
import { useDocumentBrandingStore } from "../../../store/documentBrandingStore";
import {
	CANONICAL_DENTAL_DRUGS,
	findDrugById,
	formatSoapPrescriptionText,
	type DentalOutpatientDrug,
	type DentalFastPrescriptionSet,
} from "../prescriptionCatalogData";
import {
	savePrescriptionToBackend,
	type CreatePrescriptionApiPayload,
} from "../prescriptionApiClient";
import { formatPatientPrescriptionMemo } from "../generator/prescriptionEngine";
import { DENTAL_MEDICATIONS_CATALOG } from "../generator/prescriptionPresets";

export interface UsePrescriptionWorkspaceStateParams {
	readonly patient?: {
		readonly id?: string | undefined;
		readonly fullName?: string | undefined;
		readonly name?: string | undefined;
		readonly birthDate?: string | undefined;
		readonly cardNumber?: string | undefined;
		readonly medicalCardNumber?: string | undefined;
		readonly allergies?: readonly string[] | string | undefined;
		readonly chronicDiseases?: readonly string[] | string | undefined;
	} | null | undefined;
	readonly patientName?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly doctorSpecialty?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly clinicAddress?: string | undefined;
	readonly clinicPhone?: string | undefined;
	readonly clinicOgrn?: string | undefined;
	readonly diary?: {
		readonly diagnosisIcd10?: string | undefined;
		readonly anamnesisVitae?: string | undefined;
		readonly notes?: string | undefined;
	} | undefined;
	readonly allergies?: readonly string[] | string | undefined;
	readonly initialSelectedDrugIds?: readonly string[] | undefined;
	readonly onInsertToDiary?: ((rxText: string) => void) | undefined;
	readonly onPrint?: (() => void) | undefined;
	readonly onSave?: ((savedRx: unknown) => void) | undefined;
	readonly onClose: () => void;
}

export function usePrescriptionWorkspaceState({
	patient,
	patientName: propPatientName,
	doctorName: propDoctorName,
	doctorSpecialty: propDoctorSpecialty,
	clinicName: propClinicName,
	clinicAddress: propClinicAddress,
	clinicPhone: propClinicPhone,
	clinicOgrn: propClinicOgrn,
	diary,
	allergies,
	initialSelectedDrugIds,
	onInsertToDiary,
	onPrint,
	onSave,
	onClose,
}: UsePrescriptionWorkspaceStateParams) {
	const brandingClinicName = useDocumentBrandingStore((s) => s.clinicName);
	const brandingClinicAddress = useDocumentBrandingStore((s) => s.clinicAddress);
	const brandingClinicPhone = useDocumentBrandingStore((s) => s.clinicPhone);
	const brandingClinicOgrn = useDocumentBrandingStore((s) => s.clinicOgrn);

	const clinicName = (propClinicName ?? brandingClinicName ?? "").trim();
	const clinicAddress = (propClinicAddress ?? brandingClinicAddress ?? "").trim();
	const clinicPhone = (propClinicPhone ?? brandingClinicPhone ?? "").trim();
	const clinicOgrn = (propClinicOgrn ?? brandingClinicOgrn ?? "").trim();
	const doctorName = (propDoctorName ?? "").trim();
	const doctorSpecialty = (propDoctorSpecialty ?? "").trim();

	const patientName = (propPatientName || patient?.fullName || patient?.name || "").trim();
	const patientCard = (patient?.cardNumber || patient?.medicalCardNumber || "").trim();
	const patientBirthDate = (patient?.birthDate || "").trim();

	const [formType, setFormType] = useState<"standard" | "special">("standard");
	const [mobileTab, setMobileTab] = useState<"catalog" | "preview">("catalog");
	const [isMemoCopied, setIsMemoCopied] = useState(false);
	const [isInsertedToDiary, setIsInsertedToDiary] = useState(false);

	const [selectedDrugs, setSelectedDrugs] = useState<DentalOutpatientDrug[]>(() => {
		if (initialSelectedDrugIds !== undefined) {
			const list: DentalOutpatientDrug[] = [];
			for (const id of initialSelectedDrugIds) {
				const found = findDrugById(id);
				if (found && !list.some((d) => d.id === found.id)) list.push(found);
			}
			return list;
		}
		return [CANONICAL_DENTAL_DRUGS[0], CANONICAL_DENTAL_DRUGS[3], CANONICAL_DENTAL_DRUGS[6]].filter(
			(d): d is DentalOutpatientDrug => Boolean(d),
		);
	});

	// Non-blocking passive allergy check (Mandates 8e & 8y)
	const rawAllergies = useMemo(() => {
		const arr: string[] = [];
		if (Array.isArray(allergies)) arr.push(...allergies);
		else if (typeof allergies === "string") arr.push(allergies);
		if (Array.isArray(patient?.allergies)) arr.push(...patient.allergies);
		else if (typeof patient?.allergies === "string") arr.push(patient.allergies);
		return arr.join(" ").toLowerCase();
	}, [allergies, patient?.allergies]);

	const hasPenicillinAllergy =
		rawAllergies.includes("пенициллин") || rawAllergies.includes("амоксициллин");
	const hasNsaidAllergy =
		rawAllergies.includes("нпвс") ||
		rawAllergies.includes("аспирин") ||
		rawAllergies.includes("ибупрофен");
	const isPenicillinSelected = selectedDrugs.some(
		(d) => d.category === "antibiotic" && d.id.includes("amoxi"),
	);
	const isNsaidSelected = selectedDrugs.some((d) => d.category === "nsaid");

	const patientAllergiesText = useMemo(() => {
		if (Array.isArray(allergies) && allergies.length > 0) return allergies.join(", ");
		if (typeof allergies === "string" && allergies.trim()) return allergies.trim();
		if (Array.isArray(patient?.allergies) && patient.allergies.length > 0)
			return patient.allergies.join(", ");
		if (typeof patient?.allergies === "string" && patient.allergies.trim())
			return patient.allergies.trim();
		return "";
	}, [allergies, patient?.allergies]);

	const handleSelectFastSet = useCallback((set: DentalFastPrescriptionSet) => {
		const newDrugs: DentalOutpatientDrug[] = [];
		for (const id of set.drugIds) {
			const found = findDrugById(id);
			if (found) newDrugs.push(found);
		}
		setSelectedDrugs(newDrugs);
	}, []);

	const handleAddDrug = useCallback((drug: DentalOutpatientDrug) => {
		setSelectedDrugs((prev) => (prev.some((d) => d.id === drug.id) ? prev : [...prev, drug]));
	}, []);

	const handleRemoveDrug = useCallback((id: string) => {
		setSelectedDrugs((prev) => prev.filter((d) => d.id !== id));
	}, []);

	const handleClearDrugs = useCallback(() => {
		setSelectedDrugs([]);
	}, []);

	const handleCopyPatientMemo = useCallback(() => {
		if (selectedDrugs.length === 0) {
			showToast("Выберите хотя бы один препарат", "warning");
			return;
		}
		const memoMeds = selectedDrugs.map((d) => {
			const foundInGen = DENTAL_MEDICATIONS_CATALOG.find((m) => m.id === d.id);
			if (foundInGen) return foundInGen;
			return {
				id: d.id,
				tradeNameRu: d.tradeName,
				activeSubstanceRu: d.activeSubstanceRu,
				dosageRu: d.dosageRu,
				formRu: d.formRu,
				signaRu: d.signaRussian,
			};
		});
		const memo = formatPatientPrescriptionMemo({
			clinicName,
			clinicPhone,
			patientName,
			doctorName,
			medications: memoMeds,
		});
		void copyToClinicClipboard(memo).then((ok) => {
			if (ok) {
				showToast(
					"Схема приёма лекарств скопирована для отправки пациенту в мессенджер",
					"success",
				);
				setIsMemoCopied(true);
			} else {
				showToast("Не удалось скопировать схему приёма лекарств", "warning");
			}
		});
	}, [clinicName, clinicPhone, patientName, doctorName, selectedDrugs]);

	const handlePrint = useCallback(() => {
		if (onPrint) onPrint();
		else if (typeof window !== "undefined") window.print();
	}, [onPrint]);

	// Primary CTA Action: Issue Prescription, Save to Fastify API, and Insert to Diary (Mandates 8am, 8e)
	const handleIssueAndInsert = useCallback(async () => {
		const rxText = formatSoapPrescriptionText(selectedDrugs);
		if (onInsertToDiary) onInsertToDiary(rxText);

		const resolvedPatientId = patient?.id?.trim();
		if (!resolvedPatientId) {
			if (onInsertToDiary) {
				setIsInsertedToDiary(true);
				showToast(
					"Рецепт внесён в медицинскую карту приёма",
					"success",
				);
				setTimeout(() => {
					setIsInsertedToDiary(false);
					onClose();
				}, 800);
			} else {
				showToast(
					"Не выбран пациент для сохранения рецепта в реестре",
					"warning",
				);
			}
			return;
		}

		try {
			const payload: CreatePrescriptionApiPayload = {
				patientId: resolvedPatientId,
				prescribingDoctorId: null,
				formType: formType === "special" ? "form_148_1_u_88" : "form_107_1_u",
				validityPeriod: "days_60",
				clinicalDiagnosisMkb10: diary?.diagnosisIcd10 || "K04.0",
				clinicalDiagnosisDescription:
					diary?.notes || "Острый пульпит / периодонтит",
				items: selectedDrugs.map((d) => ({
					innLatin: d.latinName.split("\n")[0] || d.tradeName,
					dosageFormLatin: d.formRu || "",
					dosageDoseConcentration: d.dosageRu || "",
					dispenseInstructionLatin: d.dispenseLatin || "",
					signatureDirectionRussian: d.signaRussian || "",
					tradeName: d.tradeName,
				})),
			};
			const res = await savePrescriptionToBackend(payload);
			if (onSave) onSave(res);
			setIsInsertedToDiary(true);
			showToast(
				"Рецепт выписан и внесен в медицинскую карту приёма",
				"success",
			);
			setTimeout(() => {
				setIsInsertedToDiary(false);
				onClose();
			}, 800);
		} catch (err) {
			clientLogger.warn("[usePrescriptionWorkspaceState] Failed to save prescription to backend:", err);
			showToast(
				err instanceof Error ? err.message : "Не удалось сохранить рецепт на сервере",
				"error",
			);
		}
	}, [
		selectedDrugs,
		onInsertToDiary,
		patient?.id,
		formType,
		diary?.diagnosisIcd10,
		diary?.notes,
		onSave,
		onClose,
	]);

	return {
		patientName,
		patientCard,
		patientBirthDate,
		doctorName,
		doctorSpecialty,
		clinicName,
		clinicAddress,
		clinicPhone,
		clinicOgrn,
		formType,
		setFormType,
		mobileTab,
		setMobileTab,
		isMemoCopied,
		isInsertedToDiary,
		selectedDrugs,
		hasPenicillinAllergy,
		hasNsaidAllergy,
		isPenicillinSelected,
		isNsaidSelected,
		patientAllergiesText,
		handleSelectFastSet,
		handleAddDrug,
		handleRemoveDrug,
		handleClearDrugs,
		handleCopyPatientMemo,
		handlePrint,
		handleIssueAndInsert,
	};
}
