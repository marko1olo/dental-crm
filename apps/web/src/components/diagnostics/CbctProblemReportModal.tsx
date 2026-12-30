/**
 * CbctProblemReportModal.tsx — Анонимное окно «Сообщить о проблеме» (08AA W6).
 *
 * Инварианты:
 * - Использует только канонические примитивы `ResponsiveModalSurface`, `DenteButton`,
 *   `DenteCheckbox`, `DenteTextarea`, `DenteBadge`, `DenteStatusBanner`.
 * - 0 сетевых отправок на выдуманные URL: только копирование или скачивание `.json` / `.jsonl`.
 * - Жёсткое обезличивание комментария, стектрейсов и журнала до показа превью и экспорта.
 * - Режим «Рамка захвата окна» рисует визуальную подсветку периметра окна без `html2canvas`.
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, Download, Frame, ShieldCheck } from "lucide-react";
import { formatDateIsoInTimeZone, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { showToast } from "../GlobalToast";
import { OVERLAY_PRIORITY } from "../../hooks/useOverlayEscapeStack";
import {
	DenteBadge,
	DenteButton,
	DenteCheckbox,
	DenteStatusBanner,
	DenteTextarea,
	ResponsiveModalSurface,
	copyToClinicClipboard,
} from "../ui";
import { triggerBrowserBlobDownload } from "../../services/settingsApi";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	buildAnonymizedCbctProblemReport,
	getCbctPerformanceSnapshot,
	serializeCbctProblemReportJsonl,
	type CbctPerformanceSnapshot,
} from "../radiology/mpr/cbctTools3DActions";

export const CBCT_PROBLEM_REPORT_ESCAPE_PRIORITY = OVERLAY_PRIORITY.MODAL + 2;

export interface CbctProblemReportModalProps {
	readonly open: boolean;
	readonly onClose: () => void;
	readonly initialComment?: string | undefined;
	readonly initialCaptureFrame?: boolean | undefined;
	readonly stackTrace?: string | null | undefined;
	readonly timingsOverride?: Partial<CbctPerformanceSnapshot> | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

function formatMetricMs(value: number | null): string {
	return value === null ? "—" : `${value.toFixed(1).replace(".", ",")} мс`;
}

function formatMetricFps(value: number | null): string {
	return value === null ? "—" : `${value.toFixed(1).replace(".", ",")} кадр/с`;
}

function formatMetricMb(value: number | null): string {
	return value === null ? "—" : `${value.toFixed(1).replace(".", ",")} МБ`;
}

export const CbctProblemReportModal: React.FC<CbctProblemReportModalProps> = ({
	open,
	onClose,
	initialComment = "",
	initialCaptureFrame = false,
	stackTrace = null,
	timingsOverride,
	clinicTimezone = null,
}) => {
	const [comment, setComment] = useState(initialComment);
	const [includeCaptureFrame, setIncludeCaptureFrame] = useState(initialCaptureFrame);
	const [isExporting, setIsExporting] = useState(false);
	const [exportError, setExportError] = useState<string | null>(null);

	const resetDraft = useCallback(() => {
		setComment(initialComment);
		setIncludeCaptureFrame(initialCaptureFrame);
		setExportError(null);
		setIsExporting(false);
	}, [initialComment, initialCaptureFrame]);

	const handleClose = useCallback(() => {
		resetDraft();
		onClose();
	}, [resetDraft, onClose]);

	useEffect(() => {
		if (!open) {
			resetDraft();
		}
	}, [open, resetDraft]);

	const timings = useMemo<CbctPerformanceSnapshot>(() => {
		const live = getCbctPerformanceSnapshot();
		if (!timingsOverride) return live;
		return {
			...live,
			...timingsOverride,
			sampleCounts: timingsOverride.sampleCounts ?? live.sampleCounts,
		};
	}, [open, timingsOverride]);

	const previewReport = useMemo(
		() =>
			buildAnonymizedCbctProblemReport({
				comment,
				includeCaptureFrame,
				stackTrace,
				timingsOverride,
			}),
		[comment, includeCaptureFrame, stackTrace, timingsOverride],
	);

	const handleCopyJson = useCallback(async () => {
		setIsExporting(true);
		setExportError(null);
		try {
			const jsonText = JSON.stringify(previewReport, null, 2);
			const copied = await copyToClinicClipboard(jsonText);
			if (!copied) {
				throw new Error("Не удалось скопировать отчёт в буфер обмена. Попробуйте скачать файл.");
			}
			showToast("Анонимный снимок диагностики скопирован", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось скопировать отчёт — данные клиники не затронуты. Попробуйте снова.";
			clientLogger.warn("[CbctProblemReportModal] Copy report failed", err, {
				module: "CbctProblemReportModal",
			});
			setExportError(msg);
		} finally {
			setIsExporting(false);
		}
	}, [previewReport]);

	const handleDownloadFile = useCallback(
		async (format: "json" | "jsonl") => {
			setIsExporting(true);
			setExportError(null);
			try {
				const stamp = formatDateIsoInTimeZone(new Date(), resolveClinicTimeZone(clinicTimezone));
				const content =
					format === "jsonl"
						? serializeCbctProblemReportJsonl(previewReport)
						: `${JSON.stringify(previewReport, null, 2)}\n`;
				const mimeType =
					format === "jsonl"
						? "application/x-ndjson;charset=utf-8"
						: "application/json;charset=utf-8";
				const fileName = `dente-problem-report-${stamp}.${format}`;
				await triggerBrowserBlobDownload(new Blob([content], { type: mimeType }), fileName);
				showToast("Файл диагностики сохранён без данных пациентов", "success");
			} catch (err: unknown) {
				const msg =
					err instanceof Error
						? err.message
						: "Не удалось сохранить файл диагностики — попробуйте ещё раз.";
				clientLogger.warn("[CbctProblemReportModal] Download report failed", err, {
					module: "CbctProblemReportModal",
				});
				setExportError(msg);
			} finally {
				setIsExporting(false);
			}
		},
		[previewReport, clinicTimezone],
	);

	const captureFrameOverlay =
		open && includeCaptureFrame && typeof document !== "undefined"
			? createPortal(
					<div
						aria-hidden="true"
						data-testid="cbct-problem-report-capture-frame"
						className="fixed inset-2 z-[90] pointer-events-none rounded-2xl border-2 border-dashed border-[var(--primary)] bg-[var(--teal-surface)] flex items-start justify-center pt-3"
					>
						<span className="px-3 py-1 rounded-full bg-[var(--paper)] border border-[var(--primary)] text-xs font-medium text-[var(--ink)] shadow-sm">
							Выделена область окна без имён пациентов
						</span>
					</div>,
					document.body,
				)
			: null;

	return (
		<>
			{captureFrameOverlay}
			<ResponsiveModalSurface
				open={open}
				onClose={handleClose}
				title="Нашли ошибку? Сообщите нам"
				subtitle="Снимок окна без имён пациентов, технические тайминги и ваш комментарий"
				size="md"
				escapePriority={CBCT_PROBLEM_REPORT_ESCAPE_PRIORITY}
				testId="cbct-problem-report-modal"
				footer={
					<div className="flex flex-col sm:flex-row sm:items-center justify-end gap-2 w-full">
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={handleClose}
							className="w-full sm:w-auto max-md:min-h-[44px]"
							data-testid="btn-problem-report-cancel"
						>
							Отмена
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							loading={isExporting}
							onClick={() => void handleDownloadFile("jsonl")}
							leftIcon={<Download className="w-4 h-4 shrink-0" aria-hidden="true" />}
							className="w-full sm:w-auto max-md:min-h-[44px]"
							data-testid="btn-problem-report-download-jsonl"
						>
							Скачать журнал
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							loading={isExporting}
							onClick={() => void handleCopyJson()}
							leftIcon={<Copy className="w-4 h-4 shrink-0" aria-hidden="true" />}
							className="w-full sm:w-auto max-md:min-h-[44px]"
							data-testid="btn-problem-report-copy"
						>
							Скопировать отчёт
						</DenteButton>
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							loading={isExporting}
							onClick={() => void handleDownloadFile("json")}
							leftIcon={<Download className="w-4 h-4 shrink-0" aria-hidden="true" />}
							className="w-full sm:w-auto max-md:min-h-[44px]"
							data-testid="btn-problem-report-download-json"
						>
							Скачать отчёт
						</DenteButton>
					</div>
				}
			>
				<div className="space-y-4">
					<div className="p-3 rounded-xl bg-[var(--paper-soft)] flex items-start gap-2.5">
						<ShieldCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0 mt-0.5" aria-hidden="true" />
						<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed break-words">
							Из комментария, журнала и отладочных сведений автоматически вырезаются ФИО, даты рождения, телефоны, почта, ключи доступа и пути с именем пользователя.
						</p>
					</div>

					<div className="space-y-2" data-testid="cbct-problem-report-timings">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<span className="text-xs font-semibold text-[var(--ink)]">
								Тайминги скорости
							</span>
							<DenteBadge tone="neutral">
								Серий: {timings.activeSeriesCount}
							</DenteBadge>
						</div>
						<div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
							<div className="p-2.5 rounded-lg bg-[var(--paper-soft)] space-y-0.5">
								<div className="text-[11px] text-[var(--ink-muted)]">Открытие снимка</div>
								<div className="text-sm font-semibold text-[var(--ink)] font-mono tabular-nums">
									{formatMetricMs(timings.dicomLoadMs)}
								</div>
							</div>
							<div className="p-2.5 rounded-lg bg-[var(--paper-soft)] space-y-0.5">
								<div className="text-[11px] text-[var(--ink-muted)]">Поиск дуги</div>
								<div className="text-sm font-semibold text-[var(--ink)] font-mono tabular-nums">
									{formatMetricMs(timings.archDetectMs)}
								</div>
							</div>
							<div className="p-2.5 rounded-lg bg-[var(--paper-soft)] space-y-0.5">
								<div className="text-[11px] text-[var(--ink-muted)]">Панорама</div>
								<div className="text-sm font-semibold text-[var(--ink)] font-mono tabular-nums">
									{formatMetricMs(timings.panoRenderMs)}
								</div>
							</div>
							<div className="p-2.5 rounded-lg bg-[var(--paper-soft)] space-y-0.5">
								<div className="text-[11px] text-[var(--ink-muted)]">Кадр прокрутки</div>
								<div className="text-sm font-semibold text-[var(--ink)] font-mono tabular-nums">
									{formatMetricMs(timings.sliceScrollFrameMs)}
								</div>
							</div>
							<div className="p-2.5 rounded-lg bg-[var(--paper-soft)] space-y-0.5">
								<div className="text-[11px] text-[var(--ink-muted)]">Вращение 3D</div>
								<div className="text-sm font-semibold text-[var(--ink)] font-mono tabular-nums">
									{formatMetricFps(timings.volume3dOrbitFps)}
								</div>
							</div>
							<div className="p-2.5 rounded-lg bg-[var(--paper-soft)] space-y-0.5">
								<div className="text-[11px] text-[var(--ink-muted)]">Пик памяти</div>
								<div className="text-sm font-semibold text-[var(--ink)] font-mono tabular-nums">
									{formatMetricMb(timings.peakHeapMb)}
								</div>
							</div>
						</div>
					</div>

					<div className="space-y-1.5">
						<label htmlFor="cbct-problem-comment" className="block text-xs font-semibold text-[var(--ink)]">
							Что пошло не так (необязательно)
						</label>
						<DenteTextarea
							id="cbct-problem-comment"
							value={comment}
							onChange={(e) => setComment(e.target.value)}
							rows={3}
							maxLength={1500}
							placeholder="Например: при быстрой прокрутке срезов изображение стало медленнее обновляться"
							data-testid="input-problem-report-comment"
						/>
					</div>

					<div className="p-3 rounded-xl bg-[var(--paper-soft)] flex items-start gap-2.5">
						<DenteCheckbox
							checked={includeCaptureFrame}
							onCheckedChange={setIncludeCaptureFrame}
							label="Показать рамку захвата окна"
							data-testid="checkbox-problem-report-capture-frame"
						/>
						<Frame className="w-4 h-4 text-[var(--ink-muted)] shrink-0 mt-0.5 ml-auto" aria-hidden="true" />
					</div>

					{exportError ? (
						<DenteStatusBanner
							tone="warning"
							message={exportError}
							actionLabel="Повторить"
							onAction={() => void handleDownloadFile("json")}
						/>
					) : null}

					<div className="text-[11px] text-[var(--ink-muted)] flex flex-wrap items-center justify-between gap-2">
						<span>Записей в журнале: {previewReport.journalEntries.length}</span>
						<span>Файл сохраняется на компьютер — никуда не отправляется без вас</span>
					</div>
				</div>
			</ResponsiveModalSurface>
		</>
	);
};
