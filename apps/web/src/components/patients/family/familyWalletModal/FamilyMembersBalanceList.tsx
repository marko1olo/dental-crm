/**
 * apps/web/src/components/patients/family/familyWalletModal/FamilyMembersBalanceList.tsx
 * Overview of Family Pooled Balance & Member Cards.
 * Mandate 8b: strictly <= 120 lines.
 */

import { ShieldCheck } from "lucide-react";
import React from "react";
import { FamilyMemberAddSection } from "./FamilyMemberAddSection";
import { FamilyMemberRowItem } from "./FamilyMemberRowItem";
import { FamilyPooledBalanceCard } from "./FamilyPooledBalanceCard";
import type { FamilyGroupDetails, FamilyWalletTab } from "./types";

export interface FamilyMembersBalanceListProps {
	readonly familyData: FamilyGroupDetails | null;
	readonly familyBalanceNumeric: number;
	readonly patientId: string;
	readonly patientName?: string | null | undefined;
	readonly spendingPermissions: Record<string, boolean>;
	readonly onTogglePermission: (memberId: string) => void;
	readonly onNavigateTab: (tab: FamilyWalletTab) => void;
	readonly onCreateFamilyGroup?: ((name: string) => Promise<void>) | undefined;
	readonly onAddMember?: ((targetPatientId: string, canSpend: boolean) => Promise<void>) | undefined;
	readonly onRemoveMember?: ((memberId: string) => void) | undefined;
}

export const FamilyMembersBalanceList: React.FC<FamilyMembersBalanceListProps> =
	React.memo(function FamilyMembersBalanceList({
		familyData,
		familyBalanceNumeric,
		patientId,
		patientName,
		spendingPermissions,
		onTogglePermission,
		onNavigateTab,
		onCreateFamilyGroup,
		onAddMember,
		onRemoveMember,
	}) {
		const membersList = familyData?.members ?? [];
		const existingMemberIds = membersList.map((m) => m.id);

		return (
			<div className="flex flex-col gap-4">
				<FamilyPooledBalanceCard
					familyBalanceNumeric={familyBalanceNumeric}
					onNavigateTab={onNavigateTab}
				/>

				<div className="flex flex-col gap-2">
					<div className="flex items-center justify-between">
						<span className="text-xs font-bold text-[var(--ink)]">
							Участники семьи ({membersList.length})
						</span>
						<span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold inline-flex items-center gap-1">
							<ShieldCheck className="w-3.5 h-3.5" />
							Без комиссии
						</span>
					</div>

					<div
						data-testid="family-wallet-members-list"
						className="border border-[var(--line)] rounded-xl divide-y divide-[var(--line)] bg-[var(--paper)] overflow-hidden shadow-2xs"
					>
						{membersList.length === 0 ? (
							<div className="p-4 text-center text-xs text-[var(--muted)]">
								В семейной группе пока нет участников. Добавьте родственника ниже.
							</div>
						) : (
							membersList.map((member) => (
								<FamilyMemberRowItem
									key={member.id}
									member={member}
									isCurrent={member.id === patientId}
									isHead={member.id === familyData?.headPatientId}
									canSpend={spendingPermissions[member.id] !== false}
									onTogglePermission={onTogglePermission}
									onRemoveMember={onRemoveMember}
								/>
							))
						)}
					</div>

					<FamilyMemberAddSection
						familyGroupId={familyData?.id}
						currentPatientId={patientId}
						currentPatientName={patientName}
						existingMemberIds={existingMemberIds}
						onCreateFamilyGroup={onCreateFamilyGroup}
						onAddMember={onAddMember}
					/>
				</div>
			</div>
		);
	});
