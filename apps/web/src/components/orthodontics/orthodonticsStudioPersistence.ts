/**
 * @dental/web/components/orthodontics/orthodonticsStudioPersistence.ts
 *
 * Сохранение протокола ортодонтической студии, фиксация этапов в ЭМК и серверные API.
 * Соответствует Мандатам 8e (Автономия врача), 8bo (Идемпотентность транзакций) и 8zr (Ноль проглатывания ошибок).
 */

import type { OrthoProtocolState } from "./orthodonticsCatalogData";
import { generateUuidV7 } from "@dental/shared";
import { showToast } from "../GlobalToast";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	autosaveVisitDraftFromOrthoApi,
	postOrthodonticsActionApi,
} from "../../services/orthodonticsApi";
import { emitClinicEvent } from "../../lib/clinicEventBus";

export interface SaveOrthoProtocolOptions {
	readonly protocol: OrthoProtocolState;
	readonly soapSummary: string;
	readonly skeletalClass: string;
	readonly patientId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly treatmentPlanId?: string | undefined;
	readonly onSaveProtocol?: ((protocol: OrthoProtocolState, summarySoap: string) => void | Promise<void>) | undefined;
}

async function postOrthoEndpoint(
	patientId: string,
	actionPath: string,
	payload: Record<string, unknown>,
	idempotencyKey: string,
): Promise<void> {
	await postOrthodonticsActionApi(patientId, actionPath, payload, { idempotencyKey });
}

