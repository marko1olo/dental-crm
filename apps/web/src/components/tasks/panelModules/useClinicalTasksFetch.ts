import { useCallback, useEffect, useRef, useState } from "react";
import { logger } from "../../../utils/logger";
import { getLocalTasks } from "../clinicalTasksPresets";
import type { ClinicalTask, CustomTaskType } from "../clinicalTasksTypes";
import { getLoadFailureMessage } from "./clinicalPhaseTransitionEngine";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { getDenteAuthHeaders } from "../../../lib/denteRequestHeaders";
import { readDenteClinicToken, readDenteStaffToken } from "../../../lib/safeLocalStorage";

function isClinicalTaskRow(value: unknown): value is ClinicalTask {
	return isPlainRecord(value) && typeof value.id === "string";
}

function isCustomTaskTypeRow(value: unknown): value is CustomTaskType {
	return isPlainRecord(value) && typeof value.id === "string";
}

function isAbortError(err: unknown, signal: AbortSignal): boolean {
	if (signal.aborted) return true;
	return typeof err === "object" && err !== null && "name" in err && err.name === "AbortError";
}

export function useClinicalTasksFetch(
	patientId: string | null | undefined,
	/** @deprecated pass nothing — headers resolved internally via auth context */
	_legacyReadHeaders?: () => Record<string, string>,
) {
	const appLogic = useOptionalAppLogicContext();
	const authRef = useRef(appLogic?.auth);
	authRef.current = appLogic?.auth;
	const orgId = appLogic?.dashboard?.clinicSettings?.profile?.organizationId ?? "";
	const staffToken = readDenteStaffToken();
	const clinicToken = readDenteClinicToken();
	const isMountedRef = useRef(true);
	const abortControllerRef = useRef<AbortController | null>(null);
	useEffect(() => {
		isMountedRef.current = true;
		return () => {
			isMountedRef.current = false;
			abortControllerRef.current?.abort();
		};
	}, []);

	const [tasks, setTasks] = useState<ClinicalTask[] | null>(null);
	const [customTaskTypes, setCustomTaskTypes] = useState<CustomTaskType[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);

	const load = useCallback(async () => {
		abortControllerRef.current?.abort();
		if (!patientId) {
			abortControllerRef.current = null;
			if (isMountedRef.current) { setTasks(null); setError(null); setLoading(false); }
			return;
		}
		if (!isMountedRef.current) return;
		const controller = new AbortController();
		abortControllerRef.current = controller;
		setError(null);
		setLoading(true);
		try {
			let response: Response;
			let customTypesResponse: Response | null = null;
			try {
				const currentAuth = authRef.current;
				const denteClinicalReadHeaders = currentAuth
					? currentAuth.denteClinicalReadHeaders()
					: getDenteAuthHeaders();
				response = await fetch(`/api/clinical/tasks?patientId=${encodeURIComponent(patientId)}`, {
					headers: denteClinicalReadHeaders,
					signal: controller.signal,
				});
				if (controller.signal.aborted) return;
				try {
					customTypesResponse = await fetch("/api/crm/custom-task-types", {
						headers: denteClinicalReadHeaders,
						signal: controller.signal,
					});
				} catch (err: unknown) {
					if (isAbortError(err, controller.signal)) return;
					logger.warn("[ClinicalTasks] custom-task-types fetch failed", err);
					customTypesResponse = null;
				}
			} catch (err: unknown) {
				if (isAbortError(err, controller.signal)) return;
				logger.warn("[ClinicalTasks] tasks fetch failed", err);
				if (!isMountedRef.current) return;
				const local = getLocalTasks(patientId);
				setTasks(local.length > 0 ? local : null);
				if (local.length === 0) setError("Сервер клиники не ответил. Проверьте соединение.");
				return;
			}
			let rawTasks: unknown = null;
			try {
				rawTasks = await response.json();
			} catch (jsonErr: unknown) {
				if (isAbortError(jsonErr, controller.signal)) return;
				logger.warn("[ClinicalTasks] tasks invalid JSON", jsonErr);
			}
			if (controller.signal.aborted || !isMountedRef.current) return;
			const payload = unwrapApiEnvelope(rawTasks);
			if (!response.ok || !Array.isArray(payload)) {
				const local = getLocalTasks(patientId);
				setTasks(local.length > 0 ? local : null);
				if (local.length === 0) {
					const msg =
						isPlainRecord(payload) && typeof payload.message === "string"
							? payload.message
							: isPlainRecord(rawTasks) && typeof rawTasks.message === "string"
								? rawTasks.message
								: null;
					setError(getLoadFailureMessage(response.status, msg));
				}
				return;
			}
			const serverTasks = payload.filter(isClinicalTaskRow);
			const local = getLocalTasks(patientId);
			const serverIds = new Set(serverTasks.map((t) => t.id));
			setTasks([...serverTasks, ...local.filter((t) => !serverIds.has(t.id))]);

			if (customTypesResponse?.ok) {
				let rawCustom: unknown = null;
				try {
					rawCustom = await customTypesResponse.json();
				} catch (jsonErr: unknown) {
					if (isAbortError(jsonErr, controller.signal)) return;
					logger.warn("[ClinicalTasks] custom-task-types invalid JSON", jsonErr);
				}
				const customData = unwrapApiEnvelope(rawCustom);
				if (isMountedRef.current && !controller.signal.aborted && Array.isArray(customData)) {
					setCustomTaskTypes(customData.filter(isCustomTaskTypeRow));
				}
			}
		} finally {
			if (abortControllerRef.current === controller) {
				abortControllerRef.current = null;
				if (isMountedRef.current) setLoading(false);
			}
		}
	}, [patientId, orgId, staffToken, clinicToken]);

	useEffect(() => {
		void load();
		return () => {
			abortControllerRef.current?.abort();
		};
	}, [load]);

	return { tasks, setTasks, customTaskTypes, error, loading, load };
}
