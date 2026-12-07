/**
 * apps/web/src/components/settings/migrationModules/useMigrationM7Controller.ts
 *
 * Self-contained React state & polling controller for M7 migration modules:
 * - Revenue Loss Audit + PDF export
 * - Dual-Source Merge + Shared Phone Quarantine count
 * - Night Media Backfill with live polling & Pause/Resume
 */

import type {
	MigrationBundleSummary,
	MigrationSourceBundleRole,
	MigrationSourceMergeSummary,
	TrojanRevenueAuditReport,
} from "@dental/shared";
import { useCallback, useEffect, useState } from "react";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	type MediaBackfillJob,
	type MediaBackfillMode,
	downloadTrojanRevenueAuditPdfApi,
	generateTrojanRevenueAuditApi,
	getMediaBackfillJobApi,
	getTrojanRevenueAuditApi,
	listMigrationBundlesApi,
	mergeSecondaryBundleApi,
	startMediaBackfillJobApi,
	updateMediaBackfillActionApi,
} from "./migrationM7Api";

export interface UseMigrationM7ControllerResult {
	readonly auditReport: TrojanRevenueAuditReport | null;
	readonly auditLoading: boolean;
	readonly auditPdfLoading: boolean;
	readonly auditError: string | null;
	readonly runRevenueAudit: () => Promise<void>;
	readonly downloadRevenueAuditPdf: () => Promise<void>;

	readonly secondaryBundles: readonly MigrationBundleSummary[];
	readonly mergeSummary: MigrationSourceMergeSummary | null;
	readonly mergeLoading: boolean;
	readonly mergeError: string | null;
	readonly runDualSourceMerge: (params: {
		secondaryBundleId: string;
		secondarySourceType: MigrationSourceBundleRole;
		familyBirthYearDiff: number;
	}) => Promise<void>;

	readonly mediaJob: MediaBackfillJob | null;
	readonly mediaLoading: boolean;
	readonly mediaError: string | null;
	readonly startMediaBackfill: (params: {
		mode: MediaBackfillMode;
		hotWindowDays: number;
		nightWindowStartHour: number;
		nightWindowEndHour: number;
		maxThroughputKbps: number;
	}) => Promise<void>;
	readonly toggleMediaPause: () => Promise<void>;
	readonly refreshMediaJob: () => Promise<void>;
}

const ACTIVE_MEDIA_STATUSES = new Set([
	"queued",
	"running_hot",
	"running_cold",
	"paused_business_hours",
]);

