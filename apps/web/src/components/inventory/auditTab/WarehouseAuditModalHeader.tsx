import { Boxes, FileSpreadsheet, Printer, X } from "lucide-react";
import type React from "react";
import { DenteBadge, DenteButton } from "../../ui/index.js";
import { formatClinicDateRu } from "../clinicDateHelpers.js";
import {
	generateInventoryAuditStatementHtml,
	generateInventoryDiscrepancyStatementHtml,
	type WarehouseInventoryAuditDocument,
	type WarehouseInventoryStatus,
} from "../warehouseInventoryEngine.js";

export interface WarehouseAuditModalHeaderProps {
	readonly docNumber: string;
	readonly orderNumber: string;
	readonly orderDate: string;
	readonly warehouseNameRu: string;
	readonly status: WarehouseInventoryStatus;
	readonly currentDocument: WarehouseInventoryAuditDocument;
	readonly onPrintDocument: (html: string) => void;
	readonly onClose: () => void;
}

export const WarehouseAuditModalHeader: React.FC<WarehouseAuditModalHeaderProps> = ({
	docNumber,
	orderNumber,
	orderDate,
	warehouseNameRu,
	status,
	currentDocument,
	onPrintDocument,
	onClose,
}) => {
	const statusLabel =
		status === "applied"
			? "Проведена"
			: status === "approved"
				? "Утверждена"
				: status === "reconciliation"
					? "Сверка расхождений"
					: "Черновик";
	const mobileStatusLabel =
		status === "reconciliation" ? "Сверка" : statusLabel;
	const formattedOrderDate = formatClinicDateRu(orderDate);
	const subtitleParts = [
		orderNumber.trim()
			? `Опись № ${docNumber} · Приказ № ${orderNumber.trim()} от ${formattedOrderDate}`
			: `Опись № ${docNumber} от ${formattedOrderDate}`,
		warehouseNameRu,
	].filter(Boolean);

	return (
		<header className="warehouse-inventory-header">
			<div className="warehouse-inventory-title-group">
				<div className="warehouse-inventory-icon-box max-md:hidden">
					<Boxes size={20} strokeWidth={1.75} />
				</div>
				<div className="min-w-0">
					<div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
						<h2 className="warehouse-inventory-title md:truncate max-md:text-sm max-md:leading-tight">
							<span className="max-md:hidden">Складская инвентаризация и контроль сроков</span>
							<span className="md:hidden">Инвентаризация склада</span>
						</h2>
						<DenteBadge
							tone={status === "applied" ? "success" : "neutral"}
							aria-label={statusLabel}
						>
							<span className="max-md:hidden" aria-hidden="true">{statusLabel}</span>
							<span className="md:hidden" aria-hidden="true">{mobileStatusLabel}</span>
						</DenteBadge>
					</div>
					<p className="warehouse-inventory-subtitle truncate max-md:hidden">
						{subtitleParts.join(" · ")}
					</p>
				</div>
			</div>

			<div className="warehouse-inventory-header-actions flex items-center gap-2">
				<DenteButton
					variant="secondary"
					size="sm"
					leftIcon={<Printer strokeWidth={1.75} />}
					onClick={() => onPrintDocument(generateInventoryAuditStatementHtml(currentDocument))}
					title="Печать инвентаризационной описи"
				>
					Инвентаризационная опись
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					leftIcon={<FileSpreadsheet strokeWidth={1.75} />}
					onClick={() => onPrintDocument(generateInventoryDiscrepancyStatementHtml(currentDocument))}
					title="Печать сличительной ведомости остатков"
				>
					Сличительная ведомость
				</DenteButton>

				<DenteButton
					variant="ghost"
					size="sm"
					leftIcon={<X strokeWidth={1.75} />}
					onClick={onClose}
					aria-label="Закрыть"
				/>
			</div>
		</header>
	);
};

export default WarehouseAuditModalHeader;
