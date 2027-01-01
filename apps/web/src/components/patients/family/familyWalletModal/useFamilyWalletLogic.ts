/**
 * apps/web/src/components/patients/family/familyWalletModal/useFamilyWalletLogic.ts
 * Master coordinator hook for Family Wallet Modal.
 * Mandate 8b: strictly <= 120 lines.
 */
import { useId, useState } from "react";
import type { FamilyWalletModalProps, FamilyWalletTab } from "./types";
import { useFamilyWalletData } from "./useFamilyWalletData";
import { useFamilyWalletMutations } from "./useFamilyWalletMutations";

export function useFamilyWalletLogic(props: FamilyWalletModalProps) {
	const { onClose, patientId, onFamilyDataChanged } = props;
	const [activeTab, setActiveTab] = useState<FamilyWalletTab>("info");

	const topupAmountInputId = useId();
	const spendAmountInputId = useId();

	const data = useFamilyWalletData(props);
	const mutations = useFamilyWalletMutations({
		patientId,
		familyData: data.familyData,
		familyBalanceNumeric: data.familyBalanceNumeric,
		membersList: data.membersList,
		spendingPermissions: data.spendingPermissions,
		loadFamilyDetails: data.loadFamilyDetails,
		onFamilyDataChanged,
		setActiveTab,
	});

	return {
		activeTab,
		setActiveTab,
		loading: data.loading,
		savingPermissions: data.savingPermissions,
		permissionsLoadFailed: data.permissionsLoadFailed,
		detailsLoadError: data.detailsLoadError,
		historyLoadError: data.historyLoadError,
		loadFamilyDetails: data.loadFamilyDetails,
		loadFamilyHistory: data.loadFamilyHistory,
		submitting: mutations.submitting,
		familyData: data.familyData,
		familyBalanceNumeric: data.familyBalanceNumeric,
		membersList: data.membersList,
		spendingPermissions: data.spendingPermissions,
		handleTogglePermission: data.handleTogglePermission,
		handleSavePermissions: data.handleSavePermissions,
		topupAmount: mutations.topupAmount,
		setTopupAmount: mutations.setTopupAmount,
		topupPayerId: mutations.topupPayerId,
		setTopupPayerId: mutations.setTopupPayerId,
		topupMethod: mutations.topupMethod,
		setTopupMethod: mutations.setTopupMethod,
		topupComment: mutations.topupComment,
		setTopupComment: mutations.setTopupComment,
		spendAmount: mutations.spendAmount,
		setSpendAmount: mutations.setSpendAmount,
		spendPatientId: mutations.spendPatientId,
		setSpendPatientId: mutations.setSpendPatientId,
		spendNote: mutations.spendNote,
		setSpendNote: mutations.setSpendNote,
		transactions: data.transactions,
		topupAmountInputId,
		spendAmountInputId,
		handleExecuteTopup: mutations.handleExecuteTopup,
		handleExecuteSpend: mutations.handleExecuteSpend,
		handleCreateFamilyGroup: data.handleCreateFamilyGroup,
		handleUpdateFamilyGroup: data.handleUpdateFamilyGroup,
		handleDeleteFamilyGroup: data.handleDeleteFamilyGroup,
		handleSearchFamilyGroups: data.handleSearchFamilyGroups,
		handleJoinExistingFamilyGroup: data.handleJoinExistingFamilyGroup,
		handleAddMember: data.handleAddMember,
		handleRemoveMember: data.handleRemoveMember,
		patientName: props.patientName,
		onClose,
	};
}

export type FamilyWalletLogic = ReturnType<typeof useFamilyWalletLogic>;
