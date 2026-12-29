import { Camera, Package, Search } from "lucide-react";
import React from "react";
import { DenteBadge, DenteButton, DenteInput } from "../../ui/index.js";

export interface MobileInventoryHeaderBarProps {
	readonly totalCount: number;
	readonly lowStockCount: number;
	readonly searchQuery: string;
	readonly onSearchChange: (q: string) => void;
	readonly onClearSearch: () => void;
	readonly onOpenMdlpScanning?: (() => void) | undefined;
	readonly hideTitleText?: boolean | undefined;
	readonly isLoadError?: boolean | undefined;
}

export const MobileInventoryHeaderBar: React.FC<MobileInventoryHeaderBarProps> = ({
	totalCount,
	lowStockCount,
	searchQuery,
	onSearchChange,
	onClearSearch,
	onOpenMdlpScanning,
	hideTitleText,
	isLoadError = false,
}) => {
	return (
		<div className="mobile-inventory-header-bar">
			<div className={`mobile-inventory-title-row ${hideTitleText ? "justify-end" : ""}`}>
				{!hideTitleText && (
					<div className="mobile-inventory-title-wrap">
						<Package size={18} strokeWidth={1.75} className="mobile-inventory-title-icon" aria-hidden="true" />
						<h1 className="mobile-inventory-title-text">Склад</h1>
					</div>
				)}

				<div className="flex items-center gap-1.5 shrink-0">
					<DenteBadge tone="neutral" className="mobile-inventory-kpi-badge">
						<span data-testid="mobile-inventory-total-badge">
							{isLoadError ? "— поз." : `${totalCount} поз.`}
						</span>
					</DenteBadge>
					{!isLoadError && lowStockCount > 0 && (
						<DenteBadge tone="warning" className="mobile-inventory-kpi-badge has-shortage">
							<span data-testid="mobile-inventory-deficit-badge">Дефицит: {lowStockCount}</span>
						</DenteBadge>
					)}
				</div>
			</div>

			<div className="mobile-inventory-search-row">
				<div className="mobile-inventory-search-wrap flex-1 min-w-0">
					<DenteInput
						type="search"
						leftIcon={<Search strokeWidth={1.75} />}
						className="mobile-inventory-search-input"
						value={searchQuery}
						onChange={(e) => onSearchChange(e.target.value)}
						onClear={onClearSearch}
						placeholder="Поиск материала"
						aria-label="Поиск по складу"
						data-testid="mobile-inventory-search-input"
					/>
				</div>
				{onOpenMdlpScanning && (
					<DenteButton
						variant="secondary"
						size="md"
						leftIcon={<Camera className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
						className="mobile-inventory-scanner-btn"
						onClick={onOpenMdlpScanning}
						aria-label="Сканировать штрихкод"
						title="Сканировать штрихкод камерой"
						data-testid="mobile-inventory-camera-scanner-btn"
					>
						Сканер
					</DenteButton>
				)}
			</div>
		</div>
	);
};
