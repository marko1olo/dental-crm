import { useCallback, useEffect, useRef, useState } from "react";
import { showToast } from "../../../../GlobalToast";
import { resolvePortalToken } from "../../../../../services/portalApi.js";
import {
	sendPortalSmsOtp,
	signConsentViaServerApi,
	signConsentWithPep,
	type PatientPersonalCabinetData,
	type PatientStatutoryConsent,
} from "../../patientCabinetEngine.js";

function extractConsentSignatureSvg(
	consent: PatientStatutoryConsent | null | undefined,
): string | undefined {
	const raw = consent?.signatureAudit?.signatureSvg;
	return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : undefined;
}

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
	const [pendingSignatureSvg, setPendingSignatureSvg] = useState<string | null>(
		() => extractConsentSignatureSvg(initialSigningConsent) ?? null,
	);
	const pendingSignatureSvgRef = useRef<string | null>(
		extractConsentSignatureSvg(initialSigningConsent) ?? null,
	);
	const signingInFlightRef = useRef(false);
	const activeConsentIdRef = useRef<string | null>(initialSigningConsent?.id ?? null);
	activeConsentIdRef.current = signingConsent?.id ?? null;

	const updatePendingSignatureSvg = useCallback((svg: string | null | undefined) => {
		const normalized = typeof svg === "string" && svg.trim().length > 0 ? svg.trim() : null;
		pendingSignatureSvgRef.current = normalized;
		setPendingSignatureSvg(normalized);
	}, []);

	useEffect(() => {
		setSigningConsent(initialSigningConsent);
		updatePendingSignatureSvg(extractConsentSignatureSvg(initialSigningConsent));
		setOtpDigits(["", "", "", "", "", ""]);
		setOtpError(null);
		setOtpCountdown(0);
	}, [data.organizationId, data.patientId, initialSigningConsent, updatePendingSignatureSvg]);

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
		updatePendingSignatureSvg(extractConsentSignatureSvg(consent));
		setOtpDigits(["", "", "", "", "", ""]);
		setOtpError(null);
		if (mode === "sms_otp") {
			void sendPortalSmsOtp(data.phone, data.organizationId).then((res) => {
				if (activeConsentIdRef.current === consent.id && !res.success && res.error) {
					setOtpError(res.error);
				}
			});
			setOtpCountdown(60);
		}
	}, [data.phone, data.organizationId, updatePendingSignatureSvg]);

	const handleOtpDigitChange = useCallback((index: number, val: string) => {
		const clean = val.replace(/\D/g, "").slice(-1);
		setOtpDigits((prev) => {
			const next = [...prev];
			next[index] = clean;
			return next;
		});
		if (clean && index < 5 && typeof document !== "undefined") {
			document.getElementById(`pc-otp-${index + 1}`)?.focus();
		}
	}, []);

	const handleResendOtp = useCallback(() => {
		const targetConsentId = activeConsentIdRef.current;
		void sendPortalSmsOtp(data.phone, data.organizationId).then((res) => {
			if (activeConsentIdRef.current === targetConsentId && !res.success && res.error) {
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
		const attachedSvg =
			pendingSignatureSvgRef.current ?? extractConsentSignatureSvg(consentSnapshot);
		signingInFlightRef.current = true;
		try {
			const effectiveToken = resolvePortalToken(token, data.organizationId, data.patientId);
			// Подписание и проверка кода опираются строго на результат валидации серверного Fastify API /api/portal/consents/:id/sign
			const serverValidation = await signConsentViaServerApi(
				consentSnapshot.id,
				code,
				effectiveToken ?? undefined,
				attachedSvg,
			);
			if (activeConsentIdRef.current !== consentSnapshot.id) return;
			if (!serverValidation.success) {
				setOtpError(serverValidation.error || "Неверный код подтверждения из SMS.");
				return;
			}
			if (serverValidation.snapshotStatus === "pending_retry") {
				showToast(
					serverValidation.snapshotWarning ||
						"Согласие подписано, но архивная копия для печати временно не записалась на диск. Повторите выгрузку позже.",
					"warning",
					8000,
				);
			}

			const baseSigned = signConsentWithPep(consentSnapshot, data.phone, code, data.fullName);
			const signed: PatientStatutoryConsent =
				attachedSvg && baseSigned.signatureAudit
					? {
							...baseSigned,
							signatureAudit: {
								...baseSigned.signatureAudit,
								signatureSvg: attachedSvg,
							},
						}
					: baseSigned;
			setData((prev) => ({
				...prev,
				consents: (prev.consents || []).map((c) => (c.id === signed.id ? signed : c)),
			}));
			onConsentSigned?.(signed);
			updatePendingSignatureSvg(null);
			setSigningConsent(null);
		} finally {
			signingInFlightRef.current = false;
		}
	}, [signingConsent, otpDigits, data.organizationId, data.patientId, data.phone, data.fullName, onConsentSigned, setData, token, updatePendingSignatureSvg]);

	const handleSignConsentInCabinet = useCallback(async () => {
		if (!signingConsent || signingInFlightRef.current) return;
		const consentSnapshot = signingConsent;
		const attachedSvg =
			pendingSignatureSvgRef.current ?? extractConsentSignatureSvg(consentSnapshot);
		const effectiveToken = resolvePortalToken(token, data.organizationId, data.patientId);

		// На дистанционном портале сервер принимает подписание только с SMS-кодом (63-ФЗ ПЭП).
		// Нарисованную подпись не сбрасываем — сохраняем и отправляем вместе с pepCode.
		if (effectiveToken) {
			updatePendingSignatureSvg(attachedSvg ?? null);
			setConsentSignMode("sms_otp");
			setOtpDigits(["", "", "", "", "", ""]);
			setOtpError(
				attachedSvg
					? "Подпись сохранена. Введите код из SMS — документ и подпись отправятся вместе."
					: "Для дистанционного подписания согласия подтвердите его кодом из SMS.",
			);
			void sendPortalSmsOtp(data.phone, data.organizationId).then((res) => {
				if (activeConsentIdRef.current === consentSnapshot.id && !res.success && res.error) {
					setOtpError(res.error);
				}
			});
			setOtpCountdown(60);
			return;
		}

		const baseSigned = signConsentWithPep(consentSnapshot, data.phone, "CABINET_PEP", data.fullName);
		const signed: PatientStatutoryConsent =
			attachedSvg && baseSigned.signatureAudit
				? {
						...baseSigned,
						signatureAudit: {
							...baseSigned.signatureAudit,
							signatureSvg: attachedSvg,
						},
					}
				: baseSigned;
		if (activeConsentIdRef.current !== consentSnapshot.id) return;
		setData((prev) => ({
			...prev,
			consents: (prev.consents || []).map((c) => (c.id === signed.id ? signed : c)),
		}));
		onConsentSigned?.(signed);
		updatePendingSignatureSvg(null);
		setSigningConsent(null);
	}, [signingConsent, data.fullName, data.organizationId, data.patientId, data.phone, onConsentSigned, setData, token, updatePendingSignatureSvg]);

	return {
		signingConsent, setSigningConsent,
		consentSignMode, setConsentSignMode,
		otpDigits, otpError, otpCountdown, sentOtp,
		pendingSignatureSvg, setPendingSignatureSvg: updatePendingSignatureSvg,
		handleStartConsentSign, handleOtpDigitChange, handleResendOtp,
		handleConfirmConsentOtp, handleSignConsentInCabinet,
	};
}
