/**
 * PerioStudioModal.tsx — Канонический SSOT кабинет пародонтологии и экспресс-скрининга PSR DENTE CRM.
 * Объединяет экспресс-скрининг ВОЗ (PSR) по 6 секстантам, клинические протоколы профгигиены/кюретажа/шинирования,
 * списание расходников пакетом (Soft Negative Stock, Мандат 8n), автономию врача (Мандат 8e),
 * и ровно ОДНУ Primary CTA кнопку (var(--primary)) на видимый контекст (Мандат 8am).
 * Норматив размера: <= 300 строк (Мандат 8b / DEF-PERIO-03).
 */

import React, { useId } from "react";
import { Activity, Check, Info, Printer } from "lucide-react";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui/DenteButton";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import { useVisitStore } from "../../store/visitStore";
import { PerioPresetActions } from "./PerioPresetActions";
import { PerioStudioHeader } from "./PerioStudioHeader";
import { PerioPsrSextantsGrid } from "./PerioPsrSextantsGrid";
import { PerioProtocolsAndConclusion } from "./PerioProtocolsAndConclusion";
import { PerioDetailedProbeSection } from "./PerioDetailedProbeSection";
import { PerioIndicesPanel } from "./PerioIndicesPanel";
import { PerioPrintFooter } from "./PerioPrintFooter";
import { PerioVoiceDictationBar } from "./PerioVoiceDictationBar";
import { PerioHealingProgressChart } from "./PerioHealingProgressChart";
import { PerioSnapshotsHistorySection } from "./PerioSnapshotsHistorySection";
import { usePerioStudioState, type UsePerioStudioStateProps } from "./usePerioStudioState";
import { useOrgSwitchGeneration } from "../../hooks/useOrgSwitchGeneration";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { clientLogger } from "../../services/logging/clientLogger";

export type PerioStudioModalProps = UsePerioStudioStateProps;

