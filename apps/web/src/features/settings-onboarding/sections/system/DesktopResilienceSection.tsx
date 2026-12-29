import React, { useCallback, useEffect, useState } from "react";
import { Copy, Download, History } from "lucide-react";
import { showToast } from "../../../../components/GlobalToast";
import { GraphicsDiagnosticsBanner } from "../../../../components/diagnostics/GraphicsDiagnosticsBanner";
import { CbctProblemReportModal } from "../../../../components/diagnostics/CbctProblemReportModal";
import {
	DenteBadge,
	DenteButton,
	DenteInlineConfirm,
	DenteStatusBanner,
} from "../../../../components/ui";
import { copyToClinicClipboard } from "../../../../components/ui/CopyableValue.js";
import { getDesktopNativeApi } from "../../../../native/desktop/platformDetection";
import type {
	DesktopGraphicsDiagnostics,
	DesktopNativeApi,
	DesktopRollbackStatus,
} from "../../../../native/desktop/types";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { triggerBrowserBlobDownload } from "../../../../services/settingsApi";

export interface DesktopResilienceSectionProps {
	readonly desktopApiOverride?: DesktopNativeApi | null | undefined;
	readonly initialGraphicsDiagnostics?: DesktopGraphicsDiagnostics | null | undefined;
	readonly initialRollbackStatus?: DesktopRollbackStatus | null | undefined;
}

/**
 * Pure helper: decides whether rollback button should be rendered.
 * Fail-closed: only true inside desktop bridge with a populated backup slot.
 */
export function canShowDesktopRollbackControl(
	nativeApi: DesktopNativeApi | null | undefined,
	rollbackStatus: DesktopRollbackStatus | null | undefined,
): boolean {
	if (!nativeApi || typeof nativeApi.rollbackToPreviousVersion !== "function") {
		return false;
	}
	return Boolean(rollbackStatus && rollbackStatus.available === true);
}

/**
 * Desktop-only diagnostics & recovery section inside ClinicDiagnosticsPanel.
 * Renders null (0px) in web browsers when `window.denteDesktopNative` is absent.
 * Uses only Secondary / Ghost / Destructive-Ghost buttons to keep 1 Primary CTA on the panel.
 */
