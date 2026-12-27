import React from "react";
import { Plus } from "lucide-react";
import { DenteButton, DenteInput } from "../../../ui";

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
			<div className="flex items-center gap-2">
				<div className="flex-1 min-w-0">
					<DenteInput
						aria-label="Новое кресло"
						placeholder="Например: Кабинет 1"
						value={newChairName}
						onChange={(e) => setNewChairName?.(e.target.value)}
					/>
				</div>
				<DenteButton
					aria-label="Добавить кресло или кабинет"
					variant="secondary"
					leftIcon={<Plus aria-hidden="true" size={18} />}
					className="shrink-0"
					type="button"
					onClick={() => handleAddChair()}
				/>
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

			<div role="toolbar" className="role-picker equipment-picker flex flex-wrap items-center gap-2" aria-label="Оборудование кресла">
				<span className="text-[11px] text-[var(--ink-muted)] font-semibold mr-1">Оснащение:</span>
				<DenteButton
					variant="secondary"
					className={`px-3 text-xs font-semibold ${newChairHasXraySensor ? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--primary)]" : ""}`.trim()}
					type="button"
					aria-pressed={newChairHasXraySensor}
					onClick={() => setNewChairHasXraySensor((v: boolean) => !v)}
				>
					RVG визиограф
				</DenteButton>
				<DenteButton
					variant="secondary"
					className={`px-3 text-xs font-semibold ${newChairHasMicroscope ? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--primary)]" : ""}`.trim()}
					type="button"
					aria-pressed={newChairHasMicroscope}
					onClick={() => setNewChairHasMicroscope((v: boolean) => !v)}
				>
					Микроскоп
				</DenteButton>
				<DenteButton
					variant="secondary"
					className={`px-3 text-xs font-semibold ${newChairHasSurgeryKit ? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--primary)]" : ""}`.trim()}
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
