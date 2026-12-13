/**
 * apps/web/src/components/patients/family/familyWalletModal/FamilyWalletModalFooterActions.tsx
 * Footer bar and action controls for Family Wallet Modal.
 * Mandate 8b: strictly <= 120 lines.
 */

import { Check, Loader2, Plus } from "lucide-react";
import React from "react";
import { DenteButton } from "../../../ui";
import type { FamilyWalletTab } from "./types";

export interface FamilyWalletModalFooterActionsProps {
	readonly activeTab: FamilyWalletTab;
	readonly savingPermissions?: boolean | undefined;
	readonly inline?: boolean | undefined;
	readonly onNavigateTab: (tab: FamilyWalletTab) => void;
	readonly onSavePermissions: () => void;
	readonly onClose: () => void;
}

export const FamilyWalletModalFooterActions: React.FC<FamilyWalletModalFooterActionsProps> =
	React.memo(function FamilyWalletModalFooterActions({
		activeTab,
		savingPermissions = false,
		inline = false,
		onNavigateTab,
		onSavePermissions,
		onClose,
	}) {
		return (
			<div className="flex flex-col sm:flex-row items-center justify-between w-full gap-3">
				<span className="text-[11px] text-[var(--muted)] text-center sm:text-left">
					Семейная группа • Точный финансовый учет без копеечного дрифта
				</span>

				<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto justify-end shrink-0">
					{!inline && (
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={onClose}
							className="w-full sm:w-auto whitespace-nowrap"
						>
							Отмена
						</DenteButton>
					)}

					{(activeTab === "info" || activeTab === "overview") && (
						<div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto">
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								onClick={() => {
									if (!savingPermissions) onSavePermissions();
								}}
								aria-busy={savingPermissions}
								className="whitespace-nowrap"
								leftIcon={
									savingPermissions ? (
										<Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
									) : (
										<Check className="w-3.5 h-3.5 shrink-0" />
									)
								}
							>
								<span>{savingPermissions ? "Сохранение..." : "Сохранить права"}</span>
							</DenteButton>

							<DenteButton
								type="button"
								variant="primary"
								size="md"
								onClick={() => onNavigateTab("topup")}
								className="whitespace-nowrap"
								leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" />}
							>
								<span className="hidden sm:inline">
									Пополнить семейный счет
								</span>
								<span className="sm:hidden inline">Пополнить</span>
							</DenteButton>
						</div>
					)}
				</div>
			</div>
		);
	});
