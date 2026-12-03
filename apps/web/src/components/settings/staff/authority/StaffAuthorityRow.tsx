import type { StaffAuthorityFlagKey } from "@dental/shared";
import React from "react";
import { Lock, Shield, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../../ui";
import { staffRoleTitle } from "../../settingsInviteRoles";
import { FLAG_HINTS, FLAG_TITLES, type RowState, type SaveState } from "./authorityTypes";

interface StaffAuthorityRowProps {
	row: RowState;
	save: SaveState;
	onToggleFlag: (row: RowState, flag: StaffAuthorityFlagKey, next: boolean) => void;
}

const FLAGS: StaffAuthorityFlagKey[] = ["canSignMedicalRecords", "canManageMoney", "canManageImports"];

export const StaffAuthorityRow: React.FC<StaffAuthorityRowProps> = ({ row, save, onToggleFlag }) => {
	return (
		<div className="p-3.5 border border-[var(--line)] rounded-xl bg-[var(--paper)] flex flex-col gap-3">
			<div className="flex items-center justify-between">
				<div className="min-w-0">
					<h5 className="m-0 text-sm font-semibold text-[var(--ink)] truncate">{row.name}</h5>
					<span className="text-xs text-[var(--muted)]">{staffRoleTitle(row.role)}</span>
				</div>
			</div>

			<div className="grid gap-2 sm:grid-cols-3">
				{FLAGS.map((flag) => {
					const isDerived = row.roleDerived[flag];
					const isEffective = row.effective[flag];
					const isSaving = save.kind === "saving" && save.staffId === row.staffId && save.flag === flag;

					return (
						<DenteButton
							key={flag}
							type="button"
							variant={isEffective ? "secondary" : "ghost"}
							onClick={() => onToggleFlag(row, flag, !isEffective)}
							disabled={isSaving || isDerived}
							title={FLAG_HINTS[flag]}
							className={`!h-auto p-2.5 min-h-[44px] rounded-xl text-left flex-col items-stretch justify-between whitespace-normal ${
								isEffective
									? "bg-[var(--primary-soft)] border-[var(--primary)]/40 text-[var(--primary-text)]"
									: "bg-[var(--paper-soft)] border-[var(--line)] text-[var(--muted)]"
							} ${isDerived ? "opacity-85 cursor-not-allowed" : ""}`}
						>
							<div className="flex items-center justify-between w-full mb-1">
								<span className="text-xs font-semibold">{FLAG_TITLES[flag]}</span>
								{isDerived ? (
									<span title="Задано ролью" className="inline-flex items-center">
										<Lock size={12} className="text-[var(--muted)]" />
									</span>
								) : isEffective ? (
									<ShieldCheck size={14} className="text-[var(--teal)]" />
								) : (
									<Shield size={14} className="text-[var(--muted)]" />
								)}
							</div>
							<span className="text-[11px] text-[var(--muted)] leading-tight">
								{isDerived ? "Задано ролью" : isEffective ? "Включено" : "Отключено"}
							</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
