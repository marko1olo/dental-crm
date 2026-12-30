import React from "react";
import { FileCheck } from "lucide-react";
import { DenteButton, DenteCard } from "../ui/index.js";
import { RetroactiveHeroHeader } from "./retroactive/RetroactiveHeroHeader";
import { RetroactivePeriodButtons } from "./retroactive/RetroactivePeriodButtons";
import { RetroactiveCabinetsSelector } from "./retroactive/RetroactiveCabinetsSelector";
import { RetroactiveParametersSelectors } from "./retroactive/RetroactiveParametersSelectors";
import type { RetroactiveBatchHeroBannerProps } from "./retroactive/retroactiveBannerTypes";

export type { RetroactiveBatchHeroBannerProps } from "./retroactive/retroactiveBannerTypes";

export function RetroactiveBatchHeroBanner({
	periodPreset, setPeriodPreset, customStartDate, setCustomStartDate,
	customEndDate, setCustomEndDate, selectedCabinetIds, toggleCabinet,
	selectAllCabinets, nurseFullName, setNurseFullName, sterilizerModel,
	setSterilizerModel, availableSterilizers, onOpenEquipmentModal,
	autoclaveRegimeId, setAutoclaveRegimeId, onGenerateBatch,
	onRecordDayCycle, isLoggingDayCycle = false,
}: RetroactiveBatchHeroBannerProps) {
	return (
		<DenteCard padding="md" className="bg-[var(--teal-surface)] border-[var(--primary)]/20 flex flex-col gap-4">
			<RetroactiveHeroHeader onRecordDayCycle={onRecordDayCycle} isLoggingDayCycle={isLoggingDayCycle} />

			<RetroactivePeriodButtons
				periodPreset={periodPreset}
				setPeriodPreset={setPeriodPreset}
				customStartDate={customStartDate}
				setCustomStartDate={setCustomStartDate}
				customEndDate={customEndDate}
				setCustomEndDate={setCustomEndDate}
			/>

			<div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-[var(--line)]">
				<RetroactiveCabinetsSelector
					selectedCabinetIds={selectedCabinetIds}
					toggleCabinet={toggleCabinet}
					selectAllCabinets={selectAllCabinets}
				/>
				<RetroactiveParametersSelectors
					nurseFullName={nurseFullName}
					setNurseFullName={setNurseFullName}
					sterilizerModel={sterilizerModel}
					setSterilizerModel={setSterilizerModel}
					availableSterilizers={availableSterilizers}
					onOpenEquipmentModal={onOpenEquipmentModal}
					autoclaveRegimeId={autoclaveRegimeId}
					setAutoclaveRegimeId={setAutoclaveRegimeId}
				/>
			</div>

			<div className="flex justify-stretch mt-1">
				<DenteButton
					type="button"
					variant="primary"
					size="lg"
					fullWidth
					onClick={onGenerateBatch}
					leftIcon={<FileCheck className="w-5 h-5" />}
					data-testid="execute-sanpin-batch-1click-btn"
				>
					Заполнить журналы стерилизации за период
				</DenteButton>
			</div>
		</DenteCard>
	);
}

export { RetroactiveCabinetsSelector } from "./retroactive/RetroactiveCabinetsSelector";
export { RetroactiveHeroHeader } from "./retroactive/RetroactiveHeroHeader";
export { RetroactiveParametersSelectors } from "./retroactive/RetroactiveParametersSelectors";
export { RetroactivePeriodButtons } from "./retroactive/RetroactivePeriodButtons";
