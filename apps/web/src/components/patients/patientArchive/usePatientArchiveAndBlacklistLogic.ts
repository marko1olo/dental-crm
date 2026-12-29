import { useCallback, useEffect, useRef, useState } from "react";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { usePatientResource } from "../../../hooks/usePatientResource";
import { emitClinicEvent, useClinicEvent } from "../../../lib/clinicEventBus";
import {
	archivePatientWithPreconditionsApi,
	type PatientArchivePreconditionBlockers,
} from "../../../lib/patientArchiveApi";
import { fetchPatientArchiveReasonsApi, type PatientArchiveReason } from "../../../services/emrApi";
import { applyPatientArchiveOrBlacklistApi, unarchivePatientApi } from "../../../services/patientsApi";
import { actionFailureToast, resolvePanelPhase, unconfirmedActionToast } from "../../../lib/panelStateText";
import { readDenteClinicToken, readDenteStaffToken } from "../../../lib/safeLocalStorage";
import { logger } from "../../../utils/logger";
import { showToast } from "../../GlobalToast";
import type { ArchiveReasonItem } from "./archiveTypes";

export function usePatientArchiveAndBlacklistLogic(patientId: string) {
	const appLogic = useOptionalAppLogicContext();
	const auth = appLogic?.auth;
	const authRef = useRef(auth);
	authRef.current = auth;
	const orgId = appLogic?.dashboard?.clinicSettings?.profile?.organizationId ?? "";
	const staffToken = readDenteStaffToken();
	const clinicToken = readDenteClinicToken();
	const dashboard = appLogic?.dashboard;
	const [confirmModalOpen, setConfirmModalOpen] = useState(false);
	const [isApplying, setIsApplying] = useState(false);
	const [isUnarchiving, setIsUnarchiving] = useState(false);
	const [archiveReason, setArchiveReason] = useState("");
	const [modalIsBlacklisted, setModalIsBlacklisted] = useState(false);
	const [blacklistReason, setBlacklistReason] = useState("");
	const [archiveBlockers, setArchiveBlockers] = useState<PatientArchivePreconditionBlockers | null>(null);
	const [archiveBlockersMessage, setArchiveBlockersMessage] = useState<string | null>(null);
	const [optimisticBlacklist, setOptimisticBlacklist] = useState<boolean | null>(null);
	const [optimisticArchived, setOptimisticArchived] = useState<boolean | null>(null);
	const [archiveCatalogReasons, setArchiveCatalogReasons] = useState<PatientArchiveReason[]>([]);
	const [archiveReasonsLoading, setArchiveReasonsLoading] = useState(false);
	const [archiveReasonsError, setArchiveReasonsError] = useState<string | null>(null);

	const { data: reasons, isLoading: loading, error: loadFailure, failureStatus, reload } = usePatientResource<ArchiveReasonItem[]>(
		patientId,
		(id) => `/api/patients/${id}/archive-status`,
		() => (authRef.current ? authRef.current.denteClinicalReadHeaders() : {}),
		[],
	);

	const loadArchiveCatalogReasons = useCallback(async (signal?: AbortSignal) => {
		setArchiveReasonsLoading(true);
		setArchiveReasonsError(null);
		try {
			const currentAuth = authRef.current;
			const list = await fetchPatientArchiveReasonsApi({
				...(currentAuth ? { headers: currentAuth.denteClinicalReadHeaders() } : {}),
				...(signal ? { signal } : {}),
			});
			if (signal?.aborted) return;
			setArchiveCatalogReasons(list.filter((item) => item.isActive));
		} catch (err: unknown) {
			if (
				signal?.aborted ||
				(typeof err === "object" && err !== null && "name" in err && err.name === "AbortError")
			) {
				return;
			}
			logger.warn("[PatientArchiveAndBlacklistWidget] Failed to load archive reasons catalog", err);
			setArchiveReasonsError(
				err instanceof Error ? err.message : "Не удалось загрузить справочник причин архивации.",
			);
		} finally {
			if (!signal?.aborted) {
				setArchiveReasonsLoading(false);
			}
		}
	}, [orgId, staffToken, clinicToken]);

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
		setArchiveBlockers(null);
		setArchiveBlockersMessage(null);
	}, [patientId]);

	const closeConfirmModal = useCallback(() => {
		setConfirmModalOpen(false);
		setArchiveBlockers(null);
		setArchiveBlockersMessage(null);
	}, []);

	useClinicEvent("patient:open-archive-panel", (payload) => {
		const requestedId =
			payload && typeof payload === "object" && "patientId" in payload && typeof payload.patientId === "string"
				? payload.patientId
				: undefined;
		if (requestedId && requestedId !== patientId) return;
		setConfirmModalOpen(true);
	});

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

	const handleApplyStatus = async (forceArchive = false) => {
		if (isApplying || loading) return;
		const targetPatientId = patientId;
		const newStatus = !isBlacklisted;
		setIsApplying(true);

		if (newStatus && !archiveReason.trim()) {
			showToast(actionFailureToast("Укажите причину архивации", 400), "error");
			setIsApplying(false);
			return;
		}

		try {
			if (newStatus) {
				const archiveResult = await archivePatientWithPreconditionsApi(
					targetPatientId,
					{
						archiveReason: archiveReason.trim(),
						isBlacklisted: modalIsBlacklisted,
						...(blacklistReason.trim() ? { blacklistReason: blacklistReason.trim() } : {}),
						...(forceArchive ? { forceArchive: true } : {}),
					},
					auth ? auth.denteClinicalMutationHeaders() : {},
				);
				if (patientIdRef.current !== targetPatientId) return;
				if (!archiveResult.ok) {
					if (archiveResult.kind === "precondition_blocked") {
						setArchiveBlockers(archiveResult.blockers);
						setArchiveBlockersMessage(archiveResult.message);
						return;
					}
					showToast(archiveResult.message, "error");
					return;
				}
				setArchiveBlockers(null);
				setArchiveBlockersMessage(null);
				setOptimisticBlacklist(archiveResult.isBookingBlocked);
				setOptimisticArchived(true);
				setConfirmModalOpen(false);
				reload();
				emitClinicEvent("patient:updated", { patientId: targetPatientId });
				showToast(
					modalIsBlacklisted
						? "Карта переведена в архив, запись заблокирована."
						: "Карта пациента переведена в архив.",
					"warning",
				);
				return;
			}

			const result = await applyPatientArchiveOrBlacklistApi(
				targetPatientId,
				false,
				{ isBlacklisted: false },
				auth ? { headers: auth.denteClinicalMutationHeaders() } : undefined,
			);
			if (!result.ok) {
				showToast(actionFailureToast("Блокировка записи не снята", result.status), "error");
				return;
			}
			const data = result.data;
			if (!(data.success || data.isBlacklisted !== undefined)) {
				showToast(unconfirmedActionToast("Блокировка записи не снята"), "error");
				return;
			}
			if (patientIdRef.current !== targetPatientId) return;
			setOptimisticBlacklist(false);
			setConfirmModalOpen(false);
			reload();
			emitClinicEvent("patient:updated", { patientId: targetPatientId });
			showToast("Запрет записи снят.", "success");
		} catch (error) {
			logger.error("[PatientArchiveAndBlacklistWidget apply error]:", error);
			showToast(actionFailureToast(newStatus ? "Карта не отправлена в архив" : "Блокировка записи не снята", null), "error");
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
		confirmModalOpen, setConfirmModalOpen, closeConfirmModal, archiveReason, setArchiveReason,
		modalIsBlacklisted, setModalIsBlacklisted, blacklistReason, setBlacklistReason,
		archiveBlockers, archiveBlockersMessage,
		archiveCatalogReasons, archiveReasonsLoading, archiveReasonsError, loadArchiveCatalogReasons,
		patientName, handleApplyStatus, handleUnarchivePatient,
	};
}
