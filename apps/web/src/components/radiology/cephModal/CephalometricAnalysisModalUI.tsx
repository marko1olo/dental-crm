import {
	CheckCircle2,
	ExternalLink,
	FileText,
	Mic,
	MicOff,
	Save,
} from "lucide-react";
import React from "react";
import { showToast } from "../../GlobalToast";
import { CEPHALOMETRIC_LANDMARKS } from "../../orthodontics/cephalometricMath";
import {
	CephalometricReportTab,
	CephalometricLandmarksList,
	CephalometricMobileNav,
} from "../CephalometricReportTab";
import { useCephLandmarks } from "./useCephLandmarks";
import { CephLandmarkCanvas } from "./CephLandmarkCanvas";
import { CephMeasurementTable } from "./CephMeasurementTable";
import {
	CephDesktopControlsStrip,
	CephTab1TopControls,
	CephTab1BottomActions,
} from "./CephAnalysisControls";
import type { CephalometricAnalysisModalProps } from "./types";
import { DenteButton, ResponsiveModalSurface } from "../../ui";

if (typeof document !== "undefined") {
	import("./CephalometricAnalysisModal.css");
}

export function CephalometricAnalysisModal(props: CephalometricAnalysisModalProps) {
	const {
		isOpen,
		onClose,
		patientName,
		patientId,
		initialImageSide,
		rightLandmarks,
		leftLandmarks,
	} = props;

	const {
		activeTab,
		setActiveTab,
		mobileView,
		setMobileView,
		imageUrl,
		setImageUrl,
		landmarks,
		setLandmarks,
		activeTargetKey,
		setActiveTargetKey,
		isImageLoaded,
		filterMode,
		setFilterMode,
		brightness,
		contrast,
		showPolygon,
		setShowPolygon,
		showPlanes,
		setShowPlanes,
		showLabels,
		setShowLabels,
		scaleMmPerPixel,
		setScaleMmPerPixel,
		isVoiceListening,
		voiceInterimText,
		copied,
		aiBackendPref,
		setAiBackendPref,
		isAiInferring,
		aiStats,
		detectedBackend,
		aiBackendBadge,
		aiBackendLabel,
		analysis,
		isAllPlaced,
		placedPercent,
		handleRunAiAutoPlacement,
		isContourAligning,
		contourAssessments,
		contourDoubtKeys,
		contourDraftNoticeRu,
		handleRunContourDraftPlacement,
		handleLandmarkChange,
		handleRemoveLandmark,
		handleApplyPreset,
		handleResetLandmarks,
		handleLoadPreset,
		currentEffectiveProtocolText,
		handleSaveToEmrOnly,
		handleInsertToChart,
		handleSaveConsultationWithoutCeph,
		handleOpenPopoutStudio,
		handleCopyText,
		toggleVoiceListening,
	} = useCephLandmarks(props);

	const headerActions = (
		<div className="flex items-center gap-2 flex-wrap">
			{isVoiceListening && (
				<div className="ceph-voice-bar hidden md:inline-flex" title="Идет голосовая диктовка ориентиров">
					<Mic size={14} className="animate-pulse text-[var(--primary-text)]" />
					<span className="max-w-[180px] truncate">{voiceInterimText || "Слушаю («точка Назион», «точка А»)..."}</span>
				</div>
			)}
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={toggleVoiceListening}
				className={`px-3 text-xs ${isVoiceListening ? "!bg-[var(--teal-soft)] !border-[var(--primary)] !text-[var(--primary-text)] animate-pulse" : ""}`}
				title="Голосовая диктовка ориентиров цефалометрии"
				data-testid="ceph-voice-toggle-btn"
				leftIcon={isVoiceListening ? <MicOff size={14} /> : <Mic size={14} />}
			>
				<span className="hidden sm:inline">{isVoiceListening ? "Стоп голос" : "Голос"}</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={handleOpenPopoutStudio}
				data-testid="btn-ceph-popout-window"
				className="px-3 text-xs"
				title="Открыть полноэкранную студию цефалометрии на втором мониторе для демонстрации пациенту"
				leftIcon={<ExternalLink size={14} />}
			>
				<span className="whitespace-nowrap">2-й монитор</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={handleSaveConsultationWithoutCeph}
				data-testid="save-consultation-without-ceph-btn"
				className="px-3 text-xs"
				title="Сохранить консультацию ортодонта в карту без полного расчерчивания ТРГ"
				leftIcon={<Save size={14} />}
			>
				<span className="hidden xl:inline whitespace-nowrap">Консультация без ТРГ</span>
				<span className="xl:hidden whitespace-nowrap">Без ТРГ</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="primary"
				size="sm"
				onClick={handleInsertToChart}
				data-testid="btn-insert-ceph-protocol"
				className="px-4 text-xs font-bold"
				title="Зафиксировать исследование: В медицинскую карту"
				aria-label="В медицинскую карту / Сохранить в ЭМК"
				leftIcon={<FileText size={14} />}
			>
				<span className="whitespace-nowrap">Сохранить в ЭМК</span>
			</DenteButton>
		</div>
	);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Цефалометрический анализ ТРГ"
			subtitle={`${patientName ? `Пациент: ${patientName}` : "Ортодонтический модуль"} · Steiner / Tweed / Downs / Ricketts / McNamara`}
			size="studio"
			mobilePresentation="fullscreen-sheet"
			testId="cephalometric-analysis-modal"
			headerActions={headerActions}
		>
			<div className="ceph-workstation-root flex flex-col min-h-[72vh] lg:h-[calc(88dvh-96px)] lg:max-h-[calc(88dvh-96px)] lg:overflow-hidden text-[var(--ink)]">
				{/* Dedicated Desktop Presets & Diagnostics Strip */}
				<CephDesktopControlsStrip
					onApplyPreset={handleApplyPreset}
					onResetLandmarks={handleResetLandmarks}
					onRunAiAutoPlacement={handleRunAiAutoPlacement}
					isAiInferring={isAiInferring}
					aiBackendLabel={aiBackendLabel}
					aiBackendBadge={aiBackendBadge}
				/>

				<CephalometricMobileNav
					mobileView={mobileView}
					onSelectView={(v) => {
						setMobileView(v);
						if (v !== "canvas") setActiveTab(v);
					}}
					placedCount={analysis.placedCount}
					isImageLoaded={isImageLoaded}
					isComplete={analysis.isComplete}
				/>

				<div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-0 overflow-y-auto lg:overflow-hidden">
					{/* ── Left Column: Darkroom Cephalogram Viewer ── */}
					<CephLandmarkCanvas
						landmarks={landmarks}
						setLandmarks={setLandmarks}
						onLandmarkChange={handleLandmarkChange}
						onRemoveLandmark={handleRemoveLandmark}
						activeTargetKey={activeTargetKey}
						setActiveTargetKey={setActiveTargetKey}
						imageUrl={imageUrl}
						setImageUrl={setImageUrl}
						filterMode={filterMode}
						setFilterMode={setFilterMode}
						brightness={brightness}
						contrast={contrast}
						showPolygon={showPolygon}
						setShowPolygon={setShowPolygon}
						showPlanes={showPlanes}
						setShowPlanes={setShowPlanes}
						showLabels={showLabels}
						setShowLabels={setShowLabels}
						scaleMmPerPixel={scaleMmPerPixel}
						setScaleMmPerPixel={setScaleMmPerPixel}
						onLoadPreset={handleLoadPreset}
						onResetLandmarks={handleResetLandmarks}
						onRunAiAutoPlacement={handleRunAiAutoPlacement}
						isAiInferring={isAiInferring}
						aiBackendBadge={aiBackendBadge}
						aiBackendLabel={aiBackendLabel}
						aiBackendPref={aiBackendPref}
						setAiBackendPref={setAiBackendPref}
						aiStats={aiStats}
						analysis={analysis}
						mobileView={mobileView}
					/>

					{/* ── Right Column: Interactive Sidebar ── */}
					<div
						className={`w-full lg:w-[440px] xl:w-[480px] shrink-0 min-w-0 min-h-0 flex-col bg-[var(--paper)] lg:border-l border-[var(--line)] text-[var(--ink)] overflow-hidden ${mobileView !== "canvas" ? "flex flex-1" : "hidden lg:flex"}`}
					>
						<div className="grid grid-cols-3 border-b border-[var(--line)] bg-[var(--paper-strong)] px-2 pt-1.5 shrink-0 gap-1 w-full">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => { setActiveTab("landmarks"); setMobileView("landmarks"); }}
								className={`min-h-[44px] sm:min-h-0 sm:h-9 px-1 sm:px-2 py-1 text-xs font-bold rounded-none border-0 border-b-2 gap-1 ${activeTab === "landmarks" ? "border-[var(--primary)] text-[var(--primary-text)] bg-[var(--paper)] rounded-t-lg shadow-xs hover:bg-[var(--paper)]" : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] bg-transparent"}`}
								title="Ориентиры ТРГ"
							>
								<span className="hidden sm:inline whitespace-nowrap">1. Ориентиры ({isImageLoaded ? analysis.placedCount : 0}/16)</span>
								<span className="sm:hidden whitespace-nowrap">1. Точки ({isImageLoaded ? analysis.placedCount : 0})</span>
							</DenteButton>

							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => {
									setActiveTab("metrics");
									setMobileView("metrics");
								}}
								className={`min-h-[44px] sm:min-h-0 sm:h-9 px-1 sm:px-2 py-1 text-xs font-bold rounded-none border-0 border-b-2 gap-1 ${activeTab === "metrics" ? "border-[var(--primary)] text-[var(--primary-text)] bg-[var(--paper)] rounded-t-lg shadow-xs hover:bg-[var(--paper)]" : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] bg-transparent"}`}
								title="Расчет углов (Steiner, Tweed, Downs, McNamara)"
								rightIcon={isImageLoaded && analysis.isComplete ? <CheckCircle2 size={14} className="text-[var(--success-ink)] shrink-0" /> : undefined}
							>
								<span className="hidden sm:inline whitespace-nowrap">2. Расчет углов</span>
								<span className="sm:hidden whitespace-nowrap">2. Углы</span>
							</DenteButton>

							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => { setActiveTab("report"); setMobileView("report"); }}
								className={`min-h-[44px] sm:min-h-0 sm:h-9 px-1 sm:px-2 py-1 text-xs font-bold rounded-none border-0 border-b-2 gap-1 ${activeTab === "report" ? "border-[var(--primary)] text-[var(--primary-text)] bg-[var(--paper)] rounded-t-lg shadow-xs hover:bg-[var(--paper)]" : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] bg-transparent"}`}
								title="Ортодонтический протокол ТРГ для карты"
								leftIcon={<FileText size={14} className="shrink-0" />}
							>
								<span className="hidden sm:inline whitespace-nowrap">3. Медицинская карта</span>
								<span className="sm:hidden whitespace-nowrap">3. Карта</span>
							</DenteButton>
						</div>

						{/* Tab 1: Landmarks List & Placement Guidance */}
						{activeTab === "landmarks" && (
							<div className="flex-1 min-h-0 min-w-0 flex flex-col p-3 sm:p-4 overflow-hidden">
								<CephTab1TopControls
									landmarks={landmarks}
									analysis={analysis}
									isImageLoaded={isImageLoaded}
									activeTargetKey={activeTargetKey}
									setActiveTargetKey={setActiveTargetKey}
									aiBackendBadge={aiBackendBadge}
									aiStats={aiStats}
									aiBackendPref={aiBackendPref}
									setAiBackendPref={setAiBackendPref}
									detectedBackend={detectedBackend}
									onRunAiAutoPlacement={handleRunAiAutoPlacement}
									isAiInferring={isAiInferring}
									onRunContourDraftPlacement={handleRunContourDraftPlacement}
									isContourAligning={isContourAligning}
									contourDraftNoticeRu={contourDraftNoticeRu}
									contourDoubtCount={contourDoubtKeys.length}
									placedPercent={placedPercent}
									isAllPlaced={isAllPlaced}
									onApplyPreset={handleApplyPreset}
									onResetLandmarks={handleResetLandmarks}
									onNavigateToMetrics={() => { setActiveTab("metrics"); setMobileView("metrics"); }}
								/>

								<CephalometricLandmarksList
									landmarks={landmarks}
									isImageLoaded={isImageLoaded}
									activeTargetKey={activeTargetKey}
									onSelectLandmark={(key) => {
										setActiveTargetKey(key);
										setMobileView("canvas");
										if (!isImageLoaded) {
											showToast(`Выбран ориентир «${CEPHALOMETRIC_LANDMARKS.find((l) => l.key === key)?.nameRu}». Загрузите снимок для привязки координат`, "info");
										} else {
											showToast(`Укажите точку «${CEPHALOMETRIC_LANDMARKS.find((l) => l.key === key)?.nameRu}» на снимке`, "info");
										}
									}}
								/>

								<CephTab1BottomActions
									onSaveConsultationWithoutCeph={handleSaveConsultationWithoutCeph}
									onNavigateToMetrics={() => { setActiveTab("metrics"); setMobileView("metrics"); }}
								/>
							</div>
						)}

						{/* Tab 2: Cephalometric Measurements Table & Cards */}
						{activeTab === "metrics" && (
							<CephMeasurementTable
								analysis={analysis}
								landmarks={landmarks}
								rightLandmarks={rightLandmarks ?? (initialImageSide === "right" ? landmarks : undefined)}
								leftLandmarks={leftLandmarks ?? (initialImageSide === "left" ? landmarks : undefined)}
								scaleMmPerPixel={scaleMmPerPixel}
								patientAgeYears={props.patientAgeYears}
								contourAssessments={contourAssessments}
								contourDraftNoticeRu={contourDraftNoticeRu}
								onApplyPreset={handleApplyPreset}
								onResetLandmarks={handleResetLandmarks}
								onNavigateToReport={() => { setActiveTab("report"); setMobileView("report"); }}
							/>
						)}

						{/* Tab 3: Structured Protocol for Form 043/y */}
						{activeTab === "report" && (
							<CephalometricReportTab
								currentEffectiveProtocolText={currentEffectiveProtocolText}
								onInsertToChart={handleInsertToChart}
								onSaveConsultationWithoutCeph={handleSaveConsultationWithoutCeph}
								onCopyText={handleCopyText}
								copied={copied}
							/>
						)}
					</div>
				</div>
			</div>
		</ResponsiveModalSurface>
	);
}

export default CephalometricAnalysisModal;
