import React from "react";
import { DenteButton } from "../../ui/DenteButton";
import { useTranslation } from "../../../i18n";

interface UserLoginFooterProps {
	onSwitchToRegister: () => void;
	onSwitchToClinicMode?: (() => void) | undefined;
	onSwitchToDemoTour?: (() => void) | undefined;
}

export function UserLoginFooter({
	onSwitchToRegister,
	onSwitchToClinicMode,
	onSwitchToDemoTour,
}: UserLoginFooterProps) {
	const { t } = useTranslation("auth");
	return (
		<div className="auth-footer-hints auth-footer-hints--border">
			<div className="auth-footer-links-row">
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onSwitchToRegister}
					className="auth-link-btn !px-2.5 !text-xs whitespace-nowrap max-md:min-h-[44px] max-md:h-11 max-md:!text-[13px]"
				>
					{t("auth.registerClinicLink")}
				</DenteButton>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onSwitchToDemoTour}
					className="auth-link-btn !px-2.5 !text-xs whitespace-nowrap max-md:min-h-[44px] max-md:h-11 max-md:!text-[13px]"
				>
					{t("auth.chooseDemoRoleLink")}
				</DenteButton>
				{onSwitchToClinicMode && (
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onSwitchToClinicMode}
						className="auth-link-btn !px-2.5 !text-xs whitespace-nowrap max-md:min-h-[44px] max-md:h-11 max-md:!text-[13px]"
					>
						{t("auth.clinicModeLink")}
					</DenteButton>
				)}
			</div>
			<div className="auth-footer-demo-hint">
				{t("auth.demoAccessHint")} <code dir="ltr">doctor@clinic.com</code> / <code dir="ltr">dente2026</code>
			</div>
		</div>
	);
}
