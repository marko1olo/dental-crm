import React from "react";
import { Package, Minus, Plus, X } from "lucide-react";
import { useTranslation } from "../../../i18n";
import { DenteButton } from "../../ui";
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
		<div className="mobile-shift-sheet-overlay" role="dialog" aria-modal="true" data-testid="sheet-shift-consumables">
			<div className="mobile-shift-sheet-backdrop" onClick={onClose} aria-hidden="true" />
			<div className="mobile-shift-sheet-container">
				<div className="mobile-shift-sheet-handle" />
				<div className="mobile-shift-sheet-header">
					<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
						<Package size={18} className="text-[var(--primary-text)]" />
						<h3 className="mobile-shift-sheet-title">{t("nav.shiftMobileConsumablesTitle")}</h3>
					</div>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className="mobile-shift-sheet-close-btn"
						onClick={onClose}
						aria-label={t("nav.shiftMobileCloseAria")}
						leftIcon={<X className="w-4 h-4 shrink-0 text-current" />}
					/>
				</div>

				<div className="mobile-shift-sheet-body">
					<p style={{ margin: 0, fontSize: "12.5px", color: "var(--muted)", lineHeight: 1.4 }}>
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
										className="!px-2"
										onClick={() => handleAdjustConsumable(item.id, -1)}
										aria-label={t("nav.shiftMobileDecreaseAria", { name: item.name })}
										data-testid={`btn-dec-${item.id}`}
										leftIcon={<Minus className="w-3.5 h-3.5 shrink-0 text-current" />}
									/>
									<span
										style={{
											minWidth: "28px",
											textAlign: "center",
											fontSize: "13px",
											fontWeight: 700,
											color: "var(--ink)",
										}}
										data-testid={`count-${item.id}`}
									>
										{item.deductedCount}
									</span>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										className="!px-2"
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

				<div className="mobile-shift-sheet-footer" style={{ padding: "12px 18px", borderTop: "1px solid var(--line-subtle)" }}>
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
				</div>
			</div>
		</div>
	);
};
