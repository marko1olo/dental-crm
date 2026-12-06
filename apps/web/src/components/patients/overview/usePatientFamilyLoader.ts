import { useCallback, useEffect, useRef, useState } from "react";
import { getErrorStatus, isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { actionFailureToast } from "../../../lib/panelStateText";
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
		const headers = appLogic?.auth ? appLogic.auth.denteClinicalReadHeaders() : denteClinicalReadHeaders();
		fetch(`/api/finance/family/patient/${requestedPatientId}`, { headers })
			.then(async (res) => {
				if (selectedPatientIdRef.current !== requestedPatientId) return;
				if (res.ok) {
					let raw: unknown = null;
					try {
						raw = await res.json();
					} catch (err: unknown) {
						logger.error(err);
						const status = getErrorStatus(err);
						showToast(actionFailureToast("Ошибка чтения ответа", status), "error");
						setFamilyData(null);
						setFamilyLoadFailure({ status: res.status });
						return;
					}
					const family = parseFamilyGroupData(raw);
					setFamilyData(family);
					setFamilyLoadFailure(null);
					return;
				}
				setFamilyData(null);
				setFamilyLoadFailure(res.status === 404 ? null : { status: res.status });
			})
			.catch((err: unknown) => {
				logger.error(err);
				const status = getErrorStatus(err);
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
