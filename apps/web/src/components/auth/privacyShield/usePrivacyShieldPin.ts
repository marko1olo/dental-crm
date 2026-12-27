import { useCallback, useEffect, useRef, useState } from "react";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import {
	DENTE_PRIVACY_SHIELD_LOCKED_KEY,
	DENTE_STAFF_TOKEN_KEY,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import { unlockStaffByPinApi } from "../../../services/authApi";
import { logger } from "../../../utils/logger";
import { showToast } from "../../GlobalToast";
import { useTranslation } from "../../../i18n";
import type { DoctorPrivacyShieldProps, DoctorProfile } from "../doctorPrivacyShieldHelpers";

function toDoctorProfile(
	candidate: unknown,
	fallback?: DoctorProfile | null,
): DoctorProfile | undefined {
	if (!isPlainRecord(candidate)) return fallback ?? undefined;
	return {
		...candidate,
		id:
			typeof candidate.id === "string" || typeof candidate.id === "number"
				? candidate.id
				: undefined,
		fullName: typeof candidate.fullName === "string" ? candidate.fullName : undefined,
		name: typeof candidate.name === "string" ? candidate.name : undefined,
		role: typeof candidate.role === "string" ? candidate.role : undefined,
		avatarUrl: typeof candidate.avatarUrl === "string" ? candidate.avatarUrl : undefined,
		pinCode: typeof candidate.pinCode === "string" ? candidate.pinCode : undefined,
	};
}

export function usePrivacyShieldPin(
	isOpen: boolean,
	doctor: DoctorPrivacyShieldProps["doctor"],
	onUnlock: DoctorPrivacyShieldProps["onUnlock"],
) {
	const { t } = useTranslation("auth");
	const [pin, setPin] = useState("");
	const [errorShake, setErrorShake] = useState(false);
	const [loading, setLoading] = useState(false);
	const [errorText, setErrorText] = useState<string | null>(null);
	const shakeTimeoutRef = useRef<ReturnType<typeof setTimeout> | number | null>(null);

	useEffect(() => {
		return () => {
			if (shakeTimeoutRef.current) clearTimeout(shakeTimeoutRef.current);
		};
	}, []);

	const failUnlock = useCallback((message: string) => {
		showToast(message, "error");
		setErrorText(message);
		setErrorShake(true);
		setPin("");
		if (shakeTimeoutRef.current) clearTimeout(shakeTimeoutRef.current);
		shakeTimeoutRef.current = setTimeout(() => setErrorShake(false), 500);
	}, []);

	const submitPin = useCallback(
		async (completedPin: string) => {
			setLoading(true);
			setErrorShake(false);
			setErrorText(null);
			try {
				const targetUserId = doctor?.id;
				const unlockRes = await unlockStaffByPinApi({
					userId: targetUserId,
					pinCode: completedPin,
				});
				if (unlockRes.ok) {
					if (unlockRes.staffToken) safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, unlockRes.staffToken);
					safeLocalStorageRemoveItem(DENTE_PRIVACY_SHIELD_LOCKED_KEY);
					setPin("");
					const returnedUser = toDoctorProfile(unlockRes.user, doctor);
					if (returnedUser && doctor?.id && returnedUser.id !== doctor.id) {
						showToast(
							t("auth.privacyToastSwitched", {
								name: returnedUser.fullName || t("auth.roleDoctorDental"),
							}),
							"success",
						);
					} else {
						showToast(t("auth.privacyToastResumed"), "success");
					}
					onUnlock(returnedUser);
					return;
				}
				const rawMsg = unlockRes.message;
				const serverMsg = /[А-Яа-яЁё]/.test(rawMsg) ? rawMsg : t("auth.privacyErrWrongPin");
				failUnlock(serverMsg);
			} catch (err) {
				logger.error("[DoctorPrivacyShield] Unlock request error:", err);
				failUnlock(t("auth.privacyErrNetworkPin"));
			} finally {
				setLoading(false);
			}
		},
		[doctor, onUnlock, failUnlock, t],
	);

	const handleKeyPress = useCallback((num: string) => {
		if (loading || pin.length >= 4) return;
		if (errorText) setErrorText(null);
		const nextPin = pin + num;
		setPin(nextPin);
		if (nextPin.length === 4) void submitPin(nextPin);
	}, [loading, pin, errorText, submitPin]);

	const handleBackspace = useCallback(() => {
		if (loading || pin.length === 0) return;
		if (errorText) setErrorText(null);
		setPin((prev) => prev.slice(0, -1));
	}, [loading, pin.length, errorText]);

	const handleClear = useCallback(() => {
		if (loading) return;
		setPin("");
		setErrorText(null);
	}, [loading]);

	useEffect(() => {
		if (!isOpen) return;
		const handleKeyDown = (e: KeyboardEvent) => {
			if (/^[0-9]$/.test(e.key)) {
				e.preventDefault(); e.stopPropagation(); handleKeyPress(e.key);
			} else if (e.key === "Backspace") {
				e.preventDefault(); e.stopPropagation(); handleBackspace();
			} else if (e.key === "Escape" || e.key === "c" || e.key === "C") {
				e.preventDefault(); e.stopPropagation(); handleClear();
			}
		};
		window.addEventListener("keydown", handleKeyDown, { capture: true });
		return () => { window.removeEventListener("keydown", handleKeyDown, { capture: true }); };
	}, [isOpen, handleKeyPress, handleBackspace, handleClear]);

	return { pin, errorShake, loading, errorText, handleKeyPress, handleBackspace, handleClear };
}
