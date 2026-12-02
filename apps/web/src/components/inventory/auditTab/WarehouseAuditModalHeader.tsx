import { Boxes, FileSpreadsheet, Printer, X } from "lucide-react";
import type React from "react";
import { DenteBadge, DenteButton } from "../../ui/index.js";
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

	return (
		<header className="warehouse-inventory-header">
			<div className="warehouse-inventory-title-group">
				<div className="warehouse-inventory-icon-box">
					<Boxes size={20} strokeWidth={1.75} />
				</div>
				<div className="min-w-0">
					<div className="flex items-center gap-2">
						<h2 className="warehouse-inventory-title truncate">
							Складская инвентаризация и контроль сроков
						</h2>
						<DenteBadge tone={status === "applied" ? "success" : "info"}>
							{statusLabel}
						</DenteBadge>
					</div>
					<p className="warehouse-inventory-subtitle truncate">
						Опись № {docNumber} · Приказ № {orderNumber} от {orderDate} · {warehouseNameRu}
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
