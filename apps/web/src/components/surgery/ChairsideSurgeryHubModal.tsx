/**
 * ChairsideSurgeryHubModal.tsx — Единый канонический рабочий стол хирурга-имплантолога у кресла (DENTE CRM).
 * Чистый фасад поверх useSurgeryHubState, SurgeryProtocolSection и модулей (Мандаты 8b, 8zi, 8e, 8am).
 * Ровно ОДНА Primary CTA кнопка var(--primary): «Зафиксировать операцию».
 */

import React, { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle } from "lucide-react";
import type { EffectiveClinicMaterialStack } from "@dental/shared/settings";
import { DenteButton } from "../ui/DenteButton";
import { DenteTextarea } from "../ui/DenteTextarea";
import type { SurgeryScenarioType } from "./surgeryCatalogData";
import { SurgeryPostOpMemoSection } from "./SurgeryPostOpMemoSection";
import { ImplantPassportCard } from "../implants/ImplantPassportCard";
import { PatientImplantPassportsPanel } from "./modules/PatientImplantPassportsPanel";
import { SurgeryHubHeader } from "./modules/SurgeryHubHeader";
import { SurgeryHubNavigation, type SurgeryHubTab } from "./modules/SurgeryHubNavigation";
import { SurgeryProtocolSection } from "./SurgeryProtocolSection";
import { SurgeryHubFooter } from "./modules/SurgeryHubFooter";
import {
	useSurgeryHubState,
	type ChairsideSurgerySavedProtocolData,
} from "./useSurgeryHubState";
import "./surgeryHub.css";

export type { SurgeryHubTab, ChairsideSurgerySavedProtocolData };

export interface ChairsideSurgeryHubModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly patientName?: string | undefined;
	readonly patientId?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly doctorId?: string | undefined;
	readonly initialTooth?: number | undefined;
	readonly initialScenario?: SurgeryScenarioType | undefined;
	readonly initialTab?: SurgeryHubTab | undefined;
	readonly inventoryOverdraftActive?: boolean | undefined;
	readonly initialBrand?: string | undefined;
	readonly initialDiameterMm?: number | undefined;
	readonly initialLengthMm?: number | undefined;
	readonly initialTorqueNcm?: number | undefined;
	readonly initialLotNumber?: string | undefined;
	readonly initialBoneGraft?: string | undefined;
	readonly initialMembrane?: string | undefined;
	readonly initialSuture?: string | undefined;
	readonly initialTeeth?: readonly number[] | undefined;
	readonly onSaveProtocol?: ((data: ChairsideSurgerySavedProtocolData) => void) | undefined;
	readonly onInsertIntoDiary?: ((diaryText: string) => void) | undefined;
	readonly materialStack?: EffectiveClinicMaterialStack | undefined;
	readonly className?: string | undefined;
}

