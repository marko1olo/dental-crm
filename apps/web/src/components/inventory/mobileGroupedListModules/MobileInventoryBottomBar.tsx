import { ArrowDownToLine, ChevronDown, PackageCheck, Plus, QrCode, ShoppingCart } from "lucide-react";
import React from "react";
import { DenteButton, DenteDropdownMenu, type DenteDropdownMenuItem } from "../../ui/index.js";

export interface MobileInventoryBottomBarProps {
	readonly onOpenInboundDrawer: () => void;
	readonly onOpenInboundInvoice?: (() => void) | undefined;
	readonly onOpenShiftDeduction?: (() => void) | undefined;
	readonly onOpenSupply?: (() => void) | undefined;
	readonly onOpenMdlpScanning?: (() => void) | undefined;
}

export const MobileInventoryBottomBar: React.FC<MobileInventoryBottomBarProps> = ({
	onOpenInboundDrawer,
	onOpenInboundInvoice,
	onOpenShiftDeduction,
	onOpenSupply,
	onOpenMdlpScanning,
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
				variant="primary"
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
