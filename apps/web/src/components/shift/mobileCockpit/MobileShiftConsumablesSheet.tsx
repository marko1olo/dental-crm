import React from "react";
import { Package, Minus, Plus } from "lucide-react";
import { useTranslation } from "../../../i18n";
import { DenteButton, ResponsiveModalSurface } from "../../ui";
import type { MobileShiftConsumableItem } from "./types";

export interface MobileShiftConsumablesSheetProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly consumables: readonly MobileShiftConsumableItem[];
	readonly handleAdjustConsumable: (id: string, delta: number) => void;
}

export const MobileShiftConsumablesSheet: React.FC<MobileShiftConsumablesSheetProps> = ({
	isOpen,
	onClose,
	consumables,
	handleAdjustConsumable,
}) => {
	const { t } = useTranslation("nav");
	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={t("nav.shiftMobileConsumablesTitle")}
			size="sm"
			mobilePresentation="bottom-sheet"
			initialFocus="surface"
			testId="sheet-shift-consumables"
			footer={
				<DenteButton
					type="button"
					variant="primary"
					size="lg"
					className="w-full"
					onClick={onClose}
					data-testid="btn-close-consumables-sheet"
				>
					<span>{t("nav.shiftMobileDoneBtn")}</span>
				</DenteButton>
			}
		>
			<div className="flex flex-col gap-4">
				<p className="m-0 text-[12.5px] text-[var(--muted)] leading-snug">
					{t("nav.shiftMobileConsumablesDesc")}
				</p>

				<div className="mobile-shift-consumables-card" data-testid="mobile-shift-consumables-list">
					{consumables.map((item) => (
						<div key={item.id} className="mobile-shift-consumable-item" data-testid={`consumable-item-${item.id}`}>
							<div className="mobile-shift-consumable-left">
								<div className="mobile-shift-consumable-icon">
									<Package size={16} />
								</div>
								<div className="mobile-shift-consumable-text">
									<span className="mobile-shift-consumable-name">{item.name}</span>
									<span className="mobile-shift-consumable-sub">
										{t("nav.shiftMobileStockRemaining", {
											category: item.category,
											count: item.stockRemaining,
											unit: item.unitName,
										})}
									</span>
								</div>
							</div>

							<div className="mobile-shift-stepper">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									className="px-2"
									onClick={() => handleAdjustConsumable(item.id, -1)}
									aria-label={t("nav.shiftMobileDecreaseAria", { name: item.name })}
									data-testid={`btn-dec-${item.id}`}
									leftIcon={<Minus className="w-3.5 h-3.5 shrink-0 text-current" />}
								/>
								<span
									className="min-w-7 text-center text-[13px] font-bold text-[var(--ink)] tabular-nums"
									data-testid={`count-${item.id}`}
								>
									{item.deductedCount}
								</span>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									className="px-2"
									onClick={() => handleAdjustConsumable(item.id, 1)}
									aria-label={t("nav.shiftMobileIncreaseAria", { name: item.name })}
									data-testid={`btn-inc-${item.id}`}
									leftIcon={<Plus className="w-3.5 h-3.5 shrink-0 text-current" />}
								/>
							</div>
						</div>
					))}
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};
