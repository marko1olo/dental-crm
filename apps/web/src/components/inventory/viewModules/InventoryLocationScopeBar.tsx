import React, { useMemo } from "react";
import { Armchair, Building2, Layers, Package } from "lucide-react";
import type { Chair } from "@dental/shared";
import { DenteEmptyState, DenteSegmented, DenteSelect } from "../../ui/index.js";
import type {
	InventoryLocationScopeCounts,
	InventoryStockLocationFilter,
} from "./useInventoryLocationScope.js";

export interface InventoryLocationScopeBarProps {
	readonly locationScope: InventoryStockLocationFilter;
	readonly onChangeLocationScope: (next: InventoryStockLocationFilter) => void;
	readonly counts: InventoryLocationScopeCounts;
	readonly chairs: readonly Chair[];
	readonly selectedChairId: string;
	readonly onChangeSelectedChairId: (chairId: string) => void;
	readonly showChairSelector: boolean;
	readonly isLoadError?: boolean | undefined;
	readonly className?: string | undefined;
}

export const InventoryLocationScopeBar: React.FC<InventoryLocationScopeBarProps> = ({
	locationScope,
	onChangeLocationScope,
	counts,
	chairs,
	selectedChairId,
	onChangeSelectedChairId,
	showChairSelector,
	isLoadError = false,
	className = "",
}) => {
	const chairOptions = useMemo(
		() => [
			{ value: "all", label: "Все кресла" },
			...chairs.map((chair) => ({
				value: chair.id,
				label: chair.room ? `${chair.name} (${chair.room})` : chair.name,
			})),
		],
		[chairs],
	);

	return (
		<div
			className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[var(--paper)] border-b border-[var(--line)] shrink-0 max-w-full ${className}`}
			data-testid="inventory-location-scope-bar"
		>
			<div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
				<DenteSegmented<InventoryStockLocationFilter>
					size="sm"
					value={locationScope}
					onChange={onChangeLocationScope}
					ariaLabel="Разрез хранения материалов"
					options={[
						{
							value: "all",
							label: "Весь запас",
							shortLabel: "Все",
							icon: <Layers strokeWidth={1.75} />,
							count: isLoadError ? "—" : counts.allCount,
							testId: "inventory-scope-all",
						},
						{
							value: "main",
							label: "Главный склад",
							shortLabel: "Главный",
							icon: <Building2 strokeWidth={1.75} />,
							count: isLoadError ? "—" : counts.mainCount,
							testId: "inventory-scope-main",
						},
						{
							value: "chairside",
							label: "У кресел",
							shortLabel: "У кресел",
							icon: <Armchair strokeWidth={1.75} />,
							count: isLoadError ? "—" : counts.chairsideCount,
							testId: "inventory-scope-chairside",
						},
					]}
				/>

				{showChairSelector ? (
					<div className="w-56 max-w-full shrink-0">
						<DenteSelect
							value={selectedChairId}
							onChange={onChangeSelectedChairId}
							options={chairOptions}
							ariaLabel="Фильтр по креслу"
							testId="inventory-chair-filter-select"
						/>
					</div>
				) : null}
			</div>

			{locationScope === "chairside" ? (
				<span className="text-xs text-[var(--ink-muted)] leading-4">
					Автосписание по приёмам и мини-склады у кресел
				</span>
			) : null}
		</div>
	);
};

export interface InventoryScopedEmptyStateProps {
	readonly locationScope: InventoryStockLocationFilter;
	readonly totalClinicItems: number;
	readonly onResetScope: () => void;
}

export const InventoryScopedEmptyState: React.FC<InventoryScopedEmptyStateProps> = ({
	locationScope,
	totalClinicItems,
	onResetScope,
}) => {
	const isChairside = locationScope === "chairside";
	return (
		<div
			className="flex-1 flex items-center justify-center p-4"
			data-testid="inventory-location-empty-state"
		>
			<DenteEmptyState
				icon={<Package className="w-10 h-10" strokeWidth={1.5} />}
				title={
					isChairside
						? "У кресел пока нет выделенных партий"
						: "На главном складе нет выделенных партий"
				}
				description={
					isChairside
						? `В общем запасе клиники числится ${totalClinicItems} поз. Вы можете вернуться ко всему складу или распределять партии по кабинетам при оприходовании и списании по техкарте.`
						: `В общем запасе клиники числится ${totalClinicItems} поз., сейчас все активные партии распределены у кресел.`
				}
				actionLabel="Показать весь склад"
				onAction={onResetScope}
			/>
		</div>
	);
};
