/**
 * CbctMprViewportsGrid.tsx — Сетка рабочих пространств и вьюпортов КЛКТ (Мандат 8b <= 80 строк).
 */

import React, { useMemo, useState } from "react";
import { AlertCircle, Loader2, RotateCcw, X } from "lucide-react";
import { DenteButton } from "../../ui";
import { formatCbctClippedVoxelWarningRu } from "../cbctMprMath";
import { evaluateCbctFov, resolveContextualCbctFovBanner } from "./cbctFovAwareness";
import type { CbctMprViewportsGridProps } from "./viewportsGrid/CbctMprGridProps";
import { CbctMprGridMobileNav } from "./viewportsGrid/CbctMprGridMobileNav";
import { CbctMprGridWorkspaceRenderer } from "./viewportsGrid/CbctMprGridWorkspaceRenderer";
import { CbctMprGridEmptyState } from "./viewportsGrid/CbctMprGridEmptyState";
import { CbctViewportsRulerOverlay } from "./CbctViewportsRuler";
import { sanitizeCbctLoadErrorDisplayRu } from "./CbctEmptyVolumeDropzone";
import { GraphicsDiagnosticsBanner } from "../../diagnostics/GraphicsDiagnosticsBanner";

export * from "./viewportsGrid/CbctMprGridProps";

