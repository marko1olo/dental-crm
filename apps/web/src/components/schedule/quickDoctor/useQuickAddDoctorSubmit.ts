/**
 * useQuickAddDoctorSubmit.ts — Form submission logic and chair persistence for QuickAddDoctorModal.
 */

import { useState } from "react";
import type { DentalSpecialty } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { quickCreateScheduleDoctor } from "../../../services/scheduleApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { buildOrgScopedStorageKey } from "../../../lib/orgScope";
import { safeLocalStorageGetJson, safeLocalStorageSetJson } from "../../../lib/safeLocalStorage";
import {
	QUICK_DOCTOR_SPECIALTIES,
	formatDoctorShortName,
	type QuickAddDoctorData,
	type QuickAddDoctorModalProps,
} from "./quickDoctorTypes";

interface UseQuickAddDoctorSubmitParams {
	fullName: string;
	specialty: DentalSpecialty;
	phone: string;
	preferredChairId: string;
	selectedColor: string;
	defaultDoctorName: string;
	onAddDoctor?: QuickAddDoctorModalProps["onAddDoctor"];
	onDoctorAdded?: QuickAddDoctorModalProps["onDoctorAdded"];
	onClose: () => void;
}

export interface ExecuteQuickAddDoctorParams {
	readonly fullName: string;
	readonly specialty: DentalSpecialty;
	readonly phone: string;
	readonly preferredChairId: string;
	readonly selectedColor: string;
	readonly defaultDoctorName: string;
	readonly onAddDoctor?: QuickAddDoctorModalProps["onAddDoctor"];
	readonly onDoctorAdded?: QuickAddDoctorModalProps["onDoctorAdded"];
	readonly onClose: () => void;
}

export async function executeQuickAddDoctorSubmit(
	params: ExecuteQuickAddDoctorParams,
): Promise<QuickAddDoctorData | null> {
	const {
		fullName, specialty, phone, preferredChairId, selectedColor, defaultDoctorName,
		onAddDoctor, onDoctorAdded, onClose,
	} = params;

	const finalName = fullName.trim() || defaultDoctorName;
	const shortName = formatDoctorShortName(finalName);
	const defaultSpecialty: { id: DentalSpecialty; label: string } =
		QUICK_DOCTOR_SPECIALTIES[0] ?? { id: "therapist", label: "Терапевт" };
	const specialtyOption = QUICK_DOCTOR_SPECIALTIES.find((s) => s.id === specialty) ?? defaultSpecialty;

	if (!fullName.trim()) {
		showToast(`Имя не указано. Заведено имя «${finalName}»`, "info", 3500);
	}

	const docId = `doc-quick-${Date.now()}`;
	const finalPreferredChairId = preferredChairId.trim() || null;

	const doctorData: QuickAddDoctorData = {
		id: docId, fullName: finalName, name: finalName, shortName, specialty,
		specialtyLabel: specialtyOption.label, phone: phone.trim() || null,
		preferredChairId: finalPreferredChairId, color: selectedColor, role: "doctor", active: true,
	};

	if (typeof window !== "undefined" && finalPreferredChairId) {
		const prefKey = buildOrgScopedStorageKey("dente_doctor_preferred_chairs");
		const storedMap = safeLocalStorageGetJson<Record<string, string>>(prefKey, {});
		storedMap[docId] = finalPreferredChairId;
		safeLocalStorageSetJson(prefKey, storedMap, true);

		const chairDefaultKey = buildOrgScopedStorageKey("dente_chair_default_doctors");
		const chairDefaultMap = safeLocalStorageGetJson<Record<string, string>>(chairDefaultKey, {});
		chairDefaultMap[finalPreferredChairId] = docId;
		safeLocalStorageSetJson(chairDefaultKey, chairDefaultMap, true);
	}

	try {
		const addDoctorFn = onAddDoctor || onDoctorAdded;
		if (addDoctorFn) {
			await Promise.resolve(addDoctorFn(doctorData));
		} else if (typeof fetch === "function") {
			await quickCreateScheduleDoctor({
				fullName: finalName,
				role: "doctor",
				specialties: [specialty],
				phone: phone.trim() || null,
			});
		}

		showToast(`Врач ${shortName} добавлен и доступен в расписании`, "success", 4000);
		onClose();
		return doctorData;
	} catch (err) {
		clientLogger.warn("[useQuickAddDoctorSubmit] Не удалось добавить врача:", err);
		showToast(err instanceof Error ? err.message : "Не удалось добавить врача на сервере", "error", 4000);
		return null;
	}
}

export function useQuickAddDoctorSubmit({
	fullName, specialty, phone, preferredChairId, selectedColor, defaultDoctorName,
	onAddDoctor, onDoctorAdded, onClose,
}: UseQuickAddDoctorSubmitParams) {
	const [isSubmitting, setIsSubmitting] = useState(false);

	const handleSubmit = async (e?: React.FormEvent) => {
		if (e) e.preventDefault();
		if (isSubmitting) return;

		setIsSubmitting(true);
		try {
			await executeQuickAddDoctorSubmit({
				fullName, specialty, phone, preferredChairId, selectedColor, defaultDoctorName,
				onAddDoctor, onDoctorAdded, onClose,
			});
		} finally {
			setIsSubmitting(false);
		}
	};

	return { isSubmitting, setIsSubmitting, handleSubmit };
}
