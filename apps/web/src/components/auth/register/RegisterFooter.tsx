import React from "react";
import { Check } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

interface RegisterFooterProps {
	onSwitchToLogin: () => void;
	onSwitchToDemoTour?: (() => void) | undefined;
}

export function RegisterFooter({ onSwitchToLogin, onSwitchToDemoTour }: RegisterFooterProps) {
	return (
		<div className="auth-footer-hints auth-footer-hints--border">
			<div className="auth-footer-no-paywall-badge">
				<Check size={14} className="auth-icon-inline" /> Без кредитной карты · Мгновенный доступ
			</div>
			<div className="auth-footer-links-row" style={{ marginTop: "10px" }}>
				<span>Уже есть аккаунт?</span>
				<DenteButton variant="ghost" size="sm" onClick={onSwitchToLogin} className="auth-link-btn">
					Войти в систему
				</DenteButton>
				{onSwitchToDemoTour && (
					<>
						<span className="auth-footer-dot">·</span>
						<DenteButton variant="ghost" size="sm" onClick={onSwitchToDemoTour} className="auth-link-btn">
							Попробовать демо-тур
						</DenteButton>
					</>
				)}
			</div>
		</div>
	);
}
