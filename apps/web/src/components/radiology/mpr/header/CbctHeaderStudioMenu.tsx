/**
 * CbctHeaderStudioMenu.tsx — Выпадающее меню дополнительных инструментов студии (Мандат 8b).
 */

import React from "react";
import { ArrowLeftRight, Box, FileText, Flag, MoreHorizontal, RotateCcw, Ruler, Spline } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface CbctHeaderStudioMenuProps {
	readonly isStudioMenuOpen: boolean;
	readonly setIsStudioMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
	readonly studioMenuRef: React.RefObject<HTMLDivElement | null>;
	readonly handleResetAll: () => void;
	readonly handleAutoDetectArch: () => void;
	readonly showDentalArch: boolean;
	readonly setShowDentalArch: React.Dispatch<React.SetStateAction<boolean>>;
	readonly showEdgeRulers?: boolean | undefined;
	readonly setShowEdgeRulers?: React.Dispatch<React.SetStateAction<boolean>> | undefined;
	readonly archControlMode?: "magnetic_5" | "full_16" | undefined;
	readonly onToggleArchControlMode?: (() => void) | undefined;
	readonly handleAlignOcclusalHorizon?: (() => void) | undefined;
	readonly onOpenTools3D?: (() => void) | undefined;
	readonly onOpenComparisonSplit?: (() => void) | undefined;
	readonly onExportPdfReport?: (() => void) | undefined;
	readonly onOpenProblemReport?: (() => void) | undefined;
}

