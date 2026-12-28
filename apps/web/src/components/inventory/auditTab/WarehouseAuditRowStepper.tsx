import { Minus, Plus, Check } from "lucide-react";
import React, { useState } from "react";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing.js";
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
	const [rawDraft, setRawDraft] = useState<string | null>(null);
	const [inputError, setInputError] = useState<string | null>(null);

	const applyPresetQty = (nextQty: number) => {
		setRawDraft(null);
		setInputError(null);
		onQuantityChange(it.itemId, nextQty);
	};

	const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const rawValue = e.target.value;
		setRawDraft(rawValue);
		if (rawValue.trim() === "") {
			setInputError(null);
			onQuantityChange(it.itemId, 0);
			return;
		}
		const parsed = parseStrictFiniteNumber(rawValue);
		if (parsed === null || parsed < 0 || !Number.isInteger(parsed)) {
			setInputError("Целое от 0");
			return;
		}
		setInputError(null);
		onQuantityChange(it.itemId, parsed);
	};

	return (
		<div className="flex items-center justify-center gap-1 flex-nowrap">
			<div className="inline-flex items-center gap-1 shrink-0">
				<DenteButton
					variant="secondary"
					size="sm"
					className="w-7 min-w-[28px] px-0 max-md:min-w-[44px] max-md:min-h-[44px]"
					leftIcon={<Minus strokeWidth={1.75} className="w-3.5 h-3.5" />}
					onClick={() => applyPresetQty(Math.max(0, it.actualQuantity - 1))}
					aria-label="Уменьшить фактическое количество"
				/>
				<DenteInput
					type="text"
					inputMode="numeric"
					value={rawDraft ?? String(it.actualQuantity)}
					error={inputError ?? undefined}
					onChange={handleInputChange}
					containerClassName="!w-12 shrink-0"
					className="font-mono font-bold text-center h-8 min-h-[32px] max-md:min-h-[44px] px-1"
					data-testid={`input-audit-actual-${it.itemId}`}
				/>
				<DenteButton
					variant="secondary"
					size="sm"
					className="w-7 min-w-[28px] px-0 max-md:min-w-[44px] max-md:min-h-[44px]"
					leftIcon={<Plus strokeWidth={1.75} className="w-3.5 h-3.5" />}
					onClick={() => applyPresetQty(it.actualQuantity + 1)}
					aria-label="Увеличить фактическое количество"
				/>
			</div>
			<DenteButton
				variant={it.actualQuantity === it.bookQuantity ? "secondary" : "ghost"}
				size="sm"
				className="w-7 min-w-[28px] px-0 max-md:min-w-[44px] max-md:min-h-[44px]"
				leftIcon={<Check strokeWidth={1.75} className="w-3.5 h-3.5" />}
				onClick={() => applyPresetQty(it.bookQuantity)}
				title="Приравнять факт к учёту"
				aria-label="Совпадает с учётом"
				data-testid={`btn-audit-match-${it.itemId}`}
			/>
		</div>
	);
};
