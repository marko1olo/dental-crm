import { useCallback, useEffect, useRef, useState } from "react";
import { useAppLogicContext } from "../../../contexts/AppLogicContext";
import { usePatientResource } from "../../../hooks/usePatientResource";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { fetchPatientArchiveReasonsApi, type PatientArchiveReason } from "../../../services/emrApi";
import { applyPatientArchiveOrBlacklistApi, unarchivePatientApi } from "../../../services/patientsApi";
import { actionFailureToast, resolvePanelPhase, unconfirmedActionToast } from "../../../lib/panelStateText";
import { logger } from "../../../utils/logger";
import { showToast } from "../../GlobalToast";
import type { ArchiveReasonItem } from "./archiveTypes";

export function usePatientArchiveAndBlacklistLogic(patientId: string) {
	const { auth, dashboard } = useAppLogicContext();
	const [confirmModalOpen, setConfirmModalOpen] = useState(false);
	const [isApplying, setIsApplying] = useState(false);
	const [isUnarchiving, setIsUnarchiving] = useState(false);
	const [archiveReason, setArchiveReason] = useState("");
	const [modalIsBlacklisted, setModalIsBlacklisted] = useState(false);
	const [blacklistReason, setBlacklistReason] = useState("");
	const [optimisticBlacklist, setOptimisticBlacklist] = useState<boolean | null>(null);
	const [optimisticArchived, setOptimisticArchived] = useState<boolean | null>(null);
	const [archiveCatalogReasons, setArchiveCatalogReasons] = useState<PatientArchiveReason[]>([]);
	const [archiveReasonsLoading, setArchiveReasonsLoading] = useState(false);
	const [archiveReasonsError, setArchiveReasonsError] = useState<string | null>(null);

	const { data: reasons, isLoading: loading, error: loadFailure, failureStatus, reload } = usePatientResource<ArchiveReasonItem[]>(
		patientId,
		(id) => `/api/patients/${id}/archive-status`,
		() => (auth ? auth.denteClinicalReadHeaders() : {}),
		[],
	);

	const loadArchiveCatalogReasons = useCallback(async (signal?: AbortSignal) => {
		setArchiveReasonsLoading(true);
		setArchiveReasonsError(null);
		try {
			const list = await fetchPatientArchiveReasonsApi({
				...(auth ? { headers: auth.denteClinicalReadHeaders() } : {}),
				...(signal ? { signal } : {}),
			});
			setArchiveCatalogReasons(list.filter((item) => item.isActive));
		} catch (err: unknown) {
			if (err instanceof DOMException && err.name === "AbortError") return;
			logger.warn("[PatientArchiveAndBlacklistWidget] Failed to load archive reasons catalog", err);
			setArchiveReasonsError(
				err instanceof Error ? err.message : "Не удалось загрузить справочник причин архивации.",
			);
		} finally {
			setArchiveReasonsLoading(false);
		}
	}, [auth]);

	useEffect(() => {
		if (!confirmModalOpen) return;
		const controller = new AbortController();
		void loadArchiveCatalogReasons(controller.signal);
		return () => controller.abort();
	}, [confirmModalOpen, loadArchiveCatalogReasons]);

	useEffect(() => {
		setOptimisticBlacklist(null);
		setOptimisticArchived(null);
		setConfirmModalOpen(false);
		setArchiveReason("");
		setBlacklistReason("");
		setModalIsBlacklisted(false);
	}, [patientId]);

	const patientIdRef = useRef(patientId);
	patientIdRef.current = patientId;

	const matchedPatient = dashboard?.patients.find((p) => p.id === patientId);
	const isBlacklisted = optimisticBlacklist ?? reasons[0]?.isBookingBlocked ?? false;
	const isArchived =
		optimisticArchived ??
		Boolean(
			(matchedPatient && "isArchived" in matchedPatient && matchedPatient.isArchived) ||
				(matchedPatient && "archivedAt" in matchedPatient && Boolean(matchedPatient.archivedAt)) ||
				reasons.length > 0,
		);
	const statusPhase = resolvePanelPhase({ isLoading: loading, hasFailure: Boolean(loadFailure), isEmpty: reasons.length === 0 });
	const statusUnknown = statusPhase === "failed" && optimisticBlacklist === null;

	const patientName = matchedPatient?.fullName ?? null;

	const handleApplyStatus = async () => {
		if (isApplying || loading) return;
		const targetPatientId = patientId;
		const newStatus = !isBlacklisted;
		setIsApplying(true);
		const endpoint = newStatus ? `/api/patients/${targetPatientId}/archive` : `/api/patients/${targetPatientId}/archive-status`;
		const bodyPayload = newStatus ? { archiveReason, isBlacklisted: modalIsBlacklisted, blacklistReason } : { isBlacklisted: newStatus };

		if (newStatus && !archiveReason.trim()) {
			showToast(actionFailureToast("Укажите причину архивации", 400), "error");
			setIsApplying(false);
			return;
		}

		try {
			const result = await applyPatientArchiveOrBlacklistApi(
				targetPatientId,
				newStatus,
				bodyPayload,
				auth ? { headers: auth.denteClinicalMutationHeaders() } : undefined,
			);
			if (!result.ok) {
				showToast(actionFailureToast(newStatus ? "Пациент не добавлен в черный список" : "Блокировка записи не снята", result.status), "error");
				return;
			}
			const data = result.data;
			if (!(data.success || data.isBlacklisted !== undefined)) {
				showToast(unconfirmedActionToast(newStatus ? "Пациент не добавлен в черный список" : "Блокировка записи не снята"), "error");
				return;
			}
			if (patientIdRef.current !== targetPatientId) return;
			setOptimisticBlacklist(newStatus);
			setConfirmModalOpen(false);
			reload();
			showToast(newStatus ? "Пациент добавлен в черный список." : "Разблокировано. Пациент восстановлен из черного списка.", newStatus ? "warning" : "success");
		} catch (error) {
			logger.error("[PatientArchiveAndBlacklistWidget apply error]:", error);
			showToast(actionFailureToast(newStatus ? "Пациент не добавлен в черный список" : "Блокировка записи не снята", null), "error");
		} finally {
			setIsApplying(false);
		}
	};

	const handleUnarchivePatient = async () => {
		if (isUnarchiving || loading) return;
		const targetPatientId = patientId;
		setIsUnarchiving(true);
		try {
			await unarchivePatientApi(
				targetPatientId,
				auth ? { headers: auth.denteClinicalMutationHeaders() } : undefined,
			);
			if (patientIdRef.current !== targetPatientId) return;
			setOptimisticArchived(false);
			setOptimisticBlacklist(false);
			reload();
			emitClinicEvent("patient:updated", { patientId: targetPatientId });
			showToast("Карта пациента восстановлена из архива.", "success");
		} catch (error: unknown) {
			logger.error("[PatientArchiveAndBlacklistWidget unarchive error]:", error);
			showToast(
				error instanceof Error
					? error.message
					: actionFailureToast("Карта пациента не восстановлена из архива", null),
				"error",
			);
		} finally {
			setIsUnarchiving(false);
		}
	};

	return {
		loading, isApplying, isUnarchiving, isBlacklisted, isArchived, statusUnknown, failureStatus, reload,
		confirmModalOpen, setConfirmModalOpen, archiveReason, setArchiveReason,
		modalIsBlacklisted, setModalIsBlacklisted, blacklistReason, setBlacklistReason,
		archiveCatalogReasons, archiveReasonsLoading, archiveReasonsError, loadArchiveCatalogReasons,
		patientName, handleApplyStatus, handleUnarchivePatient,
	};
}
