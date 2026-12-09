/**
 * apps/web/src/components/patients/family/familyWalletModal/FamilyWalletModalFooterActions.tsx
 * Footer bar and action controls for Family Wallet Modal.
 * Mandate 8b: strictly <= 120 lines.
 */

import { Check, Loader2, Plus, X } from "lucide-react";
import React from "react";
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
			<div className="flex flex-col sm:flex-row items-center justify-between px-4 py-3 border-t border-[var(--glass-border)] bg-[var(--paper-strong)] gap-3 shrink-0">
				<span className="text-[11px] text-[var(--muted)] text-center sm:text-left">
					Семейная группа • Точный финансовый учет без копеечного дрифта
				</span>

				<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto justify-end shrink-0">
					{!inline && (
						<button
							type="button"
							onClick={onClose}
							className="min-h-[44px] sm:min-h-[36px] h-9 px-3.5 border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-[var(--ink)] text-xs font-semibold rounded-xl cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5 shadow-2xs w-full sm:w-auto whitespace-nowrap"
						>
							<X className="w-3.5 h-3.5 shrink-0" />
							<span>Закрыть</span>
						</button>
					)}

					{(activeTab === "info" || activeTab === "overview") && (
						<div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto">
							<button
								type="button"
								onClick={() => {
									if (!savingPermissions) onSavePermissions();
								}}
								aria-busy={savingPermissions}
								className="min-h-[44px] sm:min-h-[36px] h-9 px-3 border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-[var(--ink)] text-xs font-semibold rounded-xl cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5 shadow-2xs whitespace-nowrap"
							>
								{savingPermissions ? (
									<Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
								) : (
									<Check className="w-3.5 h-3.5 shrink-0" />
								)}
								<span>{savingPermissions ? "Сохранение..." : "Сохранить права"}</span>
							</button>

							<button
								type="button"
								onClick={() => onNavigateTab("topup")}
								className="min-h-[44px] sm:min-h-[36px] h-9 px-3.5 bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-semibold rounded-xl cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5 shadow-xs whitespace-nowrap"
							>
								<Plus className="w-3.5 h-3.5 shrink-0" />
								<span className="hidden sm:inline">
									Пополнить семейный счет
								</span>
								<span className="sm:hidden inline">Пополнить</span>
							</button>
						</div>
					)}
				</div>
			</div>
		);
	});
