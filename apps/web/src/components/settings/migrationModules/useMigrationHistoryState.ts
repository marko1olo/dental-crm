/**
 * apps/web/src/components/settings/migrationModules/useMigrationHistoryState.ts
 *
 * State & data orchestration for Category-A migration endpoints:
 * - Worker status indicator (GET /api/migration/worker/status)
 * - Runs history list (GET /api/migration/runs)
 * - Run quarantine drawer (GET /api/migration/runs/:runId/quarantine)
 * - F5 active bundle restore (GET /api/migration/bundles/:bundleId)
 * - Delta watermarks indicator (GET /api/migration/watermarks)
 * - Server-side X-ray metadata preview (POST /api/migration/dicom/inspect)
 */

import type {
	MigrationBundleDetailResponse,
	MigrationDeltaWatermarkSummary,
	MigrationQuarantineItem,
	MigrationRunSummary,
} from "@dental/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { isAbortError } from "../../../lib/abortError";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	type DicomInspectResponse,
	MigrationHttpError,
	type MigrationWorkerStatus,
	getMigrationBundleDetailApi,
	getMigrationRunQuarantineApi,
	getMigrationWorkerStatusApi,
	inspectMigrationDicomApi,
	listMigrationRunsApi,
	listMigrationWatermarksApi,
} from "./migrationWizardApi";

export const ACTIVE_MIGRATION_BUNDLE_STORAGE_KEY =
	"dente_active_migration_bundle_id";

export function getActiveMigrationBundleStorageKey(
	organizationId?: string | null,
): string {
	const trimmed = typeof organizationId === "string" ? organizationId.trim() : "";
	return trimmed
		? `${ACTIVE_MIGRATION_BUNDLE_STORAGE_KEY}:${trimmed}`
		: ACTIVE_MIGRATION_BUNDLE_STORAGE_KEY;
}

const bundleIdSchema = z.string().uuid();

export function readStoredActiveMigrationBundleId(
	organizationId?: string | null,
): string | null {
	if (typeof window === "undefined") return null;
	const storageKey = getActiveMigrationBundleStorageKey(organizationId);
	try {
		const params = new URLSearchParams(window.location.search);
		const fromUrl = params.get("bundleId");
		if (fromUrl) {
			const parsedUrl = bundleIdSchema.safeParse(fromUrl.trim());
			if (parsedUrl.success) return parsedUrl.data;
		}
		const stored = window.sessionStorage.getItem(storageKey);
		if (!stored) return null;
		const parsed = bundleIdSchema.safeParse(stored.trim());
		if (!parsed.success) {
			window.sessionStorage.removeItem(storageKey);
			return null;
		}
		return parsed.data;
	} catch (err: unknown) {
		clientLogger.warn("[MigrationWizard] Failed reading stored bundle id:", err);
		return null;
	}
}

export function persistActiveMigrationBundleId(
	bundleId: string,
	organizationId?: string | null,
): void {
	if (typeof window === "undefined") return;
	const parsed = bundleIdSchema.safeParse(bundleId);
	if (!parsed.success) return;
	const storageKey = getActiveMigrationBundleStorageKey(organizationId);
	try {
		window.sessionStorage.setItem(storageKey, parsed.data);
	} catch (err: unknown) {
		clientLogger.warn("[MigrationWizard] Failed saving bundle id:", err);
	}
}

export function clearStoredActiveMigrationBundleId(
	organizationId?: string | null,
): void {
	if (typeof window === "undefined") return;
	const storageKey = getActiveMigrationBundleStorageKey(organizationId);
	try {
		window.sessionStorage.removeItem(storageKey);
	} catch (err: unknown) {
		clientLogger.warn("[MigrationWizard] Failed clearing bundle id:", err);
	}
}

function toHumanError(err: unknown, fallback: string): string {
	return err instanceof Error && err.message.trim().length > 0
		? err.message
		: fallback;
}

export interface UseMigrationHistoryStateOptions {
	readonly organizationId?: string | null | undefined;
	readonly onBundleRestored: (detail: MigrationBundleDetailResponse) => void;
	readonly onNotice: (message: string) => void;
}

