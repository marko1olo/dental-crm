import React from "react";
import { Banknote, Package, CheckCircle2, Zap } from "lucide-react";
import { useTranslation } from "../../../i18n";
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
	readonly hideShiftToggleWhenClosed?: boolean | undefined;
	readonly hideCashOpsWhenInTabBar?: boolean | undefined;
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
	hideShiftToggleWhenClosed = false,
	hideCashOpsWhenInTabBar = false,
}) => {
	const { t } = useTranslation("nav");
	const isDoctor = userRole === "doctor";
	const shouldRenderCashOps = !isDoctor && !hideCashOpsWhenInTabBar;
	const shouldRenderShiftToggle = !(hideShiftToggleWhenClosed && !isShiftOpen);

	const handleCashOpsClick = () => {
		if (onOpenCashOpsSheet) {
			onOpenCashOpsSheet();
		} else if (onOpenCashInSheet) {
			onOpenCashInSheet();
		}
	};

	return (
		<footer className="mobile-shift-bottom-bar" data-testid="mobile-shift-bottom-bar">
			<div className={`mobile-shift-quick-actions-row ${shouldRenderCashOps ? "" : "single-action"}`.trim()}>
				{shouldRenderCashOps && (
					<DenteButton
						type="button"
						variant="secondary"
						fullWidth
						className="mobile-shift-btn-secondary cash-ops"
						onClick={handleCashOpsClick}
						leftIcon={<Banknote className="w-4 h-4 shrink-0" aria-hidden="true" />}
						data-testid="btn-mobile-cash-ops"
					>
						<span>{t("nav.shiftMobileCashBtn")}</span>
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
					<span>{t("nav.shiftMobileConsumablesBtn")}</span>
				</DenteButton>
			</div>

			{shouldRenderShiftToggle && (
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
							: <Zap className="w-4 h-4 shrink-0" aria-hidden="true" />
					}
					data-testid="btn-mobile-primary-shift-toggle"
				>
					<span>
						{isShiftOpen
							? isDoctor
								? t("nav.shiftMobileCloseShiftBtn")
								: t("nav.shiftMobileCloseShiftCashBtn")
							: t("nav.shiftToggleOpenBtn")}
					</span>
				</DenteButton>
			)}
		</footer>
	);
};
