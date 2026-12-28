import { Check, ChevronDown, Download, FileCode, FileSpreadsheet, PackageCheck } from "lucide-react";
import type React from "react";
import { DenteButton, DenteDropdownMenu } from "../../ui/index.js";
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
	const cleanName = molFullName.trim();
	const cleanPos = molPosition.trim();
	const isGenericName = !cleanName || cleanName === "Ответственный сотрудник" || cleanName === cleanPos;
	const responsibleText = isGenericName
		? `Ответственный: ${cleanPos || "не указан"}`
		: `Ответственный: ${cleanName}${cleanPos ? ` (${cleanPos})` : ""}`;
	const commissionText =
		commission.length > 1 ? `Комиссия: ${commission.length} чел.` : "";

	const exportItems = [
		{
			id: "csv-full",
			label: "CSV (Опись)",
			description: "Полная ведомость остатков",
			icon: <Download className="w-4 h-4" strokeWidth={1.75} />,
			onSelect: onExportCsv,
		},
		{
			id: "csv-diff",
			label: "CSV (Расхождения)",
			description: "Сличительная ведомость",
			icon: <FileSpreadsheet className="w-4 h-4" strokeWidth={1.75} />,
			onSelect: onExportDiscrepanciesCsv ?? onExportInv19Csv,
		},
		{
			id: "xml-1c",
			label: "CommerceML XML",
			description: "Выгрузка для учётной системы",
			icon: <FileCode className="w-4 h-4" strokeWidth={1.75} />,
			onSelect: onExport1C,
		},
	];

	return (
		<footer className="warehouse-inventory-footer" data-status={status}>
			<div className="warehouse-inventory-footer-left max-md:hidden">
				{toastMessage ? (
					<div className="text-[var(--info-fg)] font-semibold flex items-center gap-1.5">
						<Check className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						<span>{toastMessage}</span>
					</div>
				) : (
					<span>
						{commissionText ? `${responsibleText} · ${commissionText}` : responsibleText}
					</span>
				)}
			</div>

			<div className="warehouse-inventory-footer-right flex items-center gap-2 max-md:w-full">
				<div className="hidden md:flex items-center">
					<DenteDropdownMenu
						title="Выгрузка описи"
						align="end"
						items={exportItems}
						trigger={
							<DenteButton
								variant="secondary"
								size="md"
								rightIcon={<ChevronDown className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
								title="Экспортировать опись или сличительную ведомость"
							>
								Экспорт
							</DenteButton>
						}
					/>
				</div>

				<DenteButton
					variant="secondary"
					size="md"
					className="max-md:min-h-[44px] max-md:h-11 max-md:flex-1"
					leftIcon={<Check className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
					onClick={onSave}
					title="Сохранить черновик описи"
				>
					Сохранить
				</DenteButton>

				<DenteButton
					variant="primary"
					size="md"
					className="max-md:min-h-[44px] max-md:h-11 max-md:flex-1 whitespace-nowrap"
					leftIcon={<PackageCheck className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
					onClick={onApply}
					title="Утвердить результаты и провести инвентаризацию"
				>
					<span className="max-md:hidden">Провести инвентаризацию</span>
					<span className="md:hidden">Провести</span>
				</DenteButton>
			</div>
		</footer>
	);
};

export default WarehouseAuditFooter;
