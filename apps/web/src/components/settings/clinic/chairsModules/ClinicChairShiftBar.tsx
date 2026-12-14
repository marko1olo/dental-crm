import React from "react";
import { DenteButton, DenteInput } from "../../../ui";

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
		<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
			<div className="flex items-center gap-1.5 flex-wrap">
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

			<div className="flex items-center gap-2 text-xs">
				<div className="flex items-center gap-1 text-[var(--ink)] font-medium">
					<span>С:</span>
					<DenteInput
						type="time"
						aria-label="Начало смены"
						value={start}
						onChange={(event) =>
							updateChairScheduleDraft(chairId, {
								start: event.target.value,
							})
						}
					/>
				</div>
				<div className="flex items-center gap-1 text-[var(--ink)] font-medium">
					<span>До:</span>
					<DenteInput
						type="time"
						aria-label="Окончание смены"
						value={end}
						onChange={(event) =>
							updateChairScheduleDraft(chairId, {
								end: event.target.value,
							})
						}
					/>
				</div>
			</div>
		</div>
	);
};
