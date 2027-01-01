/**
 * apps/web/src/components/patients/family/familyWalletModal/FamilyMembersBalanceList.tsx
 * Overview of Family Pooled Balance & Member Cards.
 * Mandate 8b: strictly <= 120 lines.
 */

import { Check, Pencil, ShieldCheck, Trash2, X } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import type { FamilyGroupListItem } from "../../../../services/patientsApi";
import { DenteButton, DenteInput } from "../../../ui";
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
	readonly onUpdateFamilyGroup?: ((name: string) => Promise<void>) | undefined;
	readonly onDeleteFamilyGroup?: (() => Promise<void>) | undefined;
	readonly onSearchFamilyGroups?: ((search?: string) => Promise<FamilyGroupListItem[]>) | undefined;
	readonly onJoinFamilyGroup?: ((familyGroupId: string, canSpend?: boolean) => Promise<void>) | undefined;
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
		onUpdateFamilyGroup,
		onDeleteFamilyGroup,
		onSearchFamilyGroups,
		onJoinFamilyGroup,
		onAddMember,
		onRemoveMember,
	}) {
		const membersList = familyData?.members ?? [];
		const existingMemberIds = membersList.map((m) => m.id);
		const [isEditingName, setIsEditingName] = useState(false);
		const [draftGroupName, setDraftGroupName] = useState(familyData?.name ?? "");
		const [isDirty, setIsDirty] = useState(false);
		const [confirmingDelete, setConfirmingDelete] = useState(false);
		const [isBusy, setIsBusy] = useState(false);
		const prevFamilyIdRef = useRef<string | undefined>(familyData?.id);

		useEffect(() => {
			const groupChanged = prevFamilyIdRef.current !== familyData?.id;
			if (!groupChanged && isDirty) return;
			prevFamilyIdRef.current = familyData?.id;
			setDraftGroupName(familyData?.name ?? "");
			if (groupChanged) {
				setIsDirty(false);
				setIsEditingName(false);
				setConfirmingDelete(false);
			}
		}, [familyData?.id, familyData?.name, isDirty]);

		const handleSaveName = async () => {
			if (!onUpdateFamilyGroup || !draftGroupName.trim() || isBusy) return;
			setIsBusy(true);
			try {
				await onUpdateFamilyGroup(draftGroupName.trim());
				setIsDirty(false);
				setIsEditingName(false);
			} finally {
				setIsBusy(false);
			}
		};

		const handleConfirmDelete = async () => {
			if (!onDeleteFamilyGroup || isBusy) return;
			setIsBusy(true);
			try {
				await onDeleteFamilyGroup();
				setConfirmingDelete(false);
			} finally {
				setIsBusy(false);
			}
		};

		return (
			<div className="flex flex-col gap-2.5">
				<FamilyPooledBalanceCard
					familyBalanceNumeric={familyBalanceNumeric}
					onNavigateTab={onNavigateTab}
				/>

				{familyData && (onUpdateFamilyGroup || onDeleteFamilyGroup) && (
					<div
						className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]"
						data-testid="family-group-management-bar"
					>
						{isEditingName ? (
							<div className="flex flex-1 items-center gap-2 min-w-0">
								<DenteInput
									type="text"
									value={draftGroupName}
									onChange={(e) => {
										setDraftGroupName(e.target.value);
										setIsDirty(true);
									}}
									placeholder="Название семейной группы"
									containerClassName="flex-1 min-w-[160px]"
									data-testid="input-edit-family-group-name"
								/>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									disabled={isBusy}
									onClick={() => void handleSaveName()}
									data-testid="btn-save-family-group-name"
									leftIcon={<Check className="w-3.5 h-3.5 shrink-0" />}
								>
									Сохранить
								</DenteButton>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => {
										setDraftGroupName(familyData.name);
										setIsDirty(false);
										setIsEditingName(false);
									}}
									aria-label="Отменить переименование"
									leftIcon={<X className="w-3.5 h-3.5 shrink-0" />}
								/>
							</div>
						) : (
							<>
								<span className="text-xs font-semibold text-[var(--ink)] truncate">
									Группа: {familyData.name}
								</span>
								<div className="flex items-center gap-1.5 shrink-0">
									{onUpdateFamilyGroup && (
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => setIsEditingName(true)}
											data-testid="btn-edit-family-group-name"
											leftIcon={<Pencil className="w-3.5 h-3.5 shrink-0" />}
										>
											Переименовать
										</DenteButton>
									)}
									{onDeleteFamilyGroup && !confirmingDelete && (
										<DenteButton
											type="button"
											variant="destructive-ghost"
											size="sm"
											onClick={() => setConfirmingDelete(true)}
											data-testid="btn-delete-family-group"
											leftIcon={<Trash2 className="w-3.5 h-3.5 shrink-0" />}
										>
											Удалить группу
										</DenteButton>
									)}
									{onDeleteFamilyGroup && confirmingDelete && (
										<>
											<DenteButton
												type="button"
												variant="destructive"
												size="sm"
												disabled={isBusy}
												onClick={() => void handleConfirmDelete()}
												data-testid="btn-confirm-delete-family-group"
											>
												Подтвердить удаление
											</DenteButton>
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												onClick={() => setConfirmingDelete(false)}
											>
												Отмена
											</DenteButton>
										</>
									)}
								</div>
							</>
						)}
					</div>
				)}

				<div className="flex flex-col gap-1.5">
					{familyData && (
						<>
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
									<div className="p-3 text-center text-xs text-[var(--muted)]">
										В семейной группе пока нет участников. Добавьте родственника ниже.
									</div>
								) : (
									membersList.map((member) => (
										<FamilyMemberRowItem
											key={member.id}
											member={member}
											isCurrent={member.id === patientId}
											isHead={member.id === familyData?.headPatientId}
											canSpend={spendingPermissions[member.id] === true}
											onTogglePermission={onTogglePermission}
											onRemoveMember={onRemoveMember}
										/>
									))
								)}
							</div>
						</>
					)}

					<FamilyMemberAddSection
						familyGroupId={familyData?.id}
						currentPatientId={patientId}
						currentPatientName={patientName}
						existingMemberIds={existingMemberIds}
						onCreateFamilyGroup={onCreateFamilyGroup}
						onSearchFamilyGroups={onSearchFamilyGroups}
						onJoinFamilyGroup={onJoinFamilyGroup}
						onAddMember={onAddMember}
					/>
				</div>
			</div>
		);
	});
