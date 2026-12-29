import React from "react";
import { rublesToKopecks } from "@dental/shared";
import { DenteBadge, DenteMoney, DenteVirtualTable, type DenteVirtualColumn } from "../../ui";
import type { OneCExportItem } from "../OneCExportButton";

export interface OneCExportItemsTableProps {
	readonly items: readonly OneCExportItem[];
	readonly calculatedTotalKopecks: number;
}

interface IndexedOneCItem {
	readonly index: number;
	readonly item: OneCExportItem;
	readonly qty: number;
	readonly priceKopecks: number;
	readonly discKopecks: number;
	readonly totalKopecks: number;
}

const ONE_C_COLUMNS: readonly DenteVirtualColumn<IndexedOneCItem>[] = [
	{
		key: "num",
		header: "№",
		align: "center",
		widthClass: "w-10",
		render: (row) => <span className="font-mono text-[var(--muted)]">{row.index + 1}</span>,
	},
	{
		key: "name",
		header: "Код услуги и наименование",
		render: (row) => (
			<div className="min-w-0 whitespace-normal break-words leading-snug" title={row.item.name}>
				{row.item.code804n && (
					<span className="text-xs text-[var(--muted)] font-mono mr-1.5">
						{`[${row.item.code804n}]`}
					</span>
				)}
				<span className="font-semibold text-[var(--ink)]">{row.item.name}</span>
			</div>
		),
	},
	{
		key: "tooth",
		header: "Зуб",
		align: "center",
		widthClass: "w-14",
		render: (row) => <span className="font-mono font-bold text-[var(--ink)]">{row.item.toothNumber || "—"}</span>,
	},
	{
		key: "qty",
		header: "Кол-во",
		align: "center",
		widthClass: "w-[70px]",
		render: (row) => <span className="font-mono">{row.qty}</span>,
	},
	{
		key: "price",
		header: "Цена",
		align: "right",
		widthClass: "w-[116px]",
		render: (row) => <DenteMoney kopecks={row.priceKopecks} showKopecks size="xs" />,
	},
	{
		key: "discount",
		header: "Скидка",
		align: "right",
		widthClass: "w-24",
		render: (row) =>
			row.discKopecks > 0 ? (
				<DenteMoney kopecks={-row.discKopecks} showSign showKopecks size="xs" emphasize="muted" />
			) : (
				<span className="text-[var(--muted)]">—</span>
			),
	},
	{
		key: "total",
		header: "Сумма",
		align: "right",
		widthClass: "w-[116px]",
		render: (row) => <DenteMoney kopecks={row.totalKopecks} showKopecks size="xs" emphasize="positive" />,
	},
	{
		key: "vat",
		header: "НДС",
		align: "center",
		widthClass: "w-24",
		render: () => <DenteBadge tone="neutral">Без НДС</DenteBadge>,
	},
];

export const OneCExportItemsTable: React.FC<OneCExportItemsTableProps> = ({
	items,
	calculatedTotalKopecks,
}) => {
	const indexedRows: IndexedOneCItem[] = items.map((item, index) => {
		const qty = item.quantity && item.quantity > 0 ? item.quantity : 1;
		const priceKopecks = rublesToKopecks(item.priceRub);
		const discKopecks = rublesToKopecks(item.discountRub || 0);
		const totalKopecks = Math.max(0, priceKopecks * qty - discKopecks);
		return { index, item, qty, priceKopecks, discKopecks, totalKopecks };
	});

	return (
		<div className="space-y-2">
			<DenteVirtualTable
				rows={indexedRows}
				columns={ONE_C_COLUMNS}
				getRowKey={(row) => row.item.id || `1c-item-${row.index}`}
				rowHeightPx={52}
				containerHeightPx={320}
				ariaLabel="Позиции выгрузки в 1С"
				tableClassName="table-fixed"
				renderMobileCard={(row) => (
					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-1.5 text-xs">
						<div className="flex items-start justify-between gap-2">
							<span className="font-semibold text-[var(--ink)]">{row.item.name}</span>
							<DenteMoney kopecks={row.totalKopecks} showKopecks size="sm" emphasize="positive" />
						</div>
						<div className="flex items-center justify-between gap-2 text-[var(--muted)]">
							<span>{row.item.toothNumber ? `Зуб ${row.item.toothNumber} · ` : ""}{row.qty} шт.</span>
							<DenteBadge tone="neutral">Без НДС</DenteBadge>
						</div>
					</div>
				)}
			/>
			<div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-xs font-bold">
				<span className="text-[var(--ink)]">Итого к выгрузке в 1С:</span>
				<div className="flex items-center gap-3">
					<DenteMoney kopecks={calculatedTotalKopecks} showKopecks size="sm" emphasize="positive" />
					<DenteBadge tone="neutral">Без НДС</DenteBadge>
				</div>
			</div>
		</div>
	);
};
