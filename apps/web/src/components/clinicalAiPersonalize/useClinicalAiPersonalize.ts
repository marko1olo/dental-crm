/**
 * Layer 3: Кастомный хук состояния и адаптеров API для персонализации объяснений плана и памятки.
 */

import { useCallback, useMemo, useState } from "react";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { HttpResponseError, isPlainRecord } from "../../lib/apiResponseHandler";
import { actionFailureToast } from "../../lib/panelStateText";
import {
	personalizePostVisitApi,
	personalizeTreatmentPlanApi,
} from "../../services/doctorWorkbenchApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../../components/GlobalToast";
import { copyToClinicClipboard } from "../../components/ui/CopyableValue";
import type {
	AiPersonalizeState,
	PersonalizedPlanResult,
	PlanItem,
	PostVisitPersonalizedResult,
	Scenario,
} from "./types";
import {
	buildTreatmentPlanPayload,
	failureText,
	inferCareTopic,
	loadDoctorAiPersonalizeSettings,
	resetDoctorAiPersonalizeSettings,
	saveDoctorAiPersonalizeSettings,
} from "./utils";

export interface UseClinicalAiPersonalizeParams {
	patientId?: string | null;
	doctorFullName?: string | null;
	complaint?: string | null;
	diagnosis?: string | null;
	treatmentPlanText?: string | null;
}

const EMPTY_PLAN_ITEMS: readonly PlanItem[] = [];
const EMPTY_SCENARIOS: readonly Scenario[] = [];

function isPlanItemRecord(value: unknown): value is PlanItem {
	return isPlainRecord(value);
}

function isScenarioRecord(value: unknown): value is Scenario {
	return isPlainRecord(value);
}

function readDashboardValue(appLogic: unknown): Record<string, unknown> | null {
	if (!isPlainRecord(appLogic)) return null;
	return isPlainRecord(appLogic.dashboard) ? appLogic.dashboard : null;
}

function readActiveDoctorName(appLogic: unknown): string {
	if (!isPlainRecord(appLogic)) return "";
	const doc = isPlainRecord(appLogic.activeDoctor) ? appLogic.activeDoctor : null;
	if (!doc) return "";
	const full = typeof doc.fullName === "string" ? doc.fullName.trim() : "";
	if (full) return full;
	return typeof doc.name === "string" ? doc.name.trim() : "";
}

