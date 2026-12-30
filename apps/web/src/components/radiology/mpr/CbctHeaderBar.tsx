/**
 * CbctHeaderBar.tsx — Верхняя панель управления просмотрщика КЛКТ (Мандаты 8e, 8b <= 120 строк).
 */

import React, { useState } from "react";
import { ArrowLeftRight, Flag, PanelRight, Sliders } from "lucide-react";
import { useIsMobile } from "../../../hooks/useIsMobile";
import type { CbctHeaderBarProps } from "./header/CbctHeaderTypes";
import { CbctHeaderPatientInfo } from "./header/CbctHeaderPatientInfo";
import { CbctHeaderModeTabs } from "./header/CbctHeaderModeTabs";
import { CbctHeaderExportActions } from "./header/CbctHeaderExportActions";
import { CbctHeaderLayoutButtons } from "./header/CbctHeaderLayoutButtons";
import { CbctHeaderStudioMenu } from "./header/CbctHeaderStudioMenu";
import { CbctHeaderFileMenu } from "./header/CbctHeaderFileMenu";
import { CbctContrastPopover } from "./CbctContrastPopover";
import { CbctTools3DMenu } from "./CbctTools3DMenu";
import { runBoneStlExport, runNiftiVolumeExport } from "./cbctTools3DActions";
import { isValidUuid } from "@dental/shared";
import { triggerBinaryDownload } from "../radiologyDicomExporter";
import { fetchAnonymizedStudyDicomApi } from "../../../services/imagingApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { CbctProblemReportModal } from "../../diagnostics/CbctProblemReportModal";
import { DenteButton } from "../../ui";

export * from "./header/CbctHeaderTypes";

