import { useCallback, useEffect, useRef, useState } from "react";
import { getErrorStatus, HttpResponseError, isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { actionFailureToast } from "../../../lib/panelStateText";
import { fetchPatientFamilyGroupRawApi } from "../../../services/patientsApi";
import { logger } from "../../../utils/logger";
import { showToast } from "../../GlobalToast";
import type { FamilyGroupData } from "../familyWidget/familyWidgetTypes";

export interface PatientFamilyAppLogic {
	auth?: {
		denteClinicalReadHeaders: () => HeadersInit;
	};
}

function parseFamilyGroupData(raw: unknown): FamilyGroupData | null {
	const data = unwrapApiEnvelope(raw);
	if (!isPlainRecord(data) || typeof data.id !== "string" || typeof data.name !== "string") {
		return null;
	}
	const rawMembers = Array.isArray(data.members) ? data.members : [];
	const members: FamilyGroupData["members"] = [];
	for (const entry of rawMembers) {
		if (!isPlainRecord(entry)) continue;
		members.push({
			...(typeof entry.id === "string" ? { id: entry.id } : {}),
			...(typeof entry.patientId === "string" ? { patientId: entry.patientId } : {}),
			...(typeof entry.fullName === "string" ? { fullName: entry.fullName } : {}),
			...(typeof entry.patientName === "string" ? { patientName: entry.patientName } : {}),
			...(typeof entry.phone === "string" || entry.phone === null ? { phone: entry.phone } : {}),
			...(typeof entry.role === "string" ? { role: entry.role } : {}),
			...(typeof entry.individualBalanceRub === "number" ? { individualBalanceRub: entry.individualBalanceRub } : {}),
		});
	}
	return {
		id: data.id,
		name: data.name,
		...(typeof data.balance === "number" || typeof data.balance === "string" ? { balance: data.balance } : {}),
		...(typeof data.sharedBalanceRub === "number" ? { sharedBalanceRub: data.sharedBalanceRub } : {}),
		...(typeof data.headPatientId === "string" || data.headPatientId === null ? { headPatientId: data.headPatientId } : {}),
		members,
	};
}

export function usePatientFamilyLoader(
	selectedPatientId: string | null | undefined,
	appLogic?: PatientFamilyAppLogic | null | undefined,
) {
	const [familyData, setFamilyData] = useState<FamilyGroupData | null>(null);
	const [familyLoadFailure, setFamilyLoadFailure] = useState<{ status: number | null } | null>(null);
	const selectedPatientIdRef = useRef(selectedPatientId);
	selectedPatientIdRef.current = selectedPatientId;

	const loadFamily = useCallback(() => {
		if (!selectedPatientId) {
			setFamilyData(null);
			setFamilyLoadFailure(null);
			return;
		}
		const requestedPatientId = selectedPatientId;
		const headers = appLogic?.auth ? appLogic.auth.denteClinicalReadHeaders() : undefined;
		fetchPatientFamilyGroupRawApi(requestedPatientId, { headers })
			.then((res) => {
				if (selectedPatientIdRef.current !== requestedPatientId) return;
				if (!res.notFound) {
					const family = parseFamilyGroupData(res.payload);
					setFamilyData(family);
					setFamilyLoadFailure(null);
					return;
				}
				setFamilyData(null);
				setFamilyLoadFailure(null);
			})
			.catch((err: unknown) => {
				logger.error(err);
				const status = err instanceof HttpResponseError ? err.status : getErrorStatus(err);
				if (err instanceof HttpResponseError) {
					if (selectedPatientIdRef.current !== requestedPatientId) return;
					setFamilyData(null);
					setFamilyLoadFailure({ status });
					return;
				}
				showToast(actionFailureToast("Ошибка загрузки семьи", status), "error");
				if (selectedPatientIdRef.current !== requestedPatientId) return;
				setFamilyData(null);
				setFamilyLoadFailure({ status: null });
			});
	}, [selectedPatientId, appLogic]);

	useEffect(() => {
		setFamilyData(null);
		setFamilyLoadFailure(null);
		loadFamily();
	}, [loadFamily]);

	return { familyData, familyLoadFailure, loadFamily };
}
