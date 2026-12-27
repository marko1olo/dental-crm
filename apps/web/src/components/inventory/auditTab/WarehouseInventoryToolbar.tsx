import { Check, CheckCircle2, PackageX, Printer, Search } from "lucide-react";
import React from "react";
import {
	DenteButton,
	DenteInput,
	DenteSegmented,
	DenteSelect,
} from "../../ui/index.js";
import type { InventoryAuditTotals } from "../warehouseInventoryEngine.js";

export interface WarehouseInventoryToolbarProps {
	readonly searchQuery: string;
	readonly onSearchChange: (q: string) => void;
	readonly discrepancyOnly: boolean;
	readonly onToggleDiscrepancy: () => void;
	readonly totals: InventoryAuditTotals;
	readonly onReconcileAllMatch: () => void;
	readonly onConfirmShiftActuals: () => void;
	readonly onPrintStockCountSheet?: () => void;
	readonly onPrintDiscrepancySheet?: () => void;
	readonly onPrintWriteoffAct?: () => void;
	readonly onPrintInv3?: () => void;
	readonly onPrintInv19?: () => void;
	readonly onPrintTorg16?: () => void;
	readonly onApplyAuditDoc: () => void;
	readonly isApplying: boolean;
}

export const WarehouseInventoryToolbar: React.FC<WarehouseInventoryToolbarProps> = (props) => {
	const {
		searchQuery, onSearchChange, discrepancyOnly, onToggleDiscrepancy, totals,
		onConfirmShiftActuals, onApplyAuditDoc, isApplying,
	} = props;
	const printStockCount = props.onPrintStockCountSheet ?? props.onPrintInv3;
	const printDiscrepancy = props.onPrintDiscrepancySheet ?? props.onPrintInv19;
	const printWriteoff = props.onPrintWriteoffAct ?? props.onPrintTorg16;
	return (
		<div className="min-h-[44px] py-1.5 px-3 bg-[var(--paper)] border border-[var(--line)] rounded-xl flex flex-wrap items-center justify-between gap-2 shrink-0">
			<div className="flex flex-wrap items-center gap-2 flex-1 min-w-0 max-md:w-full">
				<div className="w-64 max-w-xs shrink-0 max-md:w-full max-md:max-w-none">
					<DenteInput
						leftIcon={<Search strokeWidth={1.75} />}
						placeholder="Поиск по названию или SKU..."
						value={searchQuery}
						onChange={(e) => onSearchChange(e.target.value)}
						onClear={() => onSearchChange("")}
						data-testid="audit-search-input"
					/>
				</div>

				<DenteButton
					variant={discrepancyOnly ? "secondary" : "ghost"}
					size="sm"
					onClick={onToggleDiscrepancy}
					aria-pressed={discrepancyOnly}
					data-testid="btn-filter-discrepancies"
				>
					<span>Только расхождения</span>
					<span className="text-xs opacity-75 font-mono ml-1">
						({totals.shortageItemsCount + totals.surplusItemsCount})
					</span>
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					leftIcon={<CheckCircle2 strokeWidth={1.75} />}
					onClick={onConfirmShiftActuals}
					title="Инвентаризация: подтвердить фактические остатки на смену без бюрократии"
					data-testid="btn-reconcile-match-all"
				>
					Подтвердить остатки на смену
				</DenteButton>
			</div>

			<div className="flex flex-wrap items-center gap-1.5 shrink-0">
				<DenteButton
					variant="secondary"
					size="sm"
					leftIcon={<Printer strokeWidth={1.75} />}
					onClick={printStockCount}
					data-testid="btn-print-stock-count"
					title="Печать описи фактических остатков"
				>
					Опись остатков
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					leftIcon={<Printer strokeWidth={1.75} />}
					onClick={printDiscrepancy}
					data-testid="btn-print-discrepancy"
					title="Печать сличительной ведомости расхождений"
				>
					Сличительная ведомость
				</DenteButton>

				{totals.shortageItemsCount > 0 && (
					<DenteButton
						variant="secondary"
						size="sm"
						leftIcon={<PackageX strokeWidth={1.75} />}
						onClick={printWriteoff}
						data-testid="btn-print-writeoff"
						title="Сформировать акт списания недостач и боя"
					>
						Акт списания
					</DenteButton>
				)}

				<DenteButton
					variant="primary"
					size="sm"
					loading={isApplying}
					leftIcon={<Check strokeWidth={1.75} />}
					onClick={() => {
						if (!isApplying) {
							onApplyAuditDoc();
						}
					}}
					data-testid="btn-apply-audit"
				>
					{isApplying ? "Сохраняем" : "Утвердить опись"}
				</DenteButton>
			</div>
		</div>
	);
};

