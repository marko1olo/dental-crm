/**
 * SelfCheckinEmergencyCard.tsx
 * (DOMAIN: PORTAL & SELF-CHECKIN KIOSK)
 *
 * Emergency triage card for immediate doctor call on acute tooth pain:
 * - Touch action manipulation, high contrast amber warning style
 * - Instant queue ticket generation without routine questionnaire delay
 */

import React, { memo } from "react";
import { AlertCircle } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { triggerHaptic } from "../../../native/mobileBridge";

export interface SelfCheckinEmergencyCardProps {
	readonly onEmergencyCheckin?: (() => void) | undefined;
	readonly onApplyPhysiologicalNorm: () => void;
	readonly onOneTouchCheckin: () => void;
}

export const SelfCheckinEmergencyCard: React.FC<SelfCheckinEmergencyCardProps> = memo(({
	onEmergencyCheckin,
	onApplyPhysiologicalNorm,
	onOneTouchCheckin,
}) => {
	const handleEmergency = () => {
		triggerHaptic("heavy");
		if (onEmergencyCheckin) {
			onEmergencyCheckin();
		} else {
			onApplyPhysiologicalNorm();
			onOneTouchCheckin();
		}
	};

	return (
		<div
			className="p-4 rounded-[14px] border-2 border-[var(--warning)] bg-[var(--warning-soft)] mb-3.5 text-center"
		>
			<div
				className="flex items-center justify-center gap-2 mb-2 text-[var(--warning)] font-extrabold text-base"
			>
				<AlertCircle size={24} />
				<span>Экстренный приём при острой боли</span>
			</div>
			<p className="text-sm text-[var(--ink)] m-0 mb-3.5 leading-snug">
				Дежурный врач примет вас вне очереди. Нажмите кнопку ниже для вызова врача и получения экстренного талона.
			</p>
			<DenteButton
				variant="primary"
				size="lg"
				fullWidth
				clinicalAutonomy
				onClick={handleEmergency}
				data-testid="kiosk-emergency-action-btn"
				leftIcon={<AlertCircle className="w-5 h-5 shrink-0" />}
			>
				Вызвать дежурного врача — Экстренный талон
			</DenteButton>
		</div>
	);
});

SelfCheckinEmergencyCard.displayName = "SelfCheckinEmergencyCard";
