/**
 * useRadiologyArchiveLogic.ts — Логика фильтрации, автопривязки, загрузки и восстановления снимков из PG18 (Мандат 8b/8be).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ImagingStudy } from "@dental/shared";
import { DEMO_SHOWCASE_ORG_ID } from "@dental/shared";
import { isDemoShowcaseMode } from "../../../../lib/demoMode";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { showToast } from "../../../GlobalToast";
import {
	type ColdBackfillQueueItem,
	type ColdStudyStatusDto,
	type FetchImagingStudiesParams,
	fetchAiRecognitionJobsApi,
	fetchColdMediaStatusApi,
	fetchImagingStudiesApi,
	fetchStudyColdStatusApi,
	hydrateStudyMediaApi,
	triggerAutoBindScansApi,
} from "../../../../services/imagingApi";
import { DEMO_ARCHIVE_STUDIES } from "../demoArchiveStudies";
import type { ArchiveBindingFilter, ArchiveModalityFilter } from "./RadiologyArchiveTypes";

function buildArchiveQueryParams(params: {
	page: number;
	pageSize: number;
	searchQuery: string;
	modalityFilter: ArchiveModalityFilter;
	bindingFilter: ArchiveBindingFilter;
}): FetchImagingStudiesParams {
	const modality =
		params.modalityFilter === "cbct"
			? "CT"
			: params.modalityFilter === "opg"
				? "DX"
				: params.modalityFilter === "periapical"
					? "IO"
					: undefined;
	const bindingStatus =
		params.bindingFilter === "bound"
			? "manual_bound"
			: params.bindingFilter === "unassigned"
				? "unassigned"
				: params.bindingFilter === "pending_review"
					? "pending_review"
					: undefined;

	return {
		limit: params.pageSize,
		offset: (params.page - 1) * params.pageSize,
		...(params.searchQuery.trim() ? { search: params.searchQuery.trim() } : {}),
		...(modality ? { modality } : {}),
		...(bindingStatus ? { bindingStatus } : {}),
	};
}

export function useRadiologyArchiveLogic(initialStudies?: ImagingStudy[], initialLoading?: boolean) {
	const [studies, setStudies] = useState<ImagingStudy[]>(() =>
		initialStudies ?? (isDemoShowcaseMode() ? DEMO_ARCHIVE_STUDIES : []),
	);
	const [isLoading, setIsLoading] = useState<boolean>(() => initialLoading ?? false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [searchQuery, setSearchQuery] = useState<string>("");
	const [modalityFilter, setModalityFilter] = useState<ArchiveModalityFilter>("all");
	const [bindingFilter, setBindingFilter] = useState<ArchiveBindingFilter>("all");
	const [activeControlStudy, setActiveControlStudy] = useState<ImagingStudy | null>(null);
	const [page, setPage] = useState<number>(1);
	const [pageSize, setPageSize] = useState<number>(50);
	const [coldJobsByStudyId, setColdJobsByStudyId] = useState<Readonly<Record<string, ColdBackfillQueueItem>>>({});
	const [coldStatusByStudyId, setColdStatusByStudyId] = useState<Readonly<Record<string, ColdStudyStatusDto>>>({});
	const [hydratingStudyIds, setHydratingStudyIds] = useState<ReadonlySet<string>>(() => new Set());
	const [isAutoBinding, setIsAutoBinding] = useState(false);
	const [analysisJobsSummary, setAnalysisJobsSummary] = useState<{
		readonly total: number;
		readonly active: number;
		readonly completed: number;
		readonly failed: number;
	}>({ total: 0, active: 0, completed: 0, failed: 0 });

	const refetchAbortRef = useRef<AbortController | null>(null);

	useEffect(() => {
		return () => {
			refetchAbortRef.current?.abort();
		};
	}, []);

	const loadArchiveSnapshot = useCallback(
		async (signal: AbortSignal, isActive: () => boolean) => {
			setIsLoading(true);
			setLoadError(null);
			try {
				const queryParams = buildArchiveQueryParams({
					page,
					pageSize,
					searchQuery,
					modalityFilter,
					bindingFilter,
				});
				const fetchedStudies = await fetchImagingStudiesApi(queryParams, { signal });
				if (!isActive()) return;

				const cleanStudies = isDemoShowcaseMode()
					? (fetchedStudies.length > 0 ? fetchedStudies : DEMO_ARCHIVE_STUDIES)
					: fetchedStudies.filter((s) => s.organizationId !== DEMO_SHOWCASE_ORG_ID);
				setStudies(cleanStudies);

				if (!isDemoShowcaseMode()) {
					try {
						const coldPage = await fetchColdMediaStatusApi({ limit: 100 }, { signal });
						if (isActive()) {
							const nextMap: Record<string, ColdBackfillQueueItem> = {};
							for (const job of coldPage.items) {
								if (job.studyId && !nextMap[job.studyId]) {
									nextMap[job.studyId] = job;
								}
							}
							setColdJobsByStudyId(nextMap);
						}
					} catch (coldErr: unknown) {
						if (coldErr instanceof Error && coldErr.name === "AbortError") return;
						clientLogger.warn("[useRadiologyArchiveLogic] Cold media status fetch skipped", coldErr, {
							module: "useRadiologyArchiveLogic",
						});
					}

					try {
						const jobs = await fetchAiRecognitionJobsApi({ signal });
						if (isActive()) {
							let active = 0;
							let completed = 0;
							let failed = 0;
							for (const job of jobs) {
								const st = typeof job.status === "string" ? job.status.toLowerCase() : "";
								if (st === "completed" || st === "done" || st === "ready") completed += 1;
								else if (st === "failed" || st === "error") failed += 1;
								else active += 1;
							}
							setAnalysisJobsSummary({
								total: jobs.length,
								active,
								completed,
								failed,
							});
						}
					} catch (jobsErr: unknown) {
						if (jobsErr instanceof Error && jobsErr.name === "AbortError") return;
						clientLogger.warn("[useRadiologyArchiveLogic] Image analysis jobs fetch skipped", jobsErr, {
							module: "useRadiologyArchiveLogic",
						});
					}
				}
			} catch (err: unknown) {
				if (err instanceof Error && err.name === "AbortError") return;
				if (!isActive()) return;
				const errMsg = err instanceof Error ? err.message : "Не удалось загрузить снимки";
				clientLogger.warn("[useRadiologyArchiveLogic] Failed to load imaging studies", err, {
					module: "useRadiologyArchiveLogic",
				});
				setLoadError(errMsg);
				if (isDemoShowcaseMode()) {
					setStudies(DEMO_ARCHIVE_STUDIES);
				}
			} finally {
				if (isActive() && !signal.aborted) {
					setIsLoading(false);
				}
			}
		},
		[pageSize, page, searchQuery, modalityFilter, bindingFilter],
	);

	const refetchStudies = useCallback(async () => {
		if (initialStudies !== undefined) {
			setStudies(initialStudies);
			return;
		}
		refetchAbortRef.current?.abort();
		const controller = new AbortController();
		refetchAbortRef.current = controller;
		await loadArchiveSnapshot(controller.signal, () => !controller.signal.aborted);
	}, [initialStudies, loadArchiveSnapshot]);

	useEffect(() => {
		if (initialStudies !== undefined) {
			setStudies(initialStudies);
			return;
		}
		let isMounted = true;
		const controller = new AbortController();
		void loadArchiveSnapshot(controller.signal, () => isMounted);
		return () => {
			isMounted = false;
			controller.abort();
		};
	}, [initialStudies, loadArchiveSnapshot]);

	const refreshStudyColdStatus = useCallback(async (studyId: string): Promise<ColdStudyStatusDto | null> => {
		try {
			const status = await fetchStudyColdStatusApi(studyId);
			setColdStatusByStudyId((prev) => ({ ...prev, [studyId]: status }));
			return status;
		} catch (err: unknown) {
			clientLogger.warn("[useRadiologyArchiveLogic] Failed to check study cold status", err, {
				module: "useRadiologyArchiveLogic",
				studyId,
			});
			return null;
		}
	}, []);

	const hydrateStudy = useCallback(
		async (study: ImagingStudy): Promise<void> => {
			setHydratingStudyIds((prev) => {
				const next = new Set(prev);
				next.add(study.id);
				return next;
			});
			try {
				await hydrateStudyMediaApi(study.id, { action: "hydrate" });
				showToast("Оригинал снимка восстановлен из холодного архива", "success");
				await refreshStudyColdStatus(study.id);
				await refetchStudies();
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : "Не удалось загрузить оригинал снимка";
				clientLogger.warn("[useRadiologyArchiveLogic] Cold study hydration failed", err, {
					module: "useRadiologyArchiveLogic",
					studyId: study.id,
				});
				showToast(msg, "error");
			} finally {
				setHydratingStudyIds((prev) => {
					const next = new Set(prev);
					next.delete(study.id);
					return next;
				});
			}
		},
		[refreshStudyColdStatus, refetchStudies],
	);

	const runAutoBindScans = useCallback(async (): Promise<void> => {
		if (isAutoBinding) return;
		setIsAutoBinding(true);
		try {
			const summary = await triggerAutoBindScansApi();
			if (summary.scanned === 0) {
				showToast("Неразобранных снимков для привязки нет", "info");
			} else {
				showToast(
					`Привязано: ${summary.autoBound}, на проверке: ${summary.pendingReview}, без совпадений: ${summary.unassigned}`,
					summary.autoBound > 0 ? "success" : "info",
				);
			}
			await refetchStudies();
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось выполнить автопривязку снимков";
			clientLogger.warn("[useRadiologyArchiveLogic] Auto-bind scans failed", err, {
				module: "useRadiologyArchiveLogic",
			});
			showToast(msg, "error");
		} finally {
			setIsAutoBinding(false);
		}
	}, [isAutoBinding, refetchStudies]);

	const filteredStudies = useMemo(() => {
		return studies.filter((study) => {
			if (searchQuery.trim()) {
				const q = searchQuery.toLowerCase();
				const patientName = study.patientFullName || study.dicomPatientName || "";
				const matchName = patientName.toLowerCase().includes(q);
				const matchId = study.id.toLowerCase().includes(q);
				if (!matchName && !matchId) return false;
			}
			if (modalityFilter === "cbct" && study.modality !== "CT") return false;
			if (modalityFilter === "opg" && study.modality !== "DX" && study.modality !== "PX") return false;
			if (modalityFilter === "periapical" && study.modality !== "IO") return false;
			if (modalityFilter === "ceph" && study.modality !== "CR") return false;
			if (modalityFilter === "photo" && study.modality !== "XC") return false;
			if (bindingFilter === "bound" && !study.patientId) return false;
			if (bindingFilter === "unassigned" && study.patientId) return false;
			if (bindingFilter === "pending_review" && study.bindingStatus !== "pending_review") return false;
			return true;
		});
	}, [studies, searchQuery, modalityFilter, bindingFilter]);

	return {
		studies,
		setStudies,
		isLoading,
		setIsLoading,
		loadError,
		searchQuery,
		setSearchQuery,
		modalityFilter,
		setModalityFilter,
		bindingFilter,
		setBindingFilter,
		activeControlStudy,
		setActiveControlStudy,
		filteredStudies,
		page,
		setPage,
		pageSize,
		setPageSize,
		coldJobsByStudyId,
		coldStatusByStudyId,
		hydratingStudyIds,
		isAutoBinding,
		analysisJobsSummary,
		runAutoBindScans,
		refreshStudyColdStatus,
		hydrateStudy,
		refetchStudies,
	};
}
