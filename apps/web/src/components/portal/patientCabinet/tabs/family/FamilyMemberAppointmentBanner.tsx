import React from "react";
import { Calendar } from "lucide-react";
import { formatRussianDateIso, type PatientCabinetFamilyMember } from "../../patientCabinetEngine";

export interface FamilyMemberAppointmentBannerProps {
	readonly member: PatientCabinetFamilyMember;
}

export const FamilyMemberAppointmentBanner: React.FC<FamilyMemberAppointmentBannerProps> = ({ member }) => {
	if (!member.nextAppointmentDateIso) return null;

	return (
		<div
			className="flex items-start gap-2 px-3 py-2 bg-[var(--pc-primary-light)] rounded-lg text-xs"
		>
			<Calendar size={14} className="text-[var(--pc-accent-text,#0f766e)] shrink-0 mt-0.5" />
			<div className="flex flex-col gap-0.5">
				<span className="font-semibold text-[var(--pc-text-main)]">
					{formatRussianDateIso(member.nextAppointmentDateIso)} в {member.nextAppointmentTimeRu || "12:00"}
				</span>
				<span className="text-[var(--pc-text-muted)]">
					{member.nextAppointmentTitleRu}{member.nextAppointmentDoctor?.trim() ? ` (${member.nextAppointmentDoctor.trim()})` : ""}
				</span>
			</div>
		</div>
	);
};
