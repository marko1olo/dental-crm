import React from "react";
import { Pause, ShieldCheck } from "lucide-react";
import { formatDoctorRole, getDoctorInitials, type DoctorProfile } from "../doctorPrivacyShieldHelpers";
import { useTranslation } from "../../../i18n";

interface PrivacyShieldCardHeaderProps {
	doctor?: DoctorProfile | null | undefined;
}

export function PrivacyShieldCardHeader({ doctor }: PrivacyShieldCardHeaderProps) {
	const { t } = useTranslation("auth");
	const doctorDisplayName = doctor?.fullName || doctor?.name || t("auth.roleDoctorDental");
	const doctorInitials = getDoctorInitials(doctorDisplayName);
	const doctorRoleLabel = formatDoctorRole(doctor?.role, t);

	return (
		<>
			{/* Аватар текущего врача */}
			<div className="relative w-[72px] h-[72px] rounded-full bg-[var(--primary)] text-[var(--primary-fg)] flex items-center justify-center text-2xl font-bold shadow-lg border-2 border-[var(--line)] mb-3 shrink-0">
				<span>{doctorInitials}</span>
				<div
					className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full bg-[var(--ok-fg)] text-white border-2 border-[var(--paper)] flex items-center justify-center"
					title={t("auth.privacyProtectedTitle")}
				>
					<ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
				</div>
			</div>

			{/* Имя врача */}
			<h3 className="text-[17px] font-semibold text-[var(--ink)] m-0 mb-0.5 text-center tracking-tight max-w-[280px] truncate">
				{doctorDisplayName}
			</h3>

			{/* Роль врача */}
			<div className="text-xs text-[var(--ink-muted)] mb-2.5 font-normal">
				{doctorRoleLabel}
			</div>

			{/* Плашка паузы */}
			<div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[var(--warn-bg)] border border-[var(--warn-fg)]/30 text-[var(--warn-fg)] text-xs font-semibold mb-3.5">
				<Pause className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
				<span>{t("auth.privacyPausedBadge")}</span>
			</div>

			{/* Описание сохранности данных */}
			<p className="text-xs text-[var(--ink-muted)] m-0 mb-4 leading-snug max-w-[290px]">
				{t("auth.privacySavedHint")}
			</p>
		</>
	);
}
