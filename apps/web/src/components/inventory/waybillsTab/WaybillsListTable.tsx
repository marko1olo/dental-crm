import { Plus, Truck } from "lucide-react";
import type React from "react";
import { DenteBadge, DenteButton, DenteCard, DenteEmptyState, DenteMoney } from "../../ui/index.js";
import type { WaybillsListTableProps } from "./types.js";

export const WaybillsListTable: React.FC<WaybillsListTableProps> = ({
	waybills,
	totalWaybillsCount,
	selectedWaybillId,
	isCreatingNew,
	onSelectWaybill,
	onStartCreateNew,
}) => {
	return (
		<div className="border border-[var(--line)] rounded-xl bg-[var(--paper)] flex flex-col overflow-hidden">
			<div className="p-2.5 border-b border-[var(--line)] bg-[var(--paper-soft)] font-semibold text-xs text-[var(--ink-muted)] flex items-center justify-between">
				<span>Накладные ({waybills.length})</span>
				<span className="text-[11px] font-normal">Сортировка: новые</span>
			</div>

			<div className="flex-1 overflow-y-auto p-1.5 flex flex-col gap-1.5">
				{waybills.length === 0 ? (
					<div className="flex-1 flex items-center justify-center" data-testid="waybills-empty-state">
							<DenteEmptyState
								icon={<Truck className="w-10 h-10 text-[var(--primary-text)] opacity-50" strokeWidth={1.5} />}
								title={
									totalWaybillsCount === 0
										? "Накладных пока нет"
										: "Накладные по запросу не найдены"
								}
								description={
									totalWaybillsCount === 0
										? "Принятые поставки появятся здесь."
										: "Попробуйте изменить поисковый запрос."
								}
							>
								{totalWaybillsCount === 0 ? (
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />}
										onClick={onStartCreateNew}
										data-testid="btn-empty-create-waybill"
									>
										Принять накладную
									</DenteButton>
								) : null}
							</DenteEmptyState>
						</div>
					) : (
						waybills.map((wb) => {
							const isSelected = selectedWaybillId === wb.id && !isCreatingNew;
							const isPosted = wb.status === "posted";
							const trimmedWaybillNumber = wb.waybillNumber.trim();

							return (
								<DenteCard
									key={wb.id}
									interactive
									padding="sm"
									role="button"
									tabIndex={0}
									onClick={() => onSelectWaybill(wb)}
									onKeyDown={(e) => {
										if (e.key === "Enter" || e.key === " ") {
											e.preventDefault();
											onSelectWaybill(wb);
										}
									}}
									className={`cursor-pointer text-xs ${
										isSelected
											? "border-[var(--teal-border)] bg-[var(--teal-surface)]"
											: ""
									}`}
									data-testid={`waybill-item-${wb.id}`}
								>
									<div className="flex items-center justify-between gap-1 mb-1">
										<span className="font-semibold truncate text-[var(--ink)]">
											{trimmedWaybillNumber ? `№ ${trimmedWaybillNumber}` : "Без номера"}
										</span>
										<DenteBadge tone={isPosted ? "success" : "warning"}>
											{isPosted ? "Проведена" : "Черновик"}
										</DenteBadge>
									</div>
								<div className="text-[var(--ink-muted)] truncate">
									{wb.supplier.name}
								</div>
								<div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)] mt-1">
									<span>{wb.receiptDate}</span>
									<DenteMoney
										kopecks={wb.totals.totalCostKopecks}
										className="font-semibold text-[var(--ink)]"
									/>
								</div>
							</DenteCard>
						);
					})
				)}
			</div>
		</div>
	);
};
