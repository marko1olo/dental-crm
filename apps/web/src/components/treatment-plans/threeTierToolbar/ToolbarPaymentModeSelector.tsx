import React from "react";
import { DenteSegmented } from "../../ui/DenteSegmented";

export interface ToolbarPaymentModeSelectorProps {
	readonly activePaymentMode: "installment" | "staged" | "discount";
	readonly onPaymentModeChange: (mode: "installment" | "staged" | "discount") => void;
}

export const ToolbarPaymentModeSelector: React.FC<ToolbarPaymentModeSelectorProps> = ({
	activePaymentMode,
	onPaymentModeChange,
}) => {
	return (
		<DenteSegmented<"installment" | "staged" | "discount">
			size="sm"
			value={activePaymentMode}
			onChange={onPaymentModeChange}
			ariaLabel="Режим расчета оплаты"
			className="shrink-0"
			options={[
				{ value: "installment", label: "Рассрочка 0%" },
				{ value: "staged", label: "Этапы (30/40/30)" },
				{ value: "discount", label: "Скидка 5% (100%)" },
			]}
		/>
	);
};
