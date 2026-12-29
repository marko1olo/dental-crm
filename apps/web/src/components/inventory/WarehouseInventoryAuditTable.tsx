import React, { useMemo } from "react";
import {
	DenteBadge,
	DenteEmptyState,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui/index.js";
import { WarehouseAuditRowStepper } from "./auditTab/WarehouseAuditRowStepper.js";
import { formatExpDate } from "./formatExpDate.js";
import { getCategoryBadge } from "./inventoryCategoryBadges.js";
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
	unknown: "Не указан",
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
				widthClass: "w-9",
				align: "center",
				render: (_it, idx) => (
					<span className="text-xs text-[var(--ink-muted)] tabular-nums">{idx + 1}</span>
				),
			},
			{
				key: "name",
				header: "Материал, категория и артикул",
				widthClass: "min-w-[230px] max-w-[290px]",
				render: (it) => {
					const catLabel = getCategoryBadge(it.category).label;
					return (
						<div className="min-w-0 max-w-[280px] py-0.5">
							<div className="font-semibold text-xs leading-snug text-[var(--ink)] line-clamp-2 break-words" title={it.nameRu}>
								{it.nameRu}
							</div>
							<div className="text-[11px] leading-tight text-[var(--ink-muted)] break-words">
								{catLabel} · {it.sku}
							</div>
						</div>
					);
				},
			},
			{
				key: "lot",
				header: "Серия",
				align: "center",
				widthClass: "w-[96px]",
				render: (it) => (
					<span className="font-mono font-semibold text-xs whitespace-nowrap">{it.batchNumber || "—"}</span>
				),
			},
			{
				key: "expiry",
				header: "Срок",
				align: "center",
				widthClass: "w-[138px]",
				render: (it) => {
					const tone =
						it.fefoStatus === "expired"
							? "danger"
							: it.fefoStatus === "warning_30" || it.fefoStatus === "warning_60"
								? "warning"
								: it.fefoStatus === "unknown"
									? "neutral"
									: "success";
					return (
						<DenteBadge tone={tone}>
							{it.expiryDate
								? `${formatExpDate(it.expiryDate)} (${FEFO_LABELS[it.fefoStatus]})`
								: FEFO_LABELS.unknown}
						</DenteBadge>
					);
				},
			},
			{
				key: "bookQty",
				header: "Учёт",
				align: "right",
				widthClass: "w-[68px]",
				render: (it) => (
					<span className="font-mono tabular-nums font-semibold text-xs whitespace-nowrap">
						{it.bookQuantity} <span className="font-sans font-normal text-[var(--ink-muted)]">{it.unitRu}</span>
					</span>
				),
			},
			{
				key: "actualStepper",
				header: "Факт",
				align: "center",
				widthClass: "w-[168px]",
				render: (it) => (
					<WarehouseAuditRowStepper it={it} onQuantityChange={onQuantityChange} />
				),
			},
			{
				key: "diffQty",
				header: "Разн.",
				align: "center",
				widthClass: "w-[56px]",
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
				widthClass: "w-[88px]",
				render: (it) => <DenteMoney kopecks={it.unitCostKopecks} showKopecks size="xs" />,
			},
			{
				key: "bookSum",
				header: "Сумма учёта",
				align: "right",
				widthClass: "w-[100px]",
				render: (it) => <DenteMoney kopecks={it.bookTotalKopecks} showKopecks size="xs" />,
			},
			{
				key: "actualSum",
				header: "Сумма факта",
				align: "right",
				widthClass: "w-[102px]",
				render: (it) => (
					<DenteMoney kopecks={it.actualTotalKopecks} showKopecks size="xs" />
				),
			},
			{
				key: "diffCost",
				header: "Расхождение",
				align: "right",
				widthClass: "w-[104px]",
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
						size="xs"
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
				rowHeightPx={62}
				containerHeightPx={430}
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
									{getCategoryBadge(it.category).label} · {it.sku} · {formatExpDate(it.expiryDate)}
								</div>
							</div>
							{it.discrepancyQuantity !== 0 ? (
								<DenteBadge
									tone={
										it.discrepancyQuantity < 0
											? "danger"
											: "success"
									}
								>
									{it.discrepancyQuantity > 0
										? `+${it.discrepancyQuantity} ${it.unitRu}`
										: `${it.discrepancyQuantity} ${it.unitRu}`}
								</DenteBadge>
							) : null}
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
