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
}

export const MobileInventoryHeaderBar: React.FC<MobileInventoryHeaderBarProps> = ({
	totalCount,
	lowStockCount,
	searchQuery,
	onSearchChange,
	onClearSearch,
	onOpenMdlpScanning,
	hideTitleText,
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
					{onOpenMdlpScanning && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onOpenMdlpScanning}
							className="max-md:min-h-[44px] max-md:h-11 rounded-full"
							data-testid="mobile-header-btn-mdlp"
							title="Маркированные медикаменты и Честный Знак"
						>
							Маркировка
						</DenteButton>
					)}
					<DenteBadge tone="neutral" className="mobile-inventory-kpi-badge">
						<span data-testid="mobile-inventory-total-badge">Поз: {totalCount}</span>
					</DenteBadge>
					{lowStockCount > 0 && (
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
						placeholder="Поиск материала или кода"
						aria-label="Поиск по складу"
						data-testid="mobile-inventory-search-input"
					/>
				</div>
				<DenteButton
					variant="secondary"
					size="md"
					leftIcon={<Camera strokeWidth={1.75} />}
					className="mobile-inventory-scanner-btn"
					onClick={onOpenMdlpScanning}
					aria-label="Сканировать штрихкод камерой"
					title="Сканер штрихкодов и DataMatrix"
					data-testid="mobile-inventory-camera-scanner-btn"
				/>
			</div>
		</div>
	);
};
