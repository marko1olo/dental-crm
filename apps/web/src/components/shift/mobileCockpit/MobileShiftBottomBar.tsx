import React from "react";
import { Banknote, Package, CheckCircle2, Unlock } from "lucide-react";
import { DenteButton } from "../../ui";

export interface MobileShiftBottomBarProps {
	readonly isShiftOpen: boolean;
	readonly onToggleShift: () => void;
	readonly onOpenCashOpsSheet?: (() => void) | undefined;
	readonly onOpenCashInSheet?: (() => void) | undefined;
	readonly onOpenCashOutSheet?: (() => void) | undefined;
	readonly onOpenConsumablesSheet?: (() => void) | undefined;
	readonly userRole?: string | undefined;
	readonly primaryShiftToggleVariant?: "primary" | "secondary" | undefined;
}

export const MobileShiftBottomBar: React.FC<MobileShiftBottomBarProps> = ({
	isShiftOpen,
	onToggleShift,
	onOpenCashOpsSheet,
	onOpenCashInSheet,
	onOpenCashOutSheet,
	onOpenConsumablesSheet,
	userRole,
	primaryShiftToggleVariant = "primary",
}) => {
	const isDoctor = userRole === "doctor";

	const handleCashOpsClick = () => {
		if (onOpenCashOpsSheet) {
			onOpenCashOpsSheet();
		} else if (onOpenCashInSheet) {
			onOpenCashInSheet();
		}
	};

	return (
		<footer className="mobile-shift-bottom-bar" data-testid="mobile-shift-bottom-bar">
			<div className="mobile-shift-quick-actions-row">
				{!isDoctor && (
					<DenteButton
						type="button"
						variant="secondary"
						fullWidth
						className="mobile-shift-btn-secondary cash-ops"
						onClick={handleCashOpsClick}
						leftIcon={<Banknote className="w-4 h-4 shrink-0" aria-hidden="true" />}
						data-testid="btn-mobile-cash-ops"
					>
						<span>Касса</span>
					</DenteButton>
				)}

				<DenteButton
					type="button"
					variant="secondary"
					fullWidth
					className="mobile-shift-btn-secondary consumables"
					onClick={onOpenConsumablesSheet}
					leftIcon={<Package className="w-4 h-4 shrink-0" aria-hidden="true" />}
					data-testid="btn-mobile-consumables"
				>
					<span>Расходники</span>
				</DenteButton>
			</div>

			<DenteButton
				type="button"
				variant={primaryShiftToggleVariant}
				size="lg"
				fullWidth
				className={primaryShiftToggleVariant === "primary" ? "mobile-shift-btn-primary-cta" : "min-h-[48px] h-12 rounded-xl"}
				onClick={onToggleShift}
				leftIcon={
					isShiftOpen
						? <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
						: <Unlock className="w-4 h-4 shrink-0" aria-hidden="true" />
				}
				data-testid="btn-mobile-primary-shift-toggle"
			>
				<span>
					{isShiftOpen
						? isDoctor
							? "Закрыть смену"
							: "Закрыть смену и кассу"
						: "Открыть смену"}
				</span>
			</DenteButton>
		</footer>
	);
};
