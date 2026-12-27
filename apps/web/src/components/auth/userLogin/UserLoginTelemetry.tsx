import React from "react";
import { useTranslation } from "../../../i18n";

interface UserLoginTelemetryProps {
	isOnline: boolean;
	greeting: string;
}

export function UserLoginTelemetry({ isOnline, greeting }: UserLoginTelemetryProps) {
	const { t } = useTranslation("auth");
	return (
		<div className="auth-telemetry-bar">
			<span className={`auth-status-chip ${isOnline ? "auth-status-chip--online" : "auth-status-chip--offline"}`}>
				<span className="auth-status-dot" />
				{isOnline ? t("auth.serverOnline") : t("auth.localOfflineMode")}
			</span>
			<span className="auth-greeting-chip">{greeting}</span>
		</div>
	);
}
