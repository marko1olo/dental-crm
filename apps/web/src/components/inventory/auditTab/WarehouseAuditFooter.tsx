import { Check, Download, FileCode, FileSpreadsheet, PackageCheck } from "lucide-react";
import type React from "react";
import { DenteButton } from "../../ui/index.js";
import type { WarehouseInventoryCommissionMember, WarehouseInventoryStatus } from "../warehouseInventoryEngine.js";

export interface WarehouseAuditFooterProps {
	readonly toastMessage: string | null;
	readonly molFullName: string;
	readonly molPosition: string;
	readonly commission: readonly WarehouseInventoryCommissionMember[];
	readonly status: WarehouseInventoryStatus;
	readonly onExportCsv: () => void;
	readonly onExportDiscrepanciesCsv?: () => void;
	readonly onExportInv19Csv: () => void;
	readonly onExport1C: () => void;
	readonly onSave: () => void;
	readonly onApply: () => void;
}

export const WarehouseAuditFooter: React.FC<WarehouseAuditFooterProps> = ({
	toastMessage,
	molFullName,
	molPosition,
	commission,
	status,
	onExportCsv,
	onExportDiscrepanciesCsv,
	onExportInv19Csv,
	onExport1C,
	onSave,
	onApply,
}) => {
	return (
		<footer className="warehouse-inventory-footer">
			<div className="warehouse-inventory-footer-left">
				{toastMessage ? (
					<div className="text-[var(--info-fg)] font-semibold flex items-center gap-1.5">
						<Check className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						<span>{toastMessage}</span>
					</div>
				) : (
					<span>
						Ответственный сотрудник: <b>{molFullName}</b> ({molPosition}) · {commission.length === 1 ? "Комиссия: Единолично (Соло-врач)" : `Комиссия: ${commission.length} чел.`} · Статус: <b>{status}</b>
					</span>
				)}
			</div>

			<div className="warehouse-inventory-footer-right flex flex-wrap items-center gap-2">
				<DenteButton
					variant="secondary"
					size="sm"
					leftIcon={<Download strokeWidth={1.75} />}
					onClick={onExportCsv}
					title="Выгрузить полную опись в CSV (UTF-8 BOM)"
				>
					CSV (Опись)
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					leftIcon={<FileSpreadsheet strokeWidth={1.75} />}
					onClick={onExportDiscrepanciesCsv ?? onExportInv19Csv}
					title="Выгрузить сличительную ведомость расхождений в CSV"
				>
					CSV (Расхождения)
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					leftIcon={<FileCode strokeWidth={1.75} />}
					onClick={onExport1C}
					title="Выгрузить документ инвентаризации в формате CommerceML XML"
				>
					CommerceML XML
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					leftIcon={<Check strokeWidth={1.75} />}
					onClick={onSave}
					title="Сохранить черновик описи"
				>
					Сохранить
				</DenteButton>

				<DenteButton
					variant="primary"
					size="sm"
					leftIcon={<PackageCheck strokeWidth={1.75} />}
					onClick={onApply}
					title="Утвердить результаты и провести инвентаризацию"
				>
					Провести инвентаризацию
				</DenteButton>
			</div>
		</footer>
	);
};

export default WarehouseAuditFooter;
