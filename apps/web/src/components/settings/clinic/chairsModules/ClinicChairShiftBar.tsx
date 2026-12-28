import React from "react";
import { DenteButton, DenteSelect } from "../../../ui";
import { buildChairTimeOptions } from "./chairTimeOptions";

interface ClinicChairShiftBarProps {
	chairId: string;
	start: string;
	end: string;
	updateChairScheduleDraft: (chairId: string, patch: { start?: string; end?: string }) => void;
	showToast: (message: string, variant?: "info" | "success" | "error" | "warning") => void;
}

export const ClinicChairShiftBar: React.FC<ClinicChairShiftBarProps> = ({
	chairId,
	start,
	end,
	updateChairScheduleDraft,
	showToast,
}) => {
	const applyChairShift = (newStart: string, newEnd: string, shiftName: string) => {
		updateChairScheduleDraft(chairId, { start: newStart, end: newEnd });
		showToast(`Установлена смена кресла: ${shiftName} (${newStart}–${newEnd})`, "info");
	};

	return (
		<div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 min-w-0">
			<div className="flex items-center gap-1.5 flex-wrap min-w-0">
				<span className="text-[11px] text-[var(--muted)] font-semibold">Смена:</span>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => applyChairShift("08:00", "14:00", "1-я смена")}
				>
					08:00–14:00 (1-я)
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => applyChairShift("14:00", "20:00", "2-я смена")}
				>
					14:00–20:00 (2-я)
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => applyChairShift("08:00", "21:00", "Весь день")}
				>
					08:00–21:00 (День)
				</DenteButton>
			</div>

			<div className="flex flex-wrap items-center gap-2 text-xs shrink-0 max-w-full">
				<div className="flex items-center gap-1 text-[var(--ink)] font-medium">
					<span>С:</span>
					<div className="w-[96px] shrink-0">
						<DenteSelect
							ariaLabel="Начало смены"
							testId={`chair-shift-start-${chairId}`}
							options={buildChairTimeOptions(start)}
							value={start}
							onChange={(nextStart) =>
								updateChairScheduleDraft(chairId, {
									start: nextStart,
								})
							}
						/>
					</div>
				</div>
				<div className="flex items-center gap-1 text-[var(--ink)] font-medium">
					<span>До:</span>
					<div className="w-[96px] shrink-0">
						<DenteSelect
							ariaLabel="Окончание смены"
							testId={`chair-shift-end-${chairId}`}
							options={buildChairTimeOptions(end)}
							value={end}
							onChange={(nextEnd) =>
								updateChairScheduleDraft(chairId, {
									end: nextEnd,
								})
							}
						/>
					</div>
				</div>
			</div>
		</div>
	);
};
