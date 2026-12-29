import { useEffect, useMemo, useState } from "react";
import { DEMO_SHOWCASE_ORG_ID, enableDemoShowcaseMode, isDemoShowcaseMode } from "../../../lib/demoMode";
import { cacheActiveStaffUser } from "../../../services/offline/offlineStorage";
import { DENTE_CLINIC_TOKEN_KEY, DENTE_STAFF_TOKEN_KEY, safeLocalStorageSetItem } from "../../../lib/safeLocalStorage";
import { clinicLoginApi, staffLoginApi } from "../../../services/authApi";
import { showToast } from "../../GlobalToast";
import { useClinicLocale } from "../../../i18n";
import { detectIdentityType, getLiveTimeOfDayGreeting, getQuickResumeData, type IdentityType, type QuickResumeData } from "../authSmartIdentity";
import { formatDoctorRole } from "../doctorPrivacyShieldHelpers";
import type { UserLoginProps } from "./userLoginTypes";

export function useUserLogin(onSuccess: UserLoginProps["onSuccess"]) {
	const { t, clinicTimeZone } = useClinicLocale();
	const [identity, setIdentity] = useState(() => (isDemoShowcaseMode() ? "doctor@clinic.com" : ""));
	const [password, setPassword] = useState(() => (isDemoShowcaseMode() ? "dente2026" : ""));
	const [showPassword, setShowPassword] = useState(false);
	const [loading, setLoading] = useState(false);
	const [isOnline, setIsOnline] = useState(() => (typeof navigator !== "undefined" ? navigator.onLine : true));
	const [rawQuickResume, setRawQuickResume] = useState<QuickResumeData>(() => getQuickResumeData());

	const detectedType: IdentityType = useMemo(() => detectIdentityType(identity), [identity]);
	const { timeSlot } = useMemo(() => getLiveTimeOfDayGreeting(clinicTimeZone), [clinicTimeZone]);
	const greeting =
		timeSlot === "morning"
			? t("auth.greetingMorning")
			: timeSlot === "day"
				? t("auth.greetingDay")
				: timeSlot === "evening"
					? t("auth.greetingEvening")
					: t("auth.greetingNight");
	const quickResume = useMemo<QuickResumeData>(
		() =>
			rawQuickResume.hasResume
				? {
						...rawQuickResume,
						roleLabel: formatDoctorRole(rawQuickResume.rawUser?.role, t),
					}
				: rawQuickResume,
		[rawQuickResume, t],
	);

	useEffect(() => {
		const handleOnline = () => setIsOnline(true);
		const handleOffline = () => setIsOnline(false);
		window.addEventListener("online", handleOnline);
		window.addEventListener("offline", handleOffline);
		return () => {
			window.removeEventListener("online", handleOnline);
			window.removeEventListener("offline", handleOffline);
		};
	}, []);

	useEffect(() => { setRawQuickResume(getQuickResumeData()); }, []);

	const handleQuickResumeLogin = () => {
		if (!quickResume.rawUser || !isDemoShowcaseMode()) return;
		enableDemoShowcaseMode();
		safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, "dente-resumed-clinic-token");
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "dente-resumed-staff-token");
		showToast(t("auth.toastSessionResumed", { name: quickResume.fullName }), "success");
		onSuccess({ organizationId: DEMO_SHOWCASE_ORG_ID, name: quickResume.clinicName || "Dental CRM" }, quickResume.rawUser);
	};

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		const trimmedIdentity = identity.trim();
		if (!trimmedIdentity || !password) { showToast(t("auth.toastEnterIdentityPassword"), "warning"); return; }
		if (password.length < 8) { showToast(t("auth.toastPasswordMin8"), "warning"); return; }

		setLoading(true);
		try {
			if (detectedType === "clinic_id") {
				const data = await clinicLoginApi(trimmedIdentity, password);
				safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, data.clinicToken);
				showToast(t("auth.toastClinicSignedIn"), "success");
				onSuccess({ ...data.clinicProfile }, null);
				return;
			}

			const staffAttempt = await staffLoginApi(trimmedIdentity, password);
			if (!staffAttempt.ok) {
				try {
					const clinicData = await clinicLoginApi(trimmedIdentity, password);
					safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, clinicData.clinicToken);
					showToast(t("auth.toastClinicCabinetSignedIn"), "success");
					onSuccess({ ...clinicData.clinicProfile }, null);
					return;
				} catch {
					throw new Error(staffAttempt.message || t("auth.toastInvalidCredentials"));
				}
			}

			const { data } = staffAttempt;
			safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, data.clinicToken);
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, data.staffToken);
			cacheActiveStaffUser(data.user);
			showToast(
				t("auth.toastWelcome", {
					name: typeof data.user.fullName === "string" ? data.user.fullName : t("common.doctorFallback"),
				}),
				"success",
			);
			const orgId = typeof data.user.organizationId === "string" ? data.user.organizationId : data.organizationId;
			const resolvedUser =
				typeof data.user.id === "string" && data.user.id.length > 0
					? { ...data.user, id: data.user.id }
					: null;
			onSuccess(orgId ? { organizationId: orgId } : {}, resolvedUser);
		} catch (err: unknown) {
			const errMsg = err instanceof Error ? err.message : "";
			if (!navigator.onLine || errMsg.includes("Failed to fetch")) {
				showToast(t("auth.toastServerOfflineDemo"), "warning");
			} else {
				showToast(errMsg || t("auth.toastAuthError"), "error");
			}
		} finally {
			setLoading(false);
		}
	};

	return {
		identity, setIdentity, password, setPassword, showPassword, setShowPassword,
		loading, isOnline, greeting, quickResume, detectedType, handleSubmit, handleQuickResumeLogin,
	};
}
