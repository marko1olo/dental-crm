/**
 * apps/web/src/components/patient/FamilyWalletModal.tsx
 *
 * Семейный общий кошелек (Family Wallet) и распределение баланса.
 * Реализует требования THE HAMMER, Мандата 8b (фасад <= 120 строк) и Apple HIG.
 * Тонкий канонический фасад, делегирующий логику модулям в ./familyWalletModal.
 */

import React from "react";
import { ResponsiveModalSurface } from "../../ui";
import {
	type FamilyGroupDetails,
	type FamilyMemberItem,
	type FamilyWalletModalProps,
	FamilyWalletModalFooterActions,
	FamilyWalletModalHeader,
	FamilyWalletModalView,
	type FamilyWalletTab,
	useFamilyWalletLogic,
} from "./familyWalletModal/index";

export type {
	FamilyGroupDetails,
	FamilyMemberItem,
	FamilyWalletModalProps,
	FamilyWalletTab,
};

export const FamilyWalletModal: React.FC<FamilyWalletModalProps> = React.memo(
	function FamilyWalletModal(props) {
		const { isOpen, onClose, patientId, patientName, className = "" } = props;
		const logic = useFamilyWalletLogic(props);

		if (!isOpen) return null;

		if (props.inline) {
			return (
				<div
					data-testid="family-wallet-modal"
					role="region"
					aria-label="Семейный депозит"
					className={`family-wallet-inline-view mt-2 border border-[var(--line)] rounded-2xl overflow-hidden bg-[var(--paper-strong)] shadow-xs flex flex-col text-[var(--ink)] ${className}`}
				>
					<FamilyWalletModalHeader
						familyData={logic.familyData}
						patientName={patientName}
						inline={true}
						onClose={onClose}
					/>
					<FamilyWalletModalView
						logic={logic}
						patientId={patientId}
						patientName={patientName}
						inline={true}
						hostedInModalSurface={true}
					/>
					<div className="px-4 py-2.5 border-t border-[var(--line)] bg-[var(--paper-soft)]">
						<FamilyWalletModalFooterActions
							activeTab={logic.activeTab}
							savingPermissions={logic.savingPermissions}
							hasMembers={logic.membersList.length > 0}
							inline={true}
							onNavigateTab={logic.setActiveTab}
							onSavePermissions={logic.handleSavePermissions}
							onClose={onClose}
						/>
					</div>
				</div>
			);
		}

		const modalTitle = logic.familyData?.name?.trim() || "Семейный депозит";
		const modalSubtitle = patientName
			? `Пациент: ${patientName}`
			: "Общий семейный депозит и баланс родственников";

		return (
			<ResponsiveModalSurface
				open={isOpen}
				onClose={onClose}
				title={modalTitle}
				subtitle={modalSubtitle}
				size="lg"
				mobilePresentation="bottom-sheet"
				testId="family-wallet-modal"
				footer={
					<FamilyWalletModalFooterActions
						activeTab={logic.activeTab}
						savingPermissions={logic.savingPermissions}
						hasMembers={logic.membersList.length > 0}
						inline={false}
						onNavigateTab={logic.setActiveTab}
						onSavePermissions={logic.handleSavePermissions}
						onClose={onClose}
					/>
				}
			>
				<FamilyWalletModalView
					logic={logic}
					patientId={patientId}
					patientName={patientName}
					inline={false}
					hostedInModalSurface={true}
					className={className}
				/>
			</ResponsiveModalSurface>
		);
	},
);

export default FamilyWalletModal;
