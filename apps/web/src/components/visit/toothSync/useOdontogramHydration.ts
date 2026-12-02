import { useEffect, useRef, type MutableRefObject } from "react";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	generateSoapFromOdontogramFinding,
	generateSoapFromOdontogramStates,
} from "../../../lib/clinicalProtocols";
import {
	mergeMultiToothObjective,
	mergeMultiToothTreatmentPlan,
} from "../../../utils/clinicalTextSanitizer";
import { useVisitStore, type VisitToothUiState } from "../../../store/visitStore";
import {
	loadStoredTeethData,
	saveStoredTeethData,
} from "../../odontogram/odontogramStorage";
import type { ToothData } from "../../odontogram/ToothChart";
import { getDenteAuthHeaders } from "../../../lib/denteRequestHeaders";
import { toVisitToothUiState } from "./toothStateConverters.js";

interface UseOdontogramHydrationParams {
	patientId: string | null | undefined;
	visitNoteFormRef: MutableRefObject<Record<string, unknown> | null | undefined>;
	updateVisitNoteFieldRef: MutableRefObject<(field: string, value: string) => void>;
}

export function useOdontogramHydration({
	patientId,
	visitNoteFormRef,
	updateVisitNoteFieldRef,
}: UseOdontogramHydrationParams): void {
	const lastHydratedPatientRef = useRef<string | null>(null);

	useEffect(() => {
		if (!patientId || lastHydratedPatientRef.current === patientId) return;
		const previousPatientId = lastHydratedPatientRef.current;
		if (previousPatientId !== null && previousPatientId !== patientId) {
			useVisitStore.getState().resetVisitToothState();
			useVisitStore.getState().setCompletedServices([]);
		}

		const syncStateMap = (teeth: readonly ToothData[]) => {
			const stateMap: Record<string, VisitToothUiState> = {};
			for (const t of teeth) {
				const uiState = toVisitToothUiState(t.state);
				if (uiState !== "idle") stateMap[String(t.toothNumber)] = uiState;
			}
			useVisitStore.getState().setVisitToothStateByCode((prev) =>
				previousPatientId !== null && previousPatientId !== patientId ? stateMap : { ...prev, ...stateMap },
			);

			const diseasedTeeth = teeth.filter((t) => {
				const s = String(t.state || "").toLowerCase();
				return s !== "healthy" && s !== "" && s !== "0";
			});
			if (diseasedTeeth.length === 0) return;

			for (const dt of diseasedTeeth) {
				const soap = generateSoapFromOdontogramFinding({
					toothNumber: dt.toothNumber,
					state: dt.state,
					surfaces: dt.surfaces ? [...dt.surfaces] : undefined,
				});
				useVisitStore.getState().setVisitToothRecord(String(dt.toothNumber), {
					toothNumber: dt.toothNumber,
					state: toVisitToothUiState(dt.state),
					diagnosis: soap.diagnosisIcd10Label || soap.diagnosisTooth,
					diagnosisIcd10: soap.diagnosisIcd10,
					treatmentPlan: soap.treatmentDescription,
				});
			}

			const currentDiag = String(visitNoteFormRef.current?.diagnosis || "").trim();
			const isDiagBlankOrNorm =
				!currentDiag || currentDiag === "Z01.2" || currentDiag.includes("патологий не выявлено") || currentDiag.includes("Осмотр полости рта, патологий не выявлено");

			if (isDiagBlankOrNorm) {
				const gen = generateSoapFromOdontogramStates(
					diseasedTeeth.map((dt) => ({ toothNumber: dt.toothNumber, state: dt.state, surfaces: dt.surfaces ? [...dt.surfaces] : undefined })),
				);
				if (gen.diagnosisIcd10) updateVisitNoteFieldRef.current("diagnosis", gen.diagnosisIcd10);
				if (gen.statusLocalis) {
					const curObj = String(visitNoteFormRef.current?.objectiveStatus || "");
					updateVisitNoteFieldRef.current("objectiveStatus", mergeMultiToothObjective(curObj, gen.statusLocalis));
				}
				if (gen.treatmentDescription) {
					const curPlan = String(visitNoteFormRef.current?.treatmentPlan || "");
					updateVisitNoteFieldRef.current("treatmentPlan", mergeMultiToothTreatmentPlan(curPlan, gen.treatmentDescription));
				}
				if (gen.anamnesis) {
					const curComp = String(visitNoteFormRef.current?.complaint || visitNoteFormRef.current?.complaints || "").trim();
					if (!curComp || curComp.includes("активно не предъявляет")) updateVisitNoteFieldRef.current("complaint", gen.anamnesis);
				}
			}
		};

		const storedTeeth = loadStoredTeethData(patientId);
		if (storedTeeth && storedTeeth.length > 0) {
			syncStateMap(storedTeeth);
			lastHydratedPatientRef.current = patientId;
		} else {
			let fetchSucceeded = false;
			const controller = new AbortController();
			fetch(`/api/patients/${patientId}/tooth-states`, { headers: getDenteAuthHeaders(), signal: controller.signal })
				.then(async (res) => {
					if (!res.ok) {
						clientLogger.error("Failed to fetch tooth states", { status: res.status }, { module: "useOdontogramHydration" });
						showToast("Не удалось загрузить зубную формулу пациента", "error");
						return;
					}
					let rawJson: unknown = null;
					try {
						rawJson = await res.json();
					} catch (parseErr) {
						clientLogger.warn("Failed to parse tooth states JSON", parseErr, { module: "useOdontogramHydration" });
					}
					const rootObj = typeof rawJson === "object" && rawJson !== null ? rawJson : null;
					const isSuccess = Boolean(rootObj && "success" in rootObj && rootObj.success);
					const rawStates = rootObj && "states" in rootObj && Array.isArray(rootObj.states) ? rootObj.states : null;
					if (isSuccess && rawStates) {
						const validStates = rawStates.filter(
							(item): item is ToothData => typeof item === "object" && item !== null && "toothNumber" in item,
						);
						if (validStates.length > 0) {
							saveStoredTeethData(patientId, validStates);
							syncStateMap(validStates);
						}
						fetchSucceeded = true;
					}
				})
				.catch((err) => {
					if (err?.name !== "AbortError") {
						clientLogger.error("Error fetching tooth states", err, { module: "useOdontogramHydration" });
						showToast("Не удалось загрузить зубную формулу пациента", "error");
					}
				})
				.finally(() => {
					if (fetchSucceeded) {
						lastHydratedPatientRef.current = patientId;
					}
				});
			return () => { controller.abort(); };
		}
	}, [patientId, visitNoteFormRef, updateVisitNoteFieldRef]);
}