export const CbctMprViewportsGrid: React.FC<CbctMprViewportsGridProps> = (props) => {
	const {
		volume, mobileActiveTab, onSelectMobileTab, showEdgeRulers,
		dicomLoadingStatus, dicomProgress, dicomLoadError, folderInputRef, zipInputRef,
		handleDicomFilesChange, onLoadDemoVolume,
	} = props;

	const [dismissedFovVolumeId, setDismissedFovVolumeId] = useState<string | null>(null);
	const [dismissedClippedVolumeId, setDismissedClippedVolumeId] = useState<string | null>(null);
	const isStreamingVolume = Boolean(volume && !dicomLoadError && (volume.isProgressivePreview || dicomLoadingStatus));
	const isIncompletePreview = Boolean(volume && (volume.isProgressivePreview || (!dicomLoadError && dicomLoadingStatus)));
	const fovReport = useMemo(() => {
		if (!volume || isIncompletePreview) return null;
		return evaluateCbctFov(volume);
	}, [volume, isIncompletePreview]);
	const fovBanner = useMemo(
		() => resolveContextualCbctFovBanner(fovReport, props.studioMode),
		[fovReport, props.studioMode],
	);
	const clippedWarning = useMemo(() => {
		if (!volume || volume.isDisposed) return null;
		return formatCbctClippedVoxelWarningRu(volume);
	}, [volume]);
	const showClippedBadge = Boolean(
		volume &&
			!isIncompletePreview &&
			clippedWarning &&
			dismissedClippedVolumeId !== volume.id,
	);
	const isTrgFovLimited = Boolean(!isIncompletePreview && fovReport?.modules.trg.isSmallFov);
	const isTmjFovLimited = Boolean(!isIncompletePreview && fovReport?.modules.tmj.isSmallFov);
	const showFovBanner = Boolean(
		volume &&
			!isIncompletePreview &&
			fovBanner &&
			dismissedFovVolumeId !== volume.id,
	);
	const clampedProgress = Math.max(0, Math.min(100, Math.round(dicomProgress || 0)));
	const loadingStatusText = dicomLoadingStatus || "Дозагрузка 3D-объёма";
	const statusIncludesPercent = /\d+\s*%/.test(loadingStatusText);
	const compactMobileProgressLabel =
		clampedProgress > 0 ? `Дозагрузка ${clampedProgress}%` : "Дозагрузка КТ";
	const safeDicomLoadError = dicomLoadError
		? sanitizeCbctLoadErrorDisplayRu(dicomLoadError)
		: null;

	return (
		<div className="flex-1 flex flex-col relative overflow-hidden bg-[var(--paper)]">
			<CbctMprGridMobileNav
				mobileActiveTab={mobileActiveTab}
				onSelectMobileTab={onSelectMobileTab}
				studioMode={props.studioMode}
				onSelectStudioMode={props.onSelectStudioMode}
				isSidebarOpen={props.isSidebarOpen}
				onToggleSidebar={props.onToggleSidebar}
				isTrgFovLimited={isTrgFovLimited}
				isTmjFovLimited={isTmjFovLimited}
			/>
			<GraphicsDiagnosticsBanner className="mx-3 mt-1.5 shrink-0" />
			{showFovBanner && fovBanner && volume && (
				<div
					role="status"
					aria-live="polite"
					data-testid="cbct-small-fov-banner"
					className="flex items-center justify-between gap-2 px-3 py-1 bg-[var(--paper-soft)] border-b border-[var(--line)] text-[11px] text-[var(--ink)] shrink-0"
				>
					<span className="flex items-center gap-1.5 min-w-0">
						<AlertCircle className="w-3.5 h-3.5 text-[var(--warning-ink,#b45309)] shrink-0" />
						<span className="min-w-0 leading-snug">{fovBanner}</span>
					</span>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setDismissedFovVolumeId(volume.id)}
						className="h-6 min-h-[24px] w-6 min-w-[24px] max-md:h-11 max-md:min-h-[44px] max-md:w-11 max-md:min-w-[44px] px-0 shrink-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
						title="Скрыть уведомление"
						aria-label="Скрыть уведомление о размере поля КТ"
						data-testid="cbct-small-fov-banner-dismiss"
						leftIcon={<X className="w-3.5 h-3.5 shrink-0" />}
					/>
				</div>
			)}
			{showClippedBadge && clippedWarning && volume && (
				<div
					role="status"
					aria-live="polite"
					data-testid="cbct-clipped-voxel-badge"
					title={clippedWarning.detailRu}
					className="flex items-center justify-between gap-2 px-3 py-1 bg-[var(--palette-graphite-900)] border-b border-[var(--line)] text-[11px] text-[var(--palette-graphite-100)] shrink-0"
				>
					<span className="flex items-center gap-1.5 min-w-0">
						<AlertCircle className="w-3.5 h-3.5 text-[var(--palette-graphite-200)] shrink-0" aria-hidden="true" />
						<span className="min-w-0 leading-snug text-[var(--palette-graphite-100)]">
							<span className="font-medium text-[var(--palette-graphite-100)]">{clippedWarning.labelRu}</span>
							{` — ${clippedWarning.shortHintRu}`}
						</span>
					</span>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setDismissedClippedVolumeId(volume.id)}
						className="h-6 min-h-[24px] w-6 min-w-[24px] max-md:h-11 max-md:min-h-[44px] max-md:w-11 max-md:min-w-[44px] px-0 shrink-0 text-[var(--palette-graphite-200)] hover:text-[var(--palette-graphite-100)]"
						title="Скрыть предупреждение"
						aria-label="Скрыть предупреждение об ограничении шкалы плотности"
						data-testid="cbct-clipped-voxel-badge-dismiss"
						leftIcon={<X className="w-3.5 h-3.5 shrink-0" />}
					/>
				</div>
			)}
			{!volume ? (
				<CbctMprGridEmptyState
					dicomLoadingStatus={dicomLoadingStatus} dicomProgress={dicomProgress}
					dicomLoadError={dicomLoadError}
					folderInputRef={folderInputRef} zipInputRef={zipInputRef}
					handleDicomFilesChange={handleDicomFilesChange} onLoadDemoVolume={onLoadDemoVolume}
					onAbortDicomLoad={props.onAbortDicomLoad}
					onRetryDicomLoad={props.onRetryDicomLoad}
				/>
			) : (
				<>
					<div className="flex-1 min-h-0 relative flex flex-col md:flex-row overflow-hidden">
						<CbctMprGridWorkspaceRenderer {...props} />
						{showEdgeRulers && <CbctViewportsRulerOverlay viewportType="axial" />}
					</div>
					{isStreamingVolume && (
						<div
							role="status"
							aria-live="polite"
							data-testid="cbct-progressive-load-bar"
							className="pointer-events-none shrink-0 flex items-center justify-between gap-2 max-md:gap-1.5 px-3 max-md:px-2.5 py-1 min-h-[30px] border-t border-[var(--line)] bg-[var(--paper-strong)] text-xs text-[var(--ink)]"
						>
							<div className="flex items-center gap-2 max-md:gap-1.5 min-w-0">
								<Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--palette-teal-200)] shrink-0" />
								<span className="hidden sm:inline font-medium whitespace-nowrap truncate">
									{loadingStatusText}
								</span>
								<span className="sm:hidden font-medium whitespace-nowrap">
									{compactMobileProgressLabel}
								</span>
								<div className="w-16 sm:w-28 h-1.5 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] overflow-hidden shrink-0">
									<div
										className={`h-full bg-[var(--primary)] transition-all duration-150 ${clampedProgress > 0 ? "" : "opacity-65"}`}
										style={{ width: clampedProgress > 0 ? `${clampedProgress}%` : "100%" }}
									/>
								</div>
								{clampedProgress > 0 && !statusIncludesPercent && (
									<span className="hidden sm:inline font-sans tabular-nums text-[11px] font-semibold text-[var(--palette-teal-200)] shrink-0">
										{clampedProgress}%
									</span>
								)}
							</div>
							{props.onAbortDicomLoad && (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={props.onAbortDicomLoad}
									className="pointer-events-auto h-6 min-h-[24px] px-2 text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)] max-md:h-11 max-md:min-h-[44px] max-md:w-11 max-md:min-w-[44px] max-md:px-0 shrink-0"
									title="Остановить дозагрузку объёма"
									aria-label="Остановить дозагрузку объёма"
									data-testid="cbct-progressive-load-cancel-btn"
									leftIcon={<X className="w-3.5 h-3.5 shrink-0" />}
								>
									<span className="hidden sm:inline">Отмена</span>
								</DenteButton>
							)}
						</div>
					)}
					{!isStreamingVolume && safeDicomLoadError && (
						<div
							role="alert"
							data-testid="cbct-progressive-load-error-bar"
							className="pointer-events-none shrink-0 flex items-center justify-between gap-2 max-md:gap-1.5 px-3 max-md:px-2.5 py-1 min-h-[30px] border-t border-[var(--bad-line)] bg-[var(--paper-strong)] text-xs text-[var(--ink)]"
						>
							<div className="flex items-center gap-2 min-w-0">
								<AlertCircle className="w-3.5 h-3.5 text-[var(--bad-fg)] shrink-0" />
								<span className="truncate font-medium" title={safeDicomLoadError}>{safeDicomLoadError}</span>
							</div>
							{props.onRetryDicomLoad && (
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={props.onRetryDicomLoad}
									className="pointer-events-auto h-6 min-h-[24px] px-2.5 text-[11px] max-md:h-11 max-md:min-h-[44px] max-md:px-3 shrink-0"
									data-testid="cbct-progressive-load-retry-btn"
									leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}
								>
									<span>Повторить</span>
								</DenteButton>
							)}
						</div>
					)}
				</>
			)}
		</div>
	);
};