export const CbctHeaderStudioMenu: React.FC<CbctHeaderStudioMenuProps> = ({
	isStudioMenuOpen,
	setIsStudioMenuOpen,
	studioMenuRef,
	handleResetAll,
	handleAutoDetectArch,
	showDentalArch,
	setShowDentalArch,
	showEdgeRulers,
	setShowEdgeRulers,
	archControlMode,
	onToggleArchControlMode,
	handleAlignOcclusalHorizon,
	onOpenTools3D,
	onOpenComparisonSplit,
	onExportPdfReport,
	onOpenProblemReport,
}) => {
	const hasMobileOverflowActions = Boolean(
		onOpenTools3D || onOpenComparisonSplit || onExportPdfReport || onOpenProblemReport,
	);
	return (
		<div className="relative" ref={studioMenuRef}>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => setIsStudioMenuOpen((prev) => !prev)}
				className="w-8 h-8 max-md:[&.dente-ui-btn]:w-11 max-md:[&.dente-ui-btn]:h-11 max-md:[&.dente-ui-btn]:min-w-[44px] max-md:[&.dente-ui-btn]:min-h-[44px] shrink-0 shadow-none"
				title="Дополнительные опции"
				aria-label="Дополнительные опции"
				data-testid="cbct-header-studio-menu-btn"
				leftIcon={<MoreHorizontal className="w-4 h-4 shrink-0" />}
			/>

			{isStudioMenuOpen && (
				<div className="absolute right-0 top-10 z-50 w-56 rounded-xl bg-[var(--paper-strong)] border border-[var(--line)] p-1.5 shadow-xl text-xs flex flex-col gap-1">
					{onOpenTools3D && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => {
								setIsStudioMenuOpen(false);
								onOpenTools3D();
							}}
							className="md:hidden w-full justify-start gap-2 px-2.5 py-1.5 max-md:min-h-[44px] text-left text-[var(--text)] hover:bg-[var(--paper)]"
							data-testid="cbct-mobile-menu-tools-3d-btn"
							leftIcon={<Box className="w-4 h-4 text-[var(--palette-teal-200)] shrink-0" />}
						>
							<span>Инструменты 3D</span>
						</DenteButton>
					)}
					{onOpenComparisonSplit && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => {
								setIsStudioMenuOpen(false);
								onOpenComparisonSplit();
							}}
							className="md:hidden w-full justify-start gap-2 px-2.5 py-1.5 max-md:min-h-[44px] text-left text-[var(--ink)] hover:bg-[var(--paper)]"
							data-testid="cbct-mobile-menu-compare-btn"
							leftIcon={<ArrowLeftRight className="w-4 h-4 text-[var(--palette-teal-200)] shrink-0" />}
						>
							<span>Сравнить снимки</span>
						</DenteButton>
					)}
					{onExportPdfReport && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => {
								setIsStudioMenuOpen(false);
								onExportPdfReport();
							}}
							className="md:hidden w-full justify-start gap-2 px-2.5 py-1.5 max-md:min-h-[44px] text-left text-[var(--ink)] hover:bg-[var(--paper)]"
							data-testid="cbct-mobile-menu-export-a4-btn"
							leftIcon={<FileText className="w-4 h-4 text-[var(--palette-teal-200)] shrink-0" />}
						>
							<span>Отчёт А4</span>
						</DenteButton>
					)}
					{onOpenProblemReport && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => {
								setIsStudioMenuOpen(false);
								onOpenProblemReport();
							}}
							className="md:hidden w-full justify-start gap-2 px-2.5 py-1.5 max-md:min-h-[44px] text-left text-[var(--ink)] hover:bg-[var(--paper)]"
							data-testid="cbct-mobile-menu-problem-report-btn"
							leftIcon={<Flag className="w-4 h-4 text-[var(--palette-teal-200)] shrink-0" aria-hidden="true" />}
						>
							<span>Сообщить о проблеме</span>
						</DenteButton>
					)}
					{hasMobileOverflowActions && (
						<div className="md:hidden h-px bg-[var(--line)] my-0.5" />
					)}
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => {
							handleAutoDetectArch();
							setIsStudioMenuOpen(false);
						}}
						className="w-full justify-start gap-2 px-2.5 py-1.5 text-left text-[var(--text)] hover:bg-[var(--paper)]"
						leftIcon={<Spline className="w-4 h-4 text-[var(--palette-teal-200)]" />}
					>
						<span>Автоопределение зубной дуги</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => {
							setShowDentalArch((prev) => !prev);
							setIsStudioMenuOpen(false);
						}}
						className="w-full justify-start gap-2 px-2.5 py-1.5 text-left text-[var(--text)] hover:bg-[var(--paper)]"
					>
						<span className="w-4 h-4 text-center font-bold text-[var(--palette-teal-200)]">∩</span>
						<span>{showDentalArch ? "Скрыть зубную дугу" : "Показать зубную дугу"}</span>
					</DenteButton>

					{onToggleArchControlMode && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => {
								onToggleArchControlMode();
								setIsStudioMenuOpen(false);
							}}
							className="w-full justify-start gap-2 px-2.5 py-1.5 text-left text-[var(--text)] hover:bg-[var(--paper)]"
							data-testid="cbct-toggle-16-anchors-btn"
						>
							<span className="w-4 h-4 text-center font-bold text-[var(--palette-teal-200)]">•</span>
							<span>{archControlMode === "full_16" ? "5 магнитных точек" : "Показать 16 ориентиров"}</span>
						</DenteButton>
					)}

					{handleAlignOcclusalHorizon && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => {
								handleAlignOcclusalHorizon();
								setIsStudioMenuOpen(false);
							}}
							className="w-full justify-start gap-2 px-2.5 py-1.5 text-left text-[var(--text)] hover:bg-[var(--paper)]"
							data-testid="cbct-align-horizon-btn"
						>
							<span className="w-4 h-4 text-center font-bold text-[var(--palette-teal-200)]">═</span>
							<span>Выровнять горизонт</span>
						</DenteButton>
					)}

					{setShowEdgeRulers && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => {
								setShowEdgeRulers((prev) => !prev);
								setIsStudioMenuOpen(false);
							}}
							className="w-full justify-start gap-2 px-2.5 py-1.5 text-left text-[var(--text)] hover:bg-[var(--paper)]"
							leftIcon={<Ruler className="w-4 h-4 text-[var(--warning,orange)]" />}
						>
							<span>{showEdgeRulers ? "Скрыть шкалы по краям" : "Показать шкалы по краям"}</span>
						</DenteButton>
					)}

					<div className="h-px bg-[var(--line)] my-0.5" />

					<DenteButton
						type="button"
						variant="destructive-ghost"
						size="sm"
						onClick={() => {
							handleResetAll();
							setIsStudioMenuOpen(false);
						}}
						className="w-full justify-start gap-2 px-2.5 py-1.5 text-left"
						leftIcon={<RotateCcw className="w-4 h-4" />}
					>
						<span>Сбросить все настройки</span>
					</DenteButton>
				</div>
			)}
		</div>
	);
};
