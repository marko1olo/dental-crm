import type { Dashboard, StaffMember } from "@dental/shared";
import type { WorkspaceProfile } from "./types";

export interface StaffDerivationsParams {
	newStaffName?: string | undefined;
	newChairName?: string | undefined;
	telegramAdminSecretDraft?: string | undefined;
	settingsTab?: string | undefined;
	dashboard?: Dashboard | null | undefined;
	telegramLinkStaffOptions?: StaffMember[] | undefined;
	activeWorkspaceProfile?: WorkspaceProfile | null | undefined;
}

export function deriveStaffSettings(params: StaffDerivationsParams) {
	const {
		newStaffName,
		newChairName,
		telegramAdminSecretDraft,
		settingsTab,
		dashboard,
		telegramLinkStaffOptions,
		activeWorkspaceProfile,
	} = params;

	const _newStaffReadyToCreate = (newStaffName || "").trim().length > 0;
	const _newChairReadyToCreate = (newChairName || "").trim().length > 0;
	const _adminSecretReady = (telegramAdminSecretDraft || "").trim().length > 0;
	const _adminSecretScopeWarning =
		settingsTab === "telegram"
			? "Этот секрет относится только к Telegram. Он не разблокирует настройки клиники, расписание или клинические данные, если для них включены отдельные секреты."
			: "Этот секрет относится только к настройкам клиники. Он не разблокирует расписание, Telegram или клинические данные, если для них включены отдельные секреты.";

	const _typedRoleQueues = dashboard?.shiftIntelligence?.roleQueues ?? [];
	const _typedStaffMembers = dashboard?.clinicSettings?.staff ?? [];
	const _typedTelegramLinkStaffOptions = telegramLinkStaffOptions ?? [];
	const _typedActiveWorkspaceProfile = activeWorkspaceProfile ?? null;
	const _typedWorkspaceProfiles = dashboard?.clinicSettings?.workspaceProfiles ?? [];
	const _typedRoleAccessPolicies = dashboard?.clinicSettings?.roleAccessPolicies ?? [];

	return {
		_newStaffReadyToCreate,
		_newChairReadyToCreate,
		_adminSecretReady,
		_adminSecretScopeWarning,
		_typedRoleQueues,
		_typedStaffMembers,
		_typedTelegramLinkStaffOptions,
		_typedActiveWorkspaceProfile,
		_typedWorkspaceProfiles,
		_typedRoleAccessPolicies,
	};
}
