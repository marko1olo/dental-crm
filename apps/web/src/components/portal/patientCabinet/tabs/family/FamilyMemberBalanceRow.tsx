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
			className="flex justify-between items-center px-3 py-2 bg-[var(--paper-soft)] rounded-lg text-xs"
		>
			<div className="flex items-center gap-1.5">
				{isAllowed ? (
					<Unlock size={14} className="text-[var(--success)] shrink-0" />
				) : (
					<Lock size={14} className="text-[var(--danger)] shrink-0" />
				)}
				<span className={isAllowed ? "text-[var(--ink)]" : "text-[var(--ink-muted)]"}>
					Оплата с общего счёта
				</span>
			</div>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => onToggleBalancePermission(member.id)}
				className={`min-h-[44px] sm:min-h-0 shrink-0 ${
					isAllowed ? "text-[var(--pc-success-fg,#047857)]" : "text-[var(--pc-danger-fg,#b91c1c)]"
				}`}
			>
				{isAllowed ? "Разрешено" : "Запрещено"}
			</DenteButton>
		</div>
	);
};
