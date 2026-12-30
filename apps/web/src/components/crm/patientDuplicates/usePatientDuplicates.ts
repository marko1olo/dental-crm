import { useCallback, useEffect, useRef, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { useAppLogicContext } from "../../../contexts/AppLogicContext";
import { HttpResponseError, getErrorStatus } from "../../../lib/apiResponseHandler";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { actionFailureToast } from "../../../lib/panelStateText";
import {
	type DuplicateCandidate,
	type DuplicateReport,
	dismissDuplicatePair,
	duplicatePairKey,
	fetchDuplicateReport,
	fetchDuplicatesForPatient,
	mergeDuplicatePair,
} from "../../../lib/patientDuplicatesApi";
import { useClinicDomainInvalidation } from "../../../lib/query/index";
import { readDenteClinicToken, readDenteStaffToken } from "../../../lib/safeLocalStorage";
import { usePatientStore } from "../../../store/patientStore";
import { showToast } from "../../GlobalToast";
import type { DuplicateConfirmState } from "./types";

function formatDuplicatesErrorMessage(err: unknown, action: string): string {
	if (err instanceof HttpResponseError && err.code === "NO_SERVER_MESSAGE") {
		return err.message;
	}
	if (err instanceof HttpResponseError && err.message.trim().length > 0) {
		return `${action}: ${err.message.trim()}`;
	}
	return actionFailureToast(action, getErrorStatus(err));
}

function redirectActivePatientContextAfterMerge(
	mergedPatientId: string,
	keepPatientId: string,
): void {
	const store = usePatientStore.getState();
	if (store.selectedPatientId === mergedPatientId) {
		store.setSelectedPatientId(keepPatientId);
	}
	if (typeof window !== "undefined" && typeof window.location?.hash === "string") {
		const currentHash = window.location.hash;
		if (currentHash.includes(mergedPatientId)) {
			const nextHash = currentHash.replaceAll(mergedPatientId, keepPatientId);
			window.history.replaceState(null, "", nextHash);
		}
	}
}

export interface UsePatientDuplicatesOptions {
	readonly patientId?: string | undefined;
	readonly autoOpenFirstComparison?: boolean | undefined;
	readonly onMerged?: ((event: { keepPatientId: string; mergePatientId: string; summary: string }) => void) | undefined;
}

export function usePatientDuplicates(
	patientIdOrOptions?: string | UsePatientDuplicatesOptions | undefined,
) {
	const options: UsePatientDuplicatesOptions =
		typeof patientIdOrOptions === "string"
			? { patientId: patientIdOrOptions }
			: (patientIdOrOptions ?? {});
	const { patientId, autoOpenFirstComparison = false, onMerged } = options;

	const appLogic = useAppLogicContext();
	const auth = appLogic?.auth;
	const authRef = useRef(auth);
	authRef.current = auth;
	const appLogicRef = useRef(appLogic);
	appLogicRef.current = appLogic;
	const orgId = appLogic?.dashboard?.clinicSettings?.profile?.organizationId ?? "";
	const staffToken = readDenteStaffToken();
	const clinicToken = readDenteClinicToken();
	const invalidateDomains = useClinicDomainInvalidation();
	const [report, setReport] = useState<DuplicateReport | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [busyPair, setBusyPair] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [confirming, setConfirming] = useState<DuplicateConfirmState | null>(null);
	const mergeKeysRef = useRef(new Map<string, string>());
	const dismissKeysRef = useRef(new Map<string, string>());
	const abortControllerRef = useRef<AbortController | null>(null);
	const requestSeqRef = useRef(0);

	const load = useCallback(async () => {
		const seq = ++requestSeqRef.current;
		abortControllerRef.current?.abort();
		const controller = new AbortController();
		abortControllerRef.current = controller;
		const { signal } = controller;
		setLoading(true);
		setError(null);
		try {
			const currentAuth = authRef.current;
			const headers = currentAuth ? currentAuth.denteClinicalReadHeaders() : {};
			let nextReport: DuplicateReport;
			if (patientId) {
				const candidates = await fetchDuplicatesForPatient(patientId, headers, signal);
				nextReport = {
					candidates,
					examinedPatients: candidates.length,
					dismissedPairs: 0,
					note: "Показаны вероятные дубли для открытой карточки пациента.",
				};
			} else {
				nextReport = await fetchDuplicateReport(headers, signal);
			}
			if (seq !== requestSeqRef.current || signal.aborted) return;
			setReport(nextReport);
			if (autoOpenFirstComparison) {
				const first = nextReport.candidates[0];
				setConfirming((prev) => {
					if (!first) return null;
					if (prev && nextReport.candidates.some((c) => duplicatePairKey(c) === prev.key)) {
						return prev;
					}
					const keepLeft =
						patientId
							? first.leftPatientId === patientId
							: (first.left.visitsCount ?? 0) >= (first.right.visitsCount ?? 0);
					return { key: duplicatePairKey(first), keepLeft };
				});
			}
		} catch (loadError) {
			if (
				seq !== requestSeqRef.current ||
				signal.aborted ||
				(loadError instanceof Error && loadError.name === "AbortError")
			) {
				return;
			}
			const msg = formatDuplicatesErrorMessage(
				loadError,
				"Не удалось загрузить список дублей",
			);
			showToast(msg, "error");
			setReport(null);
			setError(msg);
		} finally {
			if (seq === requestSeqRef.current && !signal.aborted) {
				setLoading(false);
			}
		}
	}, [autoOpenFirstComparison, patientId, orgId, staffToken, clinicToken]);

	useEffect(() => {
		void load();
		return () => {
			abortControllerRef.current?.abort();
			requestSeqRef.current += 1;
		};
	}, [load]);

	const merge = async (candidate: DuplicateCandidate, keepLeft: boolean) => {
		const key = duplicatePairKey(candidate);
		const actionKey = `${key}:${keepLeft ? "left" : "right"}`;
		const idempotencyKey = mergeKeysRef.current.get(actionKey) ?? generateUuidV7();
		mergeKeysRef.current.set(actionKey, idempotencyKey);
		const keepPatientId = keepLeft ? candidate.leftPatientId : candidate.rightPatientId;
		const mergePatientId = keepLeft ? candidate.rightPatientId : candidate.leftPatientId;
		setBusyPair(key);
		setNotice(null);
		try {
			const data = await mergeDuplicatePair(
				{
					keepPatientId,
					mergePatientId,
					reason: "Объединено в разборе дублей",
					idempotencyKey,
				},
				authRef.current ? authRef.current.denteClinicalMutationHeaders() : {},
			);
			mergeKeysRef.current.delete(actionKey);
			setNotice(data.summary);
			setConfirming(null);
			redirectActivePatientContextAfterMerge(mergePatientId, keepPatientId);
			emitClinicEvent("patient:updated", { patientId: keepPatientId, mergedPatientId: mergePatientId });
			invalidateDomains(["patients", "schedule", "billing", "bootstrap"]);
			if (appLogicRef.current?.refreshBrowserContinuity) {
				void appLogicRef.current.refreshBrowserContinuity({ silent: true });
			}
			onMerged?.({ keepPatientId, mergePatientId, summary: data.summary });
			showToast(data.summary, "success");
			await load();
		} catch (mergeError) {
			const msg = formatDuplicatesErrorMessage(
				mergeError,
				"Не удалось объединить карточки",
			);
			showToast(msg, "error");
			setNotice(msg);
		} finally {
			setBusyPair(null);
		}
	};

	const dismiss = async (candidate: DuplicateCandidate) => {
		const key = duplicatePairKey(candidate);
		const idempotencyKey = dismissKeysRef.current.get(key) ?? generateUuidV7();
		dismissKeysRef.current.set(key, idempotencyKey);
		setBusyPair(key);
		setNotice(null);
		try {
			const data = await dismissDuplicatePair(
				{
					leftPatientId: candidate.leftPatientId,
					rightPatientId: candidate.rightPatientId,
					reason: "Отмечено в разборе дублей",
					idempotencyKey,
				},
				authRef.current ? authRef.current.denteClinicalMutationHeaders() : {},
			);
			dismissKeysRef.current.delete(key);
			setNotice(data.message);
			setConfirming((prev) => (prev?.key === key ? null : prev));
			await load();
		} catch (dismissError) {
			const msg = formatDuplicatesErrorMessage(
				dismissError,
				"Не удалось скрыть пару дублей",
			);
			showToast(msg, "error");
			setNotice(msg);
		} finally {
			setBusyPair(null);
		}
	};

	return {
		report,
		error,
		loading,
		busyPair,
		notice,
		confirming,
		setConfirming,
		reload: load,
		merge,
		dismiss,
	};
}
