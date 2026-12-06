import { getErrorStatus, isPlainRecord } from "../../../lib/apiResponseHandler";
import { usePatientStore } from "../../../store/patientStore";
import { showToast } from "../../GlobalToast";
import {
	EMERGENCY_APPOINTMENT_REASON,
	EMERGENCY_PATIENT_FALLBACK_NAME,
	ROUTINE_APPOINTMENT_REASON,
	syncCreationDraftsToStore,
	TOAST_PATIENT_CREATED_VISIT,
	TOAST_SPECIFY_NAME_OR_EMERGENCY,
} from "./constants";
import type { UsePatientCreationActionsParams } from "./usePatientCreationActions";

export async function executePatientCreateAndVisit(
	params: UsePatientCreationActionsParams,
	options?: { allowDuplicate?: boolean },
) {
	const {
		isPatientCreating,
		newPatientName,
		isEmergencyOrPrimary,
		setNewPatientName,
		advertisingSource,
		isChild,
		parentRole,
		parentName,
		parentPhone,
		isSomaticNorm,
		createPatient,
		setDuplicateConflict,
		onClose,
		appLogic,
	} = params;

	if (isPatientCreating) return;
	let effectiveName = newPatientName.trim();
	if (!effectiveName) {
		if (isEmergencyOrPrimary) {
			effectiveName = EMERGENCY_PATIENT_FALLBACK_NAME;
			setNewPatientName(effectiveName);
			usePatientStore.getState().setNewPatientName(effectiveName);
		} else {
			showToast(TOAST_SPECIFY_NAME_OR_EMERGENCY, "warning");
			return;
		}
	} else {
		usePatientStore.getState().setNewPatientName(effectiveName);
	}
	try {
		syncCreationDraftsToStore(usePatientStore.getState(), {
			advertisingSource,
			isChild,
			parentRole,
			parentName,
			parentPhone,
			isSomaticNorm,
		});
		const created = await createPatient(options);
		if (created === null) return;
		setDuplicateConflict(null);
		onClose();

		const targetId = typeof created === "object" && created !== null && "id" in created && typeof created.id === "string"
			? created.id
			: usePatientStore.getState().selectedPatientId;
		if (targetId) {
			usePatientStore.getState().setSelectedPatientId(targetId);
			if (isPlainRecord(appLogic) && typeof appLogic.handleOpenVisitForPatient === "function") {
				await Promise.resolve(
					Reflect.apply(appLogic.handleOpenVisitForPatient, appLogic, [
						targetId,
						{
							chiefComplaint: isEmergencyOrPrimary ? EMERGENCY_APPOINTMENT_REASON : ROUTINE_APPOINTMENT_REASON,
							isEmergency: isEmergencyOrPrimary,
						},
					]),
				);
			} else if (isPlainRecord(appLogic) && typeof appLogic.setActiveTab === "function") {
				appLogic.setActiveTab("visits");
			}
			showToast(TOAST_PATIENT_CREATED_VISIT, "success");
		}
	} catch (err: unknown) {
		const status = getErrorStatus(err);
		const rawDup = isPlainRecord(err) && isPlainRecord(err.duplicateData) ? err.duplicateData : null;
		if (status === 409 || rawDup) {
			setDuplicateConflict(
				rawDup && typeof rawDup.message === "string"
					? {
							message: rawDup.message,
							...(typeof rawDup.existingPatientId === "string" ? { existingPatientId: rawDup.existingPatientId } : {}),
							...(typeof rawDup.isNameOnlyDuplicate === "boolean" ? { isNameOnlyDuplicate: rawDup.isNameOnlyDuplicate } : {}),
						}
					: null,
			);
		}
	}
}
