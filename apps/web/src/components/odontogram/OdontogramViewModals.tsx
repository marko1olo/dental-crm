/**
 * DENTE Dental CRM — Odontogram Secondary View Modals & Drawers
 *
 * Houses lazily loaded clinical modals (Cephalometry, Jaw Occlusion, Treatment Plan Wizard, Orthopedics Chairside)
 * and inspection drawers (Tooth Context Drawer, Endo Canal Measurement, Radial Menu).
 */

import React from "react";
import {
	deriveToothStateFromConcurrentLayers,
	extractConcurrentLayersFromTooth,
	removeConcurrentLayer,
	type ToothConcurrentLayer,
} from "@dental/shared";
import { X } from "lucide-react";
import { DenteButton } from "../ui";
import type { ToothData, ToothState } from "./ToothChart";
import { EndodonticStudioModal } from "../endo/EndodonticStudioModal";
import { SmartOpgDraftModal } from "./SmartOpgDraftModal";
import { ToothRadialMenu } from "./ToothRadialMenu";
import { resolveNextIso3950ToothNumber } from "./radialMenu/ToothRadialLayersPanel";
import type { RadialMenuSelectStateOptions } from "./radialMenu/radialMenuTypes";
import { showToast } from "../GlobalToast";
import { emitClinicEvent } from "../../lib/clinicEventBus";

export interface OpgToothSlot {
	fdi?: number;
	status: ToothState;
}

const ToothContextDrawer = React.lazy(() =>
	import("../diagnostics/ToothContextDrawer").then((m) => ({
		default: m.ToothContextDrawer,
	})),
);

const CephalometricAnalysisModal = React.lazy(() =>
	import("../radiology/CephalometricAnalysisModal").then((m) => ({
		default: m.CephalometricAnalysisModal,
	})),
);
const JawOcclusionModal = React.lazy(() =>
	import("./JawOcclusionModal").then((m) => ({
		default: m.JawOcclusionModal,
	})),
);
const TreatmentPlanStudioModal = React.lazy(() =>
	import("../treatment-plans/TreatmentPlanStudioModal").then((m) => ({
		default: m.TreatmentPlanStudioModal,
	})),
);
const OrthopedicsChairsidePanel = React.lazy(() =>
	import("../orthopedics/OrthopedicsChairsidePanel").then((m) => ({
		default: m.OrthopedicsChairsidePanel,
	})),
);

export interface RadialMenuAnchorData {
	toothNumber: number;
	anchorRect?: { x: number; y: number; width: number; height: number } | undefined;
	rect?: { x: number; y: number; width: number; height: number } | undefined;
	currentState?: ToothState | undefined;
	concurrentLayers?: readonly ToothConcurrentLayer[] | undefined;
	surfaces?: readonly string[] | undefined;
	iropz?: number | undefined;
}

export interface OdontogramViewModalsProps {
	teethData: ToothData[];
	patientId?: string | undefined;
	// Plan wizard
	isPlanWizardOpen: boolean;
	onClosePlanWizard: () => void;
	// Radial context menu
	radialMenuData: RadialMenuAnchorData | null;
	onCloseRadialMenu: () => void;
	onRadialSelectState: (
		state: ToothState,
		surfaces?: readonly string[],
		optionsOrSubType?: string | RadialMenuSelectStateOptions,
	) => void;
	onQuickStateChange?:
		| ((
				targets: number[],
				state: ToothState,
				surfaces?: readonly string[] | undefined,
				options?: RadialMenuSelectStateOptions | undefined,
		  ) => void)
		| undefined;
	onRadialAddToInvoice: () => void;
	onRadialOpenTherapy: (toothNumber: number) => void;
	// Context drawer
	contextDrawerTooth: number | null;
	onCloseContextDrawer: () => void;
	onUpdateToothContext?: ((num: number, state: ToothState, surfaces?: string[]) => void) | undefined;
	onOpenFullRadiology?: ((toothNumber: number) => void) | undefined;
	// Endo drawer
	endoDrawerTooth: number | null;
	onCloseEndoDrawer: () => void;
	// Orthodontic ceph modal
	isOrthoCephOpen: boolean;
	onCloseOrthoCeph: () => void;
	// Smart OPG panoramic AI modal
	isSmartOpgOpen?: boolean | undefined;
	onCloseSmartOpg?: (() => void) | undefined;
	onApplyOpgOdontogram?: ((teethMap: Record<number, OpgToothSlot>) => void) | undefined;
	// Jaw occlusion modal
	activeJawModalTarget: "JU" | "JL" | "C" | null;
	onCloseJawModal: () => void;
	// Orthopedics chairside panel
	orthoDrawerTooth?: number | null | undefined;
	onCloseOrthoDrawer?: (() => void) | undefined;
}

