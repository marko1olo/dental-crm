/**
 * apps/web/src/components/patients/family/familyWalletModal/FamilyWalletModalFooterActions.tsx
 * Footer bar and action controls for Family Wallet Modal.
 * Mandate 8b: strictly <= 120 lines.
 */

import { Check, Loader2 } from "lucide-react";
import React from "react";
import { DenteButton } from "../../../ui";
import type { FamilyWalletTab } from "./types";

export interface FamilyWalletModalFooterActionsProps {
	readonly activeTab: FamilyWalletTab;
	readonly savingPermissions?: boolean | undefined;
	readonly hasMembers?: boolean | undefined;
	readonly inline?: boolean | undefined;
	readonly onNavigateTab: (tab: FamilyWalletTab) => void;
	readonly onSavePermissions: () => void;
	readonly onClose: () => void;
}

export const FamilyWalletModalFooterActions: React.FC<FamilyWalletModalFooterActionsProps> =
	React.memo(function FamilyWalletModalFooterActions({
		activeTab,
		savingPermissions = false,
		hasMembers = false,
		inline = false,
		onSavePermissions,
		onClose,
	}) {
		const showSavePermissions =
			hasMembers && (activeTab === "info" || activeTab === "overview");
		return (
			<div className="flex flex-col sm:flex-row items-center justify-between w-full gap-2.5">
				<span className="text-[11px] text-[var(--muted)] text-center sm:text-left">
					Общий счёт семьи без комиссии
				</span>

				<div className="flex flex-row items-center gap-2 w-full sm:w-auto justify-end shrink-0">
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

					{showSavePermissions && (
						<DenteButton
							type="button"
							variant={inline ? "secondary" : "primary"}
							size="md"
							onClick={() => {
								if (!savingPermissions) onSavePermissions();
							}}
							aria-busy={savingPermissions}
							className="w-full sm:w-auto whitespace-nowrap"
							leftIcon={
								savingPermissions ? (
									<Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
								) : (
									<Check className="w-3.5 h-3.5 shrink-0" />
								)
							}
						>
							<span>{savingPermissions ? "Сохраняем" : "Сохранить права"}</span>
						</DenteButton>
					)}
				</div>
			</div>
		);
	});
