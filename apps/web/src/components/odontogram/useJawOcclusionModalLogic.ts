import { useCallback, useEffect, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders";
import { readApiErrorMessage } from "../../lib/apiResponseHandler";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import {
	LOWER_JAW_PRESETS,
	OCCLUSION_PRESETS,
	UPPER_JAW_PRESETS,
} from "./jawOcclusionPresets";
import {
	JAW_CODE_TO_NUMBER,
	type JawFindingPreset,
	type JawOcclusionModalProps,
	type JawOrOcclusionTarget,
	resolveJawTargetLabels,
} from "./jawOcclusionTypes";
import { emitClinicEvent } from "../../lib/clinicEventBus";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AppliedJawFindingResult {
	readonly code: JawOrOcclusionTarget;
	readonly nameRu: string;
	readonly titleRu: string;
	readonly soapText: string;
	readonly mkb10Code?: string | undefined;
}

export function applyJawPresetFinding(params: {
	readonly activeTab: JawOrOcclusionTarget;
	readonly preset: JawFindingPreset;
	readonly customComment?: string | undefined;
	readonly onApply?: JawOcclusionModalProps["onApply"];
	readonly onClose?: (() => void) | undefined;
}): AppliedJawFindingResult {
	const { activeTab, preset, customComment = "", onApply, onClose } = params;
	const { targetShortTitle } = resolveJawTargetLabels(activeTab);
	const trimmedComment = customComment.trim();
	const fullSoap = trimmedComment
		? `${preset.soapStatusLocalis} Примечание: ${trimmedComment}.`
		: preset.soapStatusLocalis;

	try {
		emitClinicEvent("soap:apply-protocol", {
			targetCode: activeTab,
			targetNumber: JAW_CODE_TO_NUMBER[activeTab],
			targetNameRu: targetShortTitle,
			title: preset.titleRu,
			soap: {
				statusLocalis: fullSoap,
				diagnosis: preset.titleRu,
				recommendations: preset.recommendedPlanRu || undefined,
			},
			mode: "smart_append",
			immediate: true,
		});
	} catch (err: unknown) {
		clientLogger.warn("[useJawOcclusionModalLogic] Failed to dispatch SOAP protocol", {
			activeTab,
			error: err instanceof Error ? err.message : String(err),
		});
	}

	const finding: AppliedJawFindingResult = {
		code: activeTab,
		nameRu: targetShortTitle,
		titleRu: preset.titleRu,
		soapText: fullSoap,
		...(preset.mkb10Code ? { mkb10Code: preset.mkb10Code } : {}),
	};

	onApply?.(finding);
	showToast(
		`Зафиксировано: ${targetShortTitle} — ${preset.titleRu}`,
		preset.isNorm ? "success" : "info",
	);
	onClose?.();
	return finding;
}

export function useJawOcclusionModalLogic(
	isOpen: boolean,
	initialTarget: JawOrOcclusionTarget = "JU",
	onClose: () => void,
	onApply?: JawOcclusionModalProps["onApply"],
	patientId?: string | undefined,
) {
	const [activeTab, setActiveTab] =
		useState<JawOrOcclusionTarget>(initialTarget);
	const [selectedPresetId, setSelectedPresetId] = useState<string>("");
	const [customComment, setCustomComment] = useState<string>("");

	useEffect(() => {
		if (isOpen) {
			setActiveTab(initialTarget);
			setSelectedPresetId("");
			setCustomComment("");
		}
	}, [isOpen, initialTarget]);

	useEffect(() => {
		if (!isOpen) return;
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [isOpen, onClose]);

	const currentPresets =
		activeTab === "JU"
			? UPPER_JAW_PRESETS
			: activeTab === "JL"
				? LOWER_JAW_PRESETS
				: OCCLUSION_PRESETS;
	const { targetLabelRu, targetShortTitle } =
		resolveJawTargetLabels(activeTab);
	const selectedPreset = currentPresets.find((p) => p.id === selectedPresetId);

	const handleApplyPreset = useCallback(
		(preset: JawFindingPreset) => {
			const trimmedComment = customComment.trim();
			const fullSoap = trimmedComment
				? `${preset.soapStatusLocalis} Примечание: ${trimmedComment}.`
				: preset.soapStatusLocalis;

			if (patientId && UUID_PATTERN.test(patientId) && typeof fetch === "function") {
				const jawNumber = JAW_CODE_TO_NUMBER[activeTab];
				void (async () => {
					try {
						const res = await fetch("/api/odontogram/status", {
							method: "POST",
							headers: {
								...getDenteAuthHeaders({ "Content-Type": "application/json" }),
								"Idempotency-Key": generateUuidV7(),
							},
							body: JSON.stringify({
								patientId,
								toothNumber: jawNumber,
								state: "Healthy",
								notes: fullSoap,
								reason: `Челюстной статус (${activeTab}): ${preset.titleRu}`,
								clinicalData: {
									toothNumber: jawNumber,
									jawCode: activeTab,
									presetId: preset.id,
									titleRu: preset.titleRu,
									mkb10Code: preset.mkb10Code ?? null,
									isNorm: Boolean(preset.isNorm),
									recommendedPlanRu: preset.recommendedPlanRu ?? null,
									notes: fullSoap,
								},
							}),
						});
						if (!res.ok) {
							const errMessage = await readApiErrorMessage(
								res,
								"Не удалось сохранить челюстной статус в карту пациента",
							);
							showToast(errMessage, "error");
						}
					} catch (err) {
						clientLogger.warn("[useJawOcclusionModalLogic] Network error saving jaw status", {
							error: String(err),
						});
						showToast("Ошибка сети при сохранении челюстного статуса", "error");
					}
				})();
			}

			applyJawPresetFinding({
				activeTab,
				preset,
				customComment,
				onApply,
				onClose,
			});
		},
		[activeTab, customComment, onApply, onClose, patientId],
	);

	const handle1ClickNorm = useCallback(() => {
		const normPreset =
			currentPresets.find((p) => p.isNorm) ?? currentPresets[0];
		if (normPreset) handleApplyPreset(normPreset);
	}, [currentPresets, handleApplyPreset]);

	return {
		activeTab,
		setActiveTab,
		selectedPresetId,
		setSelectedPresetId,
		customComment,
		setCustomComment,
		currentPresets,
		targetLabelRu,
		selectedPreset,
		handleApplyPreset,
		handle1ClickNorm,
	};
}