export function useClinicalAiPersonalize({
	patientId = null,
	doctorFullName = null,
	complaint = null,
	diagnosis = null,
	treatmentPlanText = null,
}: UseClinicalAiPersonalizeParams) {
	const appLogic = useOptionalAppLogicContext();
	const dashboard = readDashboardValue(appLogic);

	const [settings, setSettings] = useState<AiPersonalizeState>(() =>
		loadDoctorAiPersonalizeSettings(),
	);
	const [planResult, setPlanResult] = useState<PersonalizedPlanResult | null>(
		null,
	);
	const [postResult, setPostResult] =
		useState<PostVisitPersonalizedResult | null>(null);
	const [planError, setPlanError] = useState<string | null>(null);
	const [postError, setPostError] = useState<string | null>(null);
	const [planLoading, setPlanLoading] = useState(false);
	const [postLoading, setPostLoading] = useState(false);
	const [copied, setCopied] = useState<string | null>(null);

	const patientItems = useMemo(() => {
		if (!patientId || !dashboard) return EMPTY_PLAN_ITEMS;
		const raw = dashboard.treatmentPlanItems;
		if (!Array.isArray(raw)) return EMPTY_PLAN_ITEMS;
		const out: PlanItem[] = [];
		for (const item of raw) {
			if (isPlanItemRecord(item) && item.patientId === patientId) {
				out.push(item);
			}
		}
		return out;
	}, [dashboard, patientId]);

	const patientScenarios = useMemo(() => {
		if (!patientId || !dashboard) return EMPTY_SCENARIOS;
		const raw = dashboard.treatmentPlanScenarios;
		if (!Array.isArray(raw)) return EMPTY_SCENARIOS;
		const out: Scenario[] = [];
		for (const item of raw) {
			if (isScenarioRecord(item) && item.patientId === patientId) {
				out.push(item);
			}
		}
		return out;
	}, [dashboard, patientId]);

	const resolvedDoctorName = useMemo(() => {
		const fromProp = (doctorFullName || "").trim();
		if (fromProp) return fromProp;
		const fromCtx = readActiveDoctorName(appLogic);
		return fromCtx || "Лечащий врач";
	}, [appLogic, doctorFullName]);

	const copyText = useCallback(async (label: string, text: string) => {
		const ok = await copyToClinicClipboard(text);
		if (ok) {
			setCopied(label);
			showToast("Текст скопирован в буфер обмена", "success");
		} else {
			clientLogger.warn("[ClinicalAiPersonalize] Clipboard copy failed");
			setCopied(null);
			showToast("Не удалось скопировать текст в буфер обмена", "warning");
		}
	}, []);

	const handleSaveSettings = useCallback(() => {
		saveDoctorAiPersonalizeSettings(settings);
		showToast("Настройки стиля протокола сохранены", "success");
	}, [settings]);

	const handleResetSettings = useCallback(() => {
		const res = resetDoctorAiPersonalizeSettings();
		setSettings(res);
		showToast("Стиль сброшен к стандартным клиническим рекомендациям", "info");
	}, []);

	const runPlanPersonalize = useCallback(async () => {
		if (!patientId) {
			setPlanError("Сначала выберите пациента — без карты план собрать нельзя.");
			return;
		}
		const payloadOrError = buildTreatmentPlanPayload({
			items: [...patientItems],
			scenarios: [...patientScenarios],
			complaint,
			diagnosis,
			treatmentPlanText,
			doctorFullName: resolvedDoctorName,
		});
		if ("error" in payloadOrError) {
			setPlanError(payloadOrError.error);
			setPlanResult(null);
			return;
		}

		setPlanLoading(true);
		setPlanError(null);
		try {
			const result = await personalizeTreatmentPlanApi(payloadOrError);
			setPlanResult(result);
		} catch (error: unknown) {
			setPlanResult(null);
			const status = error instanceof HttpResponseError ? error.status : null;
			showToast(actionFailureToast("Объяснение плана", status), "error");
			const message =
				error instanceof HttpResponseError
					? failureText(error.status, error.message, "plan")
					: "Сеть недоступна: объяснение плана не получено. Проверьте связь и повторите.";
			setPlanError(message);
		} finally {
			setPlanLoading(false);
		}
	}, [
		complaint,
		diagnosis,
		patientId,
		patientItems,
		patientScenarios,
		resolvedDoctorName,
		treatmentPlanText,
	]);

	const runPostVisitPersonalize = useCallback(async () => {
		if (!patientId) {
			setPostError(
				"Сначала выберите пациента — без карты памятку собрать нельзя.",
			);
			return;
		}

		const activeItems = patientItems.filter((i) => i?.status !== "cancelled");
		const primary =
			activeItems.find((i) => i?.status === "completed") ||
			activeItems.find((i) => i?.status === "in_progress") ||
			activeItems[0];
		const procedureName =
			(primary?.snapshotServiceName || "").trim() ||
			(treatmentPlanText || "").trim().slice(0, 120) ||
			"Стоматологический приём";
		const toothOrArea =
			(primary?.toothCode || "").trim() ||
			Array.from(
				new Set(
					activeItems.map((i) => (i?.toothCode || "").trim()).filter(Boolean),
				),
			).join(", ") ||
			"Полость рта";
		const careTopic = inferCareTopic(activeItems, procedureName);

		setPostLoading(true);
		setPostError(null);
		try {
			const result = await personalizePostVisitApi({
				careTopic,
				procedureName: procedureName.slice(0, 240),
				toothOrArea: toothOrArea.slice(0, 240),
				doctorFullName: resolvedDoctorName.slice(0, 240),
			});
			setPostResult(result);
		} catch (error: unknown) {
			setPostResult(null);
			const status = error instanceof HttpResponseError ? error.status : null;
			showToast(actionFailureToast("Сборка памятки", status), "error");
			const message =
				error instanceof HttpResponseError
					? failureText(error.status, error.message, "post")
					: "Сеть недоступна: памятка после приёма не получена. Проверьте связь и повторите.";
			setPostError(message);
		} finally {
			setPostLoading(false);
		}
	}, [patientId, patientItems, resolvedDoctorName, treatmentPlanText]);

	const planCount = patientItems.filter(
		(i) => i?.status !== "cancelled",
	).length;

	return {
		settings,
		setSettings,
		planResult,
		postResult,
		planError,
		postError,
		planLoading,
		postLoading,
		copied,
		copyText,
		runPlanPersonalize,
		runPostVisitPersonalize,
		handleSaveSettings,
		handleResetSettings,
		planCount,
	};
}
