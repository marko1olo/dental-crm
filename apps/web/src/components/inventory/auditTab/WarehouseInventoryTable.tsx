import { Check, Package } from "lucide-react";
import React, { useMemo } from "react";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteInput,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui/index.js";
import type { WarehouseAuditItemLine } from "../warehouseInventoryEngine.js";
import type { InventoryItem } from "../useInventoryLogic.js";

export interface WarehouseInventoryTableProps {
	readonly items: readonly InventoryItem[];
	readonly filteredLines: readonly WarehouseAuditItemLine[];
	readonly onActualQtyChange: (itemId: string, newActual: number) => void;
}

export const WarehouseInventoryTable: React.FC<WarehouseInventoryTableProps> = ({
	items,
	filteredLines,
	onActualQtyChange,
}) => {
	const columns = useMemo<readonly DenteVirtualColumn<WarehouseAuditItemLine>[]>(
		() => [
			{
				key: "name",
				header: "Наименование / Артикул",
				render: (line) => (
					<div className="min-w-0" data-testid={`inventory-line-${line.itemId}`}>
						<div className="truncate max-w-[240px] sm:max-w-xs font-semibold text-[var(--ink)]">
							{line.nameRu}
						</div>
						<div className="text-xs text-[var(--ink-muted)] font-mono">
							{line.sku} · {line.category}
						</div>
					</div>
				),
			},
			{
				key: "batch",
				header: "Серия / Срок",
				render: (line) => (
					<div className="text-[var(--ink-muted)]">
						<div className="font-mono text-xs text-[var(--ink)] font-semibold">
							{line.batchNumber}
						</div>
						<div className="text-xs mt-0.5">до {line.expiryDate}</div>
					</div>
				),
			},
			{
				key: "book",
				header: "Учётное кол-во",
				align: "center",
				render: (line) => (
					<span className="font-bold text-[var(--ink)] tabular-nums">
						{line.bookQuantity} {line.unitRu}
					</span>
				),
			},
			{
				key: "actual",
				header: "Фактическое кол-во",
				align: "center",
				widthClass: "w-[220px]",
				render: (line) => (
					<div className="flex items-center justify-center gap-1.5 flex-nowrap">
						<DenteInput
							type="number"
							min="0"
							step="1"
							value={line.actualQuantity}
							onChange={(e) => onActualQtyChange(line.itemId, Number.parseFloat(e.target.value) || 0)}
							containerClassName="!w-20 shrink-0"
							className="text-center font-bold font-mono tabular-nums h-8 min-h-[32px]"
							data-testid={`input-actual-qty-${line.itemId}`}
						/>
						<DenteButton
							variant={line.actualQuantity === line.bookQuantity ? "secondary" : "ghost"}
							size="sm"
							leftIcon={<Check strokeWidth={1.75} />}
							onClick={() => onActualQtyChange(line.itemId, line.bookQuantity)}
							title="Приравнять к учетному остатку"
							data-testid={`btn-match-line-${line.itemId}`}
						>
							Совпадает
						</DenteButton>
					</div>
				),
			},
			{
				key: "diffQty",
				header: "Расхождение",
				align: "center",
				render: (line) => {
					const isShortage = line.discrepancyType === "shortage";
					const isSurplus = line.discrepancyType === "surplus";
					return (
						<DenteBadge tone={isShortage ? "danger" : isSurplus ? "success" : "neutral"}>
							{isShortage
								? `-${line.discrepancyQuantity} ${line.unitRu}`
								: isSurplus
									? `+${line.discrepancyQuantity} ${line.unitRu}`
									: "Совпадает"}
						</DenteBadge>
					);
				},
			},
			{
				key: "diffCost",
				header: "Сумма расхождения",
				align: "right",
				render: (line) => {
					const isShortage = line.discrepancyType === "shortage";
					const isSurplus = line.discrepancyType === "surplus";
					const signedKopecks = isShortage
						? -Math.abs(line.discrepancyCostKopecks)
						: Math.abs(line.discrepancyCostKopecks);
					return (
						<DenteMoney
							kopecks={signedKopecks}
							showKopecks
							showSign={line.discrepancyCostKopecks !== 0}
							emphasize={isShortage ? "debt" : isSurplus ? "positive" : "muted"}
							size="sm"
						/>
					);
				},
			},
		],
		[onActualQtyChange],
	);

	return (
		<div className="flex-1 flex flex-col min-h-[280px] min-w-0" data-testid="warehouse-inventory-table">
			<DenteVirtualTable
				rows={filteredLines}
				columns={columns}
				getRowKey={(line) => line.itemId}
				rowHeightPx={62}
				containerHeightPx={460}
				ariaLabel="Сличительная ведомость инвентаризации"
				emptyState={
					items.length === 0 ? (
						<DenteEmptyState
							icon={<Package className="w-10 h-10" strokeWidth={1.5} />}
							title="Склад пуст — проведите первую приходную накладную"
							description="В базе клиники пока нет остатков для инвентаризационной описи."
						/>
					) : (
						<DenteEmptyState
							icon={<Package className="w-10 h-10" strokeWidth={1.5} />}
							title="Позиции по выбранным критериям не найдены"
							description="Сбросьте фильтр или измените поисковый запрос."
						/>
					)
				}
				renderMobileCard={(line) => {
					const isShortage = line.discrepancyType === "shortage";
					const isSurplus = line.discrepancyType === "surplus";
					const signedKopecks = isShortage
						? -Math.abs(line.discrepancyCostKopecks)
						: Math.abs(line.discrepancyCostKopecks);

					return (
						<div className="flex flex-col gap-2 min-w-0 w-full">
							<div className="flex items-start justify-between gap-2">
								<div className="min-w-0 flex-1">
									<div className="font-semibold text-sm text-[var(--ink)] break-words">
										{line.nameRu}
									</div>
									<div className="text-xs text-[var(--ink-muted)] font-mono mt-0.5">
										{line.sku} · {line.batchNumber} · до {line.expiryDate}
									</div>
								</div>
								<DenteBadge tone={isShortage ? "danger" : isSurplus ? "success" : "neutral"}>
									{isShortage
										? `-${line.discrepancyQuantity} ${line.unitRu}`
										: isSurplus
											? `+${line.discrepancyQuantity} ${line.unitRu}`
											: "Совпадает"}
								</DenteBadge>
							</div>
							<div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--line)]">
								<span className="text-xs text-[var(--ink-muted)] tabular-nums">
									Учёт: <strong className="text-[var(--ink)]">{line.bookQuantity} {line.unitRu}</strong>
								</span>
								<div className="flex items-center gap-1.5">
									<DenteInput
										type="number"
										min="0"
										step="1"
										value={line.actualQuantity}
										onChange={(e) => onActualQtyChange(line.itemId, Number.parseFloat(e.target.value) || 0)}
										containerClassName="!w-20 shrink-0"
										className="text-center font-bold font-mono tabular-nums"
									/>
									<DenteButton
										variant="secondary"
										size="sm"
										leftIcon={<Check strokeWidth={1.75} />}
										onClick={() => onActualQtyChange(line.itemId, line.bookQuantity)}
									>
										Совпадает
									</DenteButton>
								</div>
							</div>
							{line.discrepancyCostKopecks !== 0 ? (
								<div className="flex justify-end">
									<DenteMoney
										kopecks={signedKopecks}
										showKopecks
										showSign
										emphasize={isShortage ? "debt" : "positive"}
										size="xs"
									/>
								</div>
							) : null}
						</div>
					);
				}}
			/>
		</div>
	);
};

export default WarehouseInventoryTable;
