import React from "react";
import { UserCheck } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { formatDoctorRole } from "../doctorPrivacyShieldHelpers";
import type { StaffUser } from "./staffPinPadTypes";

interface StaffPinPadCardProps {
	staff: StaffUser;
	isSelected: boolean;
	pinHint?: string;
	onSelect: (staff: StaffUser) => void;
}

export function StaffPinPadCard({ staff, isSelected, pinHint, onSelect }: StaffPinPadCardProps) {
	const fullName = typeof staff?.fullName === "string" ? staff.fullName : "Без имени";
	const initials = fullName
		? fullName.split(" ").filter(Boolean).map((p) => p[0] ?? "").join("").slice(0, 2)
		: "??";
	const roleText = typeof staff?.role === "string" ? formatDoctorRole(staff.role) : "";
	const roleAndPin = pinHint ? `${roleText} · ${pinHint}` : roleText;

	return (
		<DenteButton
			variant="secondary"
			size="md"
			fullWidth
			className={`auth-staff-card h-auto justify-start text-left ${isSelected ? "active border-[var(--primary)] bg-[var(--primary-soft)]" : ""}`}
			onClick={() => onSelect(staff)}
		>
			<div
				className="auth-staff-avatar"
				style={{
					backgroundColor:
						typeof staff.color === "string" && staff.color
							? staff.color
							: "var(--primary)",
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
