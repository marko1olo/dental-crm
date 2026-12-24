import {
	AlertTriangle, Clock, Layers, Minus, Package, ShieldCheck, Sparkles, Syringe, Target,
} from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/index.js";
import { getExpiryTrafficLight } from "../WarehouseStockTable.js";
import { getCategoryBadge } from "../inventoryCategoryBadges.js";
import type { InventoryItem } from "../inventoryDataMappers.js";
import { getItemCategoryType } from "./types.js";

export interface MobileInventoryItemCardProps {
	readonly item: InventoryItem;
	readonly isDeducting: boolean;
	readonly onClick: () => void;
	readonly onQuickDeduct: (e: React.MouseEvent, item: InventoryItem) => void;
}

export const MobileInventoryItemCard: React.FC<MobileInventoryItemCardProps> = ({
	item, isDeducting, onClick, onQuickDeduct,
}) => {
	const catType = getItemCategoryType(item);
	const isNegativeStock = item.stockQuantity < 0;
	const isZeroStock = item.stockQuantity === 0;
	const isLowStock = !isZeroStock && !isNegativeStock && item.stockQuantity <= (item.criticalThreshold || 0);
	const trafficLight = getExpiryTrafficLight(item.expirationDate);

	let stripClass = "in-stock";
	if (isNegativeStock) stripClass = "negative";
	else if (isZeroStock) stripClass = "critical";
	else if (isLowStock) stripClass = "low-stock";

	let IconComponent = Package;
	if (catType === "anesthesia") IconComponent = Syringe;
	else if (catType === "filling") IconComponent = Sparkles;
	else if (catType === "endo") IconComponent = Target;
	else if (catType === "impression") IconComponent = Layers;
	else if (catType === "ppe") IconComponent = ShieldCheck;

	const handleRowKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
		if (e.target !== e.currentTarget) return;
		if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			onClick();
		}
	};

	return (
		<div
			className="mobile-inventory-item-row"
			role="button"
			tabIndex={0}
			aria-label={`${item.name}, остаток ${item.stockQuantity} ${item.unit || "шт."}`}
			onClick={onClick}
			onKeyDown={handleRowKeyDown}
			data-testid={`mobile-inventory-item-${item.id}`}
		>
			{stripClass !== "in-stock" && (
				<div className={`mobile-inventory-stock-strip ${stripClass}`} aria-hidden="true" />
			)}
			<div className="mobile-inventory-item-content">
				<div className="mobile-inventory-item-top-row">
					<div className={`mobile-inventory-icon-box ${catType}`}>
						<IconComponent size={18} aria-hidden="true" />
					</div>
					<div className="mobile-inventory-item-name break-words" lang="ru">{item.name}</div>
				</div>

				<div className="mobile-inventory-item-footer-row">
					<div className="mobile-inventory-item-info min-w-0">
						<div className="mobile-inventory-item-meta">
							<span>{getCategoryBadge(item.category).label}</span>
							<span>•</span>
							<span className="mobile-inventory-stock-highlight">{item.stockQuantity} {item.unit || "шт."}</span>
							{item.lotNumber && (
								<>
									<span>•</span>
									<span className="opacity-75">{item.lotNumber}</span>
								</>
							)}
						</div>

						<div className="mobile-inventory-badges-row">
							{isNegativeStock ? (
								<span className="mobile-inventory-badge critical-deficit" data-testid="badge-negative-deficit">
									<AlertTriangle size={11} aria-hidden="true" />
									<span>Овердрафт: {item.stockQuantity} {item.unit || "шт."}</span>
									<span className="hidden">Ожидает оприходования накладной ({item.stockQuantity} {item.unit || "шт."})</span>
								</span>
							) : isZeroStock ? (
								<span className="mobile-inventory-badge critical-deficit" data-testid="badge-critical-deficit">
									<AlertTriangle size={11} aria-hidden="true" />
									<span>Закончился: 0 {item.unit || "шт."} (Овердрафт)</span>
								</span>
							) : isLowStock ? (
								<span className="mobile-inventory-badge critical-warning" data-testid="badge-critical-warning">
									<AlertTriangle size={11} aria-hidden="true" />
									<span>Заканчивается: осталось {item.stockQuantity} {item.unit || "шт."}</span>
								</span>
							) : null}

							{trafficLight.status === "expired" ? (
								<span className="mobile-inventory-badge fefo-expired">
									<Clock size={11} aria-hidden="true" />
									<span>Просрочено</span>
								</span>
							) : trafficLight.status === "warning_soon" ? (
								<span className="mobile-inventory-badge fefo-warning">
									<Clock size={11} aria-hidden="true" />
									<span>Истекает скоро ({trafficLight.daysLeft} дн.)</span>
								</span>
							) : null}
						</div>
					</div>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="mobile-inventory-quick-deduct-btn shrink-0"
						loading={isDeducting}
						leftIcon={<Minus className="w-3.5 h-3.5 shrink-0 text-current" strokeWidth={1.75} aria-hidden="true" />}
						onClick={(e) => {
							e.stopPropagation();
							if (!isDeducting) {
								onQuickDeduct(e, item);
							}
						}}
						aria-label={`Списать 1 единицу ${item.name}`}
						title={`Быстро списать 1 ${item.unit || "шт."} прямо у кресла`}
						data-testid={`btn-quick-deduct-${item.id}`}
					>
						Списать
					</DenteButton>
				</div>
			</div>
		</div>
	);
};
