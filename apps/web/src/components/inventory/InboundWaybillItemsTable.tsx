/**
 * apps/web/src/components/inventory/InboundWaybillItemsTable.tsx
 *
 * Таблица строк приходной накладной с автоматическим расчетом сумм и детектом овердрафта.
 */

import React from "react";
import { Plus, Trash2 } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { DenteButton, DenteInput, DenteMoney } from "../ui/index.js";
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
}

export const InboundWaybillItemsTable: React.FC<InboundWaybillItemsTableProps> = ({
	lines,
	inventoryItems,
	onAddLine,
	onRemoveLine,
	onUpdateLine,
	datalistId,
}) => {
	return (
		<div className="border border-[var(--line)] rounded-xl overflow-hidden bg-[var(--paper)]">
			<div className="p-3 bg-[var(--paper-soft)] border-b border-[var(--line)] flex items-center justify-between text-xs font-semibold">
				<span className="text-[var(--ink)]">Товары из каталога склада ({lines.length}) · FEFO контроль</span>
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
					const currentStock = matched ? Number(matched.stockQuantity ?? matched.currentQty ?? 0) : null;
					const hasOverdraft = currentStock !== null && currentStock < 0;
					const priceVal = line.priceRub ?? (line.unitCostRub ? Number(line.unitCostRub) : 0);
					const lineKopecks = Math.round((Number(line.quantity) || 0) * rublesToKopecks(Number(priceVal) || 0));

					return (
						<div key={line.id} className="p-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 text-xs hover:bg-[var(--paper-soft)]/50">
							<span className="text-[var(--ink-muted)] font-mono text-xs w-5 shrink-0 hidden sm:block">
								{idx + 1}.
							</span>
							<div className="flex-1 min-w-[200px]">
								<DenteInput
									value={line.name}
									onChange={(e) => onUpdateLine(line.id, "name", e.target.value)}
									placeholder="Выберите наименование..."
									list={datalistId}
									data-testid={`invoice-item-name-${idx}`}
								/>
								{hasOverdraft && (
									<span className="inline-flex items-center gap-1 mt-1 text-xs text-[var(--warn-fg)] font-medium">
										Дефицит у кресла: {currentStock} {matched?.unit || "шт."} (овердрафт)
									</span>
								)}
								<div className="text-xs text-[var(--ink-muted)] mt-0.5 font-mono">
									Партия FEFO: {line.lotNumber || "SEPT-2026-A"} | Годен до: {line.expirationDate || "2028-12-31"}
								</div>
							</div>
							<div className="flex items-center gap-2">
								<DenteInput
									type="number"
									min="1"
									value={line.quantity}
									onChange={(e) => onUpdateLine(line.id, "quantity", Number(e.target.value))}
									placeholder="Кол-во"
									containerClassName="!w-20 shrink-0"
									className="text-right font-mono"
									data-testid={`invoice-item-qty-${idx}`}
								/>
								<span className="w-10 text-[var(--ink-muted)] text-center">{line.unit || "шт."}</span>
								<div className="w-28 flex items-center gap-1">
									<DenteInput
										type="number"
										min="0"
										step="0.01"
										value={priceVal}
										onChange={(e) => onUpdateLine(line.id, "priceRub", Number(e.target.value))}
										placeholder="Цена ₽"
										className="text-right font-mono font-bold"
										data-testid={`invoice-item-price-${idx}`}
									/>
									<span className="text-[var(--ink-muted)]">₽</span>
								</div>
								<div className="w-24 shrink-0 hidden md:flex justify-end">
									<DenteMoney kopecks={lineKopecks} size="sm" />
								</div>
								<DenteButton
									variant="destructive-ghost"
									size="sm"
									leftIcon={<Trash2 strokeWidth={1.75} />}
									onClick={() => {
										if (lines.length > 1) {
											onRemoveLine(line.id);
										} else {
											onUpdateLine(line.id, "name", "");
											onUpdateLine(line.id, "quantity", 1);
											onUpdateLine(line.id, "priceRub", 0);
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
