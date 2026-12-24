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
	readonly hostedInModalSurface?: boolean | undefined;
	readonly className?: string | undefined;
}

export const FamilyWalletModalView: React.FC<FamilyWalletModalViewProps> =
	React.memo(function FamilyWalletModalView({
		logic,
		patientId,
		patientName,
		inline = false,
		hostedInModalSurface = false,
		className = "",
	}) {
		const {
			activeTab,
			setActiveTab,
			familyData,
			handleSavePermissions,
			onClose,
		} = logic;

		if (hostedInModalSurface) {
			return (
				<div className={`flex flex-col gap-3 text-[var(--ink)] ${className}`}>
					<FamilyWalletNavTabs
						activeTab={activeTab}
						setActiveTab={setActiveTab}
						inline={inline}
					/>
					<FamilyWalletTabBody logic={logic} patientId={patientId} />
				</div>
			);
		}

		return (
			<div
				data-testid="family-wallet-modal"
				role="region"
				aria-label="Семейный депозит"
				className={`bg-[var(--paper-strong)] border border-b-0 sm:border-b border-[var(--glass-border)] rounded-t-[24px] sm:rounded-2xl shadow-2xl w-full max-w-[820px] max-h-[90vh] sm:max-h-[92vh] flex flex-col overflow-hidden text-[var(--ink)] ${className}`}
			>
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
					hasMembers={logic.membersList.length > 0}
					inline={inline}
					onNavigateTab={setActiveTab}
					onSavePermissions={handleSavePermissions}
					onClose={onClose}
				/>
			</div>
		);
	});
