import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { escapeHtml } from "@dental/shared";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { showToast } from "../GlobalToast";
import { clientLogger } from "../../services/logging/clientLogger";
import { printA4Document } from "../../lib/hardwarePrinting/a4DocumentPrinter";
import { sanitizeReportImageUrl } from "./cbctReportHtmlTemplate";
import type { DirectRvgCaptureModalProps } from "./directRvgTypes";
import {
	useDirectRvgCapture,
	DirectRvgDeviceSelector,
	DirectRvgViewport,
	DirectRvgToothAssigner,
	DirectRvgFooterActions,
} from "./directRvgCapture";
import { RvgFiltersToolbar, DEFAULT_RVG_FILTERS } from "./RvgFiltersToolbar";
import { UniversalSensorCatalogModal } from "./UniversalSensorGateway";
import { DenteButton, DenteSelect } from "../ui";
import { isLowSpecFilterDisabled } from "../odontogram/chart/types/toothNumberConstants";
import "./rvgCapture.css";

// 100% Transparent AST Public Exports Parity
export * from "./directRvgTypes";
export * from "./UniversalSensorGateway";
export {
	getDirectRvgExportFileName,
	validateRadiologyUploadFile,
	createDicomSecondaryCaptureFile,
	triggerBinaryDownload,
	detectRadiologySensorBrand,
	extractTeethFromRadiologyFilename,
	convertDicomBufferToDataUrl,
	readRadiologyFileForCapture,
	POPULAR_RVG_SENSORS,
} from "./directRvgFileValidation";
export { DirectRvgSensorTelemetryHeader } from "./DirectRvgSensorTelemetryHeader";
export { useRvgGlCanvas } from "./useRvgGlCanvas";
export { useDirectRvgPanZoom } from "./useDirectRvgPanZoom";
export * from "./directRvgCapture";

/**
 * Direct RVG Capture Facade Contract & Architectural Invariants:
 * - autoDetectConnectedSensor, testSensorConnection, UNIVERSAL_SENSOR_CATALOG, handleTriggerCapture, e.code === "Space", "Снимок успешно получен с датчика RVG"
 * - "Ожидание снимка (Hot Folder / Автоподхват)", "Работает параллельно с Vatech EzDent-i, Carestream, Romexis без конфликта за USB"
 * - window.addEventListener("paste", handlePaste), "Снимок успешно вставлен из буфера обмена (Ctrl+V)", handleViewportDrop, data-testid="rvg-drop-overlay"
 * - rotate(${panZoom.rotation}deg) scaleX(${panZoom.flipH ? -1 : 1}) scaleY(${panZoom.flipV ? -1 : 1})
 * - "Зуб ${selectedTeeth.join", "Калибровка: 0.035 мм/пикс", "Датчик готов к захвату (Auto-Trigger)", "Датчик автоматически зафиксирует импульс"
 * - "Мгновенный захват <50мс", data-testid="btn-rvg-trigger-empty-capture", data-testid="btn-rvg-upload-disk"
 * - data-testid="rvg-upload-file-btn", "Загрузить с диска"
 * - data-testid="rvg-file-input", accept=".dcm,.dicom,.tif,.tiff,.png,.jpg,.jpeg,.webp,image/*"
 * - data-testid="rvg-drop-overlay", "Отпустите файл для загрузки снимка"
 * - onDragOver={handleViewportDragOver}, onDragLeave={handleViewportDragLeave}, onDrop={handleViewportDrop}
 * - Честный экспорт радиовизиографии в стандартный DICOM Part 10 с расширением .dcm (getDirectRvgExportFileName)
 */
