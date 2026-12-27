import React, { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Delete, Eraser, FileSignature, Lock, ShieldCheck, Tablet } from "lucide-react";
import { generateUuidV7 } from "@dental/shared";
import {
	DenteButton,
	DenteCard,
	DenteCheckbox,
	DenteEmptyState,
	DenteMoney,
	DenteSegmented,
	ResponsiveModalSurface,
} from "../components/ui";
import { showToast } from "../components/GlobalToast";
import { createPatientConsentRawResponse } from "../components/documents/services/documentsApiClient";
import { unlockStaffByPinApi } from "../services/authApi";
import { DENTE_CLINIC_TOKEN_KEY, DENTE_STAFF_TOKEN_KEY, safeLocalStorageGetItem, safeLocalStorageSetItem } from "../lib/safeLocalStorage";
import { pushModalBackHandler, triggerHaptic } from "../native/mobileBridge";
import { logger } from "../utils/logger";
import { defaultClinicI18nStore, useTranslation, type ShellTranslateFn } from "../i18n";

export interface HandoffTreatmentTierOption {
	readonly id: string;
	readonly tierLabel: string;
	readonly title: string;
	readonly summary: string;
	readonly totalKopecks: number;
	readonly visitsLabel?: string | undefined;
}

export interface TabletPatientHandoffOverlayProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly patientId?: string | null | undefined;
	readonly patientName?: string | null | undefined;
	readonly clinicName?: string | null | undefined;
	readonly doctorId?: string | null | undefined;
	readonly doctorName?: string | null | undefined;
	readonly treatmentTiers?: readonly HandoffTreatmentTierOption[] | undefined;
	readonly onVerifyPin?: ((pinCode: string) => Promise<{ ok: boolean; message?: string | undefined }>) | undefined;
	readonly onConsentSigned?: ((payload: { patientId: string; consentType: string; signatureDataUrl: string }) => Promise<boolean> | void) | undefined;
	readonly onSelectTreatmentTier?: ((tier: HandoffTreatmentTierOption) => void) | undefined;
}

type HandoffTab = "plan" | "consent";
type OverlayMode = "patient" | "unlock_pin";

const PIN_DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

export async function verifyStaffExitPin(
	pinCode: string,
	options: {
		doctorId?: string | null | undefined;
		onVerifyPin?: TabletPatientHandoffOverlayProps["onVerifyPin"];
		t?: ShellTranslateFn | undefined;
	} = {},
): Promise<{ ok: boolean; message?: string }> {
	const translate: ShellTranslateFn = options.t ?? defaultClinicI18nStore.t;
	if (!/^\d{4}$/.test(pinCode)) {
		return { ok: false, message: translate("nav.handoffErrPin4Digits") };
	}

	if (options.onVerifyPin) {
		try {
			const res = await options.onVerifyPin(pinCode);
			return res.ok
				? { ok: true }
				: { ok: false, message: res.message || translate("nav.handoffErrWrongPin") };
		} catch (err: unknown) {
			logger.warn("[TabletHandoff] Custom PIN verification error:", err);
			return { ok: false, message: translate("nav.handoffErrVerifyPin") };
		}
	}

	const clinicToken = safeLocalStorageGetItem(DENTE_CLINIC_TOKEN_KEY);
	if (!clinicToken) {
		return {
			ok: false,
			message: translate("nav.handoffErrNeedClinicAuth"),
		};
	}

	try {
		// Канонический фасад (authApi) — второй «свой» fetch здесь был дублем:
		// своё тело, свой разбор отказа, своё место забыть заголовок охраны.
		const unlockRes = await unlockStaffByPinApi({
			userId: options.doctorId ?? undefined,
			pinCode,
		});

		if (unlockRes.ok) {
			if (unlockRes.staffToken) {
				safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, unlockRes.staffToken);
			}
			return { ok: true };
		}

		const serverMessage = /[А-Яа-яЁё]/.test(unlockRes.message)
			? unlockRes.message
			: translate("nav.handoffErrWrongPin");
		return { ok: false, message: serverMessage };
	} catch (err: unknown) {
		logger.warn("[TabletHandoff] PIN unlock network error:", err);
		return { ok: false, message: translate("nav.handoffErrPinNetwork") };
	}
}

