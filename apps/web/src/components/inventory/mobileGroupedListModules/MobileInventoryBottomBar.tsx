import { ArrowDownToLine, PackageCheck, Plus, QrCode } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/index.js";

export interface MobileInventoryBottomBarProps {
	readonly onOpenInboundDrawer: () => void;
	readonly onOpenInboundInvoice?: (() => void) | undefined;
	readonly onOpenShiftDeduction?: (() => void) | undefined;
	readonly onOpenMdlpScanning?: (() => void) | undefined;
}

export const MobileInventoryBottomBar: React.FC<MobileInventoryBottomBarProps> = ({
	onOpenInboundDrawer,
	onOpenInboundInvoice,
	onOpenShiftDeduction,
	onOpenMdlpScanning,
}) => {
	const barElement = (
		<div className="mobile-inventory-bottom-bar" data-testid="mobile-inventory-bottom-bar">
			<DenteButton
				variant="primary"
				size="md"
				leftIcon={<Plus strokeWidth={1.75} />}
				className="mobile-inventory-primary-fab w-full h-11"
				onClick={onOpenInboundDrawer}
				data-testid="mobile-btn-inbound-batch"
				aria-label="Оприходовать партию материалов"
			>
				Приход
			</DenteButton>

			{onOpenMdlpScanning && (
				<DenteButton
					variant="secondary"
					size="md"
					leftIcon={<QrCode strokeWidth={1.75} />}
					className="mobile-inventory-secondary-btn w-full h-11"
					onClick={onOpenMdlpScanning}
					title="Маркированные медикаменты и Честный Знак"
					aria-label="Маркировка и Честный Знак"
					data-testid="mobile-btn-mdlp-trigger"
				>
					Скан
				</DenteButton>
			)}

			{onOpenShiftDeduction && (
				<DenteButton
					variant="secondary"
					size="md"
					leftIcon={<PackageCheck strokeWidth={1.75} />}
					className="mobile-inventory-secondary-btn w-full h-11"
					onClick={onOpenShiftDeduction}
					title="Пакетное списание расходников за смену"
					aria-label="Списать смену"
					data-testid="mobile-btn-shift-deduction"
				>
					Смена
				</DenteButton>
			)}

			{onOpenInboundInvoice && (
				<DenteButton
					variant="secondary"
					size="md"
					leftIcon={<ArrowDownToLine strokeWidth={1.75} />}
					className="mobile-inventory-secondary-btn w-full h-11"
					onClick={onOpenInboundInvoice}
					title="Приходные накладные поставщиков"
					aria-label="Открыть накладные"
					data-testid="mobile-btn-waybills"
				>
					Накладные
				</DenteButton>
			)}
		</div>
	);

	return barElement;
};

export default MobileInventoryBottomBar;
