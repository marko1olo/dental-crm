import React from "react";
import { AuthArtBackground } from "../AuthArtBackground";
import { DoctorPrivacyShieldPinPad } from "../DoctorPrivacyShieldPinPad";
import type { DoctorPrivacyShieldProps } from "../doctorPrivacyShieldHelpers";
import { PrivacyShieldCardHeader } from "./PrivacyShieldCardHeader";
import { PrivacyShieldDotsAndError } from "./PrivacyShieldDotsAndError";
import { PrivacyShieldFooter } from "./PrivacyShieldFooter";
import { usePrivacyShieldPin } from "./usePrivacyShieldPin";

export function DoctorPrivacyShield({
	isOpen,
	doctor,
	onUnlock,
	onClinicLogout,
	onFullLock,
	className = "",
}: DoctorPrivacyShieldProps) {
	const { pin, errorShake, loading, errorText, handleKeyPress, handleBackspace, handleClear } =
		usePrivacyShieldPin(isOpen, doctor, onUnlock);

	if (!isOpen) return null;

	return (
		<div
			data-testid="doctor-privacy-shield"
			className={`dnt-doctor-privacy-shield fixed inset-0 z-[200] flex items-center justify-center bg-[var(--bg)] transition-opacity duration-200 ${className}`}
		>
			<AuthArtBackground surfaceVariant="privacy_shield" overlayAlpha={0.32} />

			{/* Центрированная карточка врача на семантических токенах темы */}
			<div
				className={`relative z-10 w-[min(388px,92vw)] px-5 pt-6 pb-5 rounded-[22px] border border-[var(--glass-border,var(--line))] bg-[var(--glass-panel,var(--paper-strong))] text-[var(--ink)] backdrop-blur-xl shadow-2xl flex flex-col items-center text-center ${
					errorShake ? "animate-shake" : ""
				}`}
			>
				<PrivacyShieldCardHeader doctor={doctor} />
				<PrivacyShieldDotsAndError pin={pin} errorText={errorText} />
				<DoctorPrivacyShieldPinPad
					pin={pin}
					loading={loading}
					onKeyPress={handleKeyPress}
					onClear={handleClear}
					onBackspace={handleBackspace}
				/>
				<PrivacyShieldFooter onFullLock={onFullLock} onClinicLogout={onClinicLogout} />
			</div>
		</div>
	);
}
