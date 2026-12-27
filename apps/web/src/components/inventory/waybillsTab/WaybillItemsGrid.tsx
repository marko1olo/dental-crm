import { Trash2 } from "lucide-react";
import React, { useMemo } from "react";
import {
	DenteButton,
	DenteEmptyState,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui/index.js";
import type { AcceptanceWaybillItem } from "../acceptanceWaybillsEngine.js";
import type { WaybillItemsGridProps } from "./types.js";

export const WaybillItemsGrid: React.FC<WaybillItemsGridProps> = ({
	items,
	mode,
	onRemoveItem,
}) => {
	const isDraft = mode === "draft";

	const columns = useMemo<readonly DenteVirtualColumn<AcceptanceWaybillItem>[]>(() => {
		const base: DenteVirtualColumn<AcceptanceWaybillItem>[] = [
			{
				key: "name",
				header: isDraft ? "Товар" : "Наименование материала",
				render: (it) => <span className="font-medium text-[var(--ink)]">{it.name}</span>,
			},
			{
				key: "batch",
				header: isDraft ? "Серия" : "Серия / Партия",
				render: (it) => (
					<span className="font-mono text-xs text-[var(--ink-muted)]">{it.batchNumber}</span>
				),
			},
			{
				key: "expiry",
				header: "Срок годности",
				render: (it) => (
					<span className="text-xs text-[var(--ink-muted)] tabular-nums">{it.expirationDate}</span>
				),
			},
			{
				key: "qty",
				header: "Кол-во",
				render: (it) => (
					<span className="font-semibold tabular-nums">
						{it.quantity} {it.unit}
					</span>
				),
			},
			{
				key: "unitPrice",
				header: "Цена без НДС",
				align: "right",
				render: (it) => <DenteMoney kopecks={it.unitPriceKopecks} size="xs" />,
			},
			{
				key: "vat",
				header: "Ставка НДС",
				align: "center",
				render: (it) => (
					<span className="text-xs font-semibold text-[var(--ink-muted)]">
						{it.vatRate === 0 ? "Без НДС" : `${it.vatRate}%`}
					</span>
				),
			},
			{
				key: "total",
				header: "Сумма с НДС",
				align: "right",
				render: (it) => (
					<DenteMoney kopecks={it.lineTotalKopecks} size="sm" emphasize="positive" />
				),
			},
		];

		if (isDraft && onRemoveItem) {
			base.push({
				key: "actions",
				header: "",
				widthClass: "w-11",
				align: "center",
				render: (it) => (
					<DenteButton
						variant="destructive-ghost"
						size="sm"
						leftIcon={<Trash2 strokeWidth={1.75} />}
						onClick={(e) => {
							e.stopPropagation();
							onRemoveItem(it.id);
						}}
						title="Удалить строку"
						aria-label={`Удалить ${it.name}`}
					/>
				),
			});
		}

		return base;
	}, [isDraft, onRemoveItem]);

	return (
		<DenteVirtualTable
			rows={items}
			columns={columns}
			getRowKey={(it) => it.id}
			rowHeightPx={46}
			containerHeightPx={380}
			ariaLabel="Позиции приходной накладной"
			emptyState={
				<DenteEmptyState
					title="В накладной пока нет позиций"
					description="Добавьте материалы из каталога или выберите готовый шаблон."
				/>
			}
			renderMobileCard={(it) => (
				<div className="flex flex-col gap-2 min-w-0 w-full">
					<div className="flex items-start justify-between gap-2">
						<div className="min-w-0 flex-1">
							<div className="font-semibold text-sm text-[var(--ink)] break-words">
								{it.name}
							</div>
							<div className="text-xs text-[var(--ink-muted)] font-mono mt-0.5">
								Серия {it.batchNumber} · до {it.expirationDate}
							</div>
						</div>
						{isDraft && onRemoveItem ? (
							<DenteButton
								variant="destructive-ghost"
								size="sm"
								leftIcon={<Trash2 strokeWidth={1.75} />}
								onClick={() => onRemoveItem(it.id)}
								title="Удалить строку"
								aria-label={`Удалить ${it.name}`}
							/>
						) : null}
					</div>
					<div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--line)] text-xs">
						<span className="font-semibold tabular-nums">
							{it.quantity} {it.unit} · {it.vatRate === 0 ? "Без НДС" : `НДС ${it.vatRate}%`}
						</span>
						<DenteMoney kopecks={it.lineTotalKopecks} size="sm" emphasize="positive" />
					</div>
				</div>
			)}
		/>
	);
};
