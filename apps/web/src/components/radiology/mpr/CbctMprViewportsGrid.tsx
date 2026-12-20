/**
 * CbctMprViewportsGrid.tsx — Сетка рабочих пространств и вьюпортов КЛКТ (Мандат 8b <= 80 строк).
 */

import React from "react";
import { Loader2, X } from "lucide-react";
import { DenteButton } from "../../ui";
import type { CbctMprViewportsGridProps } from "./viewportsGrid/CbctMprGridProps";
import { CbctMprGridMobileNav } from "./viewportsGrid/CbctMprGridMobileNav";
import { CbctMprGridWorkspaceRenderer } from "./viewportsGrid/CbctMprGridWorkspaceRenderer";
import { CbctMprGridEmptyState } from "./viewportsGrid/CbctMprGridEmptyState";
import { CbctViewportsRulerOverlay } from "./CbctViewportsRuler";

export * from "./viewportsGrid/CbctMprGridProps";

export const CbctMprViewportsGrid: React.FC<CbctMprViewportsGridProps> = (props) => {
	const {
		volume, mobileActiveTab, onSelectMobileTab, showEdgeRulers,
		dicomLoadingStatus, dicomProgress, folderInputRef, zipInputRef,
		handleDicomFilesChange, onLoadDemoVolume,
	} = props;

	const isStreamingVolume = Boolean(volume && (volume.isProgressivePreview || dicomLoadingStatus));
	const clampedProgress = Math.max(0, Math.min(100, Math.round(dicomProgress || 0)));
	const compactMobileProgressLabel =
		clampedProgress > 0 ? `Дозагрузка ${clampedProgress}%` : "Дозагрузка КТ";

	return (
		<div className="flex-1 flex flex-col relative overflow-hidden bg-[var(--paper)]">
			<CbctMprGridMobileNav
				mobileActiveTab={mobileActiveTab}
				onSelectMobileTab={onSelectMobileTab}
				isSidebarOpen={props.isSidebarOpen}
				onToggleSidebar={props.onToggleSidebar}
			/>
			{!volume ? (
				<CbctMprGridEmptyState
					dicomLoadingStatus={dicomLoadingStatus} dicomProgress={dicomProgress}
					folderInputRef={folderInputRef} zipInputRef={zipInputRef}
					handleDicomFilesChange={handleDicomFilesChange} onLoadDemoVolume={onLoadDemoVolume}
				/>
			) : (
				<div className="flex-1 relative flex overflow-hidden">
					<CbctMprGridWorkspaceRenderer {...props} />
					{showEdgeRulers && <CbctViewportsRulerOverlay viewportType="axial" />}
					{isStreamingVolume && (
						<div
							role="status"
							aria-live="polite"
							data-testid="cbct-progressive-load-bar"
							className="pointer-events-auto absolute top-2 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 max-md:gap-1.5 px-3 max-md:px-2.5 py-1 rounded-xl bg-[var(--paper-strong)]/95 border border-[var(--line)] shadow-lg text-xs text-[var(--ink)] max-w-[calc(100%-16px)]"
						>
							<Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--primary)] shrink-0" />
							<span className="hidden sm:inline font-medium whitespace-nowrap">
								{dicomLoadingStatus || "Дозагрузка 3D-объёма..."}
							</span>
							<span className="sm:hidden font-medium whitespace-nowrap">
								{compactMobileProgressLabel}
							</span>
							<div className="w-16 sm:w-28 h-1.5 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] overflow-hidden shrink-0">
								<div
									className="h-full bg-[var(--primary)] transition-all duration-150"
									style={{ width: `${clampedProgress}%` }}
								/>
							</div>
							<span className="hidden sm:inline font-mono text-[11px] font-semibold text-[var(--primary)] shrink-0">
								{clampedProgress}%
							</span>
							{props.onAbortDicomLoad && (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={props.onAbortDicomLoad}
									className="h-7 min-h-[28px] px-2 text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)] max-md:h-11 max-md:min-h-[44px] max-md:w-11 max-md:min-w-[44px] max-md:px-0 shrink-0"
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
				</div>
			)}
		</div>
	);
};
