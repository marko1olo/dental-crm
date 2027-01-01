import { FileText, PackageCheck, Plus, QrCode } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/index.js";

export interface InventoryOperationsDocsGroupProps {
	readonly onClose: () => void;
	readonly onOpenAcceptanceWaybills: () => void;
	readonly onOpenWarehouseManager?: (() => void) | undefined;
	readonly onOpenMdlpScanning: () => void;
	readonly onOpenClinicalWriteoff: () => void;
	readonly onOpenInventoryAudit: () => void;
	readonly onOpenMdlpDisposal?: (() => void) | undefined;
	readonly onOpenAddModal?: (() => void) | undefined;
	readonly onOpenProtocolDeduction?: (() => void) | undefined;
}

export const InventoryOperationsDocsGroup: React.FC<InventoryOperationsDocsGroupProps> = ({
	onClose,
	onOpenAcceptanceWaybills,
	onOpenMdlpScanning,
	onOpenClinicalWriteoff,
	onOpenInventoryAudit,
	onOpenAddModal,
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
			label: "Приходная накладная",
			icon: <FileText strokeWidth={1.75} />,
			testId: "acceptance-waybills-trigger",
			title: "Приходная накладная от поставщика: партии по срокам годности и оприходование",
			onClick: onOpenAcceptanceWaybills,
		},
		{
			key: "writeoff",
			label: "Пакетное списание смены",
			icon: <PackageCheck strokeWidth={1.75} />,
			testId: "clinical-writeoff-trigger",
			title: "Списание расходников смены, норм по процедурам и остатков",
			onClick: onOpenClinicalWriteoff,
		},
		{
			key: "mdlp",
			label: "Маркированные препараты",
			icon: <QrCode strokeWidth={1.75} />,
			testId: "mdlp-scanning-trigger",
			title: "Учёт, списание и вывод из оборота маркированных препаратов",
			onClick: onOpenMdlpScanning,
		},
		{
			key: "audit",
			label: "Инвентаризация склада",
			icon: <PackageCheck strokeWidth={1.75} />,
			testId: "warehouse-inventory-audit-trigger",
			title: "Складская инвентаризация: опись остатков, сличительная ведомость и контроль сроков годности",
			onClick: onOpenInventoryAudit,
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
