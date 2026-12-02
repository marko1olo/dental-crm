import React from "react";
import { DenteSegmented } from "../../ui/DenteSegmented";

export interface ToolbarTermSelectorProps {
	readonly installmentMonths: 3 | 6 | 12 | 24;
	readonly onInstallmentMonthsChange: (months: 3 | 6 | 12 | 24) => void;
}

const MONTH_OPTIONS: readonly ("3" | "6" | "12" | "24")[] = ["3", "6", "12", "24"];

export const ToolbarTermSelector: React.FC<ToolbarTermSelectorProps> = ({
	installmentMonths,
	onInstallmentMonthsChange,
}) => {
	return (
		<DenteSegmented<"3" | "6" | "12" | "24">
			size="sm"
			value={String(installmentMonths) as "3" | "6" | "12" | "24"}
			onChange={(val) => onInstallmentMonthsChange(Number(val) as 3 | 6 | 12 | 24)}
			ariaLabel="Срок рассрочки"
			className="shrink-0"
			options={MONTH_OPTIONS.map((m) => ({ value: m, label: `${m}м` }))}
		/>
	);
};
