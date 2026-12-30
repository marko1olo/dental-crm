import React from "react";
import { ShieldAlert, ShieldCheck, UserCheck } from "lucide-react";

export interface EgiszSyncStatusBadgeProps {
	readonly statusKind?: "ready" | "loading" | "error" | "not_configured";
	readonly label?: string;
}

export const EgiszSyncStatusBadge: React.FC<EgiszSyncStatusBadgeProps> = ({
	statusKind = "ready",
	label,
}) => {
	const text = label || (statusKind === "ready" ? "Права проверены" : "Синхронизация");

	const Icon =
		statusKind === "ready"
			? UserCheck
			: statusKind === "error"
				? ShieldAlert
				: ShieldCheck;

	const borderColor =
		statusKind === "ready"
			? "var(--primary)"
			: "var(--line)";

	const textColor =
		statusKind === "ready"
			? "var(--primary-text)"
			: "var(--muted)";

	return (
		<span
			data-testid="egisz-sync-status-badge"
			style={{
				height: 28,
				padding: "0 10px",
				borderRadius: 8,
				border: `1px solid ${borderColor}`,
				background: "var(--paper-soft)",
				color: textColor,
				fontSize: 11,
				fontWeight: 600,
				display: "inline-flex",
				alignItems: "center",
				gap: 5,
				userSelect: "none",
			}}
		>
			<Icon size={12} aria-hidden="true" style={{ flexShrink: 0 }} />
			<span>{text}</span>
		</span>
	);
};
