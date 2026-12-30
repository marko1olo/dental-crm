/**
 * MobileCheckinHeader.tsx
 * (DOMAIN: PORTAL & SELF-CHECKIN KIOSK)
 *
 * Dedicated Modal Header & Step Navigation Bar:
 * - High-contrast clinic badge & dynamic step title
 * - Apple HIG touch target (48x48px) close button
 * - Tactile steps progress bar (1. Экспресс-чекин / 2. Талон на приём)
 */

import React, { memo } from "react";
import { X } from "lucide-react";
import { useClinicBranding } from "../../../providers/ClinicBrandingProvider";
import { DenteButton } from "../../ui/DenteButton";
import type { CheckinStep } from "./MobileSelfCheckinModal";

export interface MobileCheckinHeaderProps {
	readonly clinicName: string;
	readonly step: CheckinStep;
	readonly onClose: () => void;
}

export const MobileCheckinHeader: React.FC<MobileCheckinHeaderProps> = memo(({
	clinicName,
	step,
	onClose,
}) => {
	const { branding } = useClinicBranding();
	const displayClinicName = (clinicName || branding.clinicName || "").trim();
	const hasClinicLogo = Boolean(branding.showClinicLogo && branding.logoUrl);
	const getStepTitle = () => {
		switch (step) {
			case "phone_auth":
				return "Вход и самочекин";
			case "consents":
				return "Электронная подпись согласий";
			case "somatic":
				return "Анкета здоровья и рисков";
			case "completed":
				return "Регистрация пройдена";
			default:
				return "Экспресс-регистрация приёма";
		}
	};

	return (
		<>
			{/* Top Bar Header */}
			<header className="selfcheckin-header">
				<div className="selfcheckin-header-left">
					{(displayClinicName || hasClinicLogo) && (
						<div className="selfcheckin-clinic-badge">
							{hasClinicLogo && branding.logoUrl ? (
								<img
									src={branding.logoUrl}
									alt={displayClinicName || "Логотип клиники"}
									className="w-5 h-5 rounded object-contain shrink-0"
								/>
							) : (
								<span className="selfcheckin-clinic-dot" />
							)}
							{displayClinicName && <span>{displayClinicName}</span>}
						</div>
					)}
					<h2 className="selfcheckin-title">{getStepTitle()}</h2>
				</div>
				<DenteButton
					variant="ghost"
					size="md"
					className="selfcheckin-close-btn"
					onClick={onClose}
					aria-label="Закрыть окно самочекина"
				>
					<X className="w-5 h-5 shrink-0" />
				</DenteButton>
			</header>

			{/* Steps Progress Indicator */}
			<div className="selfcheckin-steps-bar">
				<div
					className={`selfcheckin-step-pill ${
						step === "phone_auth" ? "active" : "done"
					}`}
				>
					1. Экспресс-чекин
				</div>
				<div
					className={`selfcheckin-step-pill ${
						step === "completed" ? "active" : ""
					}`}
				>
					2. Талон на приём
				</div>
			</div>
		</>
	);
});

MobileCheckinHeader.displayName = "MobileCheckinHeader";
