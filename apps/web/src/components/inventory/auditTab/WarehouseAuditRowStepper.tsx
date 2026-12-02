import { Minus, Plus, Check } from "lucide-react";
import type React from "react";
import { DenteButton, DenteInput } from "../../ui/index.js";
import type { WarehouseAuditItemLine } from "../warehouseInventoryEngine.js";

export interface WarehouseAuditRowStepperProps {
	readonly it: WarehouseAuditItemLine;
	readonly onQuantityChange: (itemId: string, newActual: number) => void;
}

export const WarehouseAuditRowStepper: React.FC<WarehouseAuditRowStepperProps> = ({
	it,
	onQuantityChange,
}) => {
	return (
		<div className="flex items-center justify-center gap-1.5 flex-nowrap">
			<div className="inline-flex items-center gap-1 shrink-0">
				<DenteButton
					variant="secondary"
					size="sm"
					leftIcon={<Minus strokeWidth={1.75} />}
					onClick={() => onQuantityChange(it.itemId, Math.max(0, it.actualQuantity - 1))}
					aria-label="Уменьшить фактическое количество"
				/>
				<DenteInput
					type="number"
					value={it.actualQuantity}
					min={0}
					onChange={(e) =>
						onQuantityChange(it.itemId, Number.parseInt(e.target.value, 10) || 0)
					}
					containerClassName="!w-16 shrink-0"
					className="font-mono font-bold text-center h-8 min-h-[32px] px-1"
					data-testid={`input-audit-actual-${it.itemId}`}
				/>
				<DenteButton
					variant="secondary"
					size="sm"
					leftIcon={<Plus strokeWidth={1.75} />}
					onClick={() => onQuantityChange(it.itemId, it.actualQuantity + 1)}
					aria-label="Увеличить фактическое количество"
				/>
			</div>
			<DenteButton
				variant={it.actualQuantity === it.bookQuantity ? "secondary" : "ghost"}
				size="sm"
				leftIcon={<Check strokeWidth={1.75} />}
				onClick={() => onQuantityChange(it.itemId, it.bookQuantity)}
				title="Приравнять факт к учету"
				data-testid={`btn-audit-match-${it.itemId}`}
			>
				Совпадает
			</DenteButton>
		</div>
	);
};