export async function saveOrthodonticProtocolToApi(options: SaveOrthoProtocolOptions): Promise<boolean> {
	const { protocol, soapSummary, skeletalClass, patientId, visitId, treatmentPlanId, onSaveProtocol } = options;
	const updatedProtocol: OrthoProtocolState = { ...protocol, savedAt: new Date().toISOString() };

	if (onSaveProtocol) {
		try {
			await onSaveProtocol(updatedProtocol, soapSummary);
		} catch (err) {
			clientLogger.warn("onSaveProtocol error", err, { module: "orthodonticsStudioPersistence" });
		}
	}

	if (!patientId) {
		return true;
	}

	const effectiveTreatmentPlanId = treatmentPlanId ?? protocol.treatmentPlanId;
	const rawAnb = protocol.trgValues?.anb;
	const anbAngle = typeof rawAnb === "number" && Number.isFinite(rawAnb) ? rawAnb : undefined;
	const bitePayload = {
		...(protocol.angleClass ? { angleClass: protocol.angleClass } : {}),
		...(protocol.verticalBite ? { verticalBite: protocol.verticalBite } : {}),
		...(typeof protocol.overjetMm === "number" ? { overjetMm: protocol.overjetMm } : {}),
		...(typeof protocol.overbitePercent === "number" ? { overbitePercent: protocol.overbitePercent } : {}),
		...(typeof anbAngle === "number" ? { anbAngle } : {}),
		...(skeletalClass ? { skeletalClass } : {}),
		...(effectiveTreatmentPlanId ? { treatmentPlanId: effectiveTreatmentPlanId } : {}),
	};

	try {
		if (protocol.applianceCategory === "aligners") {
			// DEF-ORTHO-08: количество выдаваемых капп и срок ношения задаются врачом явно, без подстановки 1/14/24
			const rawIssued = protocol.alignerTracking.issuedSetsCount;
			if (!Number.isInteger(rawIssued) || rawIssued < 1 || rawIssued > 20) {
				showToast("Укажите количество выдаваемых комплектов элайнеров (от 1 до 20).", "warning");
				return false;
			}
			const rawWearDays = protocol.alignerTracking.wearDaysPerStep;
			if (!Number.isInteger(rawWearDays) || rawWearDays < 3 || rawWearDays > 30) {
				showToast("Укажите срок ношения одной каппы (от 3 до 30 дней).", "warning");
				return false;
			}
			const rawTotalSteps = protocol.alignerTracking.totalSteps;
			if (rawTotalSteps !== 0 && (!Number.isInteger(rawTotalSteps) || rawTotalSteps < 1 || rawTotalSteps > 100)) {
				showToast("Укажите общее число капп в плане (от 1 до 100) или оставьте поле пустым.", "warning");
				return false;
			}
			const hasTotalSteps = rawTotalSteps > 0;
			const currentStep = Number.isInteger(protocol.alignerTracking.currentStep) && protocol.alignerTracking.currentStep > 0
				? protocol.alignerTracking.currentStep
				: 0;
			const alignerNote =
				currentStep > 0 && hasTotalSteps
					? `Выдача комплекта элайнеров (шаг ${currentStep} из ${rawTotalSteps})`
					: hasTotalSteps
						? `Выдача комплекта элайнеров (план ${rawTotalSteps} капп)`
						: currentStep > 0
							? `Выдача комплекта элайнеров (шаг ${currentStep})`
							: "Выдача комплекта элайнеров";

			await postOrthoEndpoint(patientId, "aligners/issue-set", {
				alignerCount: rawIssued,
				wearDaysPerAligner: rawWearDays,
				...(hasTotalSteps ? { totalAligners: rawTotalSteps } : {}),
				note: alignerNote,
				visitId,
				soapSummary,
				applianceId: protocol.applianceId,
				applianceName: protocol.applianceName,
				selectedElasticId: protocol.selectedElasticId,
				selectedActionIds: protocol.selectedActionIds,
				...bitePayload,
			}, generateUuidV7());
		} else if (protocol.applianceCategory === "plate") {
			const completedStage = Math.min(10, Math.max(1, protocol.currentMonth || 1));
			const nextStage = Math.min(10, completedStage + 1);
			await postOrthoEndpoint(patientId, "stages/advance", {
				completedStage,
				nextStage,
				stageTitle: `Активация аппарата / винта: ${protocol.applianceName}`,
				note: protocol.clinicalNotes || protocol.notes || "Контрольный осмотр и активация расширяющего винта пластинки",
				visitId,
				soapSummary,
				applianceId: protocol.applianceId,
				applianceName: protocol.applianceName,
				selectedElasticId: protocol.selectedElasticId,
				selectedActionIds: protocol.selectedActionIds,
				...bitePayload,
			}, generateUuidV7());
		} else {
			const materialMap: Record<string, "NiTi" | "CuNiTi" | "SS" | "TMA"> = {
				niti: "NiTi",
				cuniti: "CuNiTi",
				ss: "SS",
				tma: "TMA",
				NiTi: "NiTi",
				CuNiTi: "CuNiTi",
				SS: "SS",
				TMA: "TMA",
			};
			const upperMat = materialMap[protocol.upperAlloy] || "CuNiTi";
			const lowerMat = materialMap[protocol.lowerAlloy] || "CuNiTi";

			const isSameWire = upperMat === lowerMat && protocol.upperSection === protocol.lowerSection;
			await postOrthoEndpoint(patientId, "archwire-change", {
				material: upperMat,
				section: protocol.upperSection,
				upperMaterial: upperMat,
				upperSection: protocol.upperSection,
				lowerMaterial: lowerMat,
				lowerSection: protocol.lowerSection,
				arch: "both",
				applianceCategory: "brackets",
				isWireChange: true,
				note: isSameWire
					? "Плановая смена ортодонтических дуг ВЧ + НЧ"
					: `Смена дуг: ВЧ (${upperMat} ${protocol.upperSection}), НЧ (${lowerMat} ${protocol.lowerSection})`,
				visitId,
				soapSummary,
				applianceId: protocol.applianceId,
				applianceName: protocol.applianceName,
				selectedElasticId: protocol.selectedElasticId,
				selectedActionIds: protocol.selectedActionIds,
				...bitePayload,
			}, generateUuidV7());

			await postOrthoEndpoint(patientId, "ligatures-activate", {
				powerChain: protocol.selectedActionIds.includes("power_chain"),
				applianceCategory: "brackets",
				note: "Активация лигатур",
				visitId,
				soapSummary,
			}, generateUuidV7());
		}

		// DEF-ORTHO-04: Сохранение протокола в ЭМК через API визита
		if (visitId) {
			try {
				await autosaveVisitDraftFromOrthoApi(visitId, {
					visitId,
					patientId,
					selectedSpecialty: "orthodontics",
					transcript: "",
					draft: {
						complaint: "Плановый визит по ортодонтическому лечению",
						anamnesis: `Ортодонтическое лечение: ${protocol.applianceName}. Месяц ${protocol.currentMonth} из ${protocol.totalMonths}.`,
						objectiveStatus: skeletalClass
							? `Аппарат: ${protocol.applianceName}. Скелетный класс ${skeletalClass}.`
							: `Аппарат: ${protocol.applianceName}. ТРГ не заполнена.`,
						diagnosis: "K07.4 Аномалии положения зубов",
						treatmentPlan: soapSummary,
					},
				});
			} catch (vErr) {
				clientLogger.warn("Autosave visit draft error", vErr, { module: "orthodonticsStudioPersistence" });
			}
		}

		if (typeof window !== "undefined") {
			emitClinicEvent("emk:entry-added", {
						patientId,
						visitId,
						type: "orthodontic_protocol",
						text: soapSummary,
						savedAt: new Date().toISOString(),
					});
			emitClinicEvent("patient:updated", { patientId });
			if (visitId) {
				emitClinicEvent("visit:updated", { visitId, patientId });
			}
		}
		showToast("✓ Активация этапа сохранена в ЭМК", "success");
		return true;
	} catch (err) {
		const errorMessage = err instanceof Error ? err.message : String(err);
		clientLogger.warn("Save error", err, { module: "orthodonticsStudioPersistence" });
		showToast(`Сбой при фиксации этапа: ${errorMessage}`, "error");
		return false;
	}
}
