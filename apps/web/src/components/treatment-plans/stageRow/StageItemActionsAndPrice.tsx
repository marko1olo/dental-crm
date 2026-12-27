import React from "react";
import { Lock, Trash2 } from "lucide-react";
import type { TreatmentPlanItem } from "../types";
import { formatPlanPriceRub } from "../planPricing";
import { StageItemLabOrderButtons } from "./StageItemLabOrderButtons";
import { useWorkspaceProfile } from "../../../hooks/useWorkspaceProfile";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { DenteButton } from "../../ui/DenteButton";

export interface StageItemActionsAndPriceProps {
	readonly item: TreatmentPlanItem;
	readonly isLabOrderEligible: boolean;
	readonly catalogPrice?: number | undefined;
	readonly itemUnitPrice: number;
	readonly hasPriceDrift: boolean;
	readonly onOpenLabOrder?: ((teeth?: number[], options?: Record<string, unknown>) => void) | undefined;
	readonly onOneClickLabOrder?: ((teeth?: number[]) => void) | undefined;
	readonly onUpdateItemQuantity?: ((itemId: string, newQty: number) => void) | undefined;
	readonly onRemoveItem?: ((itemId: string) => void) | undefined;
}

export const StageItemActionsAndPrice: React.FC<StageItemActionsAndPriceProps> = ({
	item,
	isLabOrderEligible,
	catalogPrice,
	itemUnitPrice,
	hasPriceDrift,
	onOpenLabOrder,
	onOneClickLabOrder,
	onUpdateItemQuantity,
	onRemoveItem,
}) => {
	const { hasDentalLab } = useWorkspaceProfile();
	const showLabButtons = isLabOrderEligible && (hasDentalLab !== false || isDemoShowcaseMode());

	return (
		<div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0 pt-1 sm:pt-0 flex-wrap sm:flex-nowrap">
			{showLabButtons && (
				<StageItemLabOrderButtons
					item={item}
					onOpenLabOrder={onOpenLabOrder}
					onOneClickLabOrder={onOneClickLabOrder}
				/>
			)}

			{onUpdateItemQuantity ? (
				<div className="flex items-center border border-[var(--line,#e2e8f0)] rounded-lg bg-[var(--paper-soft,#f8fafc)] p-0.5 gap-0.5">
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => onUpdateItemQuantity(item.id, Math.max(1, (item.quantity || 1) - 1))}
						className="!h-5 !w-5 !px-0 text-xs font-bold"
						title="Уменьшить количество"
						data-testid={`dec-qty-${item.id}`}
					>
						-
					</DenteButton>
					<span className="text-[11px] font-mono font-bold px-1.5 text-[var(--ink,#0f172a)] min-w-[18px] text-center">
						{item.quantity || 1}
					</span>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => onUpdateItemQuantity(item.id, (item.quantity || 1) + 1)}
						className="!h-5 !w-5 !px-0 text-xs font-bold"
						title="Увеличить количество"
						data-testid={`inc-qty-${item.id}`}
					>
						+
					</DenteButton>
				</div>
			) : (item.quantity || 1) > 1 ? (
				<span className="text-[11px] font-mono font-bold text-[var(--muted,#64748b)] px-1.5 py-0.5 rounded bg-[var(--paper-soft,#f8fafc)] border border-[var(--line,#e2e8f0)]">
					×{item.quantity}
				</span>
			) : null}

			<div className="text-right flex flex-col items-end gap-0.5">
				{hasPriceDrift && catalogPrice !== undefined && (
					<div
						className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--paper-soft)] text-[var(--ink)] border border-[var(--line)] whitespace-nowrap"
						data-testid={`price-drift-badge-${item.id}`}
						title="Цены утвержденного плана зафиксированы и не меняются при обновлении каталога"
					>
						<Lock size={10} className="text-teal-600 dark:text-teal-400 shrink-0" />
						<span>
							В прайсе: {Math.round(catalogPrice).toLocaleString("ru-RU")} ₽ · В плане зафиксировано: {Math.round(itemUnitPrice).toLocaleString("ru-RU")} ₽
						</span>
					</div>
				)}

				<span
					className={`text-xs font-bold font-mono ${
						item.requiresManualPricing || (item.priceRub || 0) === 0
							? "text-amber-600 dark:text-amber-400"
							: "text-[var(--ink,#0f172a)]"
					}`}
				>
					{formatPlanPriceRub(item.priceRub)}
				</span>
				{(item.discountRub || 0) > 0 && (
					<div className="dente-money text-[10px] text-emerald-600 dark:text-emerald-400 font-sans tabular-nums">
						Скидка: −{(item.discountRub || 0).toLocaleString("ru-RU")} ₽
					</div>
				)}
			</div>

			{onRemoveItem && (
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => onRemoveItem(item.id)}
					className="!h-7 !w-7 max-md:!h-11 max-md:!w-11 !px-0 text-[var(--ink-muted)] hover:text-rose-600 hover:bg-rose-500/10 shrink-0"
					title={`Удалить процедуру «${item.name}» из этапа`}
					aria-label={`Удалить процедуру «${item.name}»`}
					data-testid={`remove-item-${item.id}`}
					leftIcon={<Trash2 className="w-3.5 h-3.5" />}
				/>
			)}
		</div>
	);
};
