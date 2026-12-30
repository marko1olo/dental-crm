import React from "react";
import {
	Activity,
	CheckCircle2,
	ChevronDown,
	Download,
	FileText,
	Maximize2,
	Minimize2,
	Move,
	Ruler,
	Search,
	Sparkles,
	SplitSquareHorizontal,
	Trash2,
	X,
} from "lucide-react";
import { RadiologyQuickFiltersPanel } from "../RadiologyQuickFiltersPanel.js";
import { RADIOLOGY_STANDARD_PROTOCOLS } from "../radiologyProtocols.js";
import { calculateLesionAreaGaussMm2 } from "../dentalViewerMath.js";
import type { SensorViewerState, SensorStudyViewerProps } from "./types.js";
import { DenteButton } from "../../ui";

export interface ViewerToolbarProps {
	readonly state: SensorViewerState;
	readonly props: SensorStudyViewerProps;
}

export const ViewerToolbar: React.FC<ViewerToolbarProps> = ({ state, props }) => {
	const {
		activeStudy,
		effectiveTooth,
		activeTool,
		setActiveTool,
		isFullscreen,
		setIsFullscreen,
		filters,
		setFilters,
		brightnessPct,
		contrastPct,
		handleResetFilters,
		isNormaApplied,
		handleInsertNorma,
		isProtocolsOpen,
		setIsProtocolsOpen,
		protocolsDropdownRef,
		handleApplyStandardProtocol,
		handleExportImage,
		isExporting,
		setShowConsultationSplit,
		handleClose,
		handleResetView,
		handleClearMeasurements,
		draftCurvedPoints,
		handleFinishCurvedCanal,
		draftLesionPoints,
		handleFinishLesionContour,
		measurements,
		curvedCanals,
		lesionContours,
		calibratedMmPerPx,
		isMobile,
	} = state;

	const { patientName, onClose } = props;

	const activePatientName =
		activeStudy && "patientName" in activeStudy && typeof activeStudy.patientName === "string"
			? activeStudy.patientName
			: patientName?.trim() || "—";
	const activeModalityLabel =
		activeStudy && "modalityLabel" in activeStudy && typeof activeStudy.modalityLabel === "string"
			? activeStudy.modalityLabel
			: "Прицельный снимок";

	if (isFullscreen) {
		return null;
	}

	if (isMobile) {
		return (
			<div
				data-testid="sensor-viewer-mobile-top-bar"
				className="flex items-center justify-between px-3 py-2 bg-[var(--paper)] border-b border-[var(--line)] text-xs shrink-0 select-none"
				style={{ paddingTop: "max(8px, env(safe-area-inset-top, 8px))" }}
			>
				<div className="flex items-center gap-2 min-w-0">
					<span className="px-2 py-0.5 rounded font-semibold text-[10px] bg-[var(--primary)] text-[var(--primary-fg)] shrink-0">
						Рентген
					</span>
					<div className="flex flex-col min-w-0">
						<span className="text-white font-semibold text-xs truncate">
							{activePatientName}
						</span>
						<span className="text-[10px] text-slate-400 truncate">
							{effectiveTooth ? `Зуб #${effectiveTooth} · ` : ""}{activeModalityLabel}
						</span>
					</div>
				</div>
				<div className="flex items-center gap-2 shrink-0">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleInsertNorma}
						className={`[&.dente-ui-btn]:min-h-[44px] [&.dente-ui-btn]:h-11 [&.dente-ui-btn]:px-3 rounded-lg font-medium text-xs gap-1.5 ${
							isNormaApplied
								? "border-[var(--palette-teal-300)] bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)]"
								: "border-[var(--line)] text-[var(--ink)]"
						}`}
						title="Внести норму патологии в медицинскую карту"
						leftIcon={<CheckCircle2 size={15} className="text-[var(--palette-teal-200)] shrink-0" />}
					>
						<span>Норма</span>
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => setIsFullscreen((prev) => !prev)}
						className="[&.dente-ui-btn]:min-h-[44px] [&.dente-ui-btn]:min-w-[44px] [&.dente-ui-btn]:w-11 [&.dente-ui-btn]:h-11 [&.dente-ui-btn]:px-0 rounded-lg border-[var(--line)] text-[var(--ink)]"
						title="Полноэкранный режим"
						aria-label="Полноэкранный режим"
					>
						{isFullscreen ? <Minimize2 size={16} className="shrink-0" /> : <Maximize2 size={16} className="shrink-0" />}
					</DenteButton>
					{onClose && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={handleClose}
							className="[&.dente-ui-btn]:min-h-[44px] [&.dente-ui-btn]:min-w-[44px] [&.dente-ui-btn]:w-11 [&.dente-ui-btn]:h-11 [&.dente-ui-btn]:px-0 rounded-lg border-[var(--line)] text-[var(--ink)] hover:text-white"
							title="Закрыть"
							aria-label="Закрыть"
						>
							<X size={16} className="shrink-0" />
						</DenteButton>
					)}
				</div>
			</div>
		);
	}

	return (
		<div
			data-testid="sensor-viewer-top-toolbar"
			className="flex items-center justify-between px-3 py-1 bg-[var(--paper)] border-b border-[var(--line)] text-xs h-9 min-h-[34px] max-h-[36px] shrink-0"
		>
			{/* Left: Brand Badge & Interactive Tools */}
			<div className="flex items-center gap-2">
				<span className="px-2 py-0.5 rounded font-semibold text-[11px] bg-[var(--primary)] text-[var(--primary-fg)]">
					Рентген
				</span>

				{/* Tool Toggle: Pan / Ruler / Curved Canal / Loupe */}
				<div
					className="dente-segmented-bar bg-[var(--paper-soft)] border-[var(--line)]"
					style={{ background: "var(--paper-soft)", borderColor: "var(--line)" }}
					data-testid="sensor-tools-segmented-bar"
				>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => setActiveTool("pan")}
						className={`dente-segmented-item ${activeTool === "pan" ? "active" : ""}`}
						data-testid="btn-tool-pan"
						title="Панорамирование (Рука)"
						leftIcon={<Move size={12} className="shrink-0" />}
					>
						<span>Рука</span>
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => setActiveTool("ruler")}
						className={`dente-segmented-item ${activeTool === "ruler" ? "active" : ""}`}
						data-testid="btn-tool-ruler"
						title="Измерительная калибровочная линейка"
						leftIcon={<Ruler size={12} className="shrink-0" />}
					>
						<span>Линейка</span>
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => setActiveTool("curved_canal")}
						className={`dente-segmented-item ${activeTool === "curved_canal" ? "active" : ""}`}
						data-testid="btn-tool-curved-canal"
						title="Эндо-линейка искривленных каналов (Working Length / Апекс)"
						leftIcon={<Activity size={12} className="shrink-0" />}
					>
						<span>Канал (WL)</span>
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => setActiveTool("magnifier")}
						className={`dente-segmented-item ${activeTool === "magnifier" ? "active" : ""}`}
						data-testid="btn-tool-magnifier"
						title="Интерактивная 2.5x лупа для поиска микротрещин и апексов"
						leftIcon={<Search size={12} className="shrink-0" />}
					>
						<span>Лупа 2.5x</span>
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => setActiveTool("lesion_contour")}
						className={`dente-segmented-item ${activeTool === "lesion_contour" ? "active" : ""}`}
						data-testid="btn-tool-lesion"
						title="Контур периапикального очага или кисты (площадь по формуле Гаусса в мм²)"
						leftIcon={<Sparkles size={12} className="shrink-0" />}
					>
						<span>Очаг (мм²)</span>
					</DenteButton>
				</div>

				{/* Curved Canal in progress confirmation button */}
				{activeTool === "curved_canal" && draftCurvedPoints.length >= 2 && (
					<DenteButton
						variant="primary"
						size="sm"
						onClick={handleFinishCurvedCanal}
						className="px-2.5 bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-medium"
						title="Зафиксировать рабочую длину канала (WL)"
						data-testid="btn-finish-canal"
					>
						Готово ({draftCurvedPoints.length} тчк)
					</DenteButton>
				)}

				{/* Lesion contour in progress confirmation button */}
				{activeTool === "lesion_contour" && draftLesionPoints.length >= 3 && (
					<DenteButton
						variant="primary"
						size="sm"
						onClick={handleFinishLesionContour}
						className="px-2.5 text-xs font-medium"
						title="Зафиксировать площадь очага деструкции (мм²)"
						data-testid="btn-finish-lesion"
					>
						Готово ({draftLesionPoints.length} тчк, {calculateLesionAreaGaussMm2(draftLesionPoints, calibratedMmPerPx).toFixed(1)} мм²)
					</DenteButton>
				)}

				{/* Clear measurements if any */}
				{(measurements.length > 0 || curvedCanals.length > 0 || lesionContours.length > 0) && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleClearMeasurements}
						className="px-2 text-slate-400 hover:text-red-400 hover:border-red-400/50"
						title="Очистить все линейки и каналы"
						aria-label="Очистить все линейки и каналы"
						data-testid="btn-clear-measurements"
					>
						<Trash2 size={12} className="shrink-0" />
					</DenteButton>
				)}

				{/* Reset Zoom/Pan */}
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={handleResetView}
					className="px-2.5 text-xs font-medium shadow-2xs"
					title="Сбросить масштаб и положение (0)"
					data-testid="btn-reset-view"
				>
					1:1 и Центр
				</DenteButton>
			</div>

			{/* Center: Horizontal Quick Filters Toggles */}
			<RadiologyQuickFiltersPanel
				filterState={filters}
				onFilterChange={(next) => setFilters((prev) => ({ ...prev, ...next }))}
				onReset={handleResetFilters}
				orientation="horizontal"
				brightnessPct={brightnessPct}
				contrastPct={contrastPct}
			/>

			{/* Right: Norma, Protocols, Fullscreen & Close */}
			<div className="flex items-center gap-2">
				{/* Norma Button */}
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={handleInsertNorma}
					className={`px-2.5 font-medium text-xs gap-1.5 whitespace-nowrap ${
						isNormaApplied
							? "border-[var(--palette-teal-300)] bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)]"
							: "border-[var(--line)] text-[var(--ink)]"
					}`}
					data-testid="btn-sensor-norma"
					title="Внести заключение о норме в медицинскую карту"
					leftIcon={<CheckCircle2 size={12} className="text-[var(--palette-teal-200)] shrink-0" />}
				>
					<span>{isNormaApplied ? "Норма внесена" : "Норма: патологии нет"}</span>
				</DenteButton>

				{/* Standard Protocols Dropdown */}
				<div className="relative" ref={protocolsDropdownRef}>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => setIsProtocolsOpen((prev) => !prev)}
						className="px-2.5 text-xs font-medium gap-1.5"
						data-testid="btn-sensor-protocols"
						leftIcon={<FileText size={12} className="text-[var(--teal,#0d9488)] shrink-0" />}
						rightIcon={<ChevronDown size={11} className="shrink-0" />}
					>
						<span>Протоколы</span>
					</DenteButton>

					{isProtocolsOpen && (
						<div
							style={{
								position: "absolute",
								top: "100%",
								right: 0,
								marginTop: "4px",
								minWidth: "260px",
								backgroundColor: "var(--paper-soft)",
								border: "1px solid var(--line)",
								borderRadius: "6px",
								boxShadow: "0 10px 25px rgba(0,0,0,0.7)",
								zIndex: 40,
								padding: "4px",
							}}
						>
							{RADIOLOGY_STANDARD_PROTOCOLS.map((preset) => (
								<DenteButton
									key={preset.id}
									variant="ghost"
									size="sm"
									onClick={() => handleApplyStandardProtocol(preset)}
									className="w-full h-auto min-h-0 justify-start text-left px-2.5 py-1.5 rounded text-[11px] text-slate-200 hover:bg-[#134e4a] hover:text-[#5eead4]"
								>
									{preset.titleRu}
								</DenteButton>
							))}
						</div>
					)}
				</div>

				{/* High-Res PNG Export with 5 mm Scale */}
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => {
						if (isExporting) return;
						handleExportImage();
					}}
					className="px-2.5 text-xs font-medium gap-1.5"
					data-testid="btn-sensor-export-png"
					title="Экспортировать снимок с калибровочной шкалой 5 мм и метаданными клиники (PNG)"
					leftIcon={<Download size={12} className="text-[var(--teal,#0d9488)] shrink-0" />}
				>
					<span>{isExporting ? "Экспорт..." : "Экспорт"}</span>
				</DenteButton>

				{/* Consultation Split Mode Button */}
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => setShowConsultationSplit(true)}
					className="px-2.5 text-xs font-medium gap-1.5"
					data-testid="btn-sensor-open-consultation"
					title="Перейти в режим сплит-консультации и библиотеки 8 дисциплин"
					leftIcon={<SplitSquareHorizontal size={12} className="text-[var(--teal,#0d9488)] shrink-0" />}
				>
					<span>Консультация</span>
				</DenteButton>

				{/* Fullscreen Button */}
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => setIsFullscreen((prev) => !prev)}
					className="w-8 px-0 text-slate-300"
					title={isFullscreen ? "Выйти из полного экрана (F / Esc)" : "Полноэкранный режим (F)"}
					aria-label={isFullscreen ? "Выйти из полного экрана" : "Полноэкранный режим"}
					data-testid="btn-sensor-fullscreen"
				>
					{isFullscreen ? <Minimize2 size={14} className="shrink-0" /> : <Maximize2 size={14} className="shrink-0" />}
				</DenteButton>

				{/* Close Button */}
				{onClose && (
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={handleClose}
						className="w-8 px-0 text-slate-400 hover:text-white border border-[var(--line)]"
						title="Закрыть просмотрщик (Esc)"
						aria-label="Закрыть просмотрщик"
						data-testid="btn-sensor-close"
					>
						<X size={14} className="shrink-0" />
					</DenteButton>
				)}
			</div>
		</div>
	);
};
