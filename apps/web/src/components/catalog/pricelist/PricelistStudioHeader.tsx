/**
 * apps/web/src/components/catalog/pricelist/PricelistStudioHeader.tsx
 *
 * Шапка канонической студии прейскуранта DENTE CRM.
 * Декомпозирован строго по Мандату 8b (лимит строк <= 150).
 */

import React from "react";
import { Download, Layers, Percent, Plus, Printer, Upload, X } from "lucide-react";
import { countLabel } from "../../../lib/russianPlural";
import { DenteButton, DenteHiddenFileInput } from "../../ui";

export interface PricelistStudioHeaderProps {
	readonly clinicName: string;
	readonly activeItems: number;
	readonly avgMarginPercent: number;
	readonly hasAvgMargin?: boolean | undefined;
	readonly fileInputRef: React.RefObject<HTMLInputElement | null>;
	readonly onImportFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
	readonly onPrintA4: () => void;
	readonly onExportCsv: () => void;
	readonly onOpenBulkAdjust?: (() => void) | undefined;
	readonly selectedCount?: number | undefined;
	readonly onOpenCreate: () => void;
	readonly onClose: () => void;
}

export const PricelistStudioHeader: React.FC<PricelistStudioHeaderProps> = ({
	clinicName,
	activeItems,
	avgMarginPercent,
	hasAvgMargin,
	fileInputRef,
	onImportFileChange,
	onPrintA4,
	onExportCsv,
	onOpenBulkAdjust,
	selectedCount = 0,
	onOpenCreate,
	onClose,
}) => {
	const showAvgMargin = hasAvgMargin ?? avgMarginPercent > 0;
	const activeCountLabel = countLabel(
		activeItems,
		"активная позиция",
		"активные позиции",
		"активных позиций",
	);
	return (
		<header className="pricelist-studio-header">
			<div className="pricelist-header-brand">
				<div className="pricelist-header-icon-box">
					<Layers size={22} />
				</div>
				<div>
					<h2 className="pricelist-header-title">Прейскурант услуг клиники</h2>
					<div className="pricelist-header-subtitle">
						{clinicName ? <span className="hidden sm:inline">{clinicName} · </span> : null}
						<span className="hidden sm:inline">
							{activeCountLabel}
							{showAvgMargin ? ` · Средняя маржа ${avgMarginPercent}%` : ""}
						</span>
						<span className="sm:hidden">
							{activeItems} поз.{showAvgMargin ? ` · Маржа ${avgMarginPercent}%` : ""}
						</span>
					</div>
				</div>
			</div>
			<div className="pricelist-header-actions">
				<DenteHiddenFileInput
					ref={fileInputRef}
					accept=".csv,.txt"
					onChange={onImportFileChange}
				/>
				<DenteButton
					variant="secondary"
					size="md"
					onClick={() => fileInputRef.current?.click()}
					title="Импорт из CSV"
					leftIcon={<Upload className="w-4 h-4" />}
				>
					<span className="hidden sm:inline">Импорт</span>
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onPrintA4}
					title="Печать официального бланка прейскуранта А4"
					leftIcon={<Printer className="w-4 h-4" />}
				>
					<span className="hidden sm:inline">Печать A4</span>
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onExportCsv}
					title="Экспорт в CSV"
					leftIcon={<Download className="w-4 h-4" />}
				>
					<span className="hidden sm:inline">Экспорт</span>
				</DenteButton>
				{onOpenBulkAdjust && (
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onOpenBulkAdjust}
						data-testid="studio-bulk-adjust-btn"
						title="Массовая индексация цен"
						leftIcon={<Percent className="w-4 h-4 text-[var(--primary)]" />}
					>
						<span className="hidden sm:inline">
							{selectedCount > 0 ? `Индексация (${selectedCount})` : "Индексация цен"}
						</span>
					</DenteButton>
				)}
				<DenteButton
					variant="primary"
					size="md"
					clinicalAutonomy
					className="max-sm:w-11 max-sm:min-w-[44px] max-sm:px-0 max-sm:gap-0 shrink-0"
					onClick={onOpenCreate}
					aria-label="Добавить услугу"
					title="Добавить услугу"
					data-testid="studio-create-service-btn"
					leftIcon={<Plus className="w-4 h-4" />}
				>
					<span className="hidden sm:inline">Добавить услугу</span>
				</DenteButton>
				<DenteButton
					variant="ghost"
					size="md"
					onClick={onClose}
					aria-label="Закрыть"
					leftIcon={<X className="w-4 h-4" />}
				/>
			</div>
		</header>
	);
};