export interface WarehouseAuditToolbarProps {
	readonly searchQuery: string;
	readonly onSearchChange: (q: string) => void;
	readonly filterTab: "all" | "discrepancies" | "expired" | "risk";
	readonly onFilterTabChange: (tab: "all" | "discrepancies" | "expired" | "risk") => void;
	readonly totalItemsCount: number;
	readonly totals: InventoryAuditTotals;
	readonly sortOrder: "default" | "fefo" | "discrepancy" | "name";
	readonly onSortOrderChange: (order: "default" | "fefo" | "discrepancy" | "name") => void;
	readonly onAutofillFactByBook: () => void;
	readonly onCreateWriteoffAct?: () => void;
	readonly onCreateAuditWriteoffAct?: () => void;
	readonly onCreateTorg16?: () => void;
}

export const WarehouseAuditToolbar: React.FC<WarehouseAuditToolbarProps> = ({
	searchQuery, onSearchChange, filterTab, onFilterTabChange, totalItemsCount,
	totals, sortOrder, onSortOrderChange, onAutofillFactByBook, onCreateWriteoffAct, onCreateAuditWriteoffAct, onCreateTorg16,
}) => {
	const handleWriteoff = onCreateWriteoffAct ?? onCreateAuditWriteoffAct ?? onCreateTorg16;

	return (
		<div className="min-h-[44px] py-1.5 px-3 bg-[var(--paper)] border border-[var(--line)] rounded-xl flex items-center justify-between gap-2 shrink-0 flex-wrap">
			<div className="flex items-center gap-2.5 flex-wrap flex-1 min-w-0">
				<div className="w-64 max-w-xs shrink-0">
					<DenteInput
						leftIcon={<Search strokeWidth={1.75} />}
						placeholder="Поиск по названию, артикулу, LOT..."
						value={searchQuery}
						onChange={(e) => onSearchChange(e.target.value)}
						onClear={() => onSearchChange("")}
						data-testid="audit-modal-search-input"
					/>
				</div>

				<DenteSegmented
					size="sm"
					ariaLabel="Фильтр позиций инвентаризации"
					value={filterTab}
					onChange={onFilterTabChange}
					options={[
						{ value: "all", label: "Все", count: totalItemsCount },
						{ value: "discrepancies", label: "Расхождения", count: totals.surplusItemsCount + totals.shortageItemsCount },
						{ value: "expired", label: "Просрочено", count: totals.expiredItemsCount },
						{ value: "risk", label: "Риск <60д", count: totals.warningItemsCount },
					]}
				/>

				<div className="w-48 shrink-0">
					<DenteSelect
						value={sortOrder}
						onChange={(val) => {
							if (val === "default" || val === "fefo" || val === "discrepancy" || val === "name") {
								onSortOrderChange(val);
							}
						}}
						ariaLabel="Сортировка позиций"
						options={[
							{ value: "default", label: "По умолчанию" },
							{ value: "fefo", label: "Сначала истекающие (FEFO)" },
							{ value: "discrepancy", label: "По сумме расхождения" },
							{ value: "name", label: "По наименованию" },
						]}
					/>
				</div>
			</div>

			<div className="flex items-center gap-2 shrink-0">
				<DenteButton
					variant="secondary"
					size="sm"
					leftIcon={<CheckCircle2 strokeWidth={1.75} />}
					onClick={onAutofillFactByBook}
					title="Приравнять фактическое количество к учетному (все совпадают с учётом)"
					data-testid="btn-match-all-book-quantities"
				>
					Все совпадают с учётом
				</DenteButton>

				{totals.expiredItemsCount > 0 && (
					<DenteButton
						variant="destructive"
						size="sm"
						leftIcon={<PackageX strokeWidth={1.75} />}
						onClick={handleWriteoff}
						title="Сформировать акт списания просроченных материалов"
						data-testid="btn-create-audit-writeoff"
					>
						Акт списания просрочки ({totals.expiredItemsCount})
					</DenteButton>
				)}
			</div>
		</div>
	);
};

export default WarehouseInventoryToolbar;
