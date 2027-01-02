/**
 * apps/web/src/components/inventory/InboundWaybillItemsTable.tsx
 *
 * Таблица строк приходной накладной с автоматическим расчетом сумм и детектом овердрафта.
 */

import React, { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { multiplyKopecksFractional, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext.js";
import {
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../i18n/formatDisplayMoney.js";
import { parseStrictFiniteNumber } from "../../utils/strictNumberParsing.js";
import { DenteButton, DenteDateInput, DenteInput, DenteMoney } from "../ui/index.js";
import type { InboundWaybillLineItem } from "./InboundWaybillModal.js";

export interface InboundWaybillItemsTableProps {
	readonly lines: InboundWaybillLineItem[];
	readonly inventoryItems: readonly {
		readonly id: string;
		readonly name: string;
		readonly stockQuantity?: number | string | null | undefined;
		readonly currentQty?: number | string | null | undefined;
		readonly unitCostRub?: string | number | null | undefined;
		readonly unit?: string | null | undefined;
	}[];
	readonly onAddLine: () => void;
	readonly onRemoveLine: (id: string) => void;
	readonly onUpdateLine: (id: string, field: "name" | "quantity" | "priceRub" | "unit" | "lotNumber" | "expirationDate", val: string | number) => void;
	readonly datalistId?: string;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
	readonly clinicTimezone?: string | undefined;
}

export const InboundWaybillItemsTable: React.FC<InboundWaybillItemsTableProps> = ({
	lines,
	inventoryItems,
	onAddLine,
	onRemoveLine,
	onUpdateLine,
	datalistId,
	currencyCode,
	locale,
	clinicTimezone,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const currencyMeta = getCurrencyInputMeta(effectiveCurrency);
	const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
	const [qtyErrors, setQtyErrors] = useState<Record<string, string>>({});
	const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
	const [priceErrors, setPriceErrors] = useState<Record<string, string>>({});

	const clearLineDrafts = (lineId: string) => {
		setQtyDrafts((prev) => {
			if (!(lineId in prev)) return prev;
			const next = { ...prev };
			delete next[lineId];
			return next;
		});
		setQtyErrors((prev) => {
			if (!(lineId in prev)) return prev;
			const next = { ...prev };
			delete next[lineId];
			return next;
		});
		setPriceDrafts((prev) => {
			if (!(lineId in prev)) return prev;
			const next = { ...prev };
			delete next[lineId];
			return next;
		});
		setPriceErrors((prev) => {
			if (!(lineId in prev)) return prev;
			const next = { ...prev };
			delete next[lineId];
			return next;
		});
	};

	return (
		<div className="border border-[var(--line)] rounded-xl overflow-hidden bg-[var(--paper)]">
			<div className="p-3 bg-[var(--paper-soft)] border-b border-[var(--line)] flex items-center justify-between text-xs font-semibold">
				<span className="text-[var(--ink)]">Товары из каталога склада ({lines.length}) · контроль сроков</span>
				<DenteButton
					variant="secondary"
					size="sm"
					leftIcon={<Plus strokeWidth={1.75} />}
					onClick={onAddLine}
					data-testid="btn-add-invoice-line"
				>
					Добавить строку
				</DenteButton>
			</div>

			<div className="divide-y divide-[var(--line)] max-h-[260px] overflow-y-auto">
				{lines.map((line, idx) => {
					const matched = inventoryItems.find((it) => it.name.toLowerCase() === line.name.toLowerCase());
					const currentStock = matched
						? parseStrictFiniteNumber(matched.stockQuantity ?? matched.currentQty)
						: null;
					const hasOverdraft = currentStock !== null && currentStock < 0;
					const rawPrice = line.priceRub ?? line.unitCostRub;
					const parsedPrice =
						rawPrice !== undefined && rawPrice !== null
							? parseNonNegativeMajorDraft(String(rawPrice), effectiveCurrency)
							: ({ kind: "empty" } as const);
					const unitPriceMinor = parsedPrice.kind === "valid" ? Number(parsedPrice.minorUnits) : null;
					const parsedQty = parseStrictFiniteNumber(line.quantity);
					const lineKopecks =
						parsedQty !== null && parsedQty >= 0 && unitPriceMinor !== null && Number.isSafeInteger(unitPriceMinor)
							? multiplyKopecksFractional(unitPriceMinor, parsedQty)
							: null;
					const qtyDisplay = qtyDrafts[line.id] ?? String(line.quantity);
					const priceDisplay =
						priceDrafts[line.id] ??
						(line.priceRub !== undefined ? String(line.priceRub) : line.unitCostRub !== undefined ? String(line.unitCostRub) : "");

					return (
						<div key={line.id} className="p-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 text-xs hover:bg-[var(--paper-soft)]/50">
							<span className="text-[var(--ink-muted)] font-mono text-xs w-5 shrink-0 hidden sm:block">
								{idx + 1}.
							</span>
							<div className="flex-1 min-w-[200px]">
								<DenteInput
									value={line.name}
									onChange={(e) => {
										clearLineDrafts(line.id);
										onUpdateLine(line.id, "name", e.target.value);
									}}
									placeholder="Выберите наименование..."
									list={datalistId}
									data-testid={`invoice-item-name-${idx}`}
								/>
								{hasOverdraft && (
									<span className="inline-flex items-center gap-1 mt-1 text-xs text-[var(--warn-fg)] font-medium">
										Дефицит у кресла: {currentStock} {matched?.unit || "шт."} (списание в минус)
									</span>
								)}
								<div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
									<DenteInput
										label="Партия"
										value={line.lotNumber || ""}
										onChange={(e) => onUpdateLine(line.id, "lotNumber", e.target.value)}
										placeholder="Не указана"
										data-testid={`invoice-item-lot-${idx}`}
									/>
									<DenteDateInput
										mode="date"
										label="Годен до"
										value={line.expirationDate || ""}
										onChange={(val) => onUpdateLine(line.id, "expirationDate", val)}
										clinicTimezone={clinicTimezone}
										data-testid={`invoice-item-exp-${idx}`}
									/>
								</div>
							</div>
							<div className="flex items-center gap-2">
								<DenteInput
									type="text"
									inputMode="decimal"
									value={qtyDisplay}
									error={qtyErrors[line.id]}
									onChange={(e) => {
										const rawValue = e.target.value;
										setQtyDrafts((prev) => ({ ...prev, [line.id]: rawValue }));
										if (rawValue.trim() === "") {
											setQtyErrors((prev) => ({ ...prev, [line.id]: "Укажите число больше 0" }));
											onUpdateLine(line.id, "quantity", 0);
											return;
										}
										const nextQty = parseStrictFiniteNumber(rawValue);
										if (nextQty === null || nextQty <= 0) {
											setQtyErrors((prev) => ({ ...prev, [line.id]: "Число больше 0" }));
											onUpdateLine(line.id, "quantity", nextQty !== null ? nextQty : 0);
											return;
										}
										setQtyErrors((prev) => {
											const next = { ...prev };
											delete next[line.id];
											return next;
										});
										onUpdateLine(line.id, "quantity", nextQty);
									}}
									placeholder="Кол-во"
									containerClassName="!w-20 shrink-0"
									className="text-right font-sans tabular-nums"
									data-testid={`invoice-item-qty-${idx}`}
								/>
								<span className="w-10 text-[var(--ink-muted)] text-center">{line.unit || "шт."}</span>
								<div className="w-28 flex items-center gap-1">
									<DenteInput
										type="text"
										inputMode={currencyMeta.inputMode}
										value={priceDisplay}
										error={priceErrors[line.id]}
										onChange={(e) => {
											const rawValue = e.target.value;
											setPriceDrafts((prev) => ({ ...prev, [line.id]: rawValue }));
											const parsed = parseNonNegativeMajorDraft(rawValue, effectiveCurrency);
											if (parsed.kind === "empty") {
												setPriceErrors((prev) => {
													const next = { ...prev };
													delete next[line.id];
													return next;
												});
												onUpdateLine(line.id, "priceRub", 0);
												return;
											}
											if (parsed.kind === "valid") {
												setPriceErrors((prev) => {
													const next = { ...prev };
													delete next[line.id];
													return next;
												});
												onUpdateLine(line.id, "priceRub", parsed.majorAmount);
												return;
											}
											setPriceErrors((prev) => ({ ...prev, [line.id]: `Введите сумму (${currencyMeta.example})` }));
										}}
										placeholder={`Цена ${currencyMeta.symbol}`}
										className="dente-money text-right font-sans tabular-nums font-bold"
										data-testid={`invoice-item-price-${idx}`}
									/>
									<span className="text-[var(--ink-muted)]">{currencyMeta.symbol}</span>
								</div>
								<div className="w-24 shrink-0 hidden md:flex justify-end">
									<DenteMoney
										kopecks={lineKopecks}
										currencyCode={effectiveCurrency}
										locale={effectiveLocale}
										size="sm"
									/>
								</div>
								<DenteButton
									variant="destructive-ghost"
									size="sm"
									leftIcon={<Trash2 strokeWidth={1.75} />}
									onClick={() => {
										clearLineDrafts(line.id);
										if (lines.length > 1) {
											onRemoveLine(line.id);
										} else {
											onUpdateLine(line.id, "name", "");
											onUpdateLine(line.id, "quantity", 1);
											onUpdateLine(line.id, "priceRub", 0);
											onUpdateLine(line.id, "lotNumber", "");
											onUpdateLine(line.id, "expirationDate", "");
										}
									}}
									title={lines.length <= 1 ? "Очистить строку" : "Удалить строку"}
									aria-label={lines.length <= 1 ? "Очистить строку" : "Удалить строку"}
								/>
							</div>
						</div>
					);
				})}
			</div>
			{datalistId && (
				<datalist id={datalistId}>
					{inventoryItems.map((it) => (
						<option key={it.id} value={it.name}>
							{it.name}
						</option>
					))}
				</datalist>
			)}
		</div>
	);
};

export default InboundWaybillItemsTable;