export const OdontogramViewModals: React.FC<OdontogramViewModalsProps> = React.memo(({
	teethData,
	patientId,
	isPlanWizardOpen,
	onClosePlanWizard,
	radialMenuData,
	onCloseRadialMenu,
	onRadialSelectState,
	onQuickStateChange,
	onRadialAddToInvoice,
	onRadialOpenTherapy,
	contextDrawerTooth,
	onCloseContextDrawer,
	onUpdateToothContext,
	onOpenFullRadiology,
	endoDrawerTooth,
	onCloseEndoDrawer,
	isOrthoCephOpen,
	onCloseOrthoCeph,
	isSmartOpgOpen,
	onCloseSmartOpg,
	onApplyOpgOdontogram,
	activeJawModalTarget,
	onCloseJawModal,
	orthoDrawerTooth,
	onCloseOrthoDrawer,
}) => {
	const radialLiveTooth = radialMenuData
		? teethData.find((t) => t.toothNumber === radialMenuData.toothNumber)
		: undefined;
	const radialLiveLayers = radialLiveTooth
		? extractConcurrentLayersFromTooth(radialLiveTooth)
		: radialMenuData?.concurrentLayers;

	const handleRemoveRadialLayer = (toothNumber: number, layerId: string) => {
		const target = teethData.find((t) => t.toothNumber === toothNumber);
		const currentLayers = target ? extractConcurrentLayersFromTooth(target) : (radialMenuData?.concurrentLayers ?? []);
		const nextLayers = removeConcurrentLayer(currentLayers, layerId);
		const summary = deriveToothStateFromConcurrentLayers(nextLayers);
		if (onQuickStateChange) {
			onQuickStateChange([toothNumber], summary.primaryState as ToothState, undefined, {
				layerMode: "stack",
				concurrentLayersOverride: nextLayers,
				keepMenuOpen: true,
			});
		} else {
			onRadialSelectState(summary.primaryState as ToothState, undefined, {
				layerMode: "stack",
				concurrentLayersOverride: nextLayers,
				keepMenuOpen: true,
			});
		}
	};

	const handleAddSupernumerary = (anchorTooth: number, position: "mesial" | "distal" = "mesial") => {
		const supFdi = resolveNextIso3950ToothNumber(
			anchorTooth,
			teethData.map((t) => t.toothNumber),
		);
		onQuickStateChange?.([supFdi], "Retained", [], {
			supernumeraryAnchor: { adjacentToothFdi: anchorTooth, position },
			keepMenuOpen: true,
		});
		showToast(`Добавлен сверхкомплектный зуб ${supFdi} рядом с зубом ${anchorTooth}`, "success");
	};

	const handleToggleDualPair = (primaryFdi: number, permanentFdi: number) => {
		const permTooth = teethData.find((t) => t.toothNumber === permanentFdi);
		onQuickStateChange?.([permanentFdi], permTooth?.state ?? "Healthy", permTooth?.surfaces, {
			dualPairActive: true,
			keepMenuOpen: true,
		});
		showToast(`Показана пара сменного прикуса ${primaryFdi} + ${permanentFdi}`, "info");
	};

	return (
		<>
			{/* Radial Context Menu Modal */}
			{radialMenuData && (
				<ToothRadialMenu
					toothNumber={radialMenuData.toothNumber}
					anchorRect={
						radialMenuData.anchorRect ??
						radialMenuData.rect ?? { x: 0, y: 0, width: 48, height: 90 }
					}
					currentState={radialLiveTooth?.state ?? radialMenuData.currentState}
					concurrentLayers={radialLiveLayers}
					surfaces={radialLiveTooth?.surfaces ?? radialMenuData.surfaces}
					onSelectState={onRadialSelectState}
					onRemoveLayer={handleRemoveRadialLayer}
					onAddSupernumerary={onQuickStateChange ? handleAddSupernumerary : undefined}
					onToggleDualPair={onQuickStateChange ? handleToggleDualPair : undefined}
					onAddToInvoice={onRadialAddToInvoice}
					onOpenTherapy={() => onRadialOpenTherapy(radialMenuData.toothNumber)}
					onClose={onCloseRadialMenu}
				/>
			)}

			{/* 1-Click Treatment Plan Wizard (Mandates 8e, 8n) */}
			{isPlanWizardOpen && (
				<React.Suspense fallback={null}>
					<TreatmentPlanStudioModal
						key={`plan-wizard-${patientId || "draft"}`}
						isOpen={isPlanWizardOpen}
						onClose={onClosePlanWizard}
						teeth={teethData}
						patientId={patientId}
						patientName={patientId ? `Пациент #${patientId}` : undefined}
						onApprovePlan={(selectedTier) => {
							showToast(
								`План лечения «${selectedTier.title}» утвержден (${selectedTier.totalRub} ₽)`,
								"success",
							);
						}}
					/>
				</React.Suspense>
			)}

			{/* Tier 2 Context Drawer for Selected Tooth */}
			{contextDrawerTooth !== null && (
				<React.Suspense fallback={null}>
					<ToothContextDrawer
						isOpen={contextDrawerTooth !== null}
						onClose={onCloseContextDrawer}
						toothNumber={contextDrawerTooth}
						toothData={teethData?.find((t) => t.toothNumber === contextDrawerTooth)}
						onUpdateTooth={(num, updates) => {
							if (updates.state) {
								onUpdateToothContext?.(num, updates.state, updates.surfaces);
								showToast(
									`Зуб ${num}: состояние «${updates.state}» сохранено`,
									"success",
								);
							}
						}}
						onOpenFullRadiology={(num) => {
							if (onOpenFullRadiology) {
								onOpenFullRadiology(num);
							} else {
								emitClinicEvent("clinical:open-radiology", { toothNumber: num, patientId });
							}
							onCloseContextDrawer();
						}}
					/>
				</React.Suspense>
			)}

			{/* Tier 3 Endodontic Studio Modal */}
			{endoDrawerTooth !== null && (
				<EndodonticStudioModal
					key={`${patientId || "local"}-${endoDrawerTooth}`}
					isOpen={endoDrawerTooth !== null}
					onClose={onCloseEndoDrawer}
					toothNumber={endoDrawerTooth}
					toothState={
						teethData?.find((t) => t.toothNumber === endoDrawerTooth)?.state
					}
					patientId={patientId}
				/>
			)}

			{/* Tier 3 Orthodontic Cephalometry TRG Tracker Modal */}
			{isOrthoCephOpen && (
				<React.Suspense fallback={null}>
					<CephalometricAnalysisModal
						isOpen={isOrthoCephOpen}
						onClose={onCloseOrthoCeph}
						patientId={patientId}
						patientName={patientId ? `Пациент #${patientId}` : undefined}
					/>
				</React.Suspense>
			)}

			{/* Tier 2 Jaw & Centric Occlusion Clinical Modal (JU, JL, C) */}
			{activeJawModalTarget !== null && (
				<React.Suspense fallback={null}>
					<JawOcclusionModal
						isOpen={activeJawModalTarget !== null}
						patientId={patientId}
						initialTarget={activeJawModalTarget}
						onClose={onCloseJawModal}
					/>
				</React.Suspense>
			)}

			{/* Tier 2 Orthopedics Chairside Panel (VITA shades, preparation margins, ZTL orders) */}
			{orthoDrawerTooth !== null && orthoDrawerTooth !== undefined && (
				<div
					className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs"
					role="dialog"
					aria-modal="true"
					aria-labelledby="ortho-chairside-title"
				>
					<div className="bg-[var(--paper-strong)] border border-[var(--glass-border)] text-[var(--ink)] w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-2xl p-4 sm:p-6 shadow-2xl space-y-4">
						<div className="flex items-center justify-between border-b border-[var(--glass-border)] pb-3">
							<h3 id="ortho-chairside-title" className="text-base font-bold text-[var(--ink)] m-0">
								Ортопедический протокол и наряд в ЗТЛ (Зуб {orthoDrawerTooth})
							</h3>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={onCloseOrthoDrawer}
								className="!px-2 shrink-0"
								aria-label="Закрыть панель ортопедии"
							>
								<X className="w-4 h-4 shrink-0" />
							</DenteButton>
						</div>
						<React.Suspense fallback={<div className="p-8 text-center text-xs text-[var(--ink-muted)]">Загрузка ортопедической панели...</div>}>
							<OrthopedicsChairsidePanel
								key={`ortho-${patientId ?? "anon"}-${orthoDrawerTooth}`}
								patientId={patientId}
								activeToothFdi={orthoDrawerTooth}
								onToothSelect={(tooth) => {
									showToast(`Выбран зуб ${tooth} для ортопедии`, "info");
								}}
							/>
						</React.Suspense>
					</div>
				</div>
			)}
			{/* Tier 2 Smart OPG Panoramic Draft Modal */}
			{isSmartOpgOpen && (
				<SmartOpgDraftModal
					key={`smart-opg-${patientId ?? "draft"}`}
					isOpen={Boolean(isSmartOpgOpen)}
					onClose={onCloseSmartOpg ?? (() => {})}
					patientId={patientId}
					teethData={teethData}
					onApplyOpgOdontogram={onApplyOpgOdontogram}
				/>
			)}
		</>
	);
});
OdontogramViewModals.displayName = "OdontogramViewModals";
