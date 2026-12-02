import React from "react";
import { Lock, Unlock } from "lucide-react";
import { DenteButton } from "../../../../ui/DenteButton";
import type { PatientCabinetFamilyMember } from "../../patientCabinetEngine";

export interface FamilyMemberBalanceRowProps {
	readonly member: PatientCabinetFamilyMember;
	readonly onToggleBalancePermission: (id: string) => void;
}

export const FamilyMemberBalanceRow: React.FC<FamilyMemberBalanceRowProps> = ({
	member,
	onToggleBalancePermission,
}) => {
	const isAllowed = member.allowSpendFamilyBalance;

	return (
		<div
			style={{
				display: "flex",
				justifyContent: "space-between",
				alignItems: "center",
				padding: "8px 12px",
				background: "var(--pc-bg-subtle, #f8fafc)",
				borderRadius: "8px",
				fontSize: "0.8125rem",
			}}
		>
			<div className="flex items-center gap-1.5">
				{isAllowed ? (
					<Unlock size={14} className="text-[var(--success)] shrink-0" />
				) : (
					<Lock size={14} className="text-[var(--danger)] shrink-0" />
				)}
				<span className={isAllowed ? "text-[var(--ink)]" : "text-[var(--ink-muted)]"}>
					Оплата с общего счета
				</span>
			</div>
			<DenteButton
				variant="ghost"
				size="sm"
				onClick={() => onToggleBalancePermission(member.id)}
				className={isAllowed ? "text-[var(--success)] underline" : "text-[var(--danger)] underline"}
			>
				{isAllowed ? "Разрешено" : "Запрещено"}
			</DenteButton>
		</div>
	);
};
