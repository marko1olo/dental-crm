import type { StaffRole } from "@dental/shared";
import type React from "react";
import { useCallback, useState } from "react";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { actionFailureToast } from "../../../lib/panelStateText";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import {
	createStaffMemberApi,
	SettingsApiError,
	validateStaffDuplicatesApi,
} from "../../../services/settingsApi";
import { reloadStaffList, type SettingsAccessHeaders } from "../staffMutationRequest";

export function useStaffAddForm(accessHeaders?: SettingsAccessHeaders, loadDashboard?: () => Promise<unknown>) {
	const [loading, setLoading] = useState(false);
	const [checkingDuplicates, setCheckingDuplicates] = useState(false);
	const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);
	const [confirmedDuplicateOnce, setConfirmedDuplicateOnce] = useState(false);
	const [name, setNameState] = useState("");
	const [role, setRole] = useState<StaffRole>("doctor");
	const [phone, setPhoneState] = useState("");
	const [email, setEmailState] = useState("");
	const [snils, setSnilsState] = useState("");

	const resetDuplicateNotice = () => {
		setDuplicateWarning(null);
		setConfirmedDuplicateOnce(false);
	};

	const setName = (val: string) => {
		setNameState(val);
		resetDuplicateNotice();
	};
	const setPhone = (val: string) => {
		setPhoneState(val);
		resetDuplicateNotice();
	};
	const setEmail = (val: string) => {
		setEmailState(val);
		resetDuplicateNotice();
	};
	const setSnils = (val: string) => {
		setSnilsState(val);
		resetDuplicateNotice();
	};

	const checkDuplicates = useCallback(async (): Promise<boolean> => {
		const trimmedName = name.trim();
		const trimmedPhone = phone.trim();
		const trimmedEmail = email.trim();
		const trimmedSnils = snils.trim();
		if (!trimmedName && !trimmedPhone && !trimmedEmail && !trimmedSnils) {
			setDuplicateWarning(null);
			return false;
		}
		setCheckingDuplicates(true);
		try {
			const res = await validateStaffDuplicatesApi(
				{
					...(trimmedName ? { fullName: trimmedName } : {}),
					...(trimmedPhone ? { phone: trimmedPhone } : {}),
					...(trimmedEmail ? { email: trimmedEmail } : {}),
					...(trimmedSnils ? { snils: trimmedSnils } : {}),
				},
				{
					headers:
						typeof accessHeaders === "function" ? accessHeaders({}) : undefined,
				},
			);
			if (res.isDuplicate) {
				const conflictRec = isPlainRecord(res.conflict) ? res.conflict : null;
				const conflictReason =
					conflictRec && typeof conflictRec.message === "string" && conflictRec.message.trim()
						? conflictRec.message.trim()
						: "Найден сотрудник с похожими данными (ФИО, телефон, почта или СНИЛС). Проверьте список активного персонала.";
				setDuplicateWarning(conflictReason);
				return true;
			}
			setDuplicateWarning(null);
			return false;
		} catch (err: unknown) {
			clientLogger.warn("[useStaffAddForm] Duplicate validation failed", err, {
				module: "useStaffAddForm",
			});
			return false;
		} finally {
			setCheckingDuplicates(false);
		}
	}, [name, phone, email, snils, accessHeaders]);

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (loading) return;
		if (!name.trim()) {
			showToast("Укажите ФИО сотрудника", "warning");
			return;
		}
		if (!confirmedDuplicateOnce) {
			const hasDuplicate = await checkDuplicates();
			if (hasDuplicate) {
				setConfirmedDuplicateOnce(true);
				showToast("Найден похожий сотрудник. Проверьте данные или нажмите «Создать сотрудника» повторно.", "warning");
				return;
			}
		}
		const addedName = name.trim();
		setLoading(true);
		try {
			await createStaffMemberApi(
				{
					fullName: addedName,
					role,
					phone: phone.trim() || null,
					email: email.trim() || null,
					snils: snils.trim() || null,
					active: true,
					canSignMedicalRecords: role === "doctor",
					canManageMoney: role === "administrator" || role === "owner",
					canManageImports: role === "owner",
					color: "#3b82f6",
				},
				{
					headers:
						typeof accessHeaders === "function" ? accessHeaders({}) : undefined,
				},
			);
			setNameState("");
			setPhoneState("");
			setEmailState("");
			setSnilsState("");
			resetDuplicateNotice();
			const refreshed = await reloadStaffList(loadDashboard);
			showToast(`Сотрудник «${addedName}» добавлен.${refreshed ? "" : " Обновите страницу."}`, "success");
		} catch (err: unknown) {
			const status = err instanceof SettingsApiError ? err.status : null;
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: actionFailureToast(`Сотрудник «${addedName}» не добавлен`, status);
			showToast(msg, "error");
		} finally {
			setLoading(false);
		}
	};

	return {
		loading,
		checkingDuplicates,
		duplicateWarning,
		checkDuplicates,
		name,
		setName,
		role,
		setRole,
		phone,
		setPhone,
		email,
		setEmail,
		snils,
		setSnils,
		handleSubmit,
	};
}
