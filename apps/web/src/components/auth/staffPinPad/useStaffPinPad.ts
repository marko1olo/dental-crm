import { useEffect, useState } from "react";
import { showToast } from "../../GlobalToast";
import {
	DEMO_CHIEF_DOCTOR,
	resolveInitialSelectedStaff,
	resolveStaffPinKeyPress,
	resolveStaffUnlockListState,
	resolveStaffUnlockPhase,
} from "../staffUnlockState";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { DENTE_CLINIC_TOKEN_KEY, DENTE_STAFF_TOKEN_KEY, safeLocalStorageSetItem } from "../../../lib/safeLocalStorage";
import { staffLoginApi } from "../../../services/authApi";
import { getDemoShowcaseStaff } from "../../../utils/demoModeEngine";
import { useTranslation } from "../../../i18n";
import { type StaffPinPadProps, type StaffUser, demoStaffToStaffUser, toStaffUser } from "./staffPinPadTypes";
import { requestStaffUnlock } from "./staffPinPadApi";

function resolveDemoFallbackStaffUser(): StaffUser {
	const firstDemo = getDemoShowcaseStaff()[0];
	return firstDemo ? demoStaffToStaffUser(firstDemo) : toStaffUser(DEMO_CHIEF_DOCTOR);
}

export function useStaffPinPad({
	staffMembers,
	staffListLoading,
	onUnlockSuccess,
}: Pick<StaffPinPadProps, "staffMembers" | "staffListLoading" | "onUnlockSuccess">) {
	const { t } = useTranslation("auth");
	const listState = resolveStaffUnlockListState(staffMembers);
	const listPhase = resolveStaffUnlockPhase({ isLoading: staffListLoading, list: listState });
	const activeStaff = listState.phase === "ready" ? listState.activeStaff : [];

	const [selectedUser, setSelectedUser] = useState<StaffUser | null>(() => {
		const initial = resolveInitialSelectedStaff({
			activeStaff,
			listPhase,
			isDemoMode: isDemoShowcaseMode(),
			demoFallbackUser: resolveDemoFallbackStaffUser(),
		});
		return initial ? toStaffUser(initial) : null;
	});
	const [pin, setPin] = useState("");
	const [errorShake, setErrorShake] = useState(false);
	const [loading, setLoading] = useState(false);
	const [errorText, setErrorText] = useState<string | null>(null);

	useEffect(() => {
		if (selectedUser) return;
		const resolved = resolveInitialSelectedStaff({
			activeStaff,
			listPhase,
			isDemoMode: isDemoShowcaseMode(),
			demoFallbackUser: resolveDemoFallbackStaffUser(),
		});
		if (resolved) setSelectedUser(toStaffUser(resolved));
	}, [activeStaff, selectedUser, listPhase]);

	const failUnlock = (message: string) => {
		showToast(message, "error");
		setErrorText(message);
		setErrorShake(true);
		setPin("");
		setTimeout(() => setErrorShake(false), 500);
	};

	const submitPin = async (completedPin: string, userToUnlock = selectedUser) => {
		if (!userToUnlock) return;
		setLoading(true);
		setErrorShake(false);
		setErrorText(null);
		const result = await requestStaffUnlock(completedPin, userToUnlock);
		setLoading(false);
		if (result.success && result.user) {
			showToast(t("auth.toastShiftOpened"), "success");
			onUnlockSuccess(result.user);
		} else {
			failUnlock(result.error || t("auth.errWrongPin"));
		}
	};

	const submitPasswordLogin = async (identityValue: string, passwordValue: string) => {
		const trimmed = identityValue.trim();
		if (!trimmed || !passwordValue) {
			failUnlock(t("auth.errEnterCredentials"));
			return;
		}
		setLoading(true);
		setErrorShake(false);
		setErrorText(null);
		try {
			const res = await staffLoginApi(trimmed, passwordValue);
			if (!res.ok) {
				failUnlock(res.message || t("auth.toastInvalidCredentials"));
				return;
			}
			if (res.data.clinicToken) {
				safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, res.data.clinicToken);
			}
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, res.data.staffToken);
			const nextUser: StaffUser = {
				id: typeof res.data.user.id === "string" ? res.data.user.id : (selectedUser?.id ?? ""),
				...(typeof res.data.user.fullName === "string" ? { fullName: res.data.user.fullName } : {}),
				...(typeof res.data.user.role === "string" ? { role: res.data.user.role } : {}),
				...(typeof res.data.user.email === "string" ? { email: res.data.user.email } : {}),
				...(typeof res.data.user.organizationId === "string"
					? { organizationId: res.data.user.organizationId }
					: {}),
			};
			showToast(t("auth.toastShiftOpenedByPassword"), "success");
			onUnlockSuccess(nextUser);
		} catch (err: unknown) {
			const msg = err instanceof Error && err.message.trim()
				? err.message
				: t("auth.errPasswordUnlockFailed");
			failUnlock(msg);
		} finally {
			setLoading(false);
		}
	};

	const handleKeyPress = (num: string) => {
		const resolution = resolveStaffPinKeyPress({
			digit: num,
			loading,
			currentPin: pin,
			selectedUser,
			activeStaff,
			listPhase,
			isDemoMode: isDemoShowcaseMode(),
			demoFallbackUser: resolveDemoFallbackStaffUser(),
		});
		if (resolution.kind === "noop") return;
		if (errorText) setErrorText(null);
		if (resolution.kind === "require_staff_selection") {
			showToast(t("auth.toastSelectStaffFirst"), "info");
			setErrorText(t("auth.errSelectStaffLeft"));
			setErrorShake(true);
			setTimeout(() => setErrorShake(false), 500);
			return;
		}
		const targetStaffUser = toStaffUser(resolution.targetUser);
		if (resolution.shouldAutoSelect) {
			setSelectedUser(targetStaffUser);
		}
		setPin(resolution.nextPin);
		if (resolution.shouldSubmit) {
			void submitPin(resolution.nextPin, targetStaffUser);
		}
	};

	const handleBackspace = () => {
		if (loading) return;
		if (!selectedUser && (!activeStaff || activeStaff.length !== 1) && listPhase === "ready") {
			showToast(t("auth.toastSelectStaffFirst"), "info");
			return;
		}
		if (pin.length === 0) return;
		setPin(pin.slice(0, -1));
	};

	const handleReset = () => {
		setSelectedUser(null);
		setPin("");
		setErrorText(null);
	};

	return {
		selectedUser, setSelectedUser, pin, setPin, errorShake, loading, errorText, setErrorText,
		listPhase, activeStaff, handleKeyPress, handleBackspace, handleReset, submitPin, submitPasswordLogin,
	};
}
