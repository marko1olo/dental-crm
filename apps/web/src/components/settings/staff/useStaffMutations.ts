import { useCallback, useState } from "react";
import { actionFailureToast } from "../../../lib/panelStateText";
import { clientLogger } from "../../../services/logging/clientLogger";
import { deleteStaffMemberApi, SettingsApiError } from "../../../services/settingsApi";
import { showToast } from "../../GlobalToast";
import {
	planStaffCredentialUpdate,
	reloadStaffList,
	requestStaffMutation,
	type SettingsAccessHeaders,
	type StaffCredentialKind,
	staffCredentialFailedAction,
	staffCredentialSavedMessage,
} from "../staffMutationRequest";

export function useStaffMutations(
	accessHeaders?: SettingsAccessHeaders,
	loadDashboard?: () => Promise<unknown>,
) {
	const [loading, setLoading] = useState(false);

	const updatePhone = useCallback(async (staffId: string, phone: string) => {
		setLoading(true);
		try {
			const outcome = await requestStaffMutation({
				url: `/api/settings/staff/${staffId}`,
				method: "PUT",
				accessHeaders,
				logLabel: "телефон не сохранён",
				body: { phone: phone.trim() || null },
			});
			if (!outcome.ok) {
				showToast(outcome.message ?? actionFailureToast("Телефон не сохранён", outcome.status), "error");
				return;
			}
			await reloadStaffList(loadDashboard);
			showToast("Телефон сотрудника сохранён", "success");
		} finally {
			setLoading(false);
		}
	}, [accessHeaders, loadDashboard]);

	const updateCredential = useCallback(async (
		staffId: string,
		kind: StaffCredentialKind,
		value: string,
	) => {
		const plan = planStaffCredentialUpdate(kind, value);
		if (!plan.ok) {
			showToast(plan.warning, "warning");
			return;
		}
		setLoading(true);
		try {
			const outcome = await requestStaffMutation({
				url: `/api/settings/staff/${staffId}/credentials`,
				method: "POST",
				accessHeaders,
				logLabel: staffCredentialFailedAction(kind, "сотрудника"),
				body: plan.body,
			});
			if (!outcome.ok) {
				showToast(outcome.message ?? actionFailureToast("Ошибка обновления доступа", outcome.status), "error");
				return;
			}
			showToast(staffCredentialSavedMessage(kind, "сотрудника"), "success");
		} finally {
			setLoading(false);
		}
	}, [accessHeaders]);

	const deleteStaffMember = useCallback(
		async (staffId: string, fullName?: string) => {
			setLoading(true);
			try {
				await deleteStaffMemberApi(staffId, {
					headers:
						typeof accessHeaders === "function" ? accessHeaders({}) : undefined,
				});
				await reloadStaffList(loadDashboard);
				showToast(
					fullName ? `Сотрудник «${fullName}» удалён` : "Сотрудник удалён",
					"success",
				);
			} catch (err: unknown) {
				clientLogger.warn("[useStaffMutations] Failed to delete staff member", err, {
					module: "useStaffMutations",
					staffId,
				});
				const status = err instanceof SettingsApiError ? err.status : null;
				const msg =
					err instanceof Error && err.message.trim()
						? err.message
						: actionFailureToast("Сотрудник не удалён", status);
				showToast(msg, "error");
			} finally {
				setLoading(false);
			}
		},
		[accessHeaders, loadDashboard],
	);

	return { loading, updatePhone, updateCredential, deleteStaffMember };
}