export const ChairsideSurgeryHubModal: React.FC<ChairsideSurgeryHubModalProps> = ({
	isOpen,
	onClose,
	patientName,
	patientId,
	doctorName,
	doctorId,
	initialTooth,
	initialScenario,
	initialTab,
	inventoryOverdraftActive = false,
	initialBrand,
	initialDiameterMm,
	initialLengthMm,
	initialTorqueNcm,
	initialLotNumber,
	initialBoneGraft,
	initialMembrane,
	initialSuture,
	initialTeeth,
	onSaveProtocol,
	onInsertIntoDiary,
	materialStack,
	className = "",
}) => {
	const titleId = useId();
	const backdropRef = useRef<HTMLDivElement | null>(null);
	const state = useSurgeryHubState({
		isOpen,
		onClose,
		patientName,
		patientId,
		doctorName,
		doctorId,
		initialTooth,
		initialScenario,
		initialTab,
		inventoryOverdraftActive,
		initialBrand,
		initialDiameterMm,
		initialLengthMm,
		initialTorqueNcm,
		initialLotNumber,
		initialBoneGraft,
		initialMembrane,
		initialSuture,
		initialTeeth,
		onSaveProtocol,
		onInsertIntoDiary,
		materialStack,
	});

	useEffect(() => {
		if (!isOpen || typeof document === "undefined") return;
		const backdropEl = backdropRef.current;
		const saved: Array<{
			readonly el: HTMLElement;
			readonly hadInert: boolean;
			readonly prevAriaHidden: string | null;
		}> = [];
		for (const child of Array.from(document.body.children)) {
			if (!(child instanceof HTMLElement)) continue;
			if (child === backdropEl || (backdropEl && child.contains(backdropEl))) continue;
			const tag = child.tagName;
			if (tag === "SCRIPT" || tag === "STYLE" || tag === "LINK") continue;
			saved.push({
				el: child,
				hadInert: child.hasAttribute("inert"),
				prevAriaHidden: child.getAttribute("aria-hidden"),
			});
			child.setAttribute("inert", "");
			child.setAttribute("aria-hidden", "true");
		}
		return () => {
			for (const entry of saved) {
				if (!entry.hadInert) entry.el.removeAttribute("inert");
				if (entry.prevAriaHidden === null) entry.el.removeAttribute("aria-hidden");
				else entry.el.setAttribute("aria-hidden", entry.prevAriaHidden);
			}
		};
	}, [isOpen]);

	if (!isOpen) return null;

	const toothBadge = state.selectedTeeth.length > 1
		? `#${state.selectedTeeth.join(", #")}`
		: state.toothFdi !== null
			? `#${state.toothFdi}`
			: "";

	const modalContent = (
		<div
			ref={backdropRef}
			className="surgery-hub-modal-backdrop"
			data-testid="chairside-surgery-hub-backdrop"
			onClick={(e) => {
				if (e.target === e.currentTarget) state.handleClose();
			}}
		>
			<div
				className={`surgery-hub-card-container ${className}`.trim()}
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
				data-testid="chairside-surgery-hub-modal"
			>
				<SurgeryHubHeader
					titleId={titleId}
					toothBadge={toothBadge}
					patientName={state.effectivePatient.name}
					doctorName={state.effectiveDoctor.name}
					hidePrintButton={true}
					onPrint={state.handlePrintDocument}
					onClose={state.handleClose}
				/>

				<SurgeryHubNavigation
					activeScenario={state.activeScenario}
					onSelectScenario={state.handleSelectScenario}
					activeTab={state.activeTab}
					onSelectTab={state.setActiveTab}
					livePricelistMap={state.livePricelistMap}
				/>

				<div className="surgery-hub-content">
					{(Boolean(inventoryOverdraftActive) || (state.materialsOverdraftStatus?.overdraftItemsCount ?? 0) > 0) &&
						!state.isOverdraftNoticeDismissed && (
						<div
							className="p-3 rounded-xl bg-[var(--amber-surface,rgba(245,158,11,0.1))] border border-[var(--amber-soft,rgba(245,158,11,0.3))] text-xs text-[var(--ink)] flex items-center gap-2.5 shrink-0"
							data-testid="surgery-hub-overdraft-notice"
						>
							<AlertTriangle className="w-4 h-4 text-[var(--amber,#f59e0b)] shrink-0" />
							<div className="flex-1 min-w-0">
								<strong className="text-[var(--amber,#f59e0b)]">Недостаточно остатков на складе. </strong>
								<span>
									Списание пройдёт в минус — операцию можно продолжать.
									{state.materialsOverdraftStatus && state.materialsOverdraftStatus.overdraftItemsCount > 0
										? ` Позиций без остатка: ${state.materialsOverdraftStatus.overdraftItemsCount}${
												state.materialsOverdraftStatus.overdraftItemNames.length > 0
													? ` (${state.materialsOverdraftStatus.overdraftItemNames.slice(0, 3).join(", ")})`
													: ""
											}.`
										: " Расходники учтутся при сохранении протокола."}
								</span>
							</div>
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={state.dismissOverdraftNotice}
								className="shrink-0"
							>
								Понятно
							</DenteButton>
						</div>
					)}

					{state.activeTab === "memo" ? (
						<SurgeryPostOpMemoSection
							memoText={state.memoText}
							toothFdi={state.toothFdi}
							scenarioTitle={state.scenarioConfig.titleRu}
							onShareWhatsApp={state.handleShareWhatsAppMemo}
							onShareTelegram={state.handleShareTelegramMemo}
							onCopy={state.handleCopyMemo}
						/>
					) : state.activeTab === "passport" && state.activeScenario === "implant" ? (
						<div className="space-y-3" data-testid="surgery-passport-content">
							<ImplantPassportCard
								data={state.passportData}
								hidePrintButton={true}
								onEditParameters={() => state.setActiveTab("protocol")}
							/>
							<PatientImplantPassportsPanel
								key={state.effectivePatient.id || "unbound"}
								patientId={state.effectivePatient.id}
								defaultToothFdi={state.toothFdi}
							/>
						</div>
					) : state.activeTab === "diary" ? (
						<div className="flex flex-col gap-3 min-h-0" data-testid="surgery-diary-content">
							<div className="text-xs font-semibold text-[var(--ink-muted)]">
								Автоматический протокол приёма для внесения в медицинскую карту:
							</div>
							<DenteTextarea
								readOnly
								value={state.diaryText}
								className="h-72 font-mono text-xs sm:h-80"
								style={{ resize: "none" }}
								data-testid="surgery-soap-textarea"
							/>
						</div>
					) : (
						<SurgeryProtocolSection
							activeScenario={state.activeScenario}
							scenarioConfig={state.scenarioConfig}
							onApplyPhysiologicalNorm={state.handleApplyPhysiologicalNorm}
							apiLoadError={state.apiLoadError}
							patientName={state.effectivePatient.name}
							isPatientBound={state.effectivePatient.isBound}
							doctorName={state.effectiveDoctor.name}
							isDoctorBound={state.effectiveDoctor.isBound}
							livePatients={state.livePatients}
							liveDoctors={state.liveDoctors}
							isLoadingPatients={state.isLoadingPatients}
							isLoadingDoctors={state.isLoadingDoctors}
							patientSearchQuery={state.patientSearchQuery}
							onChangePatientSearchQuery={state.setPatientSearchQuery}
							onSelectPatient={state.selectPatient}
							onSelectDoctor={state.selectDoctor}
							anesthesiaProtocol={state.anesthesiaProtocol}
							onChangeAnesthesiaProtocol={state.setAnesthesiaProtocol}
							incisionProtocol={state.incisionProtocol}
							onChangeIncisionProtocol={state.setIncisionProtocol}
							boneBedProtocol={state.boneBedProtocol}
							onChangeBoneBedProtocol={state.setBoneBedProtocol}
							boneDensity={state.boneDensity}
							onSelectBoneDensity={state.setBoneDensity}
							selectedBrand={state.selectedBrand}
							diameterMm={state.diameterMm}
							lengthMm={state.lengthMm}
							catalogArticle={state.catalogArticle}
							torqueNcm={state.torqueNcm}
							isqValue={state.isqValue}
							capType={state.capType}
							selectedSuture={state.selectedSuture}
							selectedTeeth={state.selectedTeeth}
							toothValidationHint={state.toothValidationHint}
							onSelectTooth={state.handleSelectTooth}
							activeEditingTooth={state.activeEditingTooth}
							onSelectActiveEditingTooth={state.handleSelectActiveEditingTooth}
							perToothSpecs={state.perToothSpecs}
							getToothSpec={state.getToothSpec}
							onSelectBrand={state.handleSelectBrand}
							onSelectDiameter={(d) => state.updateActiveImplantSpec({ diameterMm: d })}
							onSelectLength={(l) => state.updateActiveImplantSpec({ lengthMm: l })}
							onSelectTorque={(t) => state.updateActiveImplantSpec({ torqueNcm: t })}
							onSelectIsq={(isq) => state.updateActiveImplantSpec({ isqValue: isq })}
							onSelectCapType={(cap) => state.updateActiveImplantSpec({ capType: cap })}
							lotNumber={state.lotNumber}
							serialNumber={state.serialNumber}
							onChangeLotNumber={(lot) => state.updateActiveImplantSpec({ lotNumber: lot })}
							onChangeSerialNumber={(sn) => state.updateActiveImplantSpec({ serialNumber: sn })}
							isGuidedSurgery={state.isGuidedSurgery}
							onToggleGuidedSurgery={state.setIsGuidedSurgery}
							guidedSleeveDiameterMm={state.guidedSleeveDiameterMm}
							onSelectGuidedSleeveDiameter={state.setGuidedSleeveDiameterMm}
							guidedSleeveOffsetMm={state.guidedSleeveOffsetMm}
							onSelectGuidedSleeveOffset={state.setGuidedSleeveOffsetMm}
							surgicalGuideTemplateId={state.surgicalGuideTemplateId}
							onChangeSurgicalGuideTemplateId={state.setSurgicalGuideTemplateId}
						/>
					)}
				</div>

				<SurgeryHubFooter
					scenarioConfig={state.scenarioConfig}
					selectedTeeth={state.selectedTeeth}
					toothFdi={state.toothFdi}
					livePriceRub={state.liveScenarioPriceRub}
					activeTab={state.activeTab}
					isReadyToRecord={
						state.effectivePatient.isBound &&
						state.effectiveDoctor.isBound &&
						(state.activeScenario !== "implant" ||
							(state.toothFdi !== null && Boolean(state.selectedBrand.trim())))
					}
					onPrint={state.handlePrintDocument}
					onSave={state.handleSaveOperationAndCommit}
				/>
			</div>
		</div>
	);

	return typeof document !== "undefined" && document.body
		? createPortal(modalContent, document.body)
		: modalContent;
};

export const SurgeryStudioModal = ChairsideSurgeryHubModal;
export type SurgeryStudioModalProps = ChairsideSurgeryHubModalProps;

export default ChairsideSurgeryHubModal;