export function useMigrationM7Controller(
	bundleId: string | null | undefined,
): UseMigrationM7ControllerResult {
	const [auditReport, setAuditReport] = useState<TrojanRevenueAuditReport | null>(null);
	const [auditLoading, setAuditLoading] = useState(false);
	const [auditPdfLoading, setAuditPdfLoading] = useState(false);
	const [auditError, setAuditError] = useState<string | null>(null);

	const [secondaryBundles, setSecondaryBundles] = useState<readonly MigrationBundleSummary[]>([]);
	const [mergeSummary, setMergeSummary] = useState<MigrationSourceMergeSummary | null>(null);
	const [mergeLoading, setMergeLoading] = useState(false);
	const [mergeError, setMergeError] = useState<string | null>(null);

	const [mediaJob, setMediaJob] = useState<MediaBackfillJob | null>(null);
	const [mediaLoading, setMediaLoading] = useState(false);
	const [mediaError, setMediaError] = useState<string | null>(null);

	useEffect(() => {
		if (!bundleId) {
			setAuditReport(null);
			setSecondaryBundles([]);
			setMergeSummary(null);
			setMediaJob(null);
			return;
		}

		const controller = new AbortController();
		let active = true;

		void (async () => {
			try {
				const [existingAudit, bundles, existingJob] = await Promise.all([
					getTrojanRevenueAuditApi(bundleId, controller.signal),
					listMigrationBundlesApi(controller.signal),
					getMediaBackfillJobApi(bundleId, controller.signal),
				]);
				if (!active || controller.signal.aborted) return;
				setAuditReport(existingAudit);
				setSecondaryBundles(bundles.filter((item) => item.id !== bundleId));
				setMediaJob(existingJob);
			} catch (err: unknown) {
				if (!active || controller.signal.aborted) return;
				clientLogger.warn("[MigrationM7] Initial hydration failed", err);
			}
		})();

		return () => {
			active = false;
			controller.abort();
		};
	}, [bundleId]);

	useEffect(() => {
		if (!bundleId || !mediaJob || !ACTIVE_MEDIA_STATUSES.has(mediaJob.status)) {
			return;
		}

		const controller = new AbortController();
		const timer = setInterval(() => {
			void (async () => {
				try {
					const freshJob = await getMediaBackfillJobApi(bundleId, controller.signal);
					if (!controller.signal.aborted && freshJob) {
						setMediaJob(freshJob);
					}
				} catch (err: unknown) {
					if (!controller.signal.aborted) {
						clientLogger.warn("[MigrationM7] Media backfill poll failed", err);
					}
				}
			})();
		}, 5000);

		return () => {
			clearInterval(timer);
			controller.abort();
		};
	}, [bundleId, mediaJob?.id, mediaJob?.status]);

	const runRevenueAudit = useCallback(async () => {
		if (!bundleId || auditLoading) return;
		setAuditLoading(true);
		setAuditError(null);
		try {
			const report = await generateTrojanRevenueAuditApi(bundleId);
			setAuditReport(report);
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось выполнить аудит выручки.";
			setAuditError(msg);
			clientLogger.warn("[MigrationM7] runRevenueAudit error", err);
		} finally {
			setAuditLoading(false);
		}
	}, [auditLoading, bundleId]);

	const downloadRevenueAuditPdf = useCallback(async () => {
		if (!bundleId || auditPdfLoading) return;
		setAuditPdfLoading(true);
		setAuditError(null);
		try {
			await downloadTrojanRevenueAuditPdfApi(bundleId);
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось скачать отчёт в PDF.";
			setAuditError(msg);
			clientLogger.warn("[MigrationM7] downloadRevenueAuditPdf error", err);
		} finally {
			setAuditPdfLoading(false);
		}
	}, [auditPdfLoading, bundleId]);

	const runDualSourceMerge = useCallback(
		async (params: {
			secondaryBundleId: string;
			secondarySourceType: MigrationSourceBundleRole;
			familyBirthYearDiff: number;
		}) => {
			if (!bundleId || mergeLoading) return;
			setMergeLoading(true);
			setMergeError(null);
			try {
				const summary = await mergeSecondaryBundleApi(bundleId, {
					secondaryBundleId: params.secondaryBundleId,
					secondarySourceType: params.secondarySourceType,
					autoLinkFamilyThresholdBirthYearDiff: params.familyBirthYearDiff,
				});
				setMergeSummary(summary);
			} catch (err: unknown) {
				const msg =
					err instanceof Error ? err.message : "Не удалось объединить данные из второй базы.";
				setMergeError(msg);
				clientLogger.warn("[MigrationM7] runDualSourceMerge error", err);
			} finally {
				setMergeLoading(false);
			}
		},
		[bundleId, mergeLoading],
	);

	const startMediaBackfill = useCallback(
		async (params: {
			mode: MediaBackfillMode;
			hotWindowDays: number;
			nightWindowStartHour: number;
			nightWindowEndHour: number;
			maxThroughputKbps: number;
		}) => {
			if (!bundleId || mediaLoading) return;
			setMediaLoading(true);
			setMediaError(null);
			try {
				const job = await startMediaBackfillJobApi(bundleId, params);
				setMediaJob(job);
			} catch (err: unknown) {
				const msg =
					err instanceof Error ? err.message : "Не удалось запустить перенос медиаархива.";
				setMediaError(msg);
				clientLogger.warn("[MigrationM7] startMediaBackfill error", err);
			} finally {
				setMediaLoading(false);
			}
		},
		[bundleId, mediaLoading],
	);

	const toggleMediaPause = useCallback(async () => {
		if (!mediaJob || mediaLoading) return;
		const isPaused =
			mediaJob.status === "paused_manual" || mediaJob.status === "paused_business_hours";
		const action = isPaused ? "resume" : "pause";
		setMediaLoading(true);
		setMediaError(null);
		try {
			const updated = await updateMediaBackfillActionApi(mediaJob.id, action);
			setMediaJob(updated);
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось изменить состояние переноса снимков.";
			setMediaError(msg);
			clientLogger.warn("[MigrationM7] toggleMediaPause error", err);
		} finally {
			setMediaLoading(false);
		}
	}, [mediaJob, mediaLoading]);

	const refreshMediaJob = useCallback(async () => {
		if (!bundleId || mediaLoading) return;
		setMediaLoading(true);
		setMediaError(null);
		try {
			const fresh = await getMediaBackfillJobApi(bundleId);
			setMediaJob(fresh);
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось обновить статус переноса снимков.";
			setMediaError(msg);
			clientLogger.warn("[MigrationM7] refreshMediaJob error", err);
		} finally {
			setMediaLoading(false);
		}
	}, [bundleId, mediaLoading]);

	return {
		auditReport,
		auditLoading,
		auditPdfLoading,
		auditError,
		runRevenueAudit,
		downloadRevenueAuditPdf,

		secondaryBundles,
		mergeSummary,
		mergeLoading,
		mergeError,
		runDualSourceMerge,

		mediaJob,
		mediaLoading,
		mediaError,
		startMediaBackfill,
		toggleMediaPause,
		refreshMediaJob,
	};
}
