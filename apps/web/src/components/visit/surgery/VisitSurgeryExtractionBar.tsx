import React from "react";
import { Zap, MessageSquare, ShieldCheck, SlidersHorizontal } from "lucide-react";
import type { EffectiveClinicMaterialStack } from "@dental/shared/settings";
import type { SurgicalServiceItem } from "../../surgery/surgeryCatalogData";
import { MobileBottomSheet } from "../../mobile/MobileBottomSheet";
import { triggerHaptic } from "../../../native/mobileBridge";
import { useExtractionBarState } from "./barModules/useExtractionBarState";
import { ExtractionComplexitySelector } from "./barModules/ExtractionComplexitySelector";
import { ExtractionHemostasisSelector } from "./barModules/ExtractionHemostasisSelector";
import { DenteButton } from "../../ui";

export interface VisitSurgeryExtractionBarProps {
	readonly effectiveTooth: number | null;
	readonly patientName?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly onApplyProtocolText: (text: string) => void;
	readonly onAddToInvoice?: ((services: readonly SurgicalServiceItem[]) => void) | undefined;
	readonly materialStack?: EffectiveClinicMaterialStack | undefined;
}

export const VisitSurgeryExtractionBar: React.FC<VisitSurgeryExtractionBarProps> = ({
	effectiveTooth,
	patientName = "",
	doctorName = "",
	onApplyProtocolText,
	onAddToInvoice,
	materialStack,
}) => {
	const state = useExtractionBarState({
		effectiveTooth, patientName, doctorName, onApplyProtocolText, onAddToInvoice, materialStack,
	});

	const renderControls = () => (
		<div className="space-y-3">
			<ExtractionComplexitySelector
				complexity={state.complexity}
				onComplexityChange={state.handleComplexityChange}
				onAddServicesToInvoice={state.handleAddServicesToInvoice}
			/>
			<ExtractionHemostasisSelector
				selectedHemostasis={state.selectedHemostasis}
				sutureMaterial={state.sutureMaterial}
				clinicDefaultSuture={state.clinicSuture || undefined}
				onToggleHemostasis={state.toggleHemostasis}
				onSelectSutureMaterial={state.handleSelectSuture}
			/>
		</div>
	);

	return (
		<div className="p-3.5 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-3 overflow-x-clip max-w-full" data-testid="visit-surgery-extraction-bar">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-1.5 text-xs font-semibold tracking-tight text-[var(--primary-text)]">
					<ShieldCheck size={16} />
					<span>Протокол удаления зуба:</span>
				</div>
				<div className="flex items-center gap-2 flex-wrap">
					{state.isMobile && (
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => { triggerHaptic("selection"); state.setIsMobileSheetOpen(true); }}
							className="max-md:min-h-[44px]"
							data-testid="btn-open-extraction-mobile-sheet"
							title="Открыть параметры сложности и гемостаза в Bottom Sheet"
							leftIcon={<SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />}
						>
							<span>Шторка параметров</span>
						</DenteButton>
					)}
					<DenteButton
						type="button"
						variant="primary"
						onClick={state.handleApplyUncomplicatedNorm}
						className="max-md:min-h-[44px]"
						data-testid="btn-uncomplicated-extraction-norm"
						title="Физиологическая норма: лунка ушита, антисептическая альвеолярная повязка, гемостаз полный"
						leftIcon={<Zap className="w-3.5 h-3.5 text-amber-300 shrink-0" />}
					>
						<span>Протокол без осложнений: лунка ушита, гемостаз полный</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						onClick={state.handleCopyPatientMemo}
						className="max-md:min-h-[44px] hover:border-[var(--primary)]"
						data-testid="btn-copy-post-op-memo"
						title="Скопировать памятку пациенту для мессенджера"
						leftIcon={<MessageSquare className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
					>
						<span>Памятка пациенту (WhatsApp)</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						onClick={state.handleAddServicesToInvoice}
						className="max-md:min-h-[44px]"
						data-testid="btn-extraction-bar-add-to-invoice"
						title="Добавить хирургические услуги в смету визита"
					>
						<span>В смету</span>
					</DenteButton>
				</div>
			</div>
			{renderControls()}
			<MobileBottomSheet
				isOpen={state.isMobileSheetOpen}
				onClose={() => state.setIsMobileSheetOpen(false)}
				title={effectiveTooth !== null ? `Удаление зуба #${effectiveTooth}` : "Удаление зуба"}
				subtitle="Параметры сложности, гемостаз и швы (Apple iOS HIG)"
				testId="extraction-bottom-sheet"
				footer={
					<div className="flex items-center gap-2 w-full">
						<DenteButton
							type="button"
							variant="primary"
							size="lg"
							onClick={() => { state.handleAddServicesToInvoice(); state.setIsMobileSheetOpen(false); }}
							className="flex-1 min-h-[48px]"
							data-testid="btn-mobile-apply-extraction-sheet"
						>
							Применить в протокол и смету
						</DenteButton>
					</div>
				}
			>
				<div className="p-1 space-y-4">{renderControls()}</div>
			</MobileBottomSheet>
		</div>
	);
};

export default VisitSurgeryExtractionBar;
