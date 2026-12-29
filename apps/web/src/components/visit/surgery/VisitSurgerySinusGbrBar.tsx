import React from "react";
import { Zap, Layers, SlidersHorizontal } from "lucide-react";
import type { EffectiveClinicMaterialStack } from "@dental/shared/settings";
import type { SurgicalServiceItem } from "../../surgery/surgeryCatalogData";
import { MobileBottomSheet } from "../../mobile/MobileBottomSheet";
import { triggerHaptic } from "../../../native/mobileBridge";
import { useSinusGbrBarState } from "./barModules/useSinusGbrBarState";
import { SinusGraftSelector } from "./barModules/SinusGraftSelector";
import { SinusMembraneSelector } from "./barModules/SinusMembraneSelector";
import { DenteButton } from "../../ui";

export interface VisitSurgerySinusGbrBarProps {
	readonly effectiveTooth: number | null;
	readonly isClosedSinus?: boolean | undefined;
	readonly onApplyProtocolText: (text: string) => void;
	readonly onAddToInvoice?: ((services: readonly SurgicalServiceItem[]) => void) | undefined;
	readonly materialStack?: EffectiveClinicMaterialStack | undefined;
}

export const VisitSurgerySinusGbrBar: React.FC<VisitSurgerySinusGbrBarProps> = ({
	effectiveTooth,
	isClosedSinus = false,
	onApplyProtocolText,
	onAddToInvoice,
	materialStack,
}) => {
	const state = useSinusGbrBarState({
		effectiveTooth,
		isClosedSinus,
		onApplyProtocolText,
		onAddToInvoice,
		materialStack,
	});

	const renderControls = () => (
		<div className="space-y-3">
			<SinusGraftSelector
				selectedGraft={state.selectedGraft}
				clinicDefaultGraft={state.clinicGraft || undefined}
				onGraftSelect={state.handleGraftSelect}
				onAddServicesToInvoice={state.handleAddServicesToInvoice}
			/>
			<SinusMembraneSelector
				selectedMembrane={state.selectedMembrane}
				clinicDefaultMembrane={isClosedSinus ? undefined : (state.clinicMembrane || undefined)}
				hasPins={state.hasPins}
				onMembraneSelect={state.handleMembraneSelect}
				onTogglePins={state.togglePins}
			/>
		</div>
	);

	return (
		<div
			className="p-3.5 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-3 overflow-x-clip max-w-full"
			data-testid="visit-surgery-sinus-gbr-bar"
		>
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-1.5 text-xs font-bold text-[var(--primary-text)]">
					<Layers size={16} />
					<span>Костная пластика и синус-лифтинг:</span>
				</div>

				<div className="flex items-center gap-2 flex-wrap">
					{state.isMobile && (
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => {
								triggerHaptic("selection");
								state.setIsMobileSheetOpen(true);
							}}
							className="max-md:min-h-[44px] border-[var(--primary)] text-[var(--primary-text)]"
							data-testid="btn-open-sinus-mobile-sheet"
							title="Открыть параметры костной пластики в Bottom Sheet"
							leftIcon={<SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />}
						>
							<span>Шторка НКР</span>
						</DenteButton>
					)}

					<DenteButton
						type="button"
						variant="primary"
						onClick={state.handleApplyUncomplicatedGbrNorm}
						className="max-md:min-h-[44px]"
						data-testid="btn-uncomplicated-gbr-norm"
						title="Физиологическая норма: остеопластика, мембрана Шнайдера интактна, гемостаз полный"
						leftIcon={<Zap className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>Норма НКР: мембрана Шнайдера интактна, графт внесён, гемостаз устойчивый</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						onClick={state.handleAddServicesToInvoice}
						className="max-md:min-h-[44px]"
						data-testid="btn-sinus-bar-add-to-invoice"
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
				title={effectiveTooth !== null ? `Костная пластика #${effectiveTooth}` : "Костная пластика"}
				subtitle="Выбор графтов, мембран и пинов (Apple iOS HIG)"
				testId="sinus-gbr-bottom-sheet"
				footer={
					<div className="flex items-center gap-2 w-full">
						<DenteButton
							type="button"
							variant="primary"
							size="lg"
							onClick={() => {
								state.handleAddServicesToInvoice();
								state.setIsMobileSheetOpen(false);
							}}
							className="flex-1 min-h-[48px]"
							data-testid="btn-mobile-apply-sinus-sheet"
						>
							Применить в протокол и смету
						</DenteButton>
					</div>
				}
			>
				<div className="p-1 space-y-4">
					{renderControls()}
				</div>
			</MobileBottomSheet>
		</div>
	);
};

export default VisitSurgerySinusGbrBar;
