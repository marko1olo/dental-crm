import { ArrowDownToLine, ChevronDown, PackageCheck, Plus, QrCode, ShoppingCart } from "lucide-react";
import React from "react";
import { DenteButton, DenteDropdownMenu, type DenteDropdownMenuItem } from "../../ui/index.js";

export interface MobileInventoryBottomBarProps {
	readonly onOpenInboundDrawer: () => void;
	readonly onOpenInboundInvoice?: (() => void) | undefined;
	readonly onOpenShiftDeduction?: (() => void) | undefined;
	readonly onOpenSupply?: (() => void) | undefined;
	readonly onOpenMdlpScanning?: (() => void) | undefined;
	readonly onOpenFefo?: (() => void) | undefined;
	readonly onOpenRules?: (() => void) | undefined;
	readonly onOpenAudit?: (() => void) | undefined;
	readonly onOpenTransfers?: (() => void) | undefined;
	readonly onOpenStorno?: (() => void) | undefined;
	readonly hasLoadError?: boolean | undefined;
}

export const MobileInventoryBottomBar: React.FC<MobileInventoryBottomBarProps> = ({
	onOpenInboundDrawer,
	onOpenInboundInvoice,
	onOpenShiftDeduction,
	onOpenSupply,
	onOpenMdlpScanning,
	onOpenFefo,
	onOpenRules,
	onOpenAudit,
	onOpenTransfers,
	onOpenStorno,
	hasLoadError = false,
}) => {
	const menuItems: DenteDropdownMenuItem[] = [
		...(onOpenShiftDeduction
			? [{
				id: "shift-deduction",
				label: "Списать смену",
				description: "Пакетное списание расходников",
				icon: <PackageCheck className="w-4 h-4" strokeWidth={1.75} />,
				onSelect: onOpenShiftDeduction,
				testId: "mobile-btn-shift-deduction",
			}]
			: []),
		...(onOpenInboundInvoice
			? [{
				id: "waybills",
				label: "Приходные накладные",
				description: "Накладные поставщиков",
				icon: <ArrowDownToLine className="w-4 h-4" strokeWidth={1.75} />,
				onSelect: onOpenInboundInvoice,
				testId: "mobile-btn-waybills",
			}]
			: []),
		...(onOpenSupply
			? [{
				id: "supply",
				label: "Закупки и поставщики",
				description: "Прогноз дефицита и заказы",
				icon: <ShoppingCart className="w-4 h-4" strokeWidth={1.75} />,
				onSelect: onOpenSupply,
				testId: "mobile-btn-supply",
			}]
			: []),
		...(onOpenFefo
			? [{
				id: "fefo",
				label: "Партии и сроки",
				description: "Контроль сроков годности",
				icon: <PackageCheck className="w-4 h-4" strokeWidth={1.75} />,
				onSelect: onOpenFefo,
				testId: "mobile-btn-fefo",
			}]
			: []),
		...(onOpenRules
			? [{
				id: "rules",
				label: "Нормы расхода",
				description: "Привязка материалов к услугам",
				icon: <PackageCheck className="w-4 h-4" strokeWidth={1.75} />,
				onSelect: onOpenRules,
				testId: "mobile-btn-rules",
			}]
			: []),
		...(onOpenAudit
			? [{
				id: "audit",
				label: "Инвентаризация",
				description: "Сверка остатков склада",
				icon: <PackageCheck className="w-4 h-4" strokeWidth={1.75} />,
				onSelect: onOpenAudit,
				testId: "mobile-btn-audit",
			}]
			: []),
		...(onOpenTransfers
			? [{
				id: "transfers",
				label: "Перемещения",
				description: "Передача между кабинетами",
				icon: <PackageCheck className="w-4 h-4" strokeWidth={1.75} />,
				onSelect: onOpenTransfers,
				testId: "mobile-btn-transfers",
			}]
			: []),
		...(onOpenStorno
			? [{
				id: "storno",
				label: "Сторно операции",
				description: "Исправление ошибочного списания",
				icon: <PackageCheck className="w-4 h-4" strokeWidth={1.75} />,
				onSelect: onOpenStorno,
				testId: "mobile-btn-storno",
			}]
			: []),
		...(onOpenMdlpScanning
			? [{
				id: "mdlp-scan",
				label: "Сканер маркировки",
				description: "Штрихкоды и Честный Знак",
				icon: <QrCode className="w-4 h-4" strokeWidth={1.75} />,
				onSelect: onOpenMdlpScanning,
				testId: "mobile-btn-mdlp-trigger",
			}]
			: []),
	];

	return (
		<div className="flex items-center gap-2 w-full" data-testid="mobile-inventory-bottom-bar">
			<DenteButton
				variant={hasLoadError ? "secondary" : "primary"}
				size="md"
				leftIcon={<Plus strokeWidth={1.75} />}
				className="flex-1 min-h-[44px] h-11"
				onClick={onOpenInboundDrawer}
				data-testid="mobile-btn-inbound-batch"
				aria-label="Оприходовать партию материалов"
			>
				Приход
			</DenteButton>

			{menuItems.length > 0 && (
				<DenteDropdownMenu
					title="Операции со складом"
					align="end"
					items={menuItems}
					trigger={
						<DenteButton
							variant="secondary"
							size="md"
							rightIcon={<ChevronDown strokeWidth={1.75} />}
							className="min-h-[44px] h-11 shrink-0"
							aria-label="Операции со складом"
						>
							Операции
						</DenteButton>
					}
				/>
			)}
		</div>
	);
};

export default MobileInventoryBottomBar;
