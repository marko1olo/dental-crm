import { useState } from "react";
import { patientSchema, type Dashboard, type Patient } from "@dental/shared";
import type { IncomingCallPayload } from "../../../store/telephonyTypes";
import type { UseIncomingCallDataResult } from "../useIncomingCallData";
import type { AppLogicContextValue } from "../../../contexts/AppLogicContext";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { createPatientRecord, PatientConflictError } from "../../../services/patientsApi";
import { usePatientStore } from "../../../store/patientStore";
import { useTelephonyStore } from "../../../store/telephonyStore";
import { showToast } from "../../GlobalToast";
import { captureLeadFromIncomingCall } from "../telephonyAttribution";
import { clientLogger } from "../../../services/logging/clientLogger";

export function useDrawerPatientIntake(params: {
	currentCall: IncomingCallPayload | null;
	callData: UseIncomingCallDataResult;
	ctx: AppLogicContextValue | null | undefined;
}) {
	const { currentCall, callData, ctx } = params;
	const triggerIncomingCall = useTelephonyStore((s) => s.triggerIncomingCall);
	const setSelectedPatientId = usePatientStore((s) => s.setSelectedPatientId);

	const [newPatientNameInput, setNewPatientNameInput] = useState("");
	const [isCreatingPatient, setIsCreatingPatient] = useState(false);
	const [isCapturingLead, setIsCapturingLead] = useState(false);

	const handleQuickCreatePatient = async (customName?: string) => {
		if (!currentCall?.phone || isCreatingPatient) return;
		setIsCreatingPatient(true);
		try {
			const entered = typeof customName === "string" ? customName : newPatientNameInput;
			const targetName = entered.trim() || `Пациент ${callData.formattedPhone}`;
			const createdRaw = await createPatientRecord({
				fullName: targetName,
				phone: currentCall.phone,
			});
			const parsed = patientSchema.safeParse(createdRaw);
			const createdId = parsed.success
				? parsed.data.id
				: typeof createdRaw.id === "string"
					? createdRaw.id
					: "";
			const patientFullName = parsed.success
				? parsed.data.fullName
				: typeof createdRaw.fullName === "string" && createdRaw.fullName.trim()
					? createdRaw.fullName
					: targetName;

			if (!createdId) {
				showToast("Не удалось определить идентификатор созданного пациента", "error");
				return;
			}

			setSelectedPatientId(createdId);
			setNewPatientNameInput("");
			const active = useTelephonyStore.getState().activeCall;
			if (active) {
				triggerIncomingCall({ ...active, patientId: createdId, patientName: patientFullName });
			}
			if (ctx?.setDashboard && parsed.success) {
				const createdPatient: Patient = parsed.data;
				ctx.setDashboard((curr: Dashboard | null) =>
					curr
						? {
								...curr,
								patients: [
									createdPatient,
									...curr.patients.filter((p: Patient) => p.id !== createdPatient.id),
								],
							}
						: null,
				);
			}
			showToast(`Создана медкарта: ${patientFullName} (${callData.formattedPhone})`, "success");
		} catch (err: unknown) {
			if (err instanceof PatientConflictError && err.status === 409) {
				const dup = isPlainRecord(err.duplicateData) ? err.duplicateData : null;
				const existingObj = dup && isPlainRecord(dup.existingPatient) ? dup.existingPatient : null;
				const existingId =
					(dup && typeof dup.existingPatientId === "string" ? dup.existingPatientId : "") ||
					(existingObj && typeof existingObj.id === "string" ? existingObj.id : "");
				const existingName =
					(existingObj && typeof existingObj.fullName === "string" && existingObj.fullName.trim()
						? existingObj.fullName
						: "") || "существующий пациент";
				if (existingId) {
					setSelectedPatientId(existingId);
					setNewPatientNameInput("");
					const active = useTelephonyStore.getState().activeCall;
					if (active) {
						triggerIncomingCall({ ...active, patientId: existingId, patientName: existingName });
					}
					showToast(`Привязана существующая карта: ${existingName} (${callData.formattedPhone})`, "info");
					return;
				}
			}
			clientLogger.warn("[useDrawerPatientIntake] Quick create patient failed:", err);
			showToast(err instanceof Error ? err.message : "Не удалось сохранить пациента", "error");
		} finally {
			setIsCreatingPatient(false);
		}
	};

	const handleCaptureLead = async () => {
		if (!currentCall || isCapturingLead) return;
		setIsCapturingLead(true);
		try {
			const res = await captureLeadFromIncomingCall(currentCall, { customName: newPatientNameInput });
			showToast(res.message, res.success ? "success" : "error");
		} finally {
			setIsCapturingLead(false);
		}
	};

	return {
		newPatientNameInput, setNewPatientNameInput, isCreatingPatient, isCapturingLead,
		handleQuickCreatePatient, handleCaptureLead,
	};
}
