/**
 * apps/web/src/components/catalog/pricelist/PricelistStudioHeader.tsx
 *
 * Шапка канонической студии прейскуранта DENTE CRM.
 * Декомпозирован строго по Мандату 8b (лимит строк <= 150).
 */

import React from "react";
import { Download, Layers, Percent, Plus, Printer, SlidersHorizontal, Upload, X } from "lucide-react";
import { countLabel } from "../../../lib/russianPlural";
import {
	DenteButton,
	DenteDropdownMenu,
	DenteHiddenFileInput,
	type DenteDropdownMenuItem,
} from "../../ui";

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
	const mobilePositionsLabel = countLabel(
		activeItems,
		"позиция",
		"позиции",
		"позиций",
	);
	const mobileMoreItems: DenteDropdownMenuItem[] = [
		{
			id: "import-csv",
			label: "Импорт из CSV",
			icon: <Upload className="w-4 h-4" strokeWidth={1.75} />,
			onSelect: () => fileInputRef.current?.click(),
			testId: "studio-mobile-import-btn",
		},
		{
			id: "print-a4",
			label: "Печать A4",
			icon: <Printer className="w-4 h-4" strokeWidth={1.75} />,
			onSelect: onPrintA4,
			testId: "studio-mobile-print-btn",
		},
		{
			id: "export-csv",
			label: "Экспорт в CSV",
			icon: <Download className="w-4 h-4" strokeWidth={1.75} />,
			onSelect: onExportCsv,
			testId: "studio-mobile-export-btn",
		},
		...(onOpenBulkAdjust
			? [
					{
						id: "bulk-adjust",
						label: selectedCount > 0 ? `Индексация (${selectedCount})` : "Индексация цен",
						icon: <Percent className="w-4 h-4" strokeWidth={1.75} />,
						onSelect: onOpenBulkAdjust,
						testId: "studio-mobile-bulk-adjust-btn",
					},
				]
			: []),
	];
	return (
		<header className="pricelist-studio-header">
			<div className="pricelist-header-brand">
				<div className="pricelist-header-icon-box">
					<Layers size={20} />
				</div>
				<div className="min-w-0">
					<h2 className="pricelist-header-title" aria-label="Прейскурант услуг клиники">
						<span aria-hidden="true" className="max-md:hidden">Прейскурант услуг клиники</span>
						<span aria-hidden="true" className="md:hidden">Прейскурант</span>
					</h2>
					<div
						className="pricelist-header-subtitle"
						aria-label={`${clinicName ? `${clinicName} · ` : ""}${activeCountLabel}${showAvgMargin ? ` · Средняя маржа ${avgMarginPercent}%` : ""}`}
					>
						{clinicName ? <span className="hidden md:inline">{clinicName} · </span> : null}
						<span aria-hidden="true" className="hidden md:inline">
							{activeCountLabel}
							{showAvgMargin ? ` · Средняя маржа ${avgMarginPercent}%` : ""}
						</span>
						<span aria-hidden="true" className="md:hidden">
							{mobilePositionsLabel}{showAvgMargin ? ` · Маржа ${avgMarginPercent}%` : ""}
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
				<div className="hidden md:flex items-center gap-2">
					<DenteButton
						variant="secondary"
						size="md"
						onClick={() => fileInputRef.current?.click()}
						title="Импорт из CSV"
						leftIcon={<Upload className="w-4 h-4" />}
					>
						Импорт
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onPrintA4}
						title="Печать официального бланка прейскуранта А4"
						leftIcon={<Printer className="w-4 h-4" />}
					>
						Печать A4
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onExportCsv}
						title="Экспорт в CSV"
						leftIcon={<Download className="w-4 h-4" />}
					>
						Экспорт
					</DenteButton>
					{onOpenBulkAdjust && (
						<DenteButton
							variant="secondary"
							size="md"
							onClick={onOpenBulkAdjust}
							data-testid="studio-bulk-adjust-btn"
							title="Массовая индексация цен"
							leftIcon={<Percent className="w-4 h-4 text-[var(--primary-text)]" />}
						>
							{selectedCount > 0 ? `Индексация (${selectedCount})` : "Индексация цен"}
						</DenteButton>
					)}
					<DenteButton
						variant="primary"
						size="md"
						clinicalAutonomy
						className="shrink-0"
						onClick={onOpenCreate}
						aria-label="Добавить услугу"
						title="Добавить услугу"
						data-testid="studio-create-service-btn"
						leftIcon={<Plus className="w-4 h-4" />}
					>
						Добавить услугу
					</DenteButton>
				</div>
				<div className="md:hidden">
					<DenteDropdownMenu
						title="Действия с прейскурантом"
						align="end"
						testId="pricelist-mobile-more-menu"
						items={mobileMoreItems}
						trigger={
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								className="min-h-[44px] h-11 px-3 shrink-0"
								data-testid="pricelist-mobile-more-btn"
								aria-label="Ещё действия с прейскурантом"
								leftIcon={<SlidersHorizontal className="w-4 h-4" />}
							>
								Ещё
							</DenteButton>
						}
					/>
				</div>
				<DenteButton
					variant="ghost"
					size="md"
					className="max-md:w-11 max-md:min-w-[44px] max-md:h-11 max-md:min-h-[44px] shrink-0"
					onClick={onClose}
					aria-label="Закрыть"
					leftIcon={<X className="w-4 h-4" />}
				/>
			</div>
		</header>
	);
};
