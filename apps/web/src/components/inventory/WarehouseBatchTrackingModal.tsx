import { Package, ShieldAlert } from "lucide-react";
import React from "react";
import { DenteButton, DenteEmptyState, ResponsiveModalSurface } from "../ui/index.js";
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
		receiveBatch,
		batchesError,
		reloadBatches,
	} = useWarehouseBatchData(items, selectedItem, isOpen);

	const handleReceiveBatch = async (
		item: typeof items[number],
		qty: number,
		lotNumber: string,
		expirationDate: string,
	) => {
		if (onReceiveBatch) {
			await onReceiveBatch(item, qty, lotNumber, expirationDate);
			reloadBatches();
			return;
		}
		await receiveBatch({
			inventoryItemId: item.id,
			quantity: qty,
			batchNumber: lotNumber,
			...(expirationDate && expirationDate !== "Не указан" ? { expirationDate } : {}),
		});
	};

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
					<ShieldAlert className="w-4 h-4 text-[var(--primary-text)] shrink-0" strokeWidth={1.75} />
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
					{batchesError ? (
						<div className="p-3 rounded-xl border border-[var(--warn-fg)]/30 bg-[var(--warn-bg)]/40 flex items-center justify-between gap-2 text-xs" role="alert">
							<span>{batchesError}</span>
							<DenteButton variant="secondary" size="sm" onClick={reloadBatches}>
								Повторить
							</DenteButton>
						</div>
					) : null}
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
									onReceiveBatch={(item, qty, lotNumber, expirationDate) => {
										void handleReceiveBatch(item, qty, lotNumber, expirationDate);
									}}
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
