/**
 * apps/web/src/components/patients/family/familyWalletModal/FamilyMemberAddSection.tsx
 * Section for creating family group and adding kin members with spend permissions.
 * Follows Mandates 8am, 8e, 8n, and Apple HIG.
 */

import React, { useState, useEffect, useRef } from "react";
import { Plus, UserPlus, Users, Search, Check, X } from "lucide-react";
import { searchPatientsList, type FamilyGroupListItem } from "../../../../services/patientsApi";
import { DenteButton, DenteCheckbox, DenteInput } from "../../../ui";
import { logger } from "../../../../utils/logger";
import { showToast } from "../../../GlobalToast";

interface PatientSearchResult {
	id: string;
	fullName: string;
	phone?: string | null | undefined;
}

export interface FamilyMemberAddSectionProps {
	readonly familyGroupId?: string | undefined;
	readonly currentPatientId: string;
	readonly currentPatientName?: string | null | undefined;
	readonly existingMemberIds: readonly string[];
	readonly onCreateFamilyGroup?: ((name: string) => Promise<void>) | undefined;
	readonly onSearchFamilyGroups?: ((search?: string) => Promise<FamilyGroupListItem[]>) | undefined;
	readonly onJoinFamilyGroup?: ((familyGroupId: string, canSpend?: boolean) => Promise<void>) | undefined;
	readonly onAddMember?: ((targetPatientId: string, canSpend: boolean) => Promise<void>) | undefined;
}

