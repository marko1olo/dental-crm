/**
 * apps/web/src/components/settings/migrationModules/useMigrationWizardController.ts
 *
 * Canonical Omni-Migrator 2.0 React state controller:
 * - Bounded 64 KB file.slice preview (no full file.text() into RAM)
 * - Orchestrates 3 seamless paths (Autopilot / Quiz / Expert)
 * - Live SSE progress stream cleanup via AbortController
 */

import type {
	BundleProbeResponse,
	BundleProgressEvent,
	BundleQuarantineItem,
	BundleReconciliationResponse,
	BundleTableMappingOverride,
	MigrationBundleDetailResponse,
	MigrationOpeningBalancesPolicy,
} from "@dental/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	type BundleQuarantineResolutionInput,
	type DetectedLocalCrmSummary,
	MIGRATION_PREVIEW_SLICE_BYTES,
	clarifyAnswerApi,
	executeBundleApi,
	loadQuarantineApi,
	openPrintableActApi,
	resolveQuarantineApi,
	rollbackBundleApi,
	runLocalDiscoveryApi,
	saveExpertSpecApi,
	subscribeBundleEventsSse,
	uploadAndProbeBundleApi,
} from "./migrationWizardApi";
import {
	useMigrationHistoryState,
	clearStoredActiveMigrationBundleId,
	persistActiveMigrationBundleId,
} from "./useMigrationHistoryState";
import type {
	MigratorScreenStep,
	MigratorSourceChannel,
} from "./migrationWizardTypes";

export {
	MIGRATION_PREVIEW_SLICE_BYTES,
	type BundleQuarantineResolutionInput,
	type DetectedLocalCrmSummary,
};

export interface UseMigrationWizardControllerOptions {
	readonly organizationId?: string | null | undefined;
}

