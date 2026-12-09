/**
 * apps/web/src/components/patients/family/familyWalletModal/FamilyWalletModalView.tsx
 * View presentation component assembling all subcomponents.
 * Mandate 8b: strictly <= 120 lines.
 */
import React from "react";
import { FamilyWalletModalFooterActions } from "./FamilyWalletModalFooterActions";
import { FamilyWalletModalHeader } from "./FamilyWalletModalHeader";
import { FamilyWalletNavTabs } from "./FamilyWalletNavTabs";
import { FamilyWalletTabBody } from "./FamilyWalletTabBody";
import type { FamilyWalletLogic } from "./useFamilyWalletLogic";

export interface FamilyWalletModalViewProps {
	readonly logic: FamilyWalletLogic;
	readonly patientId: string;
	readonly patientName?: string | null | undefined;
	readonly inline?: boolean | undefined;
	readonly className?: string | undefined;
}

export const FamilyWalletModalView: React.FC<FamilyWalletModalViewProps> =
	React.memo(function FamilyWalletModalView({
		logic,
		patientId,
		patientName,
		inline = false,
		className = "",
	}) {
		const {
			activeTab,
			setActiveTab,
			familyData,
			handleSavePermissions,
			onClose,
		} = logic;

		return (
			<div
				data-testid="family-wallet-modal"
				role={inline ? "region" : "dialog"}
				aria-label={inline ? "Семейный депозит" : undefined}
				aria-modal={inline ? undefined : "true"}
				style={{ width: "100%", maxWidth: "820px" }}
				className={`bg-[var(--paper-strong)] border border-b-0 sm:border-b border-[var(--glass-border)] rounded-t-[24px] sm:rounded-2xl shadow-2xl w-full max-h-[90vh] sm:max-h-[92vh] flex flex-col overflow-hidden text-[var(--ink)] ${className}`}
				onClick={(e) => e.stopPropagation()}
				onKeyDown={(e) => e.stopPropagation()}
			>
				{!inline && (
					<div
						data-testid="family-wallet-mobile-handle"
						className="w-[36px] h-[5px] bg-[var(--line-strong,#94a3b8)] rounded-full mx-auto my-2.5 sm:hidden shrink-0 opacity-60"
					/>
				)}

				<FamilyWalletModalHeader
					familyData={familyData}
					patientName={patientName}
					inline={inline}
					onClose={onClose}
				/>

				<FamilyWalletNavTabs
					activeTab={activeTab}
					setActiveTab={setActiveTab}
					inline={inline}
				/>

				<FamilyWalletTabBody logic={logic} patientId={patientId} />

				<FamilyWalletModalFooterActions
					activeTab={activeTab}
					savingPermissions={logic.savingPermissions}
					inline={inline}
					onNavigateTab={setActiveTab}
					onSavePermissions={handleSavePermissions}
					onClose={onClose}
				/>
			</div>
		);
	});
