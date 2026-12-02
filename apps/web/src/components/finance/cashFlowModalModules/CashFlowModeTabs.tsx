import { ArrowLeftRight, MinusCircle, PlusCircle } from "lucide-react";
import React from "react";
import { DenteSegmented } from "../../ui";
import type { CashFlowMode } from "./types";

interface CashFlowModeTabsProps {
	readonly cashFlowMode: CashFlowMode;
	readonly onSelectMode: (mode: CashFlowMode) => void;
}

export const CashFlowModeTabs: React.FC<CashFlowModeTabsProps> = ({
	cashFlowMode,
	onSelectMode,
}) => {
	return (
		<DenteSegmented
			fullWidth
			value={cashFlowMode}
			onChange={onSelectMode}
			ariaLabel="Режим кассовой операции"
			options={[
				{
					value: "cash_in",
					label: "Внесение в кассу",
					icon: <PlusCircle className="w-4 h-4 shrink-0" aria-hidden="true" />,
					testId: "tab-cash-in-mode",
				},
				{
					value: "cash_out",
					label: "Инкассация и выемка",
					icon: <MinusCircle className="w-4 h-4 shrink-0" aria-hidden="true" />,
					testId: "tab-cash-out-mode",
				},
				{
					value: "transfer",
					label: "Межкассовый перевод",
					icon: <ArrowLeftRight className="w-4 h-4 shrink-0" aria-hidden="true" />,
					testId: "tab-cash-transfer-mode",
				},
			]}
		/>
	);
};
