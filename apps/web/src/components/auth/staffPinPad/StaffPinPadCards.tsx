import React from "react";
import { UserCheck } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { formatDoctorRole } from "../doctorPrivacyShieldHelpers";
import { useTranslation } from "../../../i18n";
import type { StaffUser } from "./staffPinPadTypes";

interface StaffPinPadCardProps {
	staff: StaffUser;
	isSelected: boolean;
	pinHint?: string;
	onSelect: (staff: StaffUser) => void;
}

export function StaffPinPadCard({ staff, isSelected, pinHint, onSelect }: StaffPinPadCardProps) {
	const { t } = useTranslation("auth");
	const fullName = typeof staff?.fullName === "string" ? staff.fullName : t("common.unnamed");
	const initials = fullName
		? fullName.split(" ").filter(Boolean).map((p) => p[0] ?? "").join("").slice(0, 2)
		: "??";
	const roleText = typeof staff?.role === "string" ? formatDoctorRole(staff.role, t) : "";
	const roleAndPin = pinHint ? `${roleText} · ${pinHint}` : roleText;
	const avatarBg =
		typeof staff.color === "string" && staff.color
			? staff.color
			: "var(--primary)";
	const usesPrimaryBg = avatarBg === "var(--primary)";

	return (
		<DenteButton
			variant="secondary"
			size="md"
			fullWidth
			multiline
			className={`auth-staff-card h-auto justify-start text-start ${isSelected ? "active border-[var(--primary)] bg-[var(--primary-soft)]" : ""}`}
			onClick={() => onSelect(staff)}
		>
			<div
				className="auth-staff-avatar"
				style={{
					backgroundColor: avatarBg,
					...(usesPrimaryBg ? { color: "var(--primary-fg)" } : {}),
				}}
			>
				{initials}
			</div>
			<div className="auth-staff-info">
				<div className="auth-staff-name">{fullName}</div>
				{roleAndPin && <div className="auth-staff-role">{roleAndPin}</div>}
			</div>
			{isSelected && (
				<div className="auth-staff-check">
					<UserCheck size={18} />
				</div>
			)}
		</DenteButton>
	);
}
