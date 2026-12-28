import { Package, ShieldAlert } from "lucide-react";
import React from "react";
import { DenteEmptyState, ResponsiveModalSurface } from "../ui/index.js";
import { BatchTrackingFilterBar } from "./batchTrackingModules/BatchTrackingFilterBar.js";
import { BatchTrackingItemCard } from "./batchTrackingModules/BatchTrackingItemCard.js";
import type { WarehouseBatchTrackingModalProps } from "./batchTrackingModules/batchTrackingTypes.js";
import { useWarehouseBatchData } from "./batchTrackingModules/useWarehouseBatchData.js";

export type { WarehouseBatchTrackingModalProps } from "./batchTrackingModules/batchTrackingTypes.js";

/**
 * Модальное окно партионного учёта FEFO (First Expired, First Out)
 * по СанПиН 3.3686-21 и Мандатам 8e, 8n (лимит <= 120 строк).
 * Гарантирует списание партий с минимальным остаточным сроком годности.
 */
export const WarehouseBatchTrackingModal: React.FC<
	WarehouseBatchTrackingModalProps
> = ({
	isOpen,
	onClose,
	items,
	selectedItem,
	onDeductBatch,
	onReceiveBatch,
	onWriteOffExpired,
}) => {
	const {
		searchQuery,
		setSearchQuery,
		activeFilter,
		setActiveFilter,
		selectedTargetItem,
		setSelectedTargetItem,
		filteredBatches,
		stats,
	} = useWarehouseBatchData(items, selectedItem);

	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Партионный учёт и контроль сроков"
			subtitle="Приоритетный отпуск серий с минимальным остаточным сроком"
			size="lg"
			testId="warehouse-batch-tracking-modal"
			footer={
				<div className="flex items-center gap-2 text-xs text-[var(--ink-muted)] w-full">
					<ShieldAlert className="w-4 h-4 text-[var(--primary)] shrink-0" strokeWidth={1.75} />
					<span>
						Партии по сроку: при отпуске материалов система предлагает партию с ближайшим сроком.
					</span>
				</div>
			}
		>
			<div className="flex flex-col gap-3">
				<BatchTrackingFilterBar
					searchQuery={searchQuery}
					onSearchChange={setSearchQuery}
					activeFilter={activeFilter}
					onFilterChange={setActiveFilter}
					stats={stats}
					hasTargetItem={Boolean(selectedTargetItem)}
					onResetTargetItem={() => setSelectedTargetItem(null)}
				/>
				<div className="flex flex-col gap-2 min-h-[240px]">
					{filteredBatches.length === 0 ? (
						<DenteEmptyState
							icon={<Package className="w-10 h-10 opacity-40" strokeWidth={1.5} />}
							title="Партии по выбранным критериям не найдены"
							description="Измените фильтр или поисковый запрос."
						/>
					) : (
						<div className="flex flex-col gap-2">
							{filteredBatches.map((batch) => (
								<BatchTrackingItemCard
									key={`${batch.item.id}-${batch.lotNumber}`}
									batch={batch}
									onDeductBatch={onDeductBatch}
									onReceiveBatch={onReceiveBatch}
									onWriteOffExpired={onWriteOffExpired}
								/>
							))}
						</div>
					)}
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};

export default WarehouseBatchTrackingModal;
