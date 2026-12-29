import React from "react";
import { formatShortEntityCode } from "@dental/shared";
import { Beaker, User } from "lucide-react";
import type { LabOrderData } from "./guestPortalTypes.js";
import { getLabPortalStatusLabel, renderLabPortalStatusIcon } from "./guestPortalTypes.js";

export interface GuestLabPortalHeaderProps {
	readonly order: LabOrderData;
}

export function GuestLabPortalHeader({ order }: GuestLabPortalHeaderProps): React.JSX.Element {
	const statusLabel = getLabPortalStatusLabel(order.status);
	const orderShortId = formatShortEntityCode(order.id, 8);
	const orderHeading = order.orderNumber ? `Наряд ${order.orderNumber}` : `Заказ № ${orderShortId}`;
	const anonymizedPatientLabel =
		order.patientInitials || order.patientFullName || `Пациент № ${orderShortId}`;

	return (
		<>
			<div
				className="guest-portal-icon-wrapper"
				style={{
					background: "var(--primary-soft)",
					color: "var(--primary)",
					borderColor: "transparent",
				}}
			>
				<Beaker size={32} />
			</div>
			<h1 className="guest-portal-title">
				Портал зуботехнической лаборатории
			</h1>
			<p className="guest-portal-subtitle">
				Защищённый обмен данными наряда с клиникой
			</p>

			<div
				style={{
					display: "flex",
					justifyContent: "space-between",
					alignItems: "center",
					flexWrap: "wrap",
					gap: "12px",
					marginBottom: "20px",
					borderBottom: "1px solid var(--line)",
					paddingBottom: "16px",
				}}
			>
				<div style={{ textAlign: "left" }}>
					<div
						style={{
							display: "flex",
							alignItems: "center",
							gap: "8px",
							flexWrap: "wrap",
							marginBottom: "6px",
						}}
					>
						<span
							style={{
								fontSize: "12px",
								fontWeight: 600,
								color: "var(--ink-muted)",
							}}
						>
							{orderHeading}
						</span>
						<span
							data-testid="guest-portal-anonymized-badge"
							style={{
								fontSize: "11px",
								fontWeight: 600,
								padding: "2px 8px",
								borderRadius: "9999px",
								background: "var(--success-soft, rgba(16, 185, 129, 0.12))",
								color: "var(--success-ink, var(--primary))",
								border: "1px solid var(--line)",
							}}
						>
							Данные пациента обезличены
						</span>
					</div>
					<h2
						data-testid="guest-portal-patient-label"
						style={{
							fontSize: "20px",
							fontWeight: "600",
							display: "flex",
							alignItems: "center",
							gap: "8px",
							margin: 0,
						}}
					>
						<User size={20} />
						{anonymizedPatientLabel}
					</h2>
				</div>
				<div className={`guest-portal-status-badge ${order.status}`}>
					{renderLabPortalStatusIcon(order.status)}
					{statusLabel}
				</div>
			</div>
		</>
	);
}
