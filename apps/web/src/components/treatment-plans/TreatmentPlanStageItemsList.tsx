import React from "react";
import { Package, Plus } from "lucide-react";
import type { TreatmentPlanDoctorOption, TreatmentPlanItem, TreatmentPlanStage } from "./types";
import { isMicroConsumable } from "./treatmentPlanConsumables";
import { TreatmentPlanStageItemRow } from "./TreatmentPlanStageItemRow";
import { DenteButton } from "../ui/DenteButton";

export interface TreatmentPlanStageItemsListProps {
	readonly stage: TreatmentPlanStage;
	readonly doctors?: readonly TreatmentPlanDoctorOption[] | undefined;
	readonly showMicroConsumables: boolean;
	readonly setShowMicroConsumables: React.Dispatch<React.SetStateAction<boolean>>;
	readonly onAddItem?: ((stage: TreatmentPlanStage) => void) | undefined;
	readonly onAssignItemDoctor?: ((itemId: string, doctorId: string | null, doctorName: string | null, doctorSpecialty: string | null) => void) | undefined;
	readonly onUpdateItemQuantity?: ((itemId: string, newQty: number) => void) | undefined;
	readonly onUpdateItemPrice?: ((itemId: string, newPriceRub: number) => void) | undefined;
	readonly onUpdateItem?: ((updatedItem: TreatmentPlanItem) => void) | undefined;
	readonly onRemoveItem?: ((itemId: string) => void) | undefined;
	readonly onOpenLabOrder?: ((teeth?: number[], options?: Record<string, unknown>) => void) | undefined;
	readonly onOneClickLabOrder?: ((teeth?: number[]) => void) | undefined;
}

export const TreatmentPlanStageItemsList: React.FC<TreatmentPlanStageItemsListProps> = (props) => {
	const { stage, doctors, showMicroConsumables, setShowMicroConsumables, onAddItem, onAssignItemDoctor, onUpdateItemQuantity, onUpdateItemPrice, onUpdateItem, onRemoveItem, onOpenLabOrder, onOneClickLabOrder } = props;

	if (stage.items.length === 0) {
		return (
			<div className="py-8 px-4 text-center text-xs text-[var(--ink-muted,#64748b)] flex flex-col items-center justify-center gap-2">
				<Package size={24} className="text-[var(--ink-muted,#64748b)] opacity-40" />
				<span className="font-semibold text-[var(--ink,#0f172a)]">В этом этапе пока нет процедур</span>
				<span className="text-[11px] text-[var(--ink-muted,#64748b)] max-w-sm">Назначьте процедуры из клинического каталога или примените готовый пакет СтАР</span>
				{onAddItem && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onAddItem(stage)}
						className="mt-2 max-md:min-h-[44px] !text-[var(--primary-text)] !bg-[var(--primary-soft)] !border-[var(--primary)]/30"
						data-testid={`stage-${stage.stageNumber}-empty-add-item-btn`}
						leftIcon={<Plus className="w-3.5 h-3.5" />}
					>
						Добавить услугу в этап
					</DenteButton>
				)}
			</div>
		);
	}

	const microConsumables = stage.items.filter(isMicroConsumable);
	const displayItems = showMicroConsumables ? stage.items : stage.items.filter((it) => !isMicroConsumable(it));

	return (
		<div className="divide-y divide-[var(--line,#e2e8f0)]">
			{displayItems.map((item, idx) => (
				<TreatmentPlanStageItemRow
					key={item.id || idx} item={item} doctors={doctors} onAssignDoctor={onAssignItemDoctor}
					onOpenLabOrder={onOpenLabOrder ? (teeth, opts) => onOpenLabOrder(teeth, { stageId: stage.id, stageNumber: stage.stageNumber, stageTitle: stage.title, doctorId: stage.assignedDoctorId ?? stage.doctorId, doctorName: stage.assignedDoctorName ?? stage.doctorName, ...opts }) : undefined}
					onOneClickLabOrder={onOneClickLabOrder} onUpdateItemQuantity={onUpdateItemQuantity} onUpdateItemPrice={onUpdateItemPrice} onUpdateItem={onUpdateItem} onRemoveItem={onRemoveItem}
				/>
			))}
			{onAddItem && (
				<div className="px-4 py-2 bg-[var(--paper-soft,#f8fafc)] border-t border-[var(--line,#e2e8f0)] flex items-center justify-between text-xs">
					<span className="text-[12px] text-[var(--ink-muted,#64748b)] font-medium">Добавить процедуру или пакет в этот этап:</span>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onAddItem(stage)}
						className="max-md:min-h-[44px] !text-[var(--primary-text)] !bg-[var(--primary-soft)] !border-[var(--primary)]/30"
						data-testid={`stage-${stage.stageNumber}-add-item-btn`}
						leftIcon={<Plus className="w-3.5 h-3.5" />}
					>
						Услуга
					</DenteButton>
				</div>
			)}
			{microConsumables.length > 0 && (
				<div className="px-4 py-2 bg-[var(--paper-soft,#f8fafc)] flex items-center justify-between text-xs text-[var(--ink-muted,#64748b)] border-t border-[var(--line,#e2e8f0)]">
					<span>Сопутствующие микро-расходники ({microConsumables.length} поз.: валики, салфетки, перчатки, слюноотсосы) включены в процедуры</span>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => setShowMicroConsumables((prev) => !prev)}
						className="!h-7 !text-[var(--primary-text)] font-bold ml-auto"
					>
						{showMicroConsumables ? "Скрыть" : "Показать"}
					</DenteButton>
				</div>
			)}
		</div>
	);
};
