import React, { useMemo } from "react";
import {
	DenteBadge,
	DenteEmptyState,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui/index.js";
import { WarehouseAuditRowStepper } from "./auditTab/WarehouseAuditRowStepper.js";
import type { WarehouseAuditItemLine } from "./warehouseInventoryEngine.js";

export interface WarehouseInventoryAuditTableProps {
	readonly filteredItems: readonly WarehouseAuditItemLine[];
	readonly onQuantityChange: (itemId: string, newActual: number) => void;
}

const FEFO_LABELS: Readonly<Record<WarehouseAuditItemLine["fefoStatus"], string>> = {
	expired: "Истек",
	warning_30: "<30д",
	warning_60: "<60д",
	fresh: "Свежий",
};

export const WarehouseInventoryAuditTable: React.FC<WarehouseInventoryAuditTableProps> = ({
	filteredItems,
	onQuantityChange,
}) => {
	const columns = useMemo<readonly DenteVirtualColumn<WarehouseAuditItemLine>[]>(
		() => [
			{
				key: "index",
				header: "№",
				widthClass: "w-10",
				align: "center",
				render: (_it, idx) => (
					<span className="text-xs text-[var(--ink-muted)] tabular-nums">{idx + 1}</span>
				),
			},
			{
				key: "name",
				header: "Наименование материала / Артикул",
				render: (it) => (
					<div className="min-w-0 max-w-[260px]">
						<div className="truncate font-semibold text-[var(--ink)]" title={it.nameRu}>
							{it.nameRu}
						</div>
						<div className="truncate text-xs text-[var(--ink-muted)]">
							SKU: {it.sku} · {it.storageLocationRu}
						</div>
					</div>
				),
			},
			{
				key: "category",
				header: "Категория",
				render: (it) => <span className="text-xs text-[var(--ink-muted)]">{it.category}</span>,
			},
			{
				key: "lot",
				header: "Серия (LOT)",
				align: "center",
				render: (it) => (
					<span className="font-mono font-semibold text-xs">{it.batchNumber}</span>
				),
			},
			{
				key: "expiry",
				header: "Срок годности",
				align: "center",
				render: (it) => {
					const tone =
						it.fefoStatus === "expired"
							? "danger"
							: it.fefoStatus === "warning_30" || it.fefoStatus === "warning_60"
								? "warning"
								: "success";
					return (
						<DenteBadge tone={tone}>
							{it.expiryDate} ({FEFO_LABELS[it.fefoStatus]})
						</DenteBadge>
					);
				},
			},
			{
				key: "unit",
				header: "Ед.",
				align: "center",
				render: (it) => <span className="text-xs text-[var(--ink-muted)]">{it.unitRu}</span>,
			},
			{
				key: "bookQty",
				header: "Учет (книжн.)",
				align: "right",
				render: (it) => (
					<span className="font-mono tabular-nums font-semibold">{it.bookQuantity}</span>
				),
			},
			{
				key: "actualStepper",
				header: "Факт (наличие)",
				align: "center",
				widthClass: "w-[220px]",
				render: (it) => (
					<WarehouseAuditRowStepper it={it} onQuantityChange={onQuantityChange} />
				),
			},
			{
				key: "diffQty",
				header: "Разница",
				align: "center",
				render: (it) => {
					const tone =
						it.discrepancyQuantity < 0
							? "danger"
							: it.discrepancyQuantity > 0
								? "success"
								: "neutral";
					return (
						<DenteBadge tone={tone}>
							{it.discrepancyQuantity > 0
								? `+${it.discrepancyQuantity}`
								: String(it.discrepancyQuantity)}
						</DenteBadge>
					);
				},
			},
			{
				key: "unitCost",
				header: "Цена",
				align: "right",
				render: (it) => <DenteMoney kopecks={it.unitCostKopecks} showKopecks size="xs" />,
			},
			{
				key: "bookSum",
				header: "Сумма учета",
				align: "right",
				render: (it) => <DenteMoney kopecks={it.bookTotalKopecks} showKopecks size="xs" />,
			},
			{
				key: "actualSum",
				header: "Сумма факта",
				align: "right",
				render: (it) => (
					<DenteMoney kopecks={it.actualTotalKopecks} showKopecks size="sm" />
				),
			},
			{
				key: "diffCost",
				header: "Расхождение",
				align: "right",
				render: (it) => (
					<DenteMoney
						kopecks={it.discrepancyCostKopecks}
						showKopecks
						showSign={it.discrepancyCostKopecks !== 0}
						emphasize={
							it.discrepancyCostKopecks > 0
								? "positive"
								: it.discrepancyCostKopecks < 0
									? "debt"
									: "muted"
						}
						size="sm"
					/>
				),
			},
		],
		[onQuantityChange],
	);

	return (
		<div className="warehouse-inventory-table-container flex-1 min-h-0">
			<DenteVirtualTable
				rows={filteredItems}
				columns={columns}
				getRowKey={(it) => it.itemId}
				rowHeightPx={56}
				containerHeightPx={420}
				ariaLabel="Ведомость инвентаризации"
				emptyState={
					<DenteEmptyState
						title="Позиций по заданным критериям не найдено"
						description="Измените фильтр категории или строку поиска."
					/>
				}
				renderMobileCard={(it) => (
					<div className="flex flex-col gap-2 min-w-0 w-full">
						<div className="flex items-start justify-between gap-2">
							<div className="min-w-0 flex-1">
								<div className="font-semibold text-sm text-[var(--ink)] break-words">
									{it.nameRu}
								</div>
								<div className="text-xs text-[var(--ink-muted)] font-mono">
									{it.sku} · {it.batchNumber} · {it.expiryDate}
								</div>
							</div>
							<DenteBadge
								tone={
									it.discrepancyQuantity < 0
										? "danger"
										: it.discrepancyQuantity > 0
											? "success"
											: "neutral"
								}
							>
								{it.discrepancyQuantity > 0
									? `+${it.discrepancyQuantity} ${it.unitRu}`
									: `${it.discrepancyQuantity} ${it.unitRu}`}
							</DenteBadge>
						</div>
						<div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--line)]">
							<span className="text-xs text-[var(--ink-muted)] tabular-nums">
								Учёт: <strong className="text-[var(--ink)]">{it.bookQuantity} {it.unitRu}</strong>
							</span>
							<WarehouseAuditRowStepper it={it} onQuantityChange={onQuantityChange} />
						</div>
					</div>
				)}
			/>
		</div>
	);
};

export default WarehouseInventoryAuditTable;
