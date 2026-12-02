import { FileText, Package, PackageCheck, Plus, QrCode, Warehouse } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/index.js";

export interface InventoryOperationsDocsGroupProps {
	readonly onClose: () => void;
	readonly onOpenAcceptanceWaybills: () => void;
	readonly onOpenWarehouseManager: () => void;
	readonly onOpenMdlpScanning: () => void;
	readonly onOpenClinicalWriteoff: () => void;
	readonly onOpenInventoryAudit: () => void;
	readonly onOpenMdlpDisposal: () => void;
	readonly onOpenAddModal?: (() => void) | undefined;
	readonly onOpenProtocolDeduction?: (() => void) | undefined;
}

export const InventoryOperationsDocsGroup: React.FC<InventoryOperationsDocsGroupProps> = ({
	onClose,
	onOpenAcceptanceWaybills,
	onOpenWarehouseManager,
	onOpenMdlpScanning,
	onOpenClinicalWriteoff,
	onOpenInventoryAudit,
	onOpenMdlpDisposal,
	onOpenAddModal,
	onOpenProtocolDeduction,
}) => {
	const handleAction = (action: () => void) => {
		action();
		onClose();
	};

	const menuItems: Array<{
		key: string;
		label: string;
		icon: React.ReactNode;
		testId: string;
		title: string;
		onClick: () => void;
	}> = [
		{
			key: "waybills",
			label: "Оприходование накладной",
			icon: <FileText strokeWidth={1.75} />,
			testId: "acceptance-waybills-trigger",
			title: "Приходная накладная от поставщика: партии по срокам годности и оприходование",
			onClick: onOpenAcceptanceWaybills,
		},
		{
			key: "manager",
			label: "Управление складами и остатками",
			icon: <Warehouse strokeWidth={1.75} />,
			testId: "warehouse-manager-trigger",
			title: "Управление складами и остатками: экспресс-пресеты, расход сверх остатка и списание",
			onClick: onOpenWarehouseManager,
		},
		{
			key: "mdlp",
			label: "Маркированные препараты",
			icon: <QrCode strokeWidth={1.75} />,
			testId: "mdlp-scanning-trigger",
			title: "Учет и списание маркированных медикаментов",
			onClick: onOpenMdlpScanning,
		},
		{
			key: "writeoff",
			label: "Списание по наряду",
			icon: <PackageCheck strokeWidth={1.75} />,
			testId: "clinical-writeoff-trigger",
			title: "Клиническое списание расходников по нормам приёма и актам списания",
			onClick: onOpenClinicalWriteoff,
		},
		{
			key: "audit",
			label: "Инвентаризация склада",
			icon: <PackageCheck strokeWidth={1.75} />,
			testId: "warehouse-inventory-audit-trigger",
			title: "Складская инвентаризация: опись остатков, сличительная ведомость и контроль сроков годности",
			onClick: onOpenInventoryAudit,
		},
		{
			key: "disposal",
			label: "Списание маркированных препаратов",
			icon: <Package strokeWidth={1.75} />,
			testId: "mdlp-disposal-trigger",
			title: "Списание и вывод из оборота маркированных лекарственных препаратов",
			onClick: onOpenMdlpDisposal,
		},
	];

	if (onOpenAddModal) {
		menuItems.push({
			key: "add",
			label: "Добавить позицию",
			icon: <Plus strokeWidth={1.75} />,
			testId: "btn-add-inventory-item",
			title: "Добавить новую позицию номенклатуры на склад",
			onClick: onOpenAddModal,
		});
	}

	if (onOpenProtocolDeduction) {
		menuItems.push({
			key: "protocol",
			label: "Нормы расхода",
			icon: <PackageCheck strokeWidth={1.75} />,
			testId: "btn-open-protocol-deduction",
			title: "Нормы списания расходных материалов по процедурам",
			onClick: onOpenProtocolDeduction,
		});
	}

	return (
		<>
			{menuItems.map((item) => (
				<DenteButton
					key={item.key}
					variant="ghost"
					size="sm"
					fullWidth
					leftIcon={item.icon}
					className="justify-start font-medium text-[var(--ink)]"
					data-testid={item.testId}
					onClick={() => handleAction(item.onClick)}
					role="menuitem"
					title={item.title}
				>
					{item.label}
				</DenteButton>
			))}
		</>
	);
};

export default InventoryOperationsDocsGroup;
