/**
 * SelfCheckinWelcomeCard.tsx
 * (DOMAIN: PORTAL & SELF-CHECKIN KIOSK)
 *
 * Patient Welcome Banner for Kiosk Screen:
 * - Formats patient name respectfully
 * - Displays doctor name & appointment time
 */

import React, { memo } from "react";
import { CheckCircle2 } from "lucide-react";

export interface SelfCheckinWelcomeCardProps {
	readonly patientName: string;
	readonly appointmentTime: string;
	readonly doctorName: string;
}

export const SelfCheckinWelcomeCard: React.FC<SelfCheckinWelcomeCardProps> = memo(({
	patientName,
	appointmentTime,
	doctorName,
}) => {
	const formatPatientDisplayName = (raw: string) => {
		const parts = raw.trim().split(/\s+/);
		if (parts.length === 1) return parts[0];
		if (parts.length === 2) return `${parts[0]} ${parts[1]?.charAt(0)}.`;
		return `${parts[1] || parts[0]} ${parts[0]?.charAt(0)}.${parts[2] ? ` ${parts[2].charAt(0)}.` : ""}`;
	};

	return (
		<div className="selfcheckin-welcome-card">
			<span className="selfcheckin-welcome-icon">
				<CheckCircle2 size={28} className="text-[var(--primary-text)]" />
			</span>
			<div>
				<div
					className="selfcheckin-welcome-name"
					title={patientName ? `Пациент: ${patientName}` : undefined}
					data-patient-name={patientName}
				>
					{patientName ? (
						<>
							<span>Здравствуйте, </span>
							<strong className="text-[var(--primary-text)]">
								{formatPatientDisplayName(patientName)}
							</strong>
							<span>!</span>
						</>
					) : (
						"Добро пожаловать в клинику!"
					)}
				</div>
				<div className="selfcheckin-welcome-sub flex flex-col gap-0.5 leading-snug">
					{appointmentTime && doctorName ? (
						<>
							<div>
								Ваш приём: <strong>{appointmentTime}</strong>
							</div>
							<div>
								Врач: <strong>{doctorName}</strong>
							</div>
						</>
					) : appointmentTime ? (
						<div>Ваш приём: <strong>{appointmentTime}</strong></div>
					) : doctorName ? (
						<div>Врач: <strong>{doctorName}</strong></div>
					) : (
						<div>Выберите цель визита на сенсорном терминале самообслуживания.</div>
					)}
				</div>
			</div>
		</div>
	);
});

SelfCheckinWelcomeCard.displayName = "SelfCheckinWelcomeCard";