export function useMigrationHistoryState({
	organizationId,
	onBundleRestored,
	onNotice,
}: UseMigrationHistoryStateOptions) {
	const [workerStatus, setWorkerStatus] = useState<MigrationWorkerStatus | null>(
		null,
	);
	const [workerStatusLoading, setWorkerStatusLoading] = useState(false);
	const [workerStatusError, setWorkerStatusError] = useState<string | null>(null);

	const [migrationRuns, setMigrationRuns] = useState<MigrationRunSummary[]>([]);
	const [runsLoading, setRunsLoading] = useState(false);
	const [runsError, setRunsError] = useState<string | null>(null);

	const [watermarks, setWatermarks] = useState<MigrationDeltaWatermarkSummary[]>(
		[],
	);
	const [watermarksError, setWatermarksError] = useState<string | null>(null);

	const [restoreLoading, setRestoreLoading] = useState(false);
	const [restoreError, setRestoreError] = useState<string | null>(null);

	const [selectedRunForQuarantine, setSelectedRunForQuarantine] =
		useState<MigrationRunSummary | null>(null);
	const [runQuarantineItems, setRunQuarantineItems] = useState<
		MigrationQuarantineItem[]
	>([]);
	const [runQuarantineCursor, setRunQuarantineCursor] = useState<string | null>(
		null,
	);
	const [runQuarantineLoading, setRunQuarantineLoading] = useState(false);
	const [runQuarantineError, setRunQuarantineError] = useState<string | null>(
		null,
	);
	const [runQuarantineNotFound, setRunQuarantineNotFound] = useState(false);

	const [dicomInspectResult, setDicomInspectResult] =
		useState<DicomInspectResponse | null>(null);
	const [dicomInspectLoading, setDicomInspectLoading] = useState(false);
	const [dicomInspectError, setDicomInspectError] = useState<string | null>(null);

	const onBundleRestoredRef = useRef(onBundleRestored);
	const onNoticeRef = useRef(onNotice);
	onBundleRestoredRef.current = onBundleRestored;
	onNoticeRef.current = onNotice;

	const quarantineRequestSeqRef = useRef(0);
	const restoreAttemptedForOrgRef = useRef<string | null>(null);
	const orgScopeKey = getActiveMigrationBundleStorageKey(organizationId);

	const refreshWorkerStatus = useCallback(async (signal?: AbortSignal) => {
		setWorkerStatusLoading(true);
		setWorkerStatusError(null);
		try {
			const status = await getMigrationWorkerStatusApi(signal);
			if (!signal?.aborted) setWorkerStatus(status);
		} catch (err: unknown) {
			if (isAbortError(err, signal)) return;
			clientLogger.warn("[MigrationWizard] Worker status fetch failed:", err);
			setWorkerStatusError(
				"Не удалось проверить готовность фонового переноса.",
			);
		} finally {
			if (!signal?.aborted) setWorkerStatusLoading(false);
		}
	}, []);

	const refreshMigrationRuns = useCallback(async (signal?: AbortSignal) => {
		setRunsLoading(true);
		setRunsError(null);
		try {
			const runs = await listMigrationRunsApi(signal);
			if (!signal?.aborted) setMigrationRuns(runs);
		} catch (err: unknown) {
			if (isAbortError(err, signal)) return;
			clientLogger.warn("[MigrationWizard] Runs list fetch failed:", err);
			setRunsError(
				toHumanError(
					err,
					"Не удалось загрузить историю переносов. Попробуйте повторить.",
				),
			);
		} finally {
			if (!signal?.aborted) setRunsLoading(false);
		}
	}, []);

	const refreshWatermarks = useCallback(async (signal?: AbortSignal) => {
		setWatermarksError(null);
		try {
			const list = await listMigrationWatermarksApi(undefined, signal);
			if (!signal?.aborted) setWatermarks(list);
		} catch (err: unknown) {
			if (isAbortError(err, signal)) return;
			clientLogger.warn("[MigrationWizard] Watermarks fetch failed:", err);
			setWatermarksError(
				"Не удалось получить дату последней дозагрузки данных.",
			);
		}
	}, []);

	const restoreBundleById = useCallback(
		async (bundleId: string, signal?: AbortSignal) => {
			setRestoreLoading(true);
			setRestoreError(null);
			try {
				const detail = await getMigrationBundleDetailApi(bundleId, signal);
				if (signal?.aborted) return;
				onBundleRestoredRef.current(detail);
				persistActiveMigrationBundleId(detail.bundle.id, organizationId);
			} catch (err: unknown) {
				if (isAbortError(err, signal)) return;
				if (err instanceof MigrationHttpError && err.status === 404) {
					clearStoredActiveMigrationBundleId(organizationId);
					onNoticeRef.current(
						"Сохранённый ранее перенос не найден — можно начать новую загрузку.",
					);
					return;
				}
				clientLogger.warn("[MigrationWizard] Bundle restore failed:", err);
				setRestoreError(
					"Не удалось восстановить незавершённый перенос. Нажмите «Повторить».",
				);
			} finally {
				if (!signal?.aborted) setRestoreLoading(false);
			}
		},
		[organizationId],
	);

	const retryRestoreBundle = useCallback(async () => {
		const savedId = readStoredActiveMigrationBundleId(organizationId);
		if (!savedId) {
			setRestoreError(null);
			return;
		}
		await restoreBundleById(savedId);
	}, [organizationId, restoreBundleById]);

	const refreshBundleDetail = useCallback(
		async (bundleId: string) => {
			await restoreBundleById(bundleId);
		},
		[restoreBundleById],
	);

	const fetchRunQuarantinePage = useCallback(
		async (runId: string, cursor?: string) => {
			const seq = quarantineRequestSeqRef.current + 1;
			quarantineRequestSeqRef.current = seq;
			setRunQuarantineLoading(true);
			setRunQuarantineError(null);
			setRunQuarantineNotFound(false);
			try {
				const res = await getMigrationRunQuarantineApi(runId, {
					limit: 50,
					...(cursor ? { cursor } : {}),
				});
				if (quarantineRequestSeqRef.current !== seq) return;
				setRunQuarantineItems((prev) =>
					cursor ? [...prev, ...res.items] : res.items,
				);
				setRunQuarantineCursor(res.cursor);
			} catch (err: unknown) {
				if (quarantineRequestSeqRef.current !== seq) return;
				clientLogger.warn("[MigrationWizard] Run quarantine fetch failed:", err);
				if (err instanceof MigrationHttpError && err.status === 404) {
					setRunQuarantineNotFound(true);
					setRunQuarantineError("Этот перенос не найден или был удалён.");
				} else {
					setRunQuarantineError(
						toHumanError(
							err,
							"Не удалось загрузить строки, требующие проверки. Нажмите «Повторить».",
						),
					);
				}
			} finally {
				if (quarantineRequestSeqRef.current === seq) {
					setRunQuarantineLoading(false);
				}
			}
		},
		[],
	);

	const openRunQuarantine = useCallback(
		(run: MigrationRunSummary) => {
			setSelectedRunForQuarantine(run);
			setRunQuarantineItems([]);
			setRunQuarantineCursor(null);
			void fetchRunQuarantinePage(run.runId);
		},
		[fetchRunQuarantinePage],
	);

	const closeRunQuarantine = useCallback(() => {
		quarantineRequestSeqRef.current += 1;
		setSelectedRunForQuarantine(null);
		setRunQuarantineItems([]);
		setRunQuarantineCursor(null);
		setRunQuarantineError(null);
		setRunQuarantineNotFound(false);
		setRunQuarantineLoading(false);
	}, []);

	const loadMoreRunQuarantine = useCallback(() => {
		if (!selectedRunForQuarantine || !runQuarantineCursor || runQuarantineLoading) {
			return;
		}
		void fetchRunQuarantinePage(
			selectedRunForQuarantine.runId,
			runQuarantineCursor,
		);
	}, [fetchRunQuarantinePage, runQuarantineCursor, runQuarantineLoading, selectedRunForQuarantine]);

	const retryRunQuarantine = useCallback(() => {
		if (!selectedRunForQuarantine) return;
		void fetchRunQuarantinePage(selectedRunForQuarantine.runId);
	}, [fetchRunQuarantinePage, selectedRunForQuarantine]);

	const inspectDicomFile = useCallback(async (filePath: string) => {
		const trimmed = filePath.trim();
		if (!trimmed) {
			setDicomInspectError("Укажите путь к файлу снимка на сервере клиники.");
			return;
		}
		setDicomInspectLoading(true);
		setDicomInspectError(null);
		try {
			const res = await inspectMigrationDicomApi(trimmed);
			setDicomInspectResult(res);
		} catch (err: unknown) {
			clientLogger.warn("[MigrationWizard] DICOM inspect failed:", err);
			setDicomInspectResult(null);
			setDicomInspectError(
				toHumanError(
					err,
					"Не удалось прочитать сведения о снимке. Проверьте путь и права доступа.",
				),
			);
		} finally {
			setDicomInspectLoading(false);
		}
	}, []);

	const clearDicomInspect = useCallback(() => {
		setDicomInspectResult(null);
		setDicomInspectError(null);
	}, []);

	useEffect(() => {
		const controller = new AbortController();
		void refreshWorkerStatus(controller.signal);
		void refreshMigrationRuns(controller.signal);
		void refreshWatermarks(controller.signal);

		if (restoreAttemptedForOrgRef.current !== orgScopeKey) {
			restoreAttemptedForOrgRef.current = orgScopeKey;
			const savedBundleId = readStoredActiveMigrationBundleId(organizationId);
			if (savedBundleId) {
				void restoreBundleById(savedBundleId, controller.signal);
			}
		}

		return () => {
			controller.abort();
		};
	}, [
		orgScopeKey,
		organizationId,
		refreshMigrationRuns,
		refreshWatermarks,
		refreshWorkerStatus,
		restoreBundleById,
	]);

	return {
		workerStatus,
		workerStatusLoading,
		workerStatusError,
		refreshWorkerStatus,
		migrationRuns,
		runsLoading,
		runsError,
		refreshMigrationRuns,
		watermarks,
		watermarksError,
		refreshWatermarks,
		restoreLoading,
		restoreError,
		setRestoreError,
		retryRestoreBundle,
		refreshBundleDetail,
		selectedRunForQuarantine,
		runQuarantineItems,
		runQuarantineCursor,
		runQuarantineLoading,
		runQuarantineError,
		runQuarantineNotFound,
		openRunQuarantine,
		closeRunQuarantine,
		loadMoreRunQuarantine,
		retryRunQuarantine,
		dicomInspectResult,
		dicomInspectLoading,
		dicomInspectError,
		inspectDicomFile,
		clearDicomInspect,
	};
}
