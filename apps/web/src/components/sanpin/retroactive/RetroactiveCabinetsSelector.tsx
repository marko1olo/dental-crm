import React from "react";
import { Check } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import { STATUTORY_CLINIC_CABINETS } from "../retroactiveSanpinEngine";

export interface RetroactiveCabinetsSelectorProps {
	readonly selectedCabinetIds: string[];
	readonly toggleCabinet: (id: string) => void;
	readonly selectAllCabinets: () => void;
}

export function RetroactiveCabinetsSelector({
	selectedCabinetIds,
	toggleCabinet,
	selectAllCabinets,
}: RetroactiveCabinetsSelectorProps) {
	return (
		<div className="sanpin-form-group">
			<div className="flex justify-between items-center">
				<label className="sanpin-form-label font-semibold">
					Кабинеты клиники ({selectedCabinetIds.length}/{STATUTORY_CLINIC_CABINETS.length})
				</label>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={selectAllCabinets}
					className="text-[var(--primary-text)]"
				>
					Выбрать все
				</DenteButton>
			</div>
			<div className="flex flex-wrap gap-1.5">
				{STATUTORY_CLINIC_CABINETS.map((cab) => {
					const isSelected = selectedCabinetIds.includes(cab.id);
					return (
						<DenteButton
							key={cab.id}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => toggleCabinet(cab.id)}
							leftIcon={isSelected ? <Check className="w-3.5 h-3.5 text-[var(--primary-text)]" /> : undefined}
							className={
								isSelected
									? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--primary-text)] font-semibold"
									: ""
							}
						>
							{cab.shortName}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
}