export const FamilyMemberAddSection: React.FC<FamilyMemberAddSectionProps> = React.memo(
	function FamilyMemberAddSection({
		familyGroupId,
		currentPatientId,
		currentPatientName,
		existingMemberIds,
		onCreateFamilyGroup,
		onSearchFamilyGroups,
		onJoinFamilyGroup,
		onAddMember,
	}) {
		const [isOpen, setIsOpen] = useState(false);
		const [groupName, setGroupName] = useState("");
		const [groupSearchQuery, setGroupSearchQuery] = useState("");
		const [existingGroups, setExistingGroups] = useState<FamilyGroupListItem[]>([]);
		const [isSearchingGroups, setIsSearchingGroups] = useState(false);
		const [searchQuery, setSearchQuery] = useState("");
		const [searchResults, setSearchResults] = useState<PatientSearchResult[]>([]);
		const [selectedPatient, setSelectedPatient] = useState<PatientSearchResult | null>(null);
		const [canSpend, setCanSpend] = useState(false);
		const [joinCanSpend, setJoinCanSpend] = useState(false);
		const [isSubmitting, setIsSubmitting] = useState(false);
		const searchTimeoutRef = useRef<NodeJS.Timeout | null>(null);

		useEffect(() => {
			if (!groupName && currentPatientName) {
				const surname = currentPatientName.split(" ")[0] || "";
				setGroupName(surname ? `Семья ${surname}` : "Семейный счёт");
			}
		}, [currentPatientName, groupName]);

		useEffect(() => {
			if (!searchQuery.trim() || searchQuery.trim().length < 2) {
				setSearchResults([]);
				return;
			}

			if (searchTimeoutRef.current) {
				clearTimeout(searchTimeoutRef.current);
			}

			searchTimeoutRef.current = setTimeout(async () => {
				try {
					const patientsList = await searchPatientsList(searchQuery, 10);
					const filtered = patientsList.filter(
						(p) => p.id !== currentPatientId && !existingMemberIds.includes(p.id),
					);
					setSearchResults(filtered);
				} catch (err) {
					logger.warn("Patient search for family member failed", err);
				}
			}, 250);

			return () => {
				if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
			};
		}, [searchQuery, currentPatientId, existingMemberIds]);

		const handleCreateGroup = async (e: React.FormEvent) => {
			e.preventDefault();
			if (isSubmitting) return;
			if (!groupName.trim()) {
				showToast("Введите название семейной группы", "warning");
				return;
			}
			if (!onCreateFamilyGroup) return;
			setIsSubmitting(true);
			try {
				await onCreateFamilyGroup(groupName.trim());
				setIsOpen(false);
			} finally {
				setIsSubmitting(false);
			}
		};

		const handleAddSelectedMember = async (e: React.FormEvent) => {
			e.preventDefault();
			if (isSubmitting) return;
			if (!selectedPatient) {
				showToast("Выберите пациента из списка для прикрепления", "warning");
				return;
			}
			if (!onAddMember) return;
			setIsSubmitting(true);
			try {
				await onAddMember(selectedPatient.id, canSpend);
				setSelectedPatient(null);
				setSearchQuery("");
				setSearchResults([]);
				setIsOpen(false);
			} finally {
				setIsSubmitting(false);
			}
		};

		if (!familyGroupId) {
			return (
				<div className="pt-2.5 border-t border-[var(--line-subtle)] flex flex-col gap-2">
					<div className="flex items-center gap-2.5">
						<div className="w-8 h-8 rounded-lg bg-[var(--paper-soft)] text-[var(--ink-muted)] flex items-center justify-center shrink-0">
							<Users className="w-4 h-4" />
						</div>
						<div className="min-w-0">
							<h4 className="text-xs font-bold text-[var(--ink)] leading-snug m-0">
								Создать семейный кошелёк
							</h4>
							<p className="text-[11px] text-[var(--muted)] leading-snug m-0 mt-0.5">
								Объедините балансы родственников для совместной оплаты лечения.
							</p>
						</div>
					</div>

					<form onSubmit={handleCreateGroup} className="flex flex-col sm:flex-row gap-2">
						<DenteInput
							type="text"
							value={groupName}
							onChange={(e) => setGroupName(e.target.value)}
							placeholder="Название (например, Семейный счёт)"
							containerClassName="flex-1"
							data-testid="input-create-family-group-name"
						/>
						<DenteButton
							type="submit"
							variant="secondary"
							size="md"
							aria-busy={isSubmitting}
							className="shrink-0"
							data-testid="btn-submit-create-family-group"
							leftIcon={<Plus className="w-4 h-4 shrink-0" />}
						>
							<span>Создать семью</span>
						</DenteButton>
					</form>

					{onSearchFamilyGroups && onJoinFamilyGroup && (
						<div className="pt-2 border-t border-[var(--line-subtle)] flex flex-col gap-2">
							<div className="flex flex-row items-center gap-2">
								<DenteInput
									type="text"
									value={groupSearchQuery}
									onChange={(e) => setGroupSearchQuery(e.target.value)}
									placeholder="Название семьи"
									containerClassName="flex-1 min-w-0"
									leftIcon={<Search className="w-3.5 h-3.5" />}
									data-testid="input-search-existing-family-groups"
								/>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									disabled={isSearchingGroups}
									className="shrink-0"
									onClick={() => {
										setIsSearchingGroups(true);
										void onSearchFamilyGroups(groupSearchQuery)
											.then((items) => setExistingGroups(items))
											.finally(() => setIsSearchingGroups(false));
									}}
									data-testid="btn-search-existing-family-groups"
								>
									{isSearchingGroups ? "Ищем" : "Найти"}
								</DenteButton>
							</div>
							{existingGroups.length > 0 && (
								<div className="space-y-2">
									<DenteCheckbox
										checked={joinCanSpend}
										onCheckedChange={setJoinCanSpend}
										label="Разрешить списание с общего семейного счёта"
										data-testid="checkbox-join-family-can-spend"
									/>
									<div className="max-h-36 overflow-y-auto rounded-lg border border-[var(--line)] bg-[var(--paper)] divide-y divide-[var(--line)]">
										{existingGroups.map((group) => (
											<div
												key={group.id}
												className="flex items-center justify-between gap-2 px-2.5 py-2 text-xs"
											>
												<span className="font-semibold text-[var(--ink)] truncate">
													{group.name}
												</span>
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													disabled={isSubmitting}
													onClick={() => {
														setIsSubmitting(true);
														void onJoinFamilyGroup(group.id, joinCanSpend).finally(() => setIsSubmitting(false));
													}}
													data-testid={`btn-join-family-group-${group.id}`}
												>
													Присоединить
												</DenteButton>
											</div>
										))}
									</div>
								</div>
							)}
						</div>
					)}
				</div>
			);
		}

		return (
			<div className="pt-2">
				{!isOpen ? (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsOpen(true)}
						data-testid="btn-open-add-family-member"
						leftIcon={<UserPlus className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
					>
						<span>Добавить родственника</span>
					</DenteButton>
				) : (
					<div className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/60 flex flex-col gap-3">
						<div className="flex items-center justify-between gap-2">
							<span className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5 min-w-0">
								<UserPlus className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
								<span className="min-w-0 break-words">Добавить пациента в семью</span>
							</span>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => {
									setIsOpen(false);
									setSelectedPatient(null);
									setSearchQuery("");
								}}
								className="w-7 h-7 md:min-h-[28px] md:min-w-[28px] max-md:min-h-[44px] max-md:min-w-[44px] max-md:h-11 max-md:w-11 p-0 text-[var(--muted)] hover:text-[var(--ink)]"
								title="Отмена"
								aria-label="Отменить добавление родственника"
								leftIcon={<X className="w-4 h-4 shrink-0" />}
							/>
						</div>

						{selectedPatient ? (
							<form onSubmit={handleAddSelectedMember} className="flex flex-col gap-3">
								<div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] flex items-center justify-between gap-2">
									<div>
										<span className="text-xs font-semibold text-[var(--ink)] block">
											{selectedPatient.fullName}
										</span>
										{selectedPatient.phone && (
											<span className="text-[11px] text-[var(--muted)]">
												{selectedPatient.phone}
											</span>
										)}
									</div>
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => setSelectedPatient(null)}
										className="text-xs text-[var(--muted)] hover:text-rose-600"
									>
										Сменить
									</DenteButton>
								</div>

								<DenteCheckbox
									checked={canSpend}
									onCheckedChange={setCanSpend}
									label="Разрешить списание с общего семейного счета"
								/>

								<div className="flex items-center justify-end gap-2 pt-1">
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => {
											setIsOpen(false);
											setSelectedPatient(null);
										}}
									>
										Отмена
									</DenteButton>
									<DenteButton
										type="submit"
										variant="primary"
										size="sm"
										aria-busy={isSubmitting}
										data-testid="btn-confirm-add-family-member"
										leftIcon={<Check className="w-3.5 h-3.5 shrink-0" />}
									>
										<span>Прикрепить к семье</span>
									</DenteButton>
								</div>
							</form>
						) : (
							<div className="flex flex-col gap-2">
								<DenteInput
									type="text"
									value={searchQuery}
									onChange={(e) => setSearchQuery(e.target.value)}
									placeholder="ФИО или телефон пациента"
									leftIcon={<Search className="w-3.5 h-3.5" />}
									data-testid="input-search-family-member"
									autoFocus
								/>

								{searchResults.length > 0 && (
									<div className="max-h-40 overflow-y-auto rounded-lg border border-[var(--line)] bg-[var(--paper)] divide-y divide-[var(--line)] shadow-2xs">
										{searchResults.map((p) => (
											<DenteButton
												key={p.id}
												type="button"
												variant="ghost"
												size="sm"
												multiline
												onClick={() => setSelectedPatient(p)}
												className="w-full justify-between rounded-none p-2.5 h-auto [&>span]:flex [&>span]:items-center [&>span]:justify-between [&>span]:gap-2"
												data-testid={`btn-select-family-candidate-${p.id}`}
											>
												<span className="text-xs font-semibold text-[var(--ink)]">
													{p.fullName}
												</span>
												{p.phone && (
													<span className="text-[11px] text-[var(--muted)]">
														{p.phone}
													</span>
												)}
											</DenteButton>
										))}
									</div>
								)}

								{searchQuery.trim().length >= 2 && searchResults.length === 0 && (
									<span className="text-[11px] text-[var(--muted)] px-1">
										Пациенты не найдены
									</span>
								)}
							</div>
						)}
					</div>
				)}
			</div>
		);
	},
);
