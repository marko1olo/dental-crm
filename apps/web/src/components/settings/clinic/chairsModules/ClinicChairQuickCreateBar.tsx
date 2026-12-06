import React from "react";
import { Plus } from "lucide-react";
import { DenteButton } from "../../../ui";
import type { TextInputChangeEvent } from "./clinicChairsTypes";

interface ClinicChairQuickCreateBarProps {
	newChairName: string;
	setNewChairName?: ((val: string) => void) | undefined;
	handleAddChair: (name?: string) => void;
	typedChairsCount: number;
	newChairHasXraySensor: boolean;
	setNewChairHasXraySensor: ((val: boolean | ((prev: boolean) => boolean)) => void) | React.Dispatch<React.SetStateAction<boolean>>;
	newChairHasMicroscope: boolean;
	setNewChairHasMicroscope: ((val: boolean | ((prev: boolean) => boolean)) => void) | React.Dispatch<React.SetStateAction<boolean>>;
	newChairHasSurgeryKit: boolean;
	setNewChairHasSurgeryKit: ((val: boolean | ((prev: boolean) => boolean)) => void) | React.Dispatch<React.SetStateAction<boolean>>;
}

export const ClinicChairQuickCreateBar: React.FC<ClinicChairQuickCreateBarProps> = ({
	newChairName,
	setNewChairName,
	handleAddChair,
	typedChairsCount,
	newChairHasXraySensor,
	setNewChairHasXraySensor,
	newChairHasMicroscope,
	setNewChairHasMicroscope,
	newChairHasSurgeryKit,
	setNewChairHasSurgeryKit,
}) => {
	const setPreset = (name: string, xray: boolean, micro: boolean, surg: boolean) => {
		setNewChairName?.(name);
		setNewChairHasXraySensor(xray);
		setNewChairHasMicroscope(micro);
		setNewChairHasSurgeryKit(surg);
	};

	return (
		<div className="space-y-3">
			<div className="quick-create flex items-center gap-2">
				<input
					aria-label="Новое кресло"
					placeholder="Название кресла или кабинета"
					value={newChairName}
					onChange={(e: TextInputChangeEvent) => setNewChairName?.(e.target.value)}
					className="flex-1 h-9 min-h-[36px] max-md:h-11 max-md:min-h-[44px] px-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-sm text-[var(--ink)] focus:outline-none focus:border-[var(--primary)]"
				/>
				<DenteButton
					aria-label="Добавить кресло или кабинет"
					variant="primary"
					className="icon-button w-9 min-w-[36px] max-md:w-11 max-md:min-w-[44px] px-0 shrink-0"
					type="button"
					onClick={() => handleAddChair()}
				>
					<Plus aria-hidden="true" size={18} />
				</DenteButton>
			</div>

			<div className="flex items-center gap-1.5 flex-wrap">
				<span className="text-[11px] text-[var(--ink-muted)] font-semibold">Быстрое добавление:</span>
				<DenteButton
					type="button"
					variant="secondary"
					className="compact-button secondary-button border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--primary)] hover:bg-[var(--primary)] hover:text-white"
					onClick={() => handleAddChair(`Кресло / Кабинет ${typedChairsCount + 1}`)}
					leftIcon={<Plus size={14} />}
				>
					<span>Кресло / Кабинет {typedChairsCount + 1}</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					className="compact-button secondary-button"
					onClick={() => setPreset(`Кабинет №${typedChairsCount + 1} (Хирургия)`, true, true, true)}
				>
					+ Хирургия (RVG и Микроскоп)
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					className="compact-button secondary-button"
					onClick={() => setPreset("Кабинет гигиены и профосмотра", false, false, false)}
				>
					+ Гигиена
				</DenteButton>
			</div>

			<div role="toolbar" className="role-picker equipment-picker flex items-center gap-1.5" aria-label="Оборудование кресла">
				<span className="text-[11px] text-[var(--ink-muted)] font-semibold mr-1">Оснащение:</span>
				<DenteButton
					variant={newChairHasXraySensor ? "primary" : "secondary"}
					className="px-3 text-xs font-semibold"
					type="button"
					aria-pressed={newChairHasXraySensor}
					onClick={() => setNewChairHasXraySensor((v: boolean) => !v)}
				>
					RVG визиограф
				</DenteButton>
				<DenteButton
					variant={newChairHasMicroscope ? "primary" : "secondary"}
					className="px-3 text-xs font-semibold"
					type="button"
					aria-pressed={newChairHasMicroscope}
					onClick={() => setNewChairHasMicroscope((v: boolean) => !v)}
				>
					Микроскоп
				</DenteButton>
				<DenteButton
					variant={newChairHasSurgeryKit ? "primary" : "secondary"}
					className="px-3 text-xs font-semibold"
					type="button"
					aria-pressed={newChairHasSurgeryKit}
					onClick={() => setNewChairHasSurgeryKit((v: boolean) => !v)}
				>
					Хирургия
				</DenteButton>
			</div>
		</div>
	);
};