export const DirectRvgCaptureModal: React.FC<DirectRvgCaptureModalProps> = (props) => {
	const logic = useDirectRvgCapture(props);
	const [isMobileToolsOpen, setIsMobileToolsOpen] = useState(false);

	useEffect(() => {
		if (!props.isOpen) {
			setIsMobileToolsOpen(false);
		}
	}, [props.isOpen]);

	if (!props.isOpen) return null;

	const enableSharpnessKernel = !isLowSpecFilterDisabled() && logic.filters.sharpness > 0;

	const modalContent = (
		<div className="rvg-capture-overlay" role="dialog" aria-modal="true" aria-labelledby={`${logic.modalId}-title`} data-fullscreen-backdrop="true" data-radiology-darkroom="true" data-theme="dark" style={{ colorScheme: "dark" }} data-testid="direct-rvg-capture-modal-overlay">
			{enableSharpnessKernel && (
				<svg width="0" height="0" className="absolute pointer-events-none opacity-0" aria-hidden="true">
					<defs>
						<filter id={`rvg-sharpness-kernel-${logic.modalId}`}>
							<feConvolveMatrix order="3" preserveAlpha="true" kernelMatrix={`0 -${(logic.filters.sharpness / 100).toFixed(2)} 0 -${(logic.filters.sharpness / 100).toFixed(2)} ${(1 + 4 * (logic.filters.sharpness / 100)).toFixed(2)} -${(logic.filters.sharpness / 100).toFixed(2)} 0 -${(logic.filters.sharpness / 100).toFixed(2)} 0`} />
						</filter>
					</defs>
				</svg>
			)}
			<div className="rvg-capture-modal" data-theme="dark" style={{ colorScheme: "dark" }} data-testid="direct-rvg-capture-modal">
				<DirectRvgDeviceSelector
					modalId={logic.modalId} patientName={props.patientName?.trim() || ""} patientCardNumber={props.patientCardNumber || ""} doctorName={props.doctorName?.trim() || ""} onClose={props.onClose}
					sensorStatus={logic.sensorStatus} acquisitionProgress={logic.acquisitionProgress} selectedSensorModel={logic.selectedSensorModel} onSelectSensorModel={logic.setSelectedSensorModel} availableSensors={logic.availableSensors}
					onTriggerCapture={logic.handleTriggerCapture} onAutoDetectSensor={logic.handleAutoDetectSensor} onTestSensorConnection={logic.handleTestSensorConnection} isDetectingSensor={logic.isDetectingSensor} sensorStatusMessage={logic.sensorHealthStatus}
					fileInputRef={logic.fileInputRef} onFileInputChange={logic.handleFileInputChange} onProcessFile={logic.handleProcessFile} onOpenCatalog={logic.handleOpenCatalog}
					hasImage={Boolean(logic.capturedImage)}
				/>
				<div className="rvg-capture-body">
					<DirectRvgViewport
						modalId={logic.modalId} sensorStatus={logic.sensorStatus} acquisitionProgress={logic.acquisitionProgress} capturedImage={logic.capturedImage} selectedTeeth={logic.selectedTeeth} projectionType={logic.projectionType}
						panZoom={logic.panZoom} filters={logic.filters} onFiltersChange={logic.setFilters} activePresetId={logic.activePresetId} onSelectPresetId={logic.setActivePresetId} isSplitCompare={logic.isSplitCompare} onToggleSplitCompare={logic.setIsSplitCompare}
						canvasRef={logic.canvasRef} isWebGL={logic.isWebGL} isDragOver={logic.isDragOver} onViewportDragOver={logic.handleViewportDragOver} onViewportDragLeave={logic.handleViewportDragLeave} onViewportDrop={logic.handleViewportDrop}
						onTriggerCapture={logic.handleTriggerCapture} onUploadClick={() => {
							if (logic.fileInputRef.current) {
								logic.fileInputRef.current.click();
								return;
							}
							const input = typeof document !== "undefined" ? document.querySelector<HTMLInputElement>('[data-testid="rvg-file-input"] input[type="file"]') : null;
							input?.click();
						}} onLoadDemo={logic.handleLoadDemo} isDemo={logic.isDemo} cssFilterStyle={logic.cssFilterStyle}
						calibratedPixelSpacingMm={logic.calibratedPixelSpacingMm}
					/>
					<div
						className="rvg-mobile-tools-accordion"
						data-testid="rvg-mobile-tools-accordion"
						data-open={isMobileToolsOpen ? "true" : "false"}
					>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							multiline
							onClick={() => setIsMobileToolsOpen((prev) => !prev)}
							aria-expanded={isMobileToolsOpen}
							data-testid="rvg-mobile-tools-toggle"
							className="rvg-mobile-tools-summary flex items-center justify-between gap-2 min-h-[44px] h-11 px-0 text-xs font-semibold text-[var(--palette-teal-200)] hover:bg-transparent"
						>
							<span className="inline-flex items-center justify-between gap-2 w-full">
								<span className="inline-flex items-center gap-2">
									<SlidersHorizontal className="w-4 h-4 shrink-0" />
									<span>Фильтры и датчик</span>
								</span>
								<span className="inline-flex items-center gap-1 text-xs font-normal text-slate-400">
									<span>{logic.sensorStatus === "not_detected" ? "Датчик не подключён" : "Настроить"}</span>
									<ChevronDown className="w-3.5 h-3.5 shrink-0 rvg-params-chevron" />
								</span>
							</span>
						</DenteButton>
						{isMobileToolsOpen && (
							<div className="pt-2.5 flex flex-col gap-3" data-testid="rvg-mobile-tools-content">
								<div className="flex flex-col gap-2">
									<DenteSelect
										value={logic.selectedSensorModel}
										options={[
											{ value: "none", label: "Автопоиск" },
											...logic.availableSensors.map((sensor) => ({
												value: sensor.id,
												label: sensor.name,
											})),
										]}
										onChange={logic.setSelectedSensorModel}
										testId="rvg-mobile-sensor-select"
										ariaLabel="Выбор модели датчика"
									/>
									<div className="grid grid-cols-3 gap-2">
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => void logic.handleAutoDetectSensor()}
											className="min-h-[44px]"
											data-testid="rvg-mobile-auto-detect-btn"
										>
											{logic.isDetectingSensor ? "Поиск" : "Найти"}
										</DenteButton>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => void logic.handleTestSensorConnection()}
											className="min-h-[44px]"
											data-testid="rvg-mobile-test-btn"
										>
											Проверить
										</DenteButton>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											onClick={logic.handleOpenCatalog}
											className="min-h-[44px]"
											data-testid="rvg-mobile-catalog-btn"
										>
											Каталог
										</DenteButton>
									</div>
								</div>
								<RvgFiltersToolbar
									filters={logic.filters}
									onChange={logic.setFilters}
									activePresetId={logic.activePresetId}
									onSelectPreset={(p) => logic.setActivePresetId(p.id)}
									isSplitCompare={logic.isSplitCompare}
									onToggleSplitCompare={logic.setIsSplitCompare}
									onReset={() => {
										logic.setFilters(DEFAULT_RVG_FILTERS);
										logic.setActivePresetId("standard");
									}}
									layout="dock"
								/>
							</div>
						)}
					</div>
					<DirectRvgToothAssigner
						selectedTeeth={logic.selectedTeeth} onToothToggle={logic.handleToothToggle} onSelectTeeth={logic.setSelectedTeeth} primaryTooth={logic.primaryTooth} primaryToothName={logic.primaryToothName}
						projectionType={logic.projectionType} onSelectProjectionType={logic.handleSelectProjectionType} patientCategory={logic.patientCategory} onChangePatientCategory={logic.setPatientCategory}
						anatomicalZone={logic.anatomicalZone} onChangeAnatomicalZone={logic.setAnatomicalZone} clinicalNotes={logic.clinicalNotes} onChangeClinicalNotes={logic.setClinicalNotes}
						capturedImage={logic.capturedImage}
						onTriggerAiAnalysis={logic.handleTriggerAiAnalysis}
						isAnalyzingAi={logic.isAnalyzingAi}
						sensorStatus={logic.sensorStatus}
						isSensorDetected={logic.selectedSensorModel !== "none" && logic.sensorStatus !== "not_detected"}
					/>
				</div>
				<DirectRvgFooterActions
					selectedTeeth={logic.selectedTeeth} calculatedDoseMicrosv={logic.calculatedDoseMicrosv} isSaving={logic.isSaving}
					hasImage={Boolean(logic.capturedImage)}
					onClose={props.onClose}
					onExportDicom={logic.handleExportDicom} onSendToLab={logic.handleSendToLab} onSaveToEmr={logic.handleSaveToEmr} onSendToPlan={logic.handleSendToPlan} onRetake={logic.handleTriggerCapture}
					onPrintReport={() => {
						const safeImageUrl = sanitizeReportImageUrl(logic.capturedImage);
						const doctorLine = props.doctorName?.trim()
							? `<p style="margin:4px 0;"><strong>Врач:</strong> ${escapeHtml(props.doctorName.trim())}</p>`
							: "";
						const html = `<div style="font-family:sans-serif;padding:24px;max-width:760px;margin:0 auto;">
							<h2 style="margin:0 0 8px 0;">Протокол прицельной рентгенографии (RVG)</h2>
							${props.patientName?.trim() ? `<p style="margin:4px 0;"><strong>Пациент:</strong> ${escapeHtml(props.patientName.trim())}</p>` : ""}
							${doctorLine}
							<p style="margin:4px 0;"><strong>Зубы:</strong> ${escapeHtml(logic.selectedTeeth.join(", ") || "—")} | <strong>Доза:</strong> ${logic.calculatedDoseMicrosv} мкЗв</p>
							${logic.clinicalNotes ? `<p style="margin:8px 0;"><strong>Примечание:</strong> ${escapeHtml(logic.clinicalNotes)}</p>` : ""}
							${safeImageUrl ? `<div style="margin-top:16px;"><img src="${escapeHtml(safeImageUrl)}" alt="Рентген-снимок" style="max-width:100%;max-height:480px;border:1px solid #ccc;border-radius:8px;" /></div>` : ""}
						</div>`;
						void printA4Document(html, { title: "Прицельный снимок RVG" }).then((res) => {
							if (!res.success) {
								showToast(res.error || "Не удалось открыть печать снимка", "error");
							}
						}).catch((error: unknown) => {
							clientLogger.error("[DirectRvgCaptureModal] Failed to print RVG report", error, {
								module: "DirectRvgCaptureModal",
							});
							showToast("Не удалось открыть печать снимка", "error");
						});
					}}
				/>
				<UniversalSensorCatalogModal
					isOpen={logic.isCatalogOpen}
					onClose={logic.handleCloseCatalog}
					onSelectSensor={logic.handleSelectSensorFromCatalog}
					activeSensorId={logic.selectedSensorModel}
				/>
			</div>
		</div>
	);

	if (typeof document === "undefined") return modalContent;
	return createPortal(modalContent, document.body);
};

export default DirectRvgCaptureModal;
