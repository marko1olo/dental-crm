/**
 * apps/web/src/components/catalog/pricelist/PricelistStudioHeader.tsx
 *
 * Шапка канонической студии прейскуранта DENTE CRM.
 * Декомпозирован строго по Мандату 8b (лимит строк <= 150).
 */

import React from "react";
import { Download, Layers, Plus, Printer, Upload, X } from "lucide-react";
import { DenteButton } from "../../ui";

export interface PricelistStudioHeaderProps {
	readonly clinicName: string;
	readonly activeItems: number;
	readonly avgMarginPercent: number;
	readonly fileInputRef: React.RefObject<HTMLInputElement | null>;
	readonly onImportFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
	readonly onPrintA4: () => void;
	readonly onExportCsv: () => void;
	readonly onOpenCreate: () => void;
	readonly onClose: () => void;
}

export const PricelistStudioHeader: React.FC<PricelistStudioHeaderProps> = ({
	clinicName,
	activeItems,
	avgMarginPercent,
	fileInputRef,
	onImportFileChange,
	onPrintA4,
	onExportCsv,
	onOpenCreate,
	onClose,
}) => {
	return (
		<header className="pricelist-studio-header">
			<div className="pricelist-header-brand">
				<div className="pricelist-header-icon-box">
					<Layers size={22} />
				</div>
				<div>
					<h2 className="pricelist-header-title">Прейскурант услуг клиники</h2>
					<div className="pricelist-header-subtitle">
						<span className="hidden sm:inline">{clinicName} · </span>
						{activeItems} активных позиций
						<span className="hidden sm:inline"> · Средняя маржа {avgMarginPercent}%</span>
					</div>
				</div>
			</div>
			<div className="pricelist-header-actions">
				<input
					type="file"
					ref={fileInputRef}
					accept=".csv,.txt"
					style={{ display: "none" }}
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
				<DenteButton
					variant="primary"
					size="md"
					clinicalAutonomy
					className="hidden sm:inline-flex"
					onClick={onOpenCreate}
					leftIcon={<Plus className="w-4 h-4" />}
				>
					Добавить услугу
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
