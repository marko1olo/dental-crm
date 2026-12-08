import React from "react";
import { Camera, Receipt } from "lucide-react";
import { DenteButton } from "../../../../../ui";

export interface ImplantActionButtonsProps {
	readonly handleExportToPlan?: (() => void) | undefined;
	readonly handleExportToEmr?: (() => void) | undefined;
}

export const ImplantActionButtons: React.FC<ImplantActionButtonsProps> = ({
	handleExportToPlan, handleExportToEmr,
}) => {
	return (
		<div className="grid grid-cols-2 gap-2 pt-1 border-t border-[var(--line)]">
			{handleExportToPlan && (
				<DenteButton
					variant="primary"
					onClick={handleExportToPlan}
					className="min-h-[44px] sm:min-h-0 px-2.5 sm:px-3 text-xs font-semibold gap-1.5 shadow-xs"
					data-testid="cbct-implant-add-to-plan-btn"
					title="Добавить имплантат и операцию остеотомии в план лечения"
					leftIcon={<Receipt className="w-4 h-4 shrink-0" />}
				>
					<span>+ В план<span className="hidden sm:inline"> и смету</span></span>
				</DenteButton>
			)}

			{handleExportToEmr && (
				<DenteButton
					variant="secondary"
					onClick={handleExportToEmr}
					className="min-h-[44px] sm:min-h-0 px-3 text-xs font-medium gap-1.5 shadow-xs"
					data-testid="cbct-implant-add-to-emr-btn"
					title="Зафиксировать позицию и протокол в медицинскую карту"
					leftIcon={<Camera className="w-4 h-4 shrink-0 text-[var(--ink-muted)]" />}
				>
					<span>В медкарту</span>
				</DenteButton>
			)}
		</div>
	);
};
