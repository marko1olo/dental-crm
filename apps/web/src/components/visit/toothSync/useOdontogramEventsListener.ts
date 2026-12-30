import { useEffect } from "react";
import { generateSoapFromOdontogramFinding } from "../../../lib/clinicalProtocols";
import { useVisitStore, type VisitToothUiState } from "../../../store/visitStore";
import {
	inferProcedureServiceFromStamp,
	toVisitToothUiState,
} from "./toothStateConverters.js";
import { emitClinicEvent, onClinicEvent } from "../../../lib/clinicEventBus";

export function useOdontogramEventsListener(patientId: string | null | undefined): void {
	useEffect(() => {
		return onClinicEvent("odontogram:update", (rawDetail) => {
			if (!rawDetail || typeof rawDetail !== "object") return;
			const detail = rawDetail as {
				patientId?: string;
				states?: Array<{ toothNumber: number; state: string; surfaces?: string[] }>;
				teethData?: Array<{ toothNumber: number; state: string; surfaces?: string[] }>;
				teeth?: Array<{ toothNumber: number; state: string; surfaces?: string[] }>;
			};
			const list = detail.states || detail.teethData || detail.teeth;
			if (!list || !Array.isArray(list)) return;
			if (detail.patientId && patientId && detail.patientId !== patientId) return;

			const nextStates: Record<string, VisitToothUiState> = {};
			for (const t of list) {
				const uiState = toVisitToothUiState(t.state);
				nextStates[String(t.toothNumber)] = uiState;
				if (uiState !== "idle") {
					const soap = generateSoapFromOdontogramFinding({ toothNumber: t.toothNumber, state: t.state, surfaces: t.surfaces });
					useVisitStore.getState().setVisitToothRecord(String(t.toothNumber), {
						toothNumber: t.toothNumber, state: uiState,
						diagnosis: soap.diagnosisIcd10Label || soap.diagnosisTooth,
						diagnosisIcd10: soap.diagnosisIcd10, treatmentPlan: soap.treatmentDescription,
					});
				} else {
					useVisitStore.getState().clearVisitToothRecord(String(t.toothNumber));
				}
			}
			if (Object.keys(nextStates).length > 0) {
				useVisitStore.getState().setVisitToothStateByCode((prev) => ({ ...prev, ...nextStates }));
			}
		});
	}, [patientId]);

	useEffect(() => {
		return onClinicEvent("odontogram:update-tooth", (rawDetail) => {
			if (!rawDetail || typeof rawDetail !== "object") return;
			const detail = rawDetail as {
				toothNumber?: number | string;
				state?: string;
				surfaces?: string[];
				isTreatmentPerformedToday?: boolean;
			};
			if (!detail.toothNumber || !detail.state) return;
			const code = String(detail.toothNumber);
			const num = Number(code);
			const uiState = toVisitToothUiState(detail.state);
			useVisitStore.getState().setToothState(code, uiState);

			if (uiState !== "idle") {
				const soap = generateSoapFromOdontogramFinding({ toothNumber: num, state: detail.state, surfaces: detail.surfaces });
				useVisitStore.getState().setVisitToothRecord(code, {
					toothNumber: num, state: uiState,
					diagnosis: soap.diagnosisIcd10Label || soap.diagnosisTooth,
					diagnosisIcd10: soap.diagnosisIcd10, treatmentPlan: soap.treatmentDescription,
				});

				// [CLN-02]: Добавляем услугу в счёт ТОЛЬКО если это выполненное сегодня лечение,
				// а не первичный осмотр и фиксация анамнеза (старые пломбы и коронки — 0 ₽)
				if (detail.isTreatmentPerformedToday) {
					const matching = inferProcedureServiceFromStamp(detail.state, num);
					if (matching) {
						const isUnpriced =
							matching.requiresManualPricing === true ||
							matching.priceRub === null;
						emitClinicEvent("billing:add-services-to-invoice", {
							services: [{
								id: matching.id, name: matching.title, title: matching.title,
								code: matching.code804n, code804n: matching.code804n,
								...(isUnpriced
									? { requiresManualPricing: true }
									: { price: matching.priceRub, priceRub: matching.priceRub }),
								toothNumber: num, toothCode: String(num),
							}],
						});
					}
				}
			} else {
				useVisitStore.getState().clearVisitToothRecord(code);
			}
		});
	}, []);
}
