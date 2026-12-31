/**
 * ChairsidePriceEditor.tsx
 * Quantity stepper and inline price adjustment (+500 ₽ / -500 ₽).
 */

import React, { useId, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { parseNonNegativeRublesDraft } from "../../utils/strictNumberParsing";
import type { VisitBillingServiceItem } from "./visitBillingTypes.js";
import { DenteButton, DenteInput } from "../ui";

const PRICE_ERROR_TEXT = "Введите цену цифрами, например 3 500 или 1 250,50.";

interface ChairsidePriceEditorProps {
	item: VisitBillingServiceItem;
	initialRawPrice?: string | undefined;
	onQuantityChange: (id: string, delta: number) => void;
	onStepPrice: (id: string, delta: number) => void;
	onPriceChange: (id: string, newPrice: number) => void;
}

export const ChairsidePriceEditor: React.FC<ChairsidePriceEditorProps> = ({
	item,
	initialRawPrice,
	onQuantityChange,
	onStepPrice,
	onPriceChange,
}) => {
	const [rawPrice, setRawPrice] = useState<string>(() => {
		if (initialRawPrice !== undefined) return initialRawPrice;
		return Number.isFinite(item.unitPriceRub) ? String(item.unitPriceRub) : "";
	});
	const [lastSyncedPrice, setLastSyncedPrice] = useState<number>(item.unitPriceRub);
	const [priceError, setPriceError] = useState<string | null>(() => {
		if (initialRawPrice === undefined) return null;
		const parsed = parseNonNegativeRublesDraft(initialRawPrice);
		return parsed.kind === "invalid" ? PRICE_ERROR_TEXT : null;
	});
	const lastCommittedRef = useRef<number>(item.unitPriceRub);
	const errorId = useId();

	if (item.unitPriceRub !== lastSyncedPrice) {
		setLastSyncedPrice(item.unitPriceRub);
		if (item.unitPriceRub !== lastCommittedRef.current) {
			lastCommittedRef.current = item.unitPriceRub;
			setRawPrice(Number.isFinite(item.unitPriceRub) ? String(item.unitPriceRub) : "");
			setPriceError(null);
		}
	}

	const handlePriceInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const nextRaw = e.target.value;
		setRawPrice(nextRaw);
		const parsed = parseNonNegativeRublesDraft(nextRaw);
		if (parsed.kind === "empty") {
			setPriceError(null);
			lastCommittedRef.current = 0;
			onPriceChange(item.id, 0);
			return;
		}
		if (parsed.kind === "valid") {
			setPriceError(null);
			lastCommittedRef.current = parsed.rubles;
			onPriceChange(item.id, parsed.rubles);
			return;
		}
		setPriceError(PRICE_ERROR_TEXT);
	};

	return (
		<div className="flex flex-col items-end gap-1 shrink-0">
			<div className="flex items-center gap-2 sm:gap-3 flex-wrap sm:flex-nowrap shrink-0">
				{/* Quantity Stepper */}
				<div className="flex items-center border border-[var(--line)] rounded-lg bg-[var(--paper)] overflow-hidden">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onQuantityChange(item.id, -1)}
						title="Уменьшить количество"
						aria-label="Уменьшить количество"
						className="w-7 h-7 px-0 rounded-none max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px]"
						data-testid={`btn-qty-minus-${item.id}`}
						leftIcon={<Minus className="w-3.5 h-3.5 shrink-0 text-current" />}
					/>
					<span className="w-8 text-center text-xs font-bold font-mono">
						{item.quantity}
					</span>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onQuantityChange(item.id, 1)}
						title="Увеличить количество"
						aria-label="Увеличить количество"
						className="w-7 h-7 px-0 rounded-none max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px]"
						data-testid={`btn-qty-plus-${item.id}`}
						leftIcon={<Plus className="w-3.5 h-3.5 shrink-0 text-current" />}
					/>
				</div>

				{/* Inline Price Editing with Step Buttons */}
				<div
					className={`flex items-center gap-1 bg-[var(--paper)] p-1 rounded-xl border ${
						priceError ? "border-[var(--bad-fg)]" : "border-[var(--line)]"
					}`}
				>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onStepPrice(item.id, -500)}
						title={item.unitPriceRub <= 0 ? "Минимальная цена 0 ₽" : "Снизить цену на 500 ₽"}
						className="h-7 px-1.5 sm:px-2 max-md:h-11 max-md:min-h-[44px] bg-[var(--bad-bg)] hover:opacity-90 text-[var(--bad-fg)] border-[var(--bad-line)] font-bold font-sans tabular-nums shrink-0"
						data-testid={`btn-step-minus-500-${item.id}`}
					>
						-500 ₽
					</DenteButton>

					<div className="relative flex items-center">
						<DenteInput
							type="text"
							inputMode="decimal"
							value={rawPrice}
							onChange={handlePriceInputChange}
							aria-invalid={priceError ? "true" : undefined}
							aria-describedby={priceError ? errorId : undefined}
							containerClassName="!w-16 sm:!w-20"
							className="!h-7 max-md:!h-11 max-md:!min-h-[44px] !px-1 sm:!px-2 text-xs font-bold font-sans tabular-nums text-right bg-transparent border-0"
							data-testid={`input-unit-price-${item.id}`}
							title={priceError ?? "Прямое редактирование цены услуги"}
						/>
						<span className="text-xs font-sans font-bold text-[var(--ink-muted)] pl-1 pr-1">₽</span>
					</div>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onStepPrice(item.id, 500)}
						title="Увеличить цену на 500 ₽"
						className="h-7 px-1.5 sm:px-2 max-md:h-11 max-md:min-h-[44px] bg-[var(--ok-bg)] hover:opacity-90 text-[var(--ok-fg)] border-[var(--ok-border)] font-bold font-sans tabular-nums shrink-0"
						data-testid={`btn-step-plus-500-${item.id}`}
					>
						+500 ₽
					</DenteButton>
				</div>
			</div>
			{priceError ? (
				<p
					id={errorId}
					role="alert"
					data-testid={`price-error-${item.id}`}
					className="m-0 w-full max-w-[300px] text-right text-xs leading-4 text-[var(--bad-fg)]"
				>
					{priceError}
				</p>
			) : null}
		</div>
	);
};