export const CbctHeaderBar: React.FC<CbctHeaderBarProps> = (props) => {
	const [isContrastOpen, setIsContrastOpen] = useState(false);
	const [isTools3DOpen, setIsTools3DOpen] = useState(false);
	const [isProblemReportOpen, setIsProblemReportOpen] = useState(Boolean(props.initialProblemReportOpen));
	const isMobile = useIsMobile();
	const {
		resolvedPatientName, loadedSliceCount, volume, studioMode, handleSelectStudioMode,
		handleExportToEmr, handleExportCbctToFinance, handleExportPdfReport, onCopySnapshotToClipboard,
		onOpenComparisonSplit, isSidebarOpen, setIsSidebarOpen,
		viewLayout, setViewLayout, isFullscreen, handleToggleFullscreenModal, onClose,
		isStudioMenuOpen, setIsStudioMenuOpen, studioMenuRef, handleResetAll, handleAutoDetectArch,
		showDentalArch, setShowDentalArch, showEdgeRulers, setShowEdgeRulers,
		windowWidth, windowLevel, onChangeWindowWidth, onChangeWindowLevel,
		windowScope, onChangeWindowScope, activeViewportLabel, onResetViewportWindow,
		invertColors, onToggleInvertColors, colorMap, onSelectColorMap,
		slabThicknessMm, onChangeSlabThicknessMm, slabMode, onChangeSlabMode,
		panoThicknessMm, onChangePanoThicknessMm, panoTroughPreset, onSelectPanoTroughPreset,
		isUnsharpActive, onToggleUnsharp, onSelectPreset,
		activePresetId, gamma, onChangeGamma, denoiseAmount, onChangeDenoiseAmount,
		sharpenAmount, onChangeSharpenAmount, metalArtifactReduction, onToggleMetalArtifactReduction,
		onSelectClinicalPreset,
	} = props;

	return (
		<>
			<header className="h-11 min-h-[44px] px-2 sm:px-3 bg-[var(--paper-strong)] border-b border-[var(--line)] flex items-center gap-1 sm:gap-1.5 select-none flex-shrink-0 z-30 relative whitespace-nowrap overflow-x-clip">
			<div className="min-w-0 sm:min-w-[116px] shrink max-w-[185px] xl:max-w-[205px] flex items-center">
				<CbctHeaderPatientInfo resolvedPatientName={resolvedPatientName} loadedSliceCount={loadedSliceCount} volume={volume} />
			</div>
			<div className="shrink-0 flex items-center">
				<CbctHeaderModeTabs studioMode={studioMode} onSelectStudioMode={handleSelectStudioMode} volume={volume} />
			</div>

			<div className="ml-auto shrink-0 flex items-center justify-end gap-1">
				{onChangeWindowWidth && onChangeWindowLevel && (
					<div className="relative md:hidden">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setIsContrastOpen((prev) => !prev)}
							className="h-8 max-md:[&.dente-ui-btn]:min-h-[44px] max-md:[&.dente-ui-btn]:h-11 max-md:[&.dente-ui-btn]:w-11 max-md:[&.dente-ui-btn]:min-w-[44px] max-lg:px-0 max-lg:gap-0 lg:px-2 text-xs gap-1 shadow-none text-[var(--ink)]"
							title="Настройка яркости и контраста снимка"
							aria-label="Яркость и контраст снимка"
							data-testid="cbct-header-wl-toggle-btn"
							leftIcon={<Sliders className="w-3.5 h-3.5 text-[var(--ink)]" />}
						>
							<span className="hidden lg:inline">Контраст</span>
						</DenteButton>
						<CbctContrastPopover
							isOpen={isContrastOpen}
							onClose={() => setIsContrastOpen(false)}
							mobileSheet={isMobile}
							volume={volume}
							activePresetId={activePresetId}
							onSelectClinicalPreset={onSelectClinicalPreset}
							windowWidth={windowWidth ?? 1500}
							windowLevel={windowLevel ?? 300}
							onChangeWindowWidth={onChangeWindowWidth}
							onChangeWindowLevel={onChangeWindowLevel}
							windowScope={windowScope}
							onChangeWindowScope={onChangeWindowScope}
							activeViewportLabel={activeViewportLabel}
							onResetViewportWindow={onResetViewportWindow}
							invertColors={invertColors}
							onToggleInvertColors={onToggleInvertColors}
							colorMap={colorMap}
							onSelectColorMap={onSelectColorMap}
							slabThicknessMm={slabThicknessMm ?? 1.0}
							onChangeSlabThicknessMm={onChangeSlabThicknessMm}
							slabMode={slabMode ?? "single"}
							onChangeSlabMode={onChangeSlabMode}
							panoThicknessMm={panoThicknessMm}
							onChangePanoThicknessMm={onChangePanoThicknessMm}
							panoTroughPreset={panoTroughPreset}
							onSelectPanoTroughPreset={onSelectPanoTroughPreset}
							isUnsharpActive={isUnsharpActive}
							onToggleUnsharp={onToggleUnsharp}
							gamma={gamma}
							onChangeGamma={onChangeGamma}
							denoiseAmount={denoiseAmount}
							onChangeDenoiseAmount={onChangeDenoiseAmount}
							sharpenAmount={sharpenAmount}
							onChangeSharpenAmount={onChangeSharpenAmount}
							metalArtifactReduction={metalArtifactReduction}
							onToggleMetalArtifactReduction={onToggleMetalArtifactReduction}
							onSelectPreset={onSelectPreset}
						/>
					</div>
				)}

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setIsSidebarOpen((prev) => !prev)}
					aria-pressed={isSidebarOpen}
					className={`hidden md:inline-flex w-8 h-8 min-w-[32px] px-0 shrink-0 shadow-none ${
						isSidebarOpen
							? "[&.dente-ui-btn]:bg-[rgba(94,234,212,0.16)] [&.dente-ui-btn]:text-[var(--palette-teal-200)] [&.dente-ui-btn]:border-[rgba(94,234,212,0.55)]"
							: "text-[var(--ink)]"
					}`}
					title={isSidebarOpen ? "Свернуть правую панель" : "Открыть правую панель"}
					aria-label={isSidebarOpen ? "Свернуть правую панель" : "Открыть правую панель"}
					data-testid="cbct-header-toggle-sidebar-btn"
					leftIcon={<PanelRight className="w-3.5 h-3.5 text-current" />}
				/>

				{onOpenComparisonSplit && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onOpenComparisonSplit}
						className="max-md:hidden w-8 h-8 min-w-[32px] px-0 shrink-0 shadow-none text-[var(--ink)]"
						title="Сравнить два исследования рядом"
						aria-label="Сравнить снимки"
						data-testid="cbct-header-compare-btn"
						leftIcon={<ArrowLeftRight className="w-3.5 h-3.5 text-current" />}
					/>
				)}

				<CbctHeaderExportActions
					studioMode={studioMode}
					isSidebarOpen={props.isSidebarOpen}
					hasVolume={Boolean(volume)}
					handleExportToEmr={handleExportToEmr} handleExportCbctToFinance={handleExportCbctToFinance}
					handleExportPdfReport={handleExportPdfReport} onCopySnapshotToClipboard={onCopySnapshotToClipboard}
					reportShots={props.reportShots}
					isAnonymized={props.isAnonymized}
					clinicTimezone={props.clinicTimezone}
					onCaptureReportShot={props.onCaptureReportShot}
					onRenameReportShot={props.onRenameReportShot}
					onRemoveReportShot={props.onRemoveReportShot}
					onToggleReportShotIncluded={props.onToggleReportShotIncluded}
					onMoveReportShot={props.onMoveReportShot}
				/>

				<CbctHeaderFileMenu
					hasVolume={Boolean(volume)}
					onOpenDicomFolder={props.onOpenDicomFolder}
					onOpenDicomZip={props.onOpenDicomZip}
					onOpenComparisonSplit={onOpenComparisonSplit}
					onCopySnapshotToClipboard={onCopySnapshotToClipboard}
					onCaptureReportShot={props.onCaptureReportShot}
					onExportBoneStl={() => {
						const res = runBoneStlExport(volume, props.studyId);
						if (!res.ok) {
							showToast(res.messageRu, "warning");
							return;
						}
						triggerBinaryDownload(new Uint8Array(res.buffer), res.filename, "model/stl");
						showToast(res.summaryRu, "success");
					}}
					onExportNiftiVolume={() => {
						const res = runNiftiVolumeExport(volume, props.studyId);
						if (!res.ok) {
							showToast(res.messageRu, "warning");
							return;
						}
						triggerBinaryDownload(new Uint8Array(res.buffer), res.filename, "application/octet-stream");
						showToast(res.summaryRu, "success");
					}}
					onExportPdfReport={handleExportPdfReport}
					onExportAnonymizedCopy={() => {
						const studyId = props.studyId?.trim() ?? "";
						if (!isValidUuid(studyId)) {
							showToast(
								"Обезличенная копия DICOM доступна для снимка на сервере. Для локальной папки используйте «Объём в NIfTI (.nii)» — имени пациента в нём нет.",
								"warning",
							);
							return;
						}
						void fetchAnonymizedStudyDicomApi(studyId)
							.then((res) => {
								triggerBinaryDownload(res.blob, res.filename, "application/dicom");
								if (res.hasBurnedInAnnotation) {
									showToast(
										"Копия сохранена. На самом изображении может быть впечатано имя пациента — проверьте кадр перед отправкой.",
										"warning",
									);
									return;
								}
								showToast(
									`Обезличенная копия DICOM готова (очищено полей: ${res.strippedTagsCount}).`,
									"success",
								);
							})
							.catch((err: unknown) => {
								clientLogger.warn("[CbctHeaderBar] Anonymized DICOM export failed", err);
								showToast(
									err instanceof Error && err.message
										? err.message
										: "Не удалось выгрузить обезличенную копию снимка. Повторите попытку.",
									"error",
								);
							});
					}}
					hideTriggerOnMobile={true}
				/>

				<CbctTools3DMenu
					volume={volume}
					crosshairMm={props.crosshairMm}
					onChangeWindowWidth={onChangeWindowWidth}
					onChangeWindowLevel={onChangeWindowLevel}
					studyId={props.studyId}
					patientId={props.patientId}
					isOpen={isTools3DOpen}
					onOpenChange={setIsTools3DOpen}
					hideTriggerOnMobile={true}
				/>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setIsProblemReportOpen(true)}
					className="hidden md:inline-flex h-8 w-8 min-w-[32px] 2xl:w-auto 2xl:px-2.5 px-0 shrink-0 shadow-none text-[var(--ink)] text-xs gap-1.5 whitespace-nowrap"
					title="Сообщить о проблеме"
					aria-label="Сообщить о проблеме"
					data-testid="cbct-header-problem-report-btn"
					leftIcon={<Flag className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
				>
					<span className="hidden 2xl:inline">Сообщить о проблеме</span>
				</DenteButton>

				<CbctHeaderStudioMenu
					isStudioMenuOpen={isStudioMenuOpen}
					setIsStudioMenuOpen={setIsStudioMenuOpen}
					studioMenuRef={studioMenuRef}
					handleResetAll={handleResetAll}
					handleAutoDetectArch={handleAutoDetectArch}
					showDentalArch={showDentalArch}
					setShowDentalArch={setShowDentalArch}
					showEdgeRulers={showEdgeRulers}
					setShowEdgeRulers={setShowEdgeRulers}
					archControlMode={props.archControlMode}
					onToggleArchControlMode={props.onToggleArchControlMode}
					handleAlignOcclusalHorizon={props.handleAlignOcclusalHorizon}
					onOpenTools3D={() => setIsTools3DOpen(true)}
					onOpenComparisonSplit={onOpenComparisonSplit}
					onExportPdfReport={handleExportPdfReport}
					onOpenProblemReport={() => setIsProblemReportOpen(true)}
				/>

				<CbctHeaderLayoutButtons
					viewLayout={viewLayout}
					setViewLayout={setViewLayout}
					isFullscreen={isFullscreen}
					handleToggleFullscreenModal={handleToggleFullscreenModal}
					onClose={onClose}
				/>
			</div>
		</header>
			{isProblemReportOpen ? (
				<CbctProblemReportModal
					open={isProblemReportOpen}
					onClose={() => setIsProblemReportOpen(false)}
					clinicTimezone={props.clinicTimezone}
				/>
			) : null}
		</>
	);
};