export const DesktopResilienceSection: React.FC<DesktopResilienceSectionProps> = ({
	desktopApiOverride,
	initialGraphicsDiagnostics = null,
	initialRollbackStatus = null,
}) => {
	const nativeApi = desktopApiOverride !== undefined ? desktopApiOverride : getDesktopNativeApi();

	const [rollbackStatus, setRollbackStatus] = useState<DesktopRollbackStatus | null>(
		initialRollbackStatus,
	);
	const [isExportingJournal, setIsExportingJournal] = useState(false);
	const [isRollingBack, setIsRollingBack] = useState(false);
	const [isProblemReportOpen, setIsProblemReportOpen] = useState(false);
	const [rollbackNotice, setRollbackNotice] = useState<string | null>(null);
	const [desktopError, setDesktopError] = useState<string | null>(null);
	const [lastFailedAction, setLastFailedAction] = useState<"journal_copy" | "journal_download" | "rollback" | null>(
		null,
	);

	const hasJournalBridge = Boolean(nativeApi && typeof nativeApi.getDiagnosticJournal === "function");
	const showRollbackControl = canShowDesktopRollbackControl(nativeApi, rollbackStatus);

	useEffect(() => {
		if (!nativeApi || initialRollbackStatus !== null) return;
		if (typeof nativeApi.getRollbackStatus !== "function") return;
		let cancelled = false;
		void nativeApi
			.getRollbackStatus()
			.then((status) => {
				if (!cancelled && status) {
					setRollbackStatus(status);
				}
			})
			.catch((err: unknown) => {
				clientLogger.warn("[DesktopResilienceSection] Failed to check rollback slot status", err, {
					module: "DesktopResilienceSection",
				});
			});
		return () => {
			cancelled = true;
		};
	}, [nativeApi, initialRollbackStatus]);

	const fetchJournalText = useCallback(async (): Promise<{ fileName: string; jsonlText: string; entryCount: number } | null> => {
		if (!nativeApi || typeof nativeApi.getDiagnosticJournal !== "function") {
			return null;
		}
		const res = await nativeApi.getDiagnosticJournal({ limit: 200 });
		if (!res || !res.ok) {
			throw new Error("Не удалось прочитать журнал действий.");
		}
		return {
			fileName: res.fileName || "journal-last.jsonl",
			jsonlText: res.jsonlText || "",
			entryCount: res.entryCount || 0,
		};
	}, [nativeApi]);

	const handleCopyJournal = useCallback(async () => {
		setIsExportingJournal(true);
		setDesktopError(null);
		setLastFailedAction(null);
		try {
			const data = await fetchJournalText();
			if (!data) return;
			if (data.entryCount === 0 || !data.jsonlText.trim()) {
				showToast("Журнал пока пуст — новые события появятся при работе программы", "info");
				return;
			}
			const copied = await copyToClinicClipboard(data.jsonlText);
			if (!copied) {
				throw new Error("Не удалось скопировать журнал в буфер обмена.");
			}
			showToast("Журнал действий скопирован без персональных данных", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось скопировать журнал — данные клиники не затронуты. Попробуйте снова.";
			clientLogger.warn("[DesktopResilienceSection] Copy diagnostic journal failed", err, {
				module: "DesktopResilienceSection",
			});
			setDesktopError(msg);
			setLastFailedAction("journal_copy");
			showToast(msg, "error");
		} finally {
			setIsExportingJournal(false);
		}
	}, [fetchJournalText]);

	const handleDownloadJournal = useCallback(async () => {
		setIsExportingJournal(true);
		setDesktopError(null);
		setLastFailedAction(null);
		try {
			const data = await fetchJournalText();
			if (!data) return;
			if (data.entryCount === 0 || !data.jsonlText.trim()) {
				showToast("Журнал пока пуст — новые события появятся при работе программы", "info");
				return;
			}
			const blob = new Blob([data.jsonlText], { type: "application/x-ndjson;charset=utf-8" });
			await triggerBrowserBlobDownload(blob, data.fileName);
			showToast("Журнал действий сохранён без персональных данных", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось сохранить журнал — данные клиники не затронуты. Попробуйте снова.";
			clientLogger.warn("[DesktopResilienceSection] Download diagnostic journal failed", err, {
				module: "DesktopResilienceSection",
			});
			setDesktopError(msg);
			setLastFailedAction("journal_download");
			showToast(msg, "error");
		} finally {
			setIsExportingJournal(false);
		}
	}, [fetchJournalText]);

	const handleRollback = useCallback(async () => {
		if (!nativeApi || typeof nativeApi.rollbackToPreviousVersion !== "function") {
			return;
		}
		setIsRollingBack(true);
		setDesktopError(null);
		setRollbackNotice(null);
		setLastFailedAction(null);
		try {
			const res = await nativeApi.rollbackToPreviousVersion({
				confirmed: true,
				reason: "Ручной возврат к предыдущей версии из настроек",
			});
			if (!res || !res.ok) {
				const errMsg = res?.error || "Не удалось переключить программу на предыдущую версию.";
				setDesktopError(errMsg);
				setLastFailedAction("rollback");
				showToast(errMsg, "warning");
				return;
			}
			const message =
				res.messageRu ||
				"Переключение выполнено. Перезапустите программу, чтобы запустить предыдущую версию.";
			setRollbackNotice(message);
			setRollbackStatus((prev) =>
				prev ? { ...prev, available: false, reasonRu: "Откат уже запланирован — перезапустите программу." } : prev,
			);
			showToast(message, "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось переключить версию — данные клиники не затронуты. Попробуйте снова.";
			clientLogger.warn("[DesktopResilienceSection] Manual rollback failed", err, {
				module: "DesktopResilienceSection",
			});
			setDesktopError(msg);
			setLastFailedAction("rollback");
			showToast(msg, "error");
		} finally {
			setIsRollingBack(false);
		}
	}, [nativeApi]);

	const handleRetry = () => {
		if (lastFailedAction === "journal_copy") {
			void handleCopyJournal();
		} else if (lastFailedAction === "journal_download") {
			void handleDownloadJournal();
		} else if (lastFailedAction === "rollback") {
			void handleRollback();
		}
	};

	if (!nativeApi && !initialGraphicsDiagnostics) {
		return null;
	}

	const hasAnyContent =
		Boolean(initialGraphicsDiagnostics) ||
		hasJournalBridge ||
		showRollbackControl ||
		Boolean(rollbackNotice) ||
		Boolean(desktopError);

	if (!hasAnyContent && typeof nativeApi?.getRuntimeGraphicsDiagnostics !== "function") {
		return null;
	}

	const prevVersionSuffix = rollbackStatus?.previousVersion
		? ` (${rollbackStatus.previousVersion})`
		: "";

	return (
		<div
			className="space-y-2.5 pt-2 border-t border-[var(--line)]"
			data-testid="desktop-resilience-section"
		>
			<GraphicsDiagnosticsBanner initialDiagnostics={initialGraphicsDiagnostics} />

			{rollbackNotice ? (
				<DenteStatusBanner tone="info" message={rollbackNotice} />
			) : null}

			{desktopError ? (
				<DenteStatusBanner
					tone="warning"
					message={desktopError}
					actionLabel={lastFailedAction ? "Повторить" : undefined}
					onAction={lastFailedAction ? handleRetry : undefined}
				/>
			) : null}

			{hasJournalBridge ? (
				<div
					className="p-3 rounded-xl bg-[var(--paper-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
					data-testid="desktop-journal-export-card"
				>
					<div className="min-w-0 space-y-0.5">
						<div className="text-xs font-semibold text-[var(--ink)]">
							Журнал событий для техподдержки
						</div>
						<p className="m-0 text-xs text-[var(--ink-muted)] leading-snug break-words">
							Последние технические события без ФИО, телефонов, диагнозов, ключей и путей с именем пользователя.
						</p>
					</div>
					<div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 shrink-0">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setIsProblemReportOpen(true)}
							className="w-full sm:w-auto max-md:min-h-[44px]"
							data-testid="btn-desktop-problem-report"
						>
							Сообщить о проблеме
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isExportingJournal}
							onClick={() => void handleCopyJournal()}
							leftIcon={<Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							className="w-full sm:w-auto max-md:min-h-[44px]"
							data-testid="btn-desktop-journal-copy"
						>
							Скопировать журнал
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isExportingJournal}
							onClick={() => void handleDownloadJournal()}
							leftIcon={<Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							className="w-full sm:w-auto max-md:min-h-[44px]"
							data-testid="btn-desktop-journal-download"
						>
							Скачать журнал
						</DenteButton>
					</div>
				</div>
			) : null}

			<CbctProblemReportModal
				open={isProblemReportOpen}
				onClose={() => setIsProblemReportOpen(false)}
			/>

			{showRollbackControl ? (
				<div
					className="p-3 rounded-xl bg-[var(--paper-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
					data-testid="desktop-rollback-card"
				>
					<div className="min-w-0 space-y-0.5">
						<div className="flex flex-wrap items-center gap-2">
							<span className="text-xs font-semibold text-[var(--ink)] inline-flex items-center gap-1.5">
								<History className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" aria-hidden="true" />
								<span>Возврат к предыдущей версии</span>
							</span>
							{rollbackStatus?.previousVersion ? (
								<DenteBadge tone="neutral">{rollbackStatus.previousVersion}</DenteBadge>
							) : null}
						</div>
						<p className="m-0 text-xs text-[var(--ink-muted)] leading-snug break-words">
							Если обновление работает нестабильно, вернитесь к прошлой версии{prevVersionSuffix}. Данные клиники не затронуты.
						</p>
					</div>
					<div className="shrink-0">
						<DenteInlineConfirm
							triggerLabel="Вернуться к предыдущей версии"
							confirmLabel="Переключить версию"
							cancelLabel="Отмена"
							question={`Переключить программу на предыдущую версию${prevVersionSuffix}? Данные клиники останутся без изменений.`}
							variant="destructive-ghost"
							size="sm"
							icon={<History className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							loading={isRollingBack}
							onConfirm={() => void handleRollback()}
							className="max-md:min-h-[44px]"
							testId="btn-desktop-rollback-version"
						/>
					</div>
				</div>
			) : null}
		</div>
	);
};
