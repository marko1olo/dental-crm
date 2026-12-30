import React from "react";
import { Calendar } from "lucide-react";
import { DenteButton } from "../../../../ui/DenteButton";
import type { PatientCabinetFamilyMember } from "../../patientCabinetEngine";
import { calculateAge } from "./familyConstants";
import { FamilyMemberAppointmentBanner } from "./FamilyMemberAppointmentBanner";
import { FamilyMemberBalanceRow } from "./FamilyMemberBalanceRow";

export interface FamilyMemberCardProps {
	readonly member: PatientCabinetFamilyMember;
	readonly onToggleBalancePermission: (id: string) => void;
	readonly onOpenBookingForMember?: ((member: PatientCabinetFamilyMember) => void) | undefined;
	readonly onOpenBooking?: (() => void) | undefined;
	readonly onShowToast?: ((message: string) => void) | undefined;
}

export const FamilyMemberCard: React.FC<FamilyMemberCardProps> = ({
	member,
	onToggleBalancePermission,
	onOpenBookingForMember,
	onOpenBooking,
	onShowToast,
}) => {
	const age = calculateAge(member.birthDate);

	return (
		<article
			className="pc-family-member-card"
			data-testid={`family-member-${member.id}`}
			style={{
				background: "var(--paper)",
				border: "1px solid var(--line)",
				borderRadius: "12px",
				padding: "16px",
				display: "flex",
				flexDirection: "column",
				gap: "12px",
			}}
		>
			<div style={{ display: "flex", alignItems: "flex-start", gap: "12px" }}>
				<div
					style={{
						width: "44px",
						height: "44px",
						borderRadius: "50%",
						background: "var(--primary)",
						color: "var(--primary-fg, #ffffff)",
						display: "flex",
						alignItems: "center",
						justifyContent: "center",
						fontSize: "0.9375rem",
						fontWeight: 700,
						flexShrink: 0,
					}}
				>
					{member.avatarInitials || "ФС"}
				</div>

				<div style={{ flex: 1, minWidth: 0 }}>
					<strong style={{ fontSize: "0.9375rem", color: "var(--ink)", display: "block" }}>
						{member.fullName}
					</strong>
					<div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "0.8125rem", color: "var(--ink-muted)", marginTop: "2px" }}>
						<span style={{ fontWeight: 600, color: "var(--pc-accent-text)" }}>
							{member.relationshipRu}
						</span>
						{age !== null && <span>&bull; {age} лет</span>}
						{member.cardNumber && <span>&bull; № {member.cardNumber}</span>}
					</div>
				</div>
			</div>

			<FamilyMemberBalanceRow member={member} onToggleBalancePermission={onToggleBalancePermission} />

			<FamilyMemberAppointmentBanner member={member} />

			<div className="mt-auto pt-1">
				<DenteButton
					variant="secondary"
					size="md"
					fullWidth
					onClick={() => {
						if (onOpenBookingForMember) onOpenBookingForMember(member);
						else if (onOpenBooking) onOpenBooking();
						onShowToast?.(`Запись на приём для: ${member.fullName}`);
					}}
					data-testid={`btn-book-for-${member.id}`}
					leftIcon={<Calendar className="w-4 h-4 shrink-0" />}
				>
					Записать к врачу
				</DenteButton>
			</div>
		</article>
	);
};
