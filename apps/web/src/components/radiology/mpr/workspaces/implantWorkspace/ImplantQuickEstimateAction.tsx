/**
 * ImplantQuickEstimateAction.tsx — Кнопка 1-клик добавления имплантата в смету (Мандаты 8e, 8b).
 */

import React from "react";
import { Receipt, Sparkles } from "lucide-react";
import { DenteButton } from "../../../../ui";

export interface ImplantQuickEstimateActionProps {
	readonly handleExportToEmr: () => void;
	readonly handleExportToPlan?: (() => void) | undefined;
}

export const ImplantQuickEstimateAction: React.FC<ImplantQuickEstimateActionProps> = ({
	handleExportToEmr,
	handleExportToPlan,
}) => {
	return (
		<div className="flex items-center gap-2">
			{handleExportToPlan && (
				<DenteButton
					variant="primary"
					size="sm"
					onClick={handleExportToPlan}
					className="gap-1.5 shadow-sm"
					title="Добавить выбранный имплантат в смету приёма"
					leftIcon={<Receipt className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Добавить в смету</span>
				</DenteButton>
			)}

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={handleExportToEmr}
				className="gap-1.5"
				title="Внести протокол примерки в медицинскую карту"
				leftIcon={<Sparkles className="w-3.5 h-3.5 shrink-0 text-[var(--warning,orange)]" />}
			>
				<span className="hidden sm:inline">В карту</span>
			</DenteButton>
		</div>
	);
};
