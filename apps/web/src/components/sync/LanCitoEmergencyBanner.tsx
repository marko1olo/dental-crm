/**
 * LanCitoEmergencyBanner.tsx — DENTE CRM Clinic CITO Emergency Call Banner
 *
 * High-visibility clinical banner for instantaneous assistant emergency summon
 * over local Wi-Fi LAN P2P mesh:
 * - 44x44px touch targets for gloved doctor/assistant operation (Mandate 8e, frontend.md)
 * - Zero-blocking: non-modal, does not trap focus or disrupt ongoing medical chart entries
 * - 1-click dismiss / acknowledge
 */

import React from "react";
import { AlertTriangle, Bell, Check, X } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import type { ActiveCitoAlert } from "../../hooks/useLanP2P";

export interface LanCitoEmergencyBannerProps {
	readonly alerts: readonly ActiveCitoAlert[];
	readonly onDismiss: (alertId: string) => void;
	readonly onAcknowledge?: ((alertId: string) => void) | undefined;
}

const URGENCY_LABELS: Record<string, string> = {
	cito_emergency: "Экстренно",
	emergency: "Экстренно",
	urgent: "Срочно",
	normal: "Вызов",
};

export const LanCitoEmergencyBanner: React.FC<LanCitoEmergencyBannerProps> = ({
	alerts,
	onDismiss,
	onAcknowledge,
}) => {
	if (!alerts || alerts.length === 0) return null;

	return (
		<aside
			role="alert"
			aria-live="assertive"
			className="lan-cito-emergency-container flex flex-col gap-2 w-full px-4 py-2 bg-[var(--danger-soft)] border-b-2 border-[var(--danger)] shadow-sm z-[100]"
		>
			{alerts.map((alert) => {
				const urgencyLabel = URGENCY_LABELS[alert.urgency || "normal"] || "Вызов";
				const isCritical =
					(alert.urgency as string) === "cito_emergency" ||
					(alert.urgency as string) === "emergency" ||
					alert.urgency === "urgent";

				return (
					<div
						key={alert.alertId}
						className="lan-cito-alert-item flex items-center justify-between flex-wrap gap-3 px-3 py-2 rounded-xl bg-[var(--paper)] border border-[var(--danger)]/40 text-[var(--ink)]"
					>
						<div className="flex items-center gap-2.5 flex-1 min-w-0">
							<div
								className={`flex items-center justify-center w-9 h-9 rounded-full shrink-0 border ${
									isCritical
										? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-fg)]/45"
										: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-fg)]/45"
								}`}
							>
								{isCritical ? <AlertTriangle className="w-5 h-5" /> : <Bell className="w-5 h-5" />}
							</div>

							<div className="flex flex-col gap-0.5 min-w-0">
								<div className="flex items-center gap-2 flex-wrap">
									<span
										className={`inline-flex items-center h-6 px-2 text-xs font-medium rounded-full border ${
											isCritical
												? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-fg)]/45"
												: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-fg)]/45"
										}`}
									>
										Экстренный вызов • {urgencyLabel}
									</span>
									<span className="font-semibold text-sm text-[var(--ink)]">
										Кабинет {alert.cabinetNumber}
									</span>
									<span className="text-xs text-[var(--ink-muted)]">
										({alert.doctorName})
									</span>
								</div>

								<div className="text-sm text-[var(--ink)]">
									{alert.customMessage || alert.reason || "Срочный вызов ассистента в кабинет"}
								</div>
							</div>
						</div>

						<div className="flex items-center gap-2 shrink-0">
							{onAcknowledge && (
								<DenteButton
									variant="primary"
									size="lg"
									onClick={() => onAcknowledge(alert.alertId)}
									leftIcon={<Check className="w-4 h-4 shrink-0" />}
								>
									Принять
								</DenteButton>
							)}

							<DenteButton
								type="button"
								variant="secondary"
								size="lg"
								onClick={() => onDismiss(alert.alertId)}
								aria-label="Скрыть экстренное оповещение"
								leftIcon={<X className="w-4 h-4 shrink-0" />}
							/>
						</div>
					</div>
				);
			})}
		</aside>
	);
};
