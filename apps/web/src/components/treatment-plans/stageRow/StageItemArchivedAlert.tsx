import React from "react";
import { Archive, Check, RefreshCw } from "lucide-react";
import type { TreatmentPlanItem } from "../types";
import { DenteButton } from "../../ui/DenteButton";

export interface StageItemArchivedAlertProps {
	readonly item: TreatmentPlanItem;
	readonly catalogPrice?: number | undefined;
	readonly onKeepAgreedPrice?: ((itemId: string) => void) | undefined;
	readonly onReplaceWithCatalogItem?: ((itemId: string, newCatalogPriceRub?: number) => void) | undefined;
	readonly onUpdateItem?: ((updatedItem: TreatmentPlanItem) => void) | undefined;
}

export const StageItemArchivedAlert: React.FC<StageItemArchivedAlertProps> = ({
	item,
	catalogPrice,
	onKeepAgreedPrice,
	onReplaceWithCatalogItem,
	onUpdateItem,
}) => {
	const handleKeepAgreedPrice = () => {
		onKeepAgreedPrice?.(item.id);
		if (onUpdateItem) {
			onUpdateItem({
				...item,
				isPriceLocked: true,
				isArchivedInCatalog: true,
				archivedResolution: "keep_agreed_price",
				requiresManualPricing: false,
			});
		}
	};

	const handleReplaceWithCatalog = () => {
		onReplaceWithCatalogItem?.(item.id, catalogPrice);
		if (onUpdateItem && catalogPrice !== undefined) {
			onUpdateItem({
				...item,
				priceRub: catalogPrice,
				unitPriceRub: catalogPrice,
				isArchivedInCatalog: false,
				archivedResolution: "replace_from_catalog",
				requiresManualPricing: false,
			});
		}
	};

	return (
		<div
			className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-xl border bg-amber-500/10 border-amber-500/30 text-amber-950 dark:text-amber-100 text-xs mt-1"
			data-testid={`archived-service-alert-${item.id}`}
		>
			<div className="flex items-center gap-2 min-w-0">
				<Archive size={15} className="text-amber-600 dark:text-amber-400 shrink-0" />
				<div className="min-w-0">
					<span className="font-bold text-amber-900 dark:text-amber-200 block">
						Услуга архивирована в каталоге
					</span>
					<span className="text-[11px] text-amber-800/80 dark:text-amber-300/80 truncate block">
						Позиция выведена из действующего прайса клиники. План лечения доступен.
					</span>
				</div>
			</div>

			<div className="flex items-center gap-1.5 shrink-0 flex-wrap">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={handleKeepAgreedPrice}
					className="sm:!h-7 !text-emerald-800 dark:!text-emerald-200 !bg-emerald-500/20 !border-emerald-500/30 shrink-0"
					title="Выполнить процедуру по согласованной цене плана без изменения сметы"
					data-testid={`keep-agreed-price-btn-${item.id}`}
					leftIcon={<Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />}
				>
					Выполнить по согласованной цене
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					onClick={handleReplaceWithCatalog}
					className="sm:!h-7 !text-[var(--primary-text)] !bg-[var(--primary-soft)] !border-[var(--primary)]/30 shrink-0"
					title="Заменить процедуру на актуальную услугу из прайс-листа клиники"
					data-testid={`replace-from-catalog-btn-${item.id}`}
					leftIcon={<RefreshCw className="w-3 h-3 text-[var(--primary-text)] shrink-0" />}
				>
					Заменить на актуальную из прайса
				</DenteButton>
			</div>
		</div>
	);
};
