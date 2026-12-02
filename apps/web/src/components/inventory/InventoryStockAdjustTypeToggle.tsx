import { ArrowDownToLine, ArrowUpFromLine } from "lucide-react";
import React from "react";
import { DenteSegmented } from "../ui/index.js";

export interface InventoryStockAdjustTypeToggleProps {
	readonly adjustType: "in" | "out";
	readonly setAdjustType: (type: "in" | "out") => void;
}

const ADJUST_TYPE_OPTIONS: readonly {
	value: "in" | "out";
	label: string;
	icon: React.ReactNode;
}[] = [
	{
		value: "in",
		label: "Приход",
		icon: <ArrowDownToLine className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
	},
	{
		value: "out",
		label: "Списание",
		icon: <ArrowUpFromLine className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
	},
];

export const InventoryStockAdjustTypeToggle: React.FC<InventoryStockAdjustTypeToggleProps> = ({
	adjustType,
	setAdjustType,
}) => {
	return (
		<DenteSegmented<"in" | "out">
			value={adjustType}
			onChange={setAdjustType}
			options={ADJUST_TYPE_OPTIONS}
			fullWidth
			ariaLabel="Тип корректировки остатков"
		/>
	);
};

export default InventoryStockAdjustTypeToggle;
