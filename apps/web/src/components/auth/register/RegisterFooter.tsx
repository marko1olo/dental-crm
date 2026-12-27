import React from "react";
import { Check } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { useTranslation } from "../../../i18n";

interface RegisterFooterProps {
	onSwitchToLogin: () => void;
	onSwitchToDemoTour?: (() => void) | undefined;
}

export function RegisterFooter({ onSwitchToLogin, onSwitchToDemoTour }: RegisterFooterProps) {
	const { t } = useTranslation("auth");
	return (
		<div className="auth-footer-hints auth-footer-hints--border">
			<div className="auth-footer-no-paywall-badge">
				<Check size={14} className="auth-icon-inline" /> {t("auth.noCardBadge")}
			</div>
			<div className="auth-footer-links-row" style={{ marginTop: "10px" }}>
				<span>{t("auth.alreadyHaveAccount")}</span>
				<DenteButton variant="ghost" size="sm" onClick={onSwitchToLogin} className="auth-link-btn">
					{t("auth.signInSystem")}
				</DenteButton>
				{onSwitchToDemoTour && (
					<DenteButton variant="ghost" size="sm" onClick={onSwitchToDemoTour} className="auth-link-btn">
						{t("auth.tryDemoTourLink")}
					</DenteButton>
				)}
			</div>
		</div>
	);
}