export function registerPinnedKioskBackHandler(
	id: string,
	handler: () => boolean | void,
	priority = 100,
): () => void {
	let active = true;
	const guarded = (): boolean => {
		const res = handler();
		if (res === false) {
			return false;
		}
		if (active) {
			// Keep kiosk overlay pinned on top of modalBackStack so repeated Escape/Back
			// presses never leak through to the doctor's CRM underneath.
			pushModalBackHandler(id, guarded, priority);
		}
		return true;
	};
	const unregister = pushModalBackHandler(id, guarded, priority);
	return () => {
		active = false;
		unregister();
	};
}

export const TabletPatientHandoffOverlay: React.FC<TabletPatientHandoffOverlayProps> = ({
	isOpen,
	onClose,
	patientId,
	patientName,
	clinicName,
	doctorId,
	doctorName,
	treatmentTiers = [],
	onVerifyPin,
	onConsentSigned,
	onSelectTreatmentTier,
}) => {
	const { t } = useTranslation("nav");
	const [mode, setMode] = useState<OverlayMode>("patient");
	const [activeTab, setActiveTab] = useState<HandoffTab>("consent");
	const [selectedTierId, setSelectedTierId] = useState<string | null>(null);
	const [consentConfirmed, setConsentConfirmed] = useState<boolean>(false);
	const [hasSignatureStroke, setHasSignatureStroke] = useState<boolean>(false);
	const [consentSaved, setConsentSaved] = useState<boolean>(false);
	const [submittingConsent, setSubmittingConsent] = useState<boolean>(false);

	const [pin, setPin] = useState<string>("");
	const [pinLoading, setPinLoading] = useState<boolean>(false);
	const [pinError, setPinError] = useState<string | null>(null);

	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const isDrawingRef = useRef<boolean>(false);

	const resetDraft = useCallback(() => {
		setMode("patient");
		setActiveTab("consent");
		setSelectedTierId(null);
		setConsentConfirmed(false);
		setHasSignatureStroke(false);
		setConsentSaved(false);
		setSubmittingConsent(false);
		setPin("");
		setPinLoading(false);
		setPinError(null);
		isDrawingRef.current = false;
		const canvas = canvasRef.current;
		if (canvas) {
			const ctx = canvas.getContext("2d");
			if (ctx) {
				ctx.clearRect(0, 0, canvas.width, canvas.height);
			}
		}
	}, []);

	useEffect(() => {
		if (!isOpen) {
			resetDraft();
		}
	}, [isOpen, resetDraft]);

	const handleBackRequest = useCallback(() => {
		if (mode === "unlock_pin") {
			setMode("patient");
			setPin("");
			setPinError(null);
			return;
		}
		showToast(t("nav.handoffToastUseReturnBtn"), "info");
	}, [mode, t]);

	const registerHandoffBackHandler = useCallback(
		(id: string, handler: () => boolean | void) =>
			registerPinnedKioskBackHandler(id, handler, 100),
		[],
	);

	const clearCanvas = useCallback(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const ctx = canvas.getContext("2d");
		if (ctx) {
			ctx.clearRect(0, 0, canvas.width, canvas.height);
		}
		setHasSignatureStroke(false);
		setConsentSaved(false);
	}, []);

	const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const rect = canvas.getBoundingClientRect();
		const dpr = typeof window !== "undefined" ? Math.min(Math.max(window.devicePixelRatio || 1, 1), 3) : 1;
		if (rect.width > 0 && rect.height > 0 && !hasSignatureStroke) {
			const targetWidth = Math.round(rect.width * dpr);
			const targetHeight = Math.round(rect.height * dpr);
			if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
				canvas.width = targetWidth;
				canvas.height = targetHeight;
			}
		}
		if (typeof canvas.setPointerCapture === "function") {
			try {
				canvas.setPointerCapture(e.pointerId);
			} catch (err) {
				logger.warn("[TabletPatientHandoffOverlay] setPointerCapture unavailable", err);
			}
		}
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		const scaleX = canvas.width / Math.max(1, rect.width);
		const scaleY = canvas.height / Math.max(1, rect.height);
		ctx.strokeStyle = "#0f766e";
		ctx.lineWidth = 2.5 * dpr;
		ctx.lineCap = "round";
		ctx.lineJoin = "round";
		ctx.beginPath();
		ctx.moveTo((e.clientX - rect.left) * scaleX, (e.clientY - rect.top) * scaleY);
		isDrawingRef.current = true;
		setHasSignatureStroke(true);
		setConsentSaved(false);
	};

	const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
		if (!isDrawingRef.current) return;
		const canvas = canvasRef.current;
		if (!canvas) return;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		const rect = canvas.getBoundingClientRect();
		const scaleX = canvas.width / Math.max(1, rect.width);
		const scaleY = canvas.height / Math.max(1, rect.height);
		ctx.lineTo((e.clientX - rect.left) * scaleX, (e.clientY - rect.top) * scaleY);
		ctx.stroke();
	};

	const handlePointerUp = () => {
		isDrawingRef.current = false;
	};

	const handleSubmitConsent = async () => {
		if (!hasSignatureStroke) {
			showToast(t("nav.handoffToastSignRequired"), "warning");
			return;
		}
		const canvas = canvasRef.current;
		const signatureDataUrl = canvas ? canvas.toDataURL("image/png") : "";
		if (!signatureDataUrl) {
			showToast(t("nav.handoffToastReadSignatureFailed"), "error");
			return;
		}

		setSubmittingConsent(true);
		try {
			if (onConsentSigned) {
				const ok = await onConsentSigned({
					patientId: patientId || "",
					consentType: "clinical_intervention",
					signatureDataUrl,
				});
				if (ok === false) {
					showToast(t("nav.handoffToastSaveFailed"), "error");
					return;
				}
				setConsentSaved(true);
				triggerHaptic("success");
				showToast(t("nav.handoffToastSigned"), "success");
				return;
			}

			if (!patientId) {
				showToast(t("nav.handoffToastSelectPatient"), "warning");
				return;
			}

			const response = await createPatientConsentRawResponse(
				patientId,
				{
					consentType: "clinical_intervention",
					accepted: true,
					signatureDataUrl,
				},
				{ idempotencyKey: generateUuidV7() },
			);

			if (!response.ok) {
				showToast(t("nav.handoffToastServerRejected", { status: response.status }), "error");
				return;
			}

			setConsentSaved(true);
			triggerHaptic("success");
			showToast(t("nav.handoffToastSavedToCard"), "success");
		} catch (err: unknown) {
			logger.warn("[TabletHandoff] Consent save failed:", err);
			showToast(t("nav.handoffToastNetworkError"), "error");
		} finally {
			setSubmittingConsent(false);
		}
	};

	const handlePinDigit = async (digit: string) => {
		if (pinLoading || pin.length >= 4) return;
		triggerHaptic("selection");
		setPinError(null);
		const nextPin = `${pin}${digit}`;
		setPin(nextPin);

		if (nextPin.length === 4) {
			setPinLoading(true);
			const result = await verifyStaffExitPin(nextPin, { doctorId, onVerifyPin, t });
			setPinLoading(false);
			if (result.ok) {
				triggerHaptic("success");
				resetDraft();
				onClose();
			} else {
				triggerHaptic("error");
				setPin("");
				setPinError(result.message || t("nav.handoffErrWrongPin"));
			}
		}
	};

	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleBackRequest}
			title={t("nav.handoffModalTitle")}
			size="full"
			hideHeader={true}
			closeOnBackdrop={false}
			backHandlerId="tablet-patient-handoff-overlay"
			onRegisterBackHandler={registerHandoffBackHandler}
			testId="tablet-patient-handoff-overlay"
		>
			<div className="tablet-handoff-surface flex flex-col flex-1 min-h-0 bg-[var(--bg)] text-[var(--ink)] overflow-hidden">
			<header className="h-16 px-4 sm:px-6 border-b border-[var(--line)] bg-[var(--paper)] flex items-center justify-between gap-3 shrink-0">
				<div className="flex items-center gap-3 min-w-0">
					<div className="w-10 h-10 rounded-xl bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center shrink-0">
						<Tablet className="w-5 h-5" aria-hidden="true" />
					</div>
					<div className="min-w-0">
						<div className="text-sm font-semibold text-[var(--ink)] truncate">
							{clinicName || t("common.clinicFullFallback")}
						</div>
						<div className="text-xs text-[var(--ink-muted)] truncate">
							{patientName ? t("nav.handoffPatientPrefix", { name: patientName }) : t("nav.handoffPatientScreenFallback")}
							{doctorName ? t("nav.handoffDoctorSuffix", { name: doctorName }) : ""}
						</div>
					</div>
				</div>

				{mode === "patient" ? (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						data-testid="btn-handoff-request-unlock"
						className="min-h-[44px] shrink-0"
						onClick={() => {
							setMode("unlock_pin");
							setPin("");
							setPinError(null);
						}}
						leftIcon={<Lock className="w-4 h-4 shrink-0" />}
					>
						{t("nav.handoffReturnToDoctor")}
					</DenteButton>
				) : (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						data-testid="btn-handoff-back-to-patient"
						className="min-h-[44px] shrink-0"
						onClick={() => {
							setMode("patient");
							setPin("");
							setPinError(null);
						}}
					>
						{t("nav.handoffBackToPatient")}
					</DenteButton>
				)}
			</header>

			{mode === "unlock_pin" ? (
				<div className="flex-1 overflow-y-auto p-6 flex items-center justify-center">
					<DenteCard className="w-full max-w-sm p-6 space-y-5 text-center">
						<div className="w-12 h-12 rounded-2xl bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center mx-auto">
							<ShieldCheck className="w-6 h-6" aria-hidden="true" />
						</div>
						<div className="space-y-1">
							<h2 className="text-lg font-semibold text-[var(--ink)]">{t("nav.handoffReturnTitle")}</h2>
							<p className="text-xs text-[var(--ink-muted)]">
								{t("nav.handoffReturnSubtitle")}
							</p>
						</div>

						<div className="flex items-center justify-center gap-3 py-1" aria-label={t("nav.handoffPinAria")}>
							{[0, 1, 2, 3].map((idx) => (
								<div
									key={idx}
									className={`w-4 h-4 rounded-full border transition-colors ${
										idx < pin.length
											? "bg-[var(--primary)] border-[var(--primary)]"
											: "bg-[var(--paper-soft)] border-[var(--line)]"
									}`}
								/>
							))}
						</div>

						{pinError && (
							<div
								role="alert"
								data-testid="handoff-pin-error"
								className="text-xs text-[var(--danger)] bg-[var(--danger-soft)] border border-[var(--danger)]/30 rounded-lg px-3 py-2"
							>
								{pinError}
							</div>
						)}

						<div dir="ltr" className="grid grid-cols-3 gap-2.5">
							{PIN_DIGITS.map((digit) => (
								<DenteButton
									key={digit}
									type="button"
									variant="secondary"
									size="md"
									data-testid={`handoff-pin-digit-${digit}`}
									className="min-h-[52px] text-lg font-semibold font-mono"
									onClick={() => void handlePinDigit(digit)}
								>
									{digit}
								</DenteButton>
							))}
							<DenteButton
								type="button"
								variant="ghost"
								size="md"
								className="min-h-[52px] text-xs"
								onClick={() => {
									setPin("");
									setPinError(null);
								}}
							>
								{t("common.resetShort")}
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								data-testid="handoff-pin-digit-0"
								className="min-h-[52px] text-lg font-semibold font-mono"
								onClick={() => void handlePinDigit("0")}
							>
								0
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="md"
								aria-label={t("auth.deleteDigitAria")}
								className="min-h-[52px]"
								onClick={() => setPin((prev) => prev.slice(0, -1))}
								leftIcon={<Delete className="w-5 h-5" />}
							/>
						</div>
					</DenteCard>
				</div>
			) : (
				<div className="flex-1 overflow-y-auto p-4 sm:p-6">
					<div className="max-w-4xl mx-auto space-y-5">
						<DenteSegmented<HandoffTab>
							value={activeTab}
							onChange={setActiveTab}
							options={[
								{ value: "consent", label: t("nav.handoffTabConsent") },
								{ value: "plan", label: t("nav.handoffTabPlan") },
							]}
						/>

						{activeTab === "plan" ? (
							treatmentTiers.length > 0 ? (
								<div className="grid grid-cols-1 md:grid-cols-3 gap-4">
									{treatmentTiers.map((tier) => {
										const isSelected = selectedTierId === tier.id;
										return (
											<DenteCard
												key={tier.id}
												className={`p-5 flex flex-col justify-between gap-4 border ${
													isSelected ? "border-[var(--primary)] bg-[var(--primary-soft)]/30" : "border-[var(--line)]"
												}`}
											>
												<div className="space-y-2">
													<div className="text-xs font-medium text-[var(--accent-text)]">{tier.tierLabel}</div>
													<h3 className="text-base font-semibold text-[var(--ink)]">{tier.title}</h3>
													<p className="text-sm text-[var(--ink-muted)] leading-relaxed">{tier.summary}</p>
													{tier.visitsLabel && (
														<div className="text-xs text-[var(--ink-muted)]">{tier.visitsLabel}</div>
													)}
												</div>
												<div className="space-y-3 pt-3 border-t border-[var(--line)]">
													<div className="text-xl font-bold text-[var(--ink)]">
														<DenteMoney kopecks={tier.totalKopecks} />
													</div>
													<DenteButton
														type="button"
														variant={isSelected ? "primary" : "secondary"}
														size="md"
														fullWidth
														className="min-h-[48px]"
														onClick={() => {
															setSelectedTierId(tier.id);
															onSelectTreatmentTier?.(tier);
															triggerHaptic("light");
														}}
													>
														{isSelected ? t("nav.handoffTierSelected") : t("nav.handoffTierSelect")}
													</DenteButton>
												</div>
											</DenteCard>
										);
									})}
								</div>
							) : (
								<DenteCard className="p-6">
									<DenteEmptyState
										icon={<FileSignature className="w-10 h-10" />}
										title={t("nav.handoffNoTiersTitle")}
										description={t("nav.handoffNoTiersDesc")}
									/>
								</DenteCard>
							)
						) : (
							<DenteCard className="p-5 sm:p-6 space-y-4">
								<div className="space-y-1">
									<h2 className="text-base font-semibold text-[var(--ink)]">
										{t("nav.handoffConsentHeading")}
									</h2>
									<p className="text-sm text-[var(--ink-muted)] leading-relaxed">
										{t("nav.handoffConsentBody")}
									</p>
								</div>

								<DenteCheckbox
									label={
										<span className="text-sm text-[var(--ink)]">
											{t("nav.handoffConsentCheckbox")}
										</span>
									}
									checked={consentConfirmed}
									onChange={(e) => setConsentConfirmed(e.target.checked)}
									className="flex items-center gap-3 p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] cursor-pointer min-h-[48px]"
								/>

								<div className="space-y-2">
									<div className="flex items-center justify-between gap-2">
										<span className="text-xs font-medium text-[var(--ink-muted)]">
											{t("nav.handoffSignatureLabel")}
										</span>
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											className="min-h-[44px]"
											onClick={clearCanvas}
											leftIcon={<Eraser className="w-4 h-4 shrink-0" />}
										>
											{t("common.clear")}
										</DenteButton>
									</div>
									<canvas
										ref={canvasRef}
										width={720}
										height={200}
										data-testid="handoff-signature-canvas"
										className="w-full h-44 rounded-xl border border-[var(--line)] bg-[var(--paper)] touch-none select-none overscroll-contain cursor-crosshair"
										style={{ touchAction: "none", userSelect: "none", overscrollBehavior: "contain" }}
										onPointerDown={handlePointerDown}
										onPointerMove={handlePointerMove}
										onPointerUp={handlePointerUp}
										onPointerCancel={handlePointerUp}
										onPointerLeave={handlePointerUp}
									/>
								</div>

								{consentSaved && (
									<div className="flex items-center gap-2 text-sm font-medium text-[var(--ok-fg)] bg-[var(--ok-bg)] rounded-xl px-4 py-3">
										<CheckCircle2 className="w-4 h-4 shrink-0" />
										<span>{t("nav.handoffConsentSaved")}</span>
									</div>
								)}

								<div className="flex justify-end pt-2">
									<DenteButton
										type="button"
										variant="primary"
										size="md"
										data-testid="btn-handoff-sign-consent"
										className="min-h-[48px] w-full sm:w-auto"
										onClick={() => void handleSubmitConsent()}
										leftIcon={<FileSignature className="w-4 h-4 shrink-0" />}
									>
										{submittingConsent ? t("nav.handoffSavingSignature") : t("nav.handoffSignConsentBtn")}
									</DenteButton>
								</div>
							</DenteCard>
						)}
					</div>
				</div>
			)}
			</div>
		</ResponsiveModalSurface>
	);
};