export function useMigrationWizardController(
	options: UseMigrationWizardControllerOptions = {},
) {
	const organizationId = options.organizationId;
	const [step, setStep] = useState<MigratorScreenStep>("source");
	const [sourceChannel, setSourceChannel] =
		useState<MigratorSourceChannel>("files");
	const [allowSmartAssist, setAllowSmartAssist] = useState(true);
	const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
	const [filePreviewHead, setFilePreviewHead] = useState<string>("");
	const [busy, setBusy] = useState(false);
	const [busyLabel, setBusyLabel] = useState<string>("");
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
	const [deductionToast, setDeductionToast] = useState<string | null>(null);

	const [bundleDetail, setBundleDetail] =
		useState<MigrationBundleDetailResponse | null>(null);
	const [probeData, setProbeData] = useState<BundleProbeResponse | null>(null);
	const [progressEvent, setProgressEvent] =
		useState<BundleProgressEvent | null>(null);
	const [reconciliation, setReconciliation] =
		useState<BundleReconciliationResponse | null>(null);
	const [quarantineItems, setQuarantineItems] = useState<
		BundleQuarantineItem[]
	>([]);
	const [quarantineOpenCount, setQuarantineOpenCount] = useState(0);
	const [quarantineCursor, setQuarantineCursor] = useState<string | null>(null);
	const [detectedLocalCrms, setDetectedLocalCrms] = useState<
		DetectedLocalCrmSummary[]
	>([]);
	const [discoveryLoading, setDiscoveryLoading] = useState(false);
	const [expertDrawerOpen, setExpertDrawerOpen] = useState(false);
	const [quarantineDrawerOpen, setQuarantineDrawerOpen] = useState(false);

	const sseAbortRef = useRef<AbortController | null>(null);

	const handleBundleRestored = useCallback(
		(detail: MigrationBundleDetailResponse) => {
			setBundleDetail(detail);
		},
		[],
	);

	const history = useMigrationHistoryState({
		organizationId,
		onBundleRestored: handleBundleRestored,
		onNotice: setNoticeMessage,
	});
	const prevOrgScopeRef = useRef<string | null | undefined>(organizationId);
	useEffect(() => {
		if (prevOrgScopeRef.current !== organizationId) {
			prevOrgScopeRef.current = organizationId;
			if (sseAbortRef.current) {
				sseAbortRef.current.abort();
				sseAbortRef.current = null;
			}
			setStep("source");
			setSelectedFiles([]);
			setFilePreviewHead("");
			setBundleDetail(null);
			setProbeData(null);
			setProgressEvent(null);
			setReconciliation(null);
			setQuarantineItems([]);
			setQuarantineOpenCount(0);
			setQuarantineCursor(null);
			setExpertDrawerOpen(false);
			setQuarantineDrawerOpen(false);
			setDeductionToast(null);
			setErrorMessage(null);
			setNoticeMessage(null);
		}
	}, [organizationId]);

	const isDesktopNative =
		typeof window !== "undefined" && Boolean(window.denteDesktopNative);

	const stopStreams = useCallback(() => {
		if (sseAbortRef.current) {
			sseAbortRef.current.abort();
			sseAbortRef.current = null;
		}
	}, []);

	useEffect(() => {
		return () => {
			stopStreams();
		};
	}, [stopStreams]);

	const runLocalDiscovery = useCallback(async () => {
		setDiscoveryLoading(true);
		setErrorMessage(null);
		try {
			setDetectedLocalCrms(await runLocalDiscoveryApi());
		} catch (err: unknown) {
			clientLogger.warn("[MigrationWizard] Local CRM discovery failed:", err);
			setErrorMessage(
				err instanceof Error
					? err.message
					: "Не удалось проверить программы клиники на этом компьютере.",
			);
		} finally {
			setDiscoveryLoading(false);
		}
	}, []);

	const previewFilesSlice = useCallback(async (files: File[]) => {
		setSelectedFiles(files);
		setErrorMessage(null);
		const first = files[0];
		if (!first) {
			setFilePreviewHead("");
			return;
		}
		const lower = first.name.toLowerCase();
		const isTextLike =
			lower.endsWith(".csv") ||
			lower.endsWith(".tsv") ||
			lower.endsWith(".txt") ||
			lower.endsWith(".sql");
		if (!isTextLike) {
			setFilePreviewHead("");
			return;
		}
		try {
			const headText = await first
				.slice(0, MIGRATION_PREVIEW_SLICE_BYTES)
				.text();
			setFilePreviewHead(headText);
		} catch (err: unknown) {
			clientLogger.warn("[MigrationWizard] File slice preview failed:", err);
			setFilePreviewHead("");
		}
	}, []);

	const uploadAndProbeFiles = useCallback(
		async (
			files: File[],
			opts?: {
				preferredVendorCode?: string | null | undefined;
				syncMode?: "initial" | "delta_cutover" | undefined;
				parentBundleId?: string | null | undefined;
			},
		) => {
			if (files.length === 0) {
				setErrorMessage("Выберите файл или архив из старой программы.");
				return;
			}
			setBusy(true);
			setBusyLabel("Загружаем и разбираем структуру выгрузки...");
			setErrorMessage(null);
			setNoticeMessage(null);

			try {
				const { detail, probed } = await uploadAndProbeBundleApi({
					files,
					allowSmartAssist,
					preferredVendorCode: opts?.preferredVendorCode,
					syncMode: opts?.syncMode,
					parentBundleId: opts?.parentBundleId,
					onProgressLabel: setBusyLabel,
				});
				setBundleDetail(detail);
				setProbeData(probed);
				persistActiveMigrationBundleId(detail.bundle.id, organizationId);

				if (
					probed.confidenceRoute === "human_quiz" &&
					probed.clarificationSession.pendingQuestions.length > 0
				) {
					setStep("quiz");
				} else if (probed.confidenceRoute === "expert_table") {
					setStep("autopilot");
					setExpertDrawerOpen(true);
				} else {
					setStep("autopilot");
				}
			} catch (err: unknown) {
				clientLogger.warn("[MigrationWizard] Upload & probe failed:", err);
				setErrorMessage(
					err instanceof Error
						? err.message
						: "Не удалось разобрать выбранные файлы.",
				);
			} finally {
				setBusy(false);
				setBusyLabel("");
			}
		},
		[allowSmartAssist, organizationId],
	);

	const answerClarificationQuestion = useCallback(
		async (
			questionId: string,
			selectedOptionId: string,
			customTargetField?: string,
		) => {
			const bundleId = probeData?.bundle.id ?? bundleDetail?.bundle.id;
			if (!bundleId) return;
			setBusy(true);
			setBusyLabel("Применяем ваш ответ...");
			setErrorMessage(null);
			try {
				const res = await clarifyAnswerApi({
					bundleId,
					questionId,
					selectedOptionId,
					customTargetField,
				});
				setProbeData((prev) =>
					prev
						? {
								...prev,
								bundle: res.bundle,
								confidenceRoute: res.bundle.confidenceRoute,
								clarificationSession: res.clarificationSession,
							}
						: prev,
				);
				setDeductionToast(
					res.deducedCount > 0
						? `Готово: ещё ${res.deducedCount} похожих вопросов определились автоматически.`
						: null,
				);
				if (res.readyForAutopilot) {
					setStep("autopilot");
				}
			} catch (err: unknown) {
				clientLogger.warn("[MigrationWizard] Clarify failed:", err);
				setErrorMessage(
					err instanceof Error
						? err.message
						: "Не удалось сохранить ответ. Попробуйте ещё раз.",
				);
			} finally {
				setBusy(false);
				setBusyLabel("");
			}
		},
		[bundleDetail?.bundle.id, probeData?.bundle.id],
	);

	const saveExpertSpec = useCallback(
		async (input: {
			tableOverrides: BundleTableMappingOverride[];
			openingBalancesPolicy: MigrationOpeningBalancesPolicy;
			vendorCode?: string | null | undefined;
			notes?: string | null | undefined;
		}) => {
			const bundleId = probeData?.bundle.id ?? bundleDetail?.bundle.id;
			if (!bundleId) return;
			setBusy(true);
			setBusyLabel("Сохраняем настройки сопоставления...");
			setErrorMessage(null);
			try {
				const reprobed = await saveExpertSpecApi({
					bundleId,
					allowSmartAssist,
					...input,
				});
				setProbeData(reprobed);
				setExpertDrawerOpen(false);
				setStep("autopilot");
				setNoticeMessage("Настройка полей сохранена.");
			} catch (err: unknown) {
				clientLogger.warn("[MigrationWizard] Save expert spec failed:", err);
				setErrorMessage(
					err instanceof Error
						? err.message
						: "Не удалось сохранить соответствие полей.",
				);
			} finally {
				setBusy(false);
				setBusyLabel("");
			}
		},
		[allowSmartAssist, bundleDetail?.bundle.id, probeData?.bundle.id],
	);

	const loadBundleQuarantine = useCallback(
		async (bundleIdOverride?: string, cursor?: string) => {
			const bundleId =
				bundleIdOverride ?? probeData?.bundle.id ?? bundleDetail?.bundle.id;
			if (!bundleId) return;
			try {
				const data = await loadQuarantineApi(bundleId, cursor);
				setQuarantineItems((prev) =>
					cursor ? [...prev, ...data.items] : data.items,
				);
				setQuarantineOpenCount(data.openCount);
				setQuarantineCursor(data.nextCursor);
			} catch (err: unknown) {
				clientLogger.warn("[MigrationWizard] Quarantine load failed:", err);
			}
		},
		[bundleDetail?.bundle.id, probeData?.bundle.id],
	);

	const executeCurrentBundle = useCallback(
		async (dryRun: boolean) => {
			const bundleId = probeData?.bundle.id ?? bundleDetail?.bundle.id;
			if (!bundleId) return;
			setStep("running");
			setBusy(true);
			setBusyLabel(
				dryRun
					? "Выполняем пробную проверку без записи в базу..."
					: "Переносим карты пациентов, визиты и оплаты...",
			);
			setErrorMessage(null);
			stopStreams();
			const controller = new AbortController();
			sseAbortRef.current = controller;
			void subscribeBundleEventsSse(bundleId, controller.signal, setProgressEvent);

			try {
				const clarificationAnswers =
					probeData?.clarificationSession.resolvedQuestions.reduce<
						Record<string, string>
					>((acc, item) => {
						acc[item.questionId] = item.selectedOptionId;
						return acc;
					}, {}) ?? {};

				const { detail, reconciliation: recReport } = await executeBundleApi({
					bundleId,
					dryRun,
					clarificationAnswers,
				});
				setBundleDetail(detail);
				setReconciliation(recReport);
				await loadBundleQuarantine(bundleId);
				void history.refreshWorkerStatus();
				void history.refreshMigrationRuns();
				void history.refreshWatermarks();
				setStep("report");
			} catch (err: unknown) {
				clientLogger.warn("[MigrationWizard] Bundle execute failed:", err);
				setErrorMessage(
					err instanceof Error
						? err.message
						: "Во время переноса произошёл сбой. Проверьте детали.",
				);
			} finally {
				setBusy(false);
				setBusyLabel("");
				stopStreams();
			}
		},
		[
			bundleDetail?.bundle.id,
			loadBundleQuarantine,
			probeData?.bundle.id,
			probeData?.clarificationSession.resolvedQuestions,
			stopStreams,
			history.refreshMigrationRuns,
			history.refreshWatermarks,
			history.refreshWorkerStatus,
		],
	);

	const resolveQuarantineBatch = useCallback(
		async (items: readonly BundleQuarantineResolutionInput[]) => {
			const bundleId = probeData?.bundle.id ?? bundleDetail?.bundle.id;
			if (!bundleId || items.length === 0) return;
			setBusy(true);
			setBusyLabel("Догружаем исправленные записи...");
			setErrorMessage(null);
			try {
				const { resolution, reconciliation: recReport } =
					await resolveQuarantineApi({ bundleId, items });
				setQuarantineOpenCount(resolution.remainingOpenCount);
				await loadBundleQuarantine(bundleId);
				setReconciliation(recReport);
				setNoticeMessage(
					`Обработано записей: ${resolution.resolvedCount}. Осталось на разбор: ${resolution.remainingOpenCount}.`,
				);
			} catch (err: unknown) {
				clientLogger.warn("[MigrationWizard] Quarantine resolve failed:", err);
				setErrorMessage(
					err instanceof Error
						? err.message
						: "Не удалось применить исправление записи.",
				);
			} finally {
				setBusy(false);
				setBusyLabel("");
			}
		},
		[bundleDetail?.bundle.id, loadBundleQuarantine, probeData?.bundle.id],
	);

	const rollbackCurrentBundle = useCallback(async () => {
		const bundleId = probeData?.bundle.id ?? bundleDetail?.bundle.id;
		if (!bundleId) return;
		setBusy(true);
		setBusyLabel("Отменяем этот перенос и восстанавливаем прежнее состояние...");
		setErrorMessage(null);
		try {
			await rollbackBundleApi(bundleId);
			clearStoredActiveMigrationBundleId(organizationId);
			setStep("source");
			setBundleDetail(null);
			setProbeData(null);
			setReconciliation(null);
			setQuarantineItems([]);
			setQuarantineOpenCount(0);
			setSelectedFiles([]);
			void history.refreshWorkerStatus();
			void history.refreshMigrationRuns();
			void history.refreshWatermarks();
			setNoticeMessage("Перенос полностью отменён.");
		} catch (err: unknown) {
			clientLogger.warn("[MigrationWizard] Bundle rollback failed:", err);
			setErrorMessage(
				err instanceof Error
					? err.message
					: "Не удалось выполнить откат переноса.",
			);
		} finally {
			setBusy(false);
			setBusyLabel("");
		}
	}, [
		bundleDetail?.bundle.id,
		history.refreshMigrationRuns,
		history.refreshWatermarks,
		history.refreshWorkerStatus,
		organizationId,
		probeData?.bundle.id,
	]);

	const openPrintableAct = useCallback(async () => {
		const bundleId = probeData?.bundle.id ?? bundleDetail?.bundle.id;
		if (!bundleId) return;
		try {
			await openPrintableActApi(bundleId);
		} catch (err: unknown) {
			clientLogger.warn("[MigrationWizard] Open printable act failed:", err);
			setErrorMessage(
				err instanceof Error
					? err.message
					: "Не удалось сформировать печатный акт сверки.",
			);
		}
	}, [
		bundleDetail?.bundle.id,
		history.refreshMigrationRuns,
		history.refreshWatermarks,
		history.refreshWorkerStatus,
		organizationId,
		probeData?.bundle.id,
	]);

	const resetWizard = useCallback(() => {
		stopStreams();
		clearStoredActiveMigrationBundleId(organizationId);
		history.clearDicomInspect();
		history.setRestoreError(null);
		setStep("source");
		setSelectedFiles([]);
		setFilePreviewHead("");
		setBundleDetail(null);
		setProbeData(null);
		setProgressEvent(null);
		setReconciliation(null);
		setQuarantineItems([]);
		setQuarantineOpenCount(0);
		setQuarantineCursor(null);
		setExpertDrawerOpen(false);
		setQuarantineDrawerOpen(false);
		setDeductionToast(null);
		setErrorMessage(null);
		setNoticeMessage(null);
	}, [history.clearDicomInspect, history.setRestoreError, organizationId, stopStreams]);

	return {
		step,
		setStep,
		sourceChannel,
		setSourceChannel,
		allowSmartAssist,
		setAllowSmartAssist,
		selectedFiles,
		filePreviewHead,
		busy,
		busyLabel,
		errorMessage,
		setErrorMessage,
		noticeMessage,
		setNoticeMessage,
		deductionToast,
		bundleDetail,
		probeData,
		progressEvent,
		reconciliation,
		quarantineItems,
		quarantineOpenCount,
		quarantineCursor,
		detectedLocalCrms,
		discoveryLoading,
		isDesktopNative,
		expertDrawerOpen,
		setExpertDrawerOpen,
		quarantineDrawerOpen,
		setQuarantineDrawerOpen,
		runLocalDiscovery,
		previewFilesSlice,
		uploadAndProbeFiles,
		answerClarificationQuestion,
		saveExpertSpec,
		executeCurrentBundle,
		loadBundleQuarantine,
		resolveQuarantineBatch,
		rollbackCurrentBundle,
		openPrintableAct,
		resetWizard,
		...history,
	};
}
