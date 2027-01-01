import { useCallback, useEffect, useRef, useState } from "react";
import { clientLogger } from "../../../../../services/logging/clientLogger";
import {
	resolvePortalToken,
	signPortalConsentInCabinetApi,
} from "../../../../../services/portalApi.js";
import {
	sendPortalSmsOtp,
	signConsentViaServerApi,
	signConsentWithPep,
	type PatientPersonalCabinetData,
	type PatientStatutoryConsent,
} from "../../patientCabinetEngine.js";

export function useCabinetConsentSigning(
	data: PatientPersonalCabinetData,
	setData: React.Dispatch<React.SetStateAction<PatientPersonalCabinetData>>,
	initialSigningConsent: PatientStatutoryConsent | null,
	initialConsentSignMode: "sms_otp" | "cabinet_pep",
	onConsentSigned?: (c: PatientStatutoryConsent) => void,
	token?: string,
) {
	const [signingConsent, setSigningConsent] = useState<PatientStatutoryConsent | null>(initialSigningConsent);
	const [consentSignMode, setConsentSignMode] = useState<"sms_otp" | "cabinet_pep">(initialConsentSignMode);
	const [otpDigits, setOtpDigits] = useState<string[]>(["", "", "", "", "", ""]);
	const [otpError, setOtpError] = useState<string | null>(null);
	const [otpCountdown, setOtpCountdown] = useState<number>(0);
	const [sentOtp, setSentOtp] = useState<{ code: string; sentTimestamp: number; expiresAt: number } | null>(null);
	const signingInFlightRef = useRef(false);
	const activeConsentIdRef = useRef<string | null>(initialSigningConsent?.id ?? null);
	activeConsentIdRef.current = signingConsent?.id ?? null;

	useEffect(() => {
		setSigningConsent(initialSigningConsent);
		setOtpDigits(["", "", "", "", "", ""]);
		setOtpError(null);
		setOtpCountdown(0);
	}, [data.organizationId, data.patientId, initialSigningConsent]);

	useEffect(() => {
		if (otpCountdown > 0) {
			const timer = setTimeout(() => setOtpCountdown((c) => c - 1), 1000);
			return () => clearTimeout(timer);
		}
	}, [otpCountdown]);

	const handleStartConsentSign = useCallback((
		consent: PatientStatutoryConsent,
		mode: "sms_otp" | "cabinet_pep" = "sms_otp",
	) => {
		setSigningConsent(consent);
		setConsentSignMode(mode);
		setOtpDigits(["", "", "", "", "", ""]);
		setOtpError(null);
		if (mode === "sms_otp") {
			sendPortalSmsOtp(data.phone, data.organizationId).then((res) => {
				if (!res.success && res.error) {
					setOtpError(res.error);
				}
			});
			setOtpCountdown(60);
		}
	}, [data.phone, data.organizationId]);

	const handleOtpDigitChange = useCallback((index: number, val: string) => {
		const clean = val.replace(/\D/g, "").slice(-1);
		setOtpDigits((prev) => {
			const next = [...prev];
			next[index] = clean;
			return next;
		});
		if (clean && index < 5) {
			document.getElementById(`pc-otp-${index + 1}`)?.focus();
		}
	}, []);

	const handleResendOtp = useCallback(() => {
		sendPortalSmsOtp(data.phone, data.organizationId).then((res) => {
			if (!res.success && res.error) {
				setOtpError(res.error);
			}
		});
		setOtpCountdown(60);
		setOtpError(null);
	}, [data.phone, data.organizationId]);

	const handleConfirmConsentOtp = useCallback(async () => {
		if (!signingConsent || signingInFlightRef.current) return;
		const consentSnapshot = signingConsent;
		const code = otpDigits.join("");
		if (code.length < 6) {
			setOtpError("Введите 6-значный SMS-код");
			return;
		}
		signingInFlightRef.current = true;
		try {
			const effectiveToken = resolvePortalToken(token, data.organizationId, data.patientId);
			// Подписание и проверка кода опираются строго на результат валидации серверного Fastify API /api/portal/consents/:id/sign
			const serverValidation = await signConsentViaServerApi(consentSnapshot.id, code, effectiveToken ?? undefined);
			if (activeConsentIdRef.current !== consentSnapshot.id) return;
			if (!serverValidation.success) {
				setOtpError(serverValidation.error || "Неверный код подтверждения из SMS.");
				return;
			}

			const signed = signConsentWithPep(consentSnapshot, data.phone, code, data.fullName);
			setData((prev) => ({
				...prev,
				consents: (prev.consents || []).map((c) => (c.id === signed.id ? signed : c)),
			}));
			onConsentSigned?.(signed);
			setSigningConsent(null);
		} finally {
			signingInFlightRef.current = false;
		}
	}, [signingConsent, otpDigits, data.organizationId, data.phone, data.fullName, onConsentSigned, setData, token]);

	const handleSignConsentInCabinet = useCallback(async () => {
		if (!signingConsent || signingInFlightRef.current) return;
		const consentSnapshot = signingConsent;
		const signed = signConsentWithPep(consentSnapshot, data.phone, "CABINET_PEP", data.fullName);
		const signatureSvg = signed.signatureAudit?.signatureSvg;

		// Реальная отправка на сервер Fastify API требует подтверждения (код из SMS или векторная подпись)
		const effectiveToken = resolvePortalToken(token, data.organizationId, data.patientId);
		signingInFlightRef.current = true;
		try {
			if (effectiveToken) {
				if (!signatureSvg) {
					setConsentSignMode("sms_otp");
					setOtpDigits(["", "", "", "", "", ""]);
					setOtpError("Для подписания согласия подтвердите его кодом из SMS.");
					void sendPortalSmsOtp(data.phone, data.organizationId).then((res) => {
						if (activeConsentIdRef.current === consentSnapshot.id && !res.success && res.error) {
							setOtpError(res.error);
						}
					});
					setOtpCountdown(60);
					return;
				}
				try {
					await signPortalConsentInCabinetApi(
						consentSnapshot.id,
						{
							signatureMethod: "portal_pep",
							signatureSvg,
							deviceMeta: typeof navigator !== "undefined" ? navigator.userAgent : "PWA Patient Cabinet",
						},
						effectiveToken,
					);
				} catch (err) {
					clientLogger.warn("[useCabinetConsentSigning] Ошибка подписания согласия в ЛК:", err);
					if (activeConsentIdRef.current === consentSnapshot.id) {
						setOtpError(
							err instanceof Error
								? err.message
								: "Сетевая ошибка при подписании согласия. Повторите попытку.",
						);
					}
					return;
				}
			}

			if (activeConsentIdRef.current !== consentSnapshot.id) return;
			setData((prev) => ({
				...prev,
				consents: (prev.consents || []).map((c) => (c.id === signed.id ? signed : c)),
			}));
			onConsentSigned?.(signed);
			setSigningConsent(null);
		} finally {
			signingInFlightRef.current = false;
		}
	}, [signingConsent, data.fullName, data.organizationId, data.phone, onConsentSigned, setData, token]);

	return {
		signingConsent, setSigningConsent,
		consentSignMode, setConsentSignMode,
		otpDigits, otpError, otpCountdown, sentOtp,
		handleStartConsentSign, handleOtpDigitChange, handleResendOtp,
		handleConfirmConsentOtp, handleSignConsentInCabinet,
	};
}
