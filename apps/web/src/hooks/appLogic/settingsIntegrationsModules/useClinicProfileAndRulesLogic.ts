/**
 * apps/web/src/hooks/appLogic/settingsIntegrationsModules/useClinicProfileAndRulesLogic.ts
 *
 * Sub-hook for Clinic Profile drafting & persistence, AI pricelist analysis,
 * communication task completion, and clinical rule creation.
 */

import { useCallback, useEffect, useRef } from "react";
import {
	generateUuidV7,
	type CommunicationTaskOutcome,
	type Dashboard,
	type DentalPricelistAnalysisResponse,
} from "@dental/shared";
import {
	buildClinicProfileUpdatePayload,
	type ClinicProfileDraft,
	clinicProfileDraftFromProfile,
	clinicProfileDraftSignature,
	clinicProfileEndpoint,
	emptyClinicProfileDraft,
	operatorWorkflowFailureMessage,
	responseErrorMessage,
} from "../../../AppHelpers";
import { showToast } from "../../../components/GlobalToast";
import { getErrorStatus, isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { actionFailureToast } from "../../../lib/panelStateText";
import { useClinicDomainInvalidation } from "../../../lib/query/index";
import { deleteClinicalRuleApi, updateClinicalRuleApi } from "../../../services/emrApi";
import { useAppStore } from "../../../store/appStore";
import { useShallow } from "zustand/react/shallow";

function isClinicSettingsObject(
	value: unknown,
): value is Dashboard["clinicSettings"] {
	return isPlainRecord(value);
}

function isPricelistAnalysisResponse(
	value: unknown,
): value is DentalPricelistAnalysisResponse {
	return (
		isPlainRecord(value) &&
		Array.isArray(value.items) &&
		Array.isArray(value.summary) &&
		Array.isArray(value.warnings)
	);
}

export interface ClinicProfileAndRulesAuthContext {
	settingsAccessHeaders: (headers?: Record<string, string>) => Record<string, string>;
	denteClinicalReadHeaders: (headers?: Record<string, string>) => Record<string, string>;
	denteClinicalMutationHeaders: (headers?: Record<string, string>) => Record<string, string>;
	[key: string]: unknown;
}

export interface UseClinicProfileAndRulesLogicProps {
	auth: ClinicProfileAndRulesAuthContext;
	dashboard: Dashboard | null;
	setDashboard: React.Dispatch<React.SetStateAction<Dashboard | null>>;
	loadDashboard: (options?: { adminSecret?: string }) => Promise<void>;
	setError: (err: string | null) => void;
}

export function useClinicProfileAndRulesLogic({
	auth,
	dashboard,
	setDashboard,
	setError,
}: UseClinicProfileAndRulesLogicProps) {
	const invalidateDomains = useClinicDomainInvalidation();
	const {
		clinicProfileDraft,
		setClinicProfileDraft,
		setClinicProfileSaveState,
		clinicProfileDirty,
		setClinicProfileDirty,
		pricelistText,
		pricelistSourceKind,
		usePricelistAi,
		setPricelistAnalysis,
		pricelistImageBase64,
		pricelistImageMimeType,
		pricelistImageName,
		isPricelistAnalyzing,
		setIsPricelistAnalyzing,
		communicationSavingTaskId,
		setCommunicationSavingTaskId,
		communicationNote,
		newRuleTitle,
		setNewRuleTitle,
		newRuleAction,
		newRuleSeverity,
		newRuleOwnerRole,
		newRuleSpecialty,
		newRuleCategory,
		newRuleTriggerServiceId,
		newRuleRequiredServiceId,
		newRuleCompletedServiceId,
		newRuleBlockedServiceId,
		newRuleWarningText,
		setNewRuleWarningText,
		newRulePatientText,
		isClinicalRuleSaving,
		setIsClinicalRuleSaving,
	} = useAppStore(useShallow((s) => ({ clinicProfileDraft: s.clinicProfileDraft, setClinicProfileDraft: s.setClinicProfileDraft, setClinicProfileSaveState: s.setClinicProfileSaveState, clinicProfileDirty: s.clinicProfileDirty, setClinicProfileDirty: s.setClinicProfileDirty, pricelistText: s.pricelistText, pricelistSourceKind: s.pricelistSourceKind, usePricelistAi: s.usePricelistAi, setPricelistAnalysis: s.setPricelistAnalysis, pricelistImageBase64: s.pricelistImageBase64, pricelistImageMimeType: s.pricelistImageMimeType, pricelistImageName: s.pricelistImageName, isPricelistAnalyzing: s.isPricelistAnalyzing, setIsPricelistAnalyzing: s.setIsPricelistAnalyzing, communicationSavingTaskId: s.communicationSavingTaskId, setCommunicationSavingTaskId: s.setCommunicationSavingTaskId, communicationNote: s.communicationNote, newRuleTitle: s.newRuleTitle, setNewRuleTitle: s.setNewRuleTitle, newRuleAction: s.newRuleAction, newRuleSeverity: s.newRuleSeverity, newRuleOwnerRole: s.newRuleOwnerRole, newRuleSpecialty: s.newRuleSpecialty, newRuleCategory: s.newRuleCategory, newRuleTriggerServiceId: s.newRuleTriggerServiceId, newRuleRequiredServiceId: s.newRuleRequiredServiceId, newRuleCompletedServiceId: s.newRuleCompletedServiceId, newRuleBlockedServiceId: s.newRuleBlockedServiceId, newRuleWarningText: s.newRuleWarningText, setNewRuleWarningText: s.setNewRuleWarningText, newRulePatientText: s.newRulePatientText, isClinicalRuleSaving: s.isClinicalRuleSaving, setIsClinicalRuleSaving: s.setIsClinicalRuleSaving })));

	const clinicProfileDraftRef = useRef<ClinicProfileDraft>(
		emptyClinicProfileDraft(),
	);

	useEffect(() => {
		clinicProfileDraftRef.current = clinicProfileDraft;
	}, [clinicProfileDraft]);

	useEffect(() => {
		const profile = dashboard?.clinicSettings?.profile;
		if (!profile || clinicProfileDirty) return;
		setClinicProfileDraft(clinicProfileDraftFromProfile(profile));
	}, [
		dashboard?.clinicSettings?.profile,
		clinicProfileDirty,
		setClinicProfileDraft,
	]);

	const saveClinicProfileFromDraft = useCallback(
		async function saveClinicProfileFromDraft(): Promise<boolean> {
			const resolvedClinicName =
				clinicProfileDraft.clinicName?.trim() ||
				dashboard?.clinicSettings?.profile?.clinicName?.trim() ||
				clinicProfileDraft.legalName?.trim() ||
				"";
			if (!resolvedClinicName) {
				const message = "Укажите название клиники или юридическое наименование.";
				setClinicProfileSaveState("error");
				setError(message);
				showToast(message, "warning");
				return false;
			}
			const effectiveDraft: ClinicProfileDraft = {
				...clinicProfileDraft,
				clinicName: resolvedClinicName,
			};
			const payload = buildClinicProfileUpdatePayload(effectiveDraft);
			const expectedSignature = clinicProfileDraftSignature(clinicProfileDraft);
			setClinicProfileSaveState("saving");
			try {
				const response = await fetch(clinicProfileEndpoint, {
					method: "PUT",
					headers: auth.settingsAccessHeaders({
						"Content-Type": "application/json",
					}),
					body: JSON.stringify(payload),
				});
				if (!response.ok)
					throw new Error(
						await responseErrorMessage(response, "Профиль клиники не сохранен"),
					);
				const rawSettings: unknown = unwrapApiEnvelope(await response.json());
				if (!isClinicSettingsObject(rawSettings)) {
					throw new Error("Профиль клиники не сохранен: сервер вернул неожиданный ответ.");
				}
				const clinicSettings = rawSettings;
				setDashboard((current) =>
					current
						? {
								...current,
								clinicName: clinicSettings?.profile?.clinicName ?? "",
								clinicSettings,
							}
						: current,
				);
				const latestMatchesSaved =
					clinicProfileDraftSignature(clinicProfileDraftRef.current) ===
					expectedSignature;
				if (latestMatchesSaved) {
					setClinicProfileDraft(
						clinicProfileDraftFromProfile(clinicSettings?.profile),
					);
					setClinicProfileDirty(false);
				}
				setClinicProfileSaveState(latestMatchesSaved ? "saved" : "idle");
				setError(null);
				showToast("Профиль и реквизиты клиники сохранены", "success");
				return true;
			} catch (saveError) {
				showToast(
					actionFailureToast(
						"Профиль клиники не сохранен",
						getErrorStatus(saveError),
					),
					"error",
				);
				const message = operatorWorkflowFailureMessage(
					"Профиль клиники не сохранен",
					saveError,
				);
				setClinicProfileSaveState("error");
				setError(message);
				return false;
			}
		},
		[
			clinicProfileDraft,
			auth,
			setClinicProfileDraft,
			setError,
			setClinicProfileSaveState,
			setDashboard,
			setClinicProfileDirty,
			dashboard?.clinicSettings?.profile?.clinicName,
		],
	);

	const saveClinicProfileIfDirty = useCallback(async (): Promise<boolean> => {
		if (!clinicProfileDirty) return true;
		return saveClinicProfileFromDraft();
	}, [clinicProfileDirty, saveClinicProfileFromDraft]);

	const analyzePricelist = useCallback(async () => {
		if (isPricelistAnalyzing) return;
		const rawText = (pricelistText ?? "").trim();
		const imageBase64 = pricelistImageBase64 || undefined;
		if (!rawText && !imageBase64) {
			setError("Вставьте прайс текстом или приложите фото прайса.");
			return;
		}
		setIsPricelistAnalyzing(true);
		try {
			const response = await fetch("/api/pricelist/analyze", {
				method: "POST",
				headers: auth.denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({
					sourceName: pricelistImageName || "manual-pricelist",
					sourceKind: pricelistSourceKind,
					rawText,
					...(imageBase64
						? {
								imageBase64,
								imageMimeType: pricelistImageMimeType || "image/jpeg",
							}
						: {}),
					useServerAi: Boolean(usePricelistAi),
				}),
			});
			if (!response.ok)
				throw new Error(
					await responseErrorMessage(response, "Прайс-лист не разобран"),
				);
			const rawAnalysis: unknown = unwrapApiEnvelope(await response.json());
			if (!isPricelistAnalysisResponse(rawAnalysis))
				throw new Error(
					"Прайс-лист не разобран: сервер вернул ответ без разобранных позиций.",
				);
			const analysis = rawAnalysis;
			setPricelistAnalysis(analysis);
			setError(null);
		} catch (analysisError) {
			showToast(
				actionFailureToast(
					"Прайс-лист не разобран",
					getErrorStatus(analysisError),
				),
				"error",
			);
			setError(
				operatorWorkflowFailureMessage(
					"Прайс-лист не разобран",
					analysisError,
				),
			);
		} finally {
			setIsPricelistAnalyzing(false);
		}
	}, [
		auth,
		isPricelistAnalyzing,
		pricelistImageBase64,
		pricelistImageMimeType,
		pricelistImageName,
		pricelistSourceKind,
		pricelistText,
		setError,
		setIsPricelistAnalyzing,
		setPricelistAnalysis,
		usePricelistAi,
	]);

	const completeCommunicationTask = useCallback(
		async (taskId: string, outcome: CommunicationTaskOutcome) => {
			if (communicationSavingTaskId) {
				setError("Дождитесь завершения текущего закрытия задачи связи.");
				return;
			}
			if (!outcome) {
				setError(
					"Выберите исход задачи связи: нет ответа, перезвонить, перенос, обещал оплату или выдача документов.",
				);
				return;
			}
			setCommunicationSavingTaskId(taskId);
			try {
				const response = await fetch("/api/communications/tasks/complete", {
					method: "POST",
					headers: auth.denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify({
						taskId,
						outcome,
						note: communicationNote.trim() || "Задача связи закрыта.",
					}),
				});
				if (!response.ok) {
					const errMsg = await responseErrorMessage(
						response,
						"Задача связи не закрыта",
					);
					setError(errMsg);
					return;
				}
				await invalidateDomains(["staffSettings", "patients", "schedule"]);
				setError(null);
			} catch (communicationError) {
				showToast(
					actionFailureToast(
						"Задача связи не закрыта",
						getErrorStatus(communicationError),
					),
					"error",
				);
				setError(
					operatorWorkflowFailureMessage(
						"Задача связи не закрыта",
						communicationError,
					),
				);
			} finally {
				setCommunicationSavingTaskId(null);
			}
		},
		[
			auth,
			communicationNote,
			communicationSavingTaskId,
			invalidateDomains,
			setCommunicationSavingTaskId,
			setError,
		],
	);

	const createClinicalRuleFromSettings = useCallback(async () => {
		if (isClinicalRuleSaving) {
			setError("Дождитесь завершения текущего сохранения правила.");
			return;
		}
		if (!newRuleTitle.trim()) {
			setError("Укажите название клинического правила.");
			return;
		}
		setIsClinicalRuleSaving(true);
		try {
			const response = await fetch("/api/clinical/rules", {
				method: "POST",
				headers: auth.denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({
					title: newRuleTitle.trim(),
					action: newRuleAction,
					severity: newRuleSeverity,
					ownerRole: newRuleOwnerRole || undefined,
					specialty: newRuleSpecialty || undefined,
					category: newRuleCategory || undefined,
					triggerServiceIds: newRuleTriggerServiceId
						? [newRuleTriggerServiceId]
						: [],
					requiredServiceIds: newRuleRequiredServiceId
						? [newRuleRequiredServiceId]
						: [],
					requiresCompletedServiceIds: newRuleCompletedServiceId
						? [newRuleCompletedServiceId]
						: [],
					blockedServiceIds: newRuleBlockedServiceId
						? [newRuleBlockedServiceId]
						: [],
					warningText: newRuleWarningText.trim() || undefined,
					patientText: newRulePatientText?.trim() || "",
				}),
			});
			if (!response.ok) {
				setError(
					await responseErrorMessage(
						response,
						"Не удалось создать клиническое правило",
					),
				);
				return;
			}
			await invalidateDomains(["staffSettings", "visit", "bootstrap"]);
			setError(null);
			setNewRuleTitle("");
			setNewRuleWarningText("");
		} catch (ruleError) {
			showToast(
				actionFailureToast(
					"Не удалось создать клиническое правило",
					getErrorStatus(ruleError),
				),
				"error",
			);
			setError(
				operatorWorkflowFailureMessage(
					"Не удалось создать клиническое правило",
					ruleError,
				),
			);
		} finally {
			setIsClinicalRuleSaving(false);
		}
	}, [
		auth,
		isClinicalRuleSaving,
		invalidateDomains,
		newRuleAction,
		newRuleBlockedServiceId,
		newRuleCategory,
		newRuleCompletedServiceId,
		newRuleOwnerRole,
		newRulePatientText,
		newRuleRequiredServiceId,
		newRuleSeverity,
		newRuleSpecialty,
		newRuleTitle,
		newRuleTriggerServiceId,
		newRuleWarningText,
		setError,
		setIsClinicalRuleSaving,
		setNewRuleTitle,
		setNewRuleWarningText,
	]);

	const toggleClinicalRule = useCallback(
		async (ruleId: string, active: boolean) => {
			if (!ruleId.trim() || isClinicalRuleSaving) return;
			setIsClinicalRuleSaving(true);
			try {
				await updateClinicalRuleApi(
					ruleId,
					{ active },
					{ headers: auth.denteClinicalMutationHeaders() },
				);
				await invalidateDomains(["staffSettings", "visit", "bootstrap"]);
				setError(null);
				showToast(
					active ? "Клиническое правило включено." : "Клиническое правило отключено.",
					"success",
				);
			} catch (ruleError: unknown) {
				showToast(
					ruleError instanceof Error
						? ruleError.message
						: actionFailureToast("Не удалось обновить клиническое правило", getErrorStatus(ruleError)),
					"error",
				);
				setError(
					operatorWorkflowFailureMessage(
						"Не удалось обновить клиническое правило",
						ruleError,
					),
				);
			} finally {
				setIsClinicalRuleSaving(false);
			}
		},
		[auth, invalidateDomains, isClinicalRuleSaving, setError, setIsClinicalRuleSaving],
	);

	const removeClinicalRule = useCallback(
		async (ruleId: string) => {
			if (!ruleId.trim() || isClinicalRuleSaving) return;
			setIsClinicalRuleSaving(true);
			try {
				await deleteClinicalRuleApi(ruleId, {
					headers: auth.denteClinicalMutationHeaders(),
				});
				await invalidateDomains(["staffSettings", "visit", "bootstrap"]);
				setError(null);
				showToast("Клиническое правило удалено.", "success");
			} catch (ruleError: unknown) {
				showToast(
					ruleError instanceof Error
						? ruleError.message
						: actionFailureToast("Не удалось удалить клиническое правило", getErrorStatus(ruleError)),
					"error",
				);
				setError(
					operatorWorkflowFailureMessage(
						"Не удалось удалить клиническое правило",
						ruleError,
					),
				);
			} finally {
				setIsClinicalRuleSaving(false);
			}
		},
		[auth, invalidateDomains, isClinicalRuleSaving, setError, setIsClinicalRuleSaving],
	);

	return {
		saveClinicProfileFromDraft,
		saveClinicProfileIfDirty,
		analyzePricelist,
		completeCommunicationTask,
		createClinicalRuleFromSettings,
		toggleClinicalRule,
		removeClinicalRule,
	};
}