const PerioStudioModalContent: React.FC<PerioStudioModalProps> = (props) => {
	const {
		isOpen = true,
		onClose,
		isModal = false,
		patientId = "",
		patientName = "",
		doctorName = "",
		onInsertToProtocol,
	} = props;

	const modalId = useId();

	const {
		teeth,
		setTeeth,
		screeningMap,
		summary,
		psrSummary,
		olearySummary,
		ohiResult,
		pmaResult,
		isDetailedExpanded,
		setIsDetailedExpanded,
		selectedProtocolId,
		selectedToothNum,
		setSelectedToothNum,
		selectedSiteKey,
		setSelectedSiteKey,
		syncStatus,
		showIndicesPanel,
		setShowIndicesPanel,
		healingRefreshToken,
		bumpHealingRefresh,
		handleUpdateDepth,
		handleToggleBop,
		handleTogglePlaque,
		handleToggleSuppuration,
		handleUpdateGingivalMargin,
		handleUpdateMobility,
		handleUpdateFurcation,
		updateSextant,
		toggleAsterisk,
		handleSetAllIntact,
		handleApplyUpperJawNorm,
		handleApplyLowerJawNorm,
		handleApplyZeroBop,
		handleApplyZeroCalculus,
		handleApplyPreset,
		handleSelectProtocol,
		handleSave,
		handleClose,
		handlePrintProtocol,
	} = usePerioStudioState(props);

	if (!isOpen) return null;

	const bodySections = (
		<>
			<PerioIndicesPanel
				isOpen={showIndicesPanel}
				onClose={() => setShowIndicesPanel(false)}
				olearySummary={olearySummary}
				ohiResult={ohiResult}
				pmaResult={pmaResult}
				summary={summary}
				psrFormula={psrSummary.psrFormula}
				suggestedDiagnosisRu={psrSummary.suggestedDiagnosisRu}
				icd10Code={psrSummary.icd10Code}
				onInsertDiagnosisToVisit={(icd, diag) => {
					try {
						useVisitStore.getState().setVisitNoteForm((prev) => ({ ...prev, diagnosisIcd10: icd, diagnosis: diag }));
						if (typeof window !== "undefined") {
							emitClinicEvent("soap:apply-protocol", { diagnosisIcd10: icd, diagnosis: diag, mode: "smart_append" });
						}
						showToast(`✓ Диагноз ${icd} (${diag}) внесён в приём`, "success");
					} catch (err) {
						clientLogger.warn("[PerioStudioModal] Failed to emit soap:apply-protocol", err);
						showToast(`Диагноз ${icd} зафиксирован`, "info");
					}
				}}
			/>

			{/* Клинические пресеты и макро-выбор челюстей */}
			<div className="perio-presets-container">
				<PerioPresetActions
					onSetAllIntact={handleSetAllIntact}
					onApplyPreset={handleApplyPreset}
					onApplyUpperJawNorm={handleApplyUpperJawNorm}
					onApplyLowerJawNorm={handleApplyLowerJawNorm}
					onApplyZeroBop={handleApplyZeroBop}
					onApplyZeroCalculus={handleApplyZeroCalculus}
				/>
			</div>

			{/* Сетка 6 секстантов экспресс-скрининга PSR */}
			<PerioPsrSextantsGrid
				screeningMap={screeningMap}
				onUpdateSextant={updateSextant}
				onToggleAsterisk={toggleAsterisk}
			/>

			{/* Клинические комплексы и заключение */}
			<PerioProtocolsAndConclusion
				selectedProtocolId={selectedProtocolId}
				onSelectProtocol={handleSelectProtocol}
				psrSummary={psrSummary}
				teeth={teeth}
				summary={summary}
				doctorName={doctorName}
				onInsertToProtocol={onInsertToProtocol}
			/>

			{/* Голосовая запись и автоход по дуге */}
			<PerioVoiceDictationBar
				teeth={teeth}
				onChangeTeeth={(next) => setTeeth(next)}
				onSelectTooth={(toothNum, siteKey) => {
					setSelectedToothNum(toothNum);
					if (siteKey) setSelectedSiteKey(siteKey);
					if (!isDetailedExpanded) setIsDetailedExpanded(true);
				}}
			/>

			{/* График заживления До и После + 3-мес. контроль */}
			<PerioHealingProgressChart
				patientId={patientId}
				refreshToken={healingRefreshToken}
			/>

			{/* Серверный черновик и история осмотров (Пародонтограмма v2) */}
			<PerioSnapshotsHistorySection
				patientId={patientId}
				teeth={teeth}
				selectedToothNum={selectedToothNum}
				selectedSiteKey={selectedSiteKey}
				psrNotes={`PSR: ${psrSummary.psrFormula} (${psrSummary.suggestedDiagnosisRu})`}
				refreshToken={healingRefreshToken}
				onLoadSnapshotTeeth={(loadedTeeth) => {
					setTeeth(loadedTeeth);
					if (!isDetailedExpanded) setIsDetailedExpanded(true);
				}}
				onSnapshotsChanged={bumpHealingRefresh}
			/>

			{/* Анатомическая карта челюстей и углубленное зондирование */}
			<div className="perio-detailed-wrapper">
				<PerioDetailedProbeSection
					isDetailedExpanded={isDetailedExpanded}
					onToggleDetailedExpanded={() => setIsDetailedExpanded((prev) => !prev)}
					teeth={teeth}
					selectedToothNum={selectedToothNum}
					onSelectToothNum={setSelectedToothNum}
					selectedSiteKey={selectedSiteKey}
					onSelectSiteKey={setSelectedSiteKey}
					onUpdateMobility={handleUpdateMobility}
					onUpdateFurcation={handleUpdateFurcation}
					onUpdateDepth={handleUpdateDepth}
					onUpdateGingivalMargin={handleUpdateGingivalMargin}
					onToggleBop={handleToggleBop}
					onTogglePlaque={handleTogglePlaque}
					onToggleSuppuration={handleToggleSuppuration}
				/>
			</div>

			{/* Печатный футер A4 с подписью врача */}
			<PerioPrintFooter patientName={patientName} />
		</>
	);

	const footerActions = (
		<>
			{onClose ? (
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={handleClose}
					className="max-md:min-h-[44px] shrink-0 px-3.5 rounded-xl"
				>
					Отмена
				</DenteButton>
			) : null}
			<div className="hidden sm:inline-flex shrink-0 perio-desktop-primary-cta">
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={() => {
						void Promise.resolve(handleSave()).then(() => bumpHealingRefresh());
					}}
					aria-busy={syncStatus === "saving"}
					data-testid="perio-save-draft-btn"
					leftIcon={<Check className="w-4 h-4 shrink-0" />}
					className="h-9 px-4 rounded-xl text-sm font-semibold shadow-sm perio-primary-cta-btn"
				>
					{syncStatus === "saving" ? "Сохранение" : "Сохранить пародонтограмму"}
					<span className="sr-only">Сохранить периодонтограмму</span>
				</DenteButton>
			</div>
			<div className="flex sm:hidden flex-1 min-w-0">
				<DenteButton
					type="button"
					variant="primary"
					size="lg"
					fullWidth
					onClick={() => {
						void Promise.resolve(handleSave()).then(() => bumpHealingRefresh());
					}}
					aria-busy={syncStatus === "saving"}
					data-testid="perio-save-mobile-btn"
					leftIcon={<Check className="w-4 h-4" />}
					className="min-h-[44px] rounded-xl text-sm font-semibold shadow-sm active:scale-[0.99] perio-primary-cta-btn"
				>
					{syncStatus === "saving" ? "Сохранение" : "Сохранить"}
				</DenteButton>
			</div>
		</>
	);

	if (isModal) {
		const modalHeaderActions = (
			<div className="hidden md:flex items-center gap-1.5 shrink-0">
				<div className="flex items-center gap-1.5 px-2.5 py-1 min-h-[36px] rounded-lg bg-[var(--paper-soft)] text-xs whitespace-nowrap shrink-0 perio-indices-badge">
					<span className="text-[var(--muted)] font-medium">Кровоточивость:</span>
					<span className="font-semibold tabular-nums text-[var(--ink)]">{summary.fmbsPercent}%</span>
					<span className="text-[var(--line)]">·</span>
					<span className="text-[var(--muted)] font-medium">Карманы:</span>
					<span
						className={`font-semibold tabular-nums ${
							summary.deepPocketsCount > 0 ? "text-[var(--danger,#e11d48)]" : "text-[var(--ink)]"
						}`}
					>
						{summary.deepPocketsCount}
					</span>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={handlePrintProtocol}
					data-testid="perio-print-protocol-btn"
					leftIcon={<Printer className="w-4 h-4 shrink-0" />}
					className="h-9 px-3 rounded-xl text-xs font-semibold hover:border-[var(--teal-border)] whitespace-nowrap"
					title="Печать карты"
				>
					<span>Печать</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={() => setShowIndicesPanel((prev) => !prev)}
					data-testid="perio-calc-indices-btn"
					leftIcon={<Info className="w-4 h-4 shrink-0" />}
					className="h-9 px-3 rounded-xl text-xs font-semibold hover:border-[var(--teal-border)] whitespace-nowrap"
					title="Индексы"
				>
					<span>Индексы</span>
				</DenteButton>
			</div>
		);

		return (
			<ResponsiveModalSurface
				open={isOpen}
				onClose={handleClose}
				title="Пародонтология и гигиена"
				subtitle={patientName ? `${patientName} · ${psrSummary.psrFormula}` : psrSummary.psrFormula}
				size="studio"
				mobilePresentation="fullscreen-sheet"
				testId="perio-chart-modal"
				headerActions={modalHeaderActions}
				footer={
					<div className="perio-mobile-floating-bar w-full flex items-center justify-end gap-2.5">
						{footerActions}
					</div>
				}
			>
				<div
					id={modalId}
					data-testid="interactive-periodontogram"
					className="interactive-periodontogram flex flex-col gap-1.5 sm:gap-2 select-none w-full max-w-full overflow-x-clip"
				>
					<div className="flex md:hidden items-center justify-between gap-1.5 pb-1 border-b border-[var(--line)] perio-toolbar-actions">
						<div className="flex items-center gap-1 px-2 py-1 min-h-[36px] rounded-lg bg-[var(--paper-soft)] text-xs whitespace-nowrap min-w-0">
							<Activity className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
							<span className="font-semibold tabular-nums text-[var(--ink)]">BOP {summary.fmbsPercent}%</span>
							<span className="text-[var(--line)]">·</span>
							<span className="font-semibold tabular-nums text-[var(--ink)]">Карм. {summary.deepPocketsCount}</span>
						</div>
						<div className="flex items-center gap-1.5 shrink-0">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={handlePrintProtocol}
								leftIcon={<Printer className="w-4 h-4 shrink-0" />}
								className="min-h-[44px] px-2.5 rounded-xl text-xs font-semibold whitespace-nowrap"
							>
								<span>Печать</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setShowIndicesPanel((prev) => !prev)}
								leftIcon={<Info className="w-4 h-4 shrink-0" />}
								className="min-h-[44px] px-2.5 rounded-xl text-xs font-semibold whitespace-nowrap"
							>
								<span>Индексы</span>
							</DenteButton>
						</div>
					</div>
					<div className="pb-2 sm:pb-4 space-y-1.5 sm:space-y-2">{bodySections}</div>
				</div>
			</ResponsiveModalSurface>
		);
	}

	return (
		<div
			id={modalId}
			data-testid="interactive-periodontogram"
			className="interactive-periodontogram flex flex-col gap-2 select-none relative rounded-2xl p-3 sm:p-3.5 bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)] shadow-xl w-full max-w-full overflow-x-clip pb-20 sm:pb-3"
		>
			<div className="shrink-0">
				<PerioStudioHeader
					psrFormula={psrSummary.psrFormula}
					patientName={patientName}
					summary={summary}
					syncStatus={syncStatus}
					isModal={false}
					onPrintProtocol={handlePrintProtocol}
					onToggleIndices={() => setShowIndicesPanel((prev) => !prev)}
					onSave={handleSave}
					onClose={onClose ? handleClose : undefined}
				/>
			</div>
			<div className="space-y-2">{bodySections}</div>
			<div className="perio-mobile-floating-bar shrink-0 pt-2.5 px-1 pb-safe bg-[var(--paper-strong)] border-t border-[var(--line)] flex items-center justify-end gap-2.5">
				{footerActions}
			</div>
		</div>
	);
};

export const PerioStudioModal: React.FC<PerioStudioModalProps> = React.memo((props) => {
	const orgSwitchGen = useOrgSwitchGeneration(props.organizationId);
	return <PerioStudioModalContent key={orgSwitchGen} {...props} />;
});

PerioStudioModal.displayName = "PerioStudioModal";
export default PerioStudioModal;
