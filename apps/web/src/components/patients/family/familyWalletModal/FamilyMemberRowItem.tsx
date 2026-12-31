/**
 * apps/web/src/components/patients/family/familyWalletModal/FamilyMemberRowItem.tsx
 * Individual family member row in wallet modal with balance and permission toggles.
 * Mandate 8b: strictly <= 120 lines.
 */

import { Trash2, UserCheck, UserX } from "lucide-react";
import React from "react";
import { money } from "../../../../AppHelpers";
import { DenteButton } from "../../../ui";
import type { FamilyMemberItem } from "./types";

export interface FamilyMemberRowItemProps {
	readonly member: FamilyMemberItem;
	readonly isCurrent: boolean;
	readonly isHead: boolean;
	readonly canSpend: boolean;
	readonly onTogglePermission: (memberId: string) => void;
	readonly onRemoveMember?: ((memberId: string) => void) | undefined;
}

export const FamilyMemberRowItem: React.FC<FamilyMemberRowItemProps> =
	React.memo(function FamilyMemberRowItem({
		member,
		isCurrent,
		isHead,
		canSpend,
		onTogglePermission,
		onRemoveMember,
	}) {
		const initialLetter =
			member.fullName?.trim().charAt(0).toUpperCase() || "П";

		return (
			<div className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--paper-soft)] transition-colors">
				<div className="flex items-center gap-2.5 min-w-0">
					<div className="w-9 h-9 rounded-xl bg-[var(--teal-soft)] text-[var(--teal-text)] flex items-center justify-center font-bold text-xs shrink-0 shadow-2xs">
						{initialLetter}
					</div>
					<div className="min-w-0">
						<div className="flex items-center gap-1.5 flex-wrap">
							<span className="text-xs font-semibold text-[var(--ink)] truncate">
								{member.fullName}
							</span>
							{isHead && (
								<span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]">
									Глава
								</span>
							)}
							{isCurrent && (
								<span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-[var(--teal-soft)] text-[var(--teal-text)]">
									Текущий
								</span>
							)}
							{member.roleRu && (
								<span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-[var(--paper-soft)] text-[var(--muted)] border border-[var(--line)]">
									{member.roleRu}
								</span>
							)}
						</div>
						<div className="flex items-center gap-2 text-[11px] text-[var(--muted)] mt-0.5">
							{member.phone && <span>{member.phone}</span>}
							{member.personalBalanceRub !== undefined && (
								<span>Личный баланс: {money(member.personalBalanceRub)}</span>
							)}
						</div>
					</div>
				</div>

				<div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-[var(--line)]">
					<div className="text-left sm:text-right">
						<span className="text-xs font-semibold text-[var(--ink)] block">
							{canSpend ? "Доступ к общему счету" : "Списание ограничено"}
						</span>
						<span
							className={`text-[10px] block font-medium ${canSpend ? "text-[var(--ok-fg)]" : "text-[var(--warn-fg)]"}`}
						>
							{canSpend ? "Доступ открыт" : "Списание ограничено"}
						</span>
					</div>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onTogglePermission(member.id)}
						title={
							canSpend
								? "Запретить списание с общего счета"
								: "Разрешить списание с общего счета"
						}
						aria-label={`Переключить права списания для ${member.fullName}`}
						className={`rounded-xl whitespace-nowrap ${
							canSpend
								? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-fg)] hover:opacity-90"
								: "text-[var(--muted)]"
						}`}
						leftIcon={canSpend ? <UserCheck className="w-3.5 h-3.5 text-current shrink-0" /> : <UserX className="w-3.5 h-3.5 text-current shrink-0" />}
					>
						<span>{canSpend ? "Списание разрешено" : "Списание закрыто"}</span>
					</DenteButton>

					{onRemoveMember && !isHead && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onRemoveMember(member.id)}
							title={`Исключить ${member.fullName} из семьи`}
							aria-label={`Исключить ${member.fullName} из семьи`}
							className="h-8 w-8 p-0 rounded-xl text-[var(--muted)] hover:text-[var(--bad-fg)] hover:border-[var(--bad-line)] shrink-0"
							data-testid={`btn-remove-family-member-${member.id}`}
							leftIcon={<Trash2 className="w-3.5 h-3.5 text-current shrink-0" />}
						/>
					)}
				</div>
			</div>
		);
	});
