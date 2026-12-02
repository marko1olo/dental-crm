import React from "react";
import { DenteButton } from "../../ui/DenteButton";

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
	return (
		<div className="auth-footer-hints auth-footer-hints--border">
			<div className="auth-footer-links-row">
				<DenteButton variant="ghost" size="sm" onClick={onSwitchToRegister} className="auth-link-btn">
					Регистрация клиники
				</DenteButton>
				<span className="auth-footer-dot">·</span>
				<DenteButton variant="ghost" size="sm" onClick={onSwitchToDemoTour} className="auth-link-btn">
					Выбрать демо-роль
				</DenteButton>
				{onSwitchToClinicMode && (
					<>
						<span className="auth-footer-dot">·</span>
						<DenteButton variant="ghost" size="sm" onClick={onSwitchToClinicMode} className="auth-link-btn">
							Режим клиники
						</DenteButton>
					</>
				)}
			</div>
			<div className="auth-footer-demo-hint">
				Демо-доступ: <code>doctor@clinic.com</code> / <code>dente2026</code>
			</div>
		</div>
	);
}
