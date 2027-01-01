import React from "react";
import { CheckCircle2, FileCheck, Lock, RefreshCw, Smartphone, X } from "lucide-react";
import type { PatientStatutoryConsent } from "../patientCabinetEngine";
import { DenteButton } from "../../../ui/DenteButton";
import { DenteInput } from "../../../ui/DenteInput";
import { DenteSegmented } from "../../../ui/DenteSegmented";

export interface ConsentSigningSheetProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly consent: PatientStatutoryConsent | null;
	readonly phone: string;
	readonly patientName: string;
	readonly consentSignMode: "sms_otp" | "cabinet_pep";
	readonly onSetConsentSignMode: (mode: "sms_otp" | "cabinet_pep") => void;
	readonly otpDigits: string[];
	readonly onOtpDigitChange: (index: number, val: string) => void;
	readonly otpError: string | null;
	readonly otpCountdown: number;
	readonly onResendOtp: () => void;
	readonly onConfirmOtp: () => void;
	readonly onSignCabinetPep: () => void;
	readonly hasAttachedSignature?: boolean | undefined;
}

export const ConsentSigningSheet: React.FC<ConsentSigningSheetProps> = ({
	isOpen,
	onClose,
	consent,
	phone,
	patientName,
	consentSignMode,
	onSetConsentSignMode,
	otpDigits,
	onOtpDigitChange,
	otpError,
	otpCountdown,
	onResendOtp,
	onConfirmOtp,
	onSignCabinetPep,
	hasAttachedSignature = false,
}) => {
	if (!isOpen || !consent) return null;
	const signatureAttached = hasAttachedSignature || Boolean(consent.signatureAudit?.signatureSvg?.trim());

	return (
		<div
			className="pc-sheet-overlay"
			onClick={onClose}
			role="dialog"
			aria-modal="true"
			aria-label="Подписание ИДС"
		>
			<div
				className="pc-sheet-window"
				onClick={(e) => e.stopPropagation()}
				data-testid="sms-otp-signing-dialog"
			>
				{/* Top Drag Handle */}
				<div className="pc-sheet-handle-bar">
					<div className="pc-sheet-handle" />
				</div>

				<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
					<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
						<Smartphone size={22} style={{ color: "var(--pc-accent-text)" }} />
						<strong style={{ fontSize: "1.0625rem" }}>Подписание согласия онлайн</strong>
					</div>
					<DenteButton
						variant="ghost"
						size="sm"
						className="pc-close-btn !w-9 !h-9 !px-0"
						onClick={onClose}
						aria-label="Закрыть"
					>
						<X className="w-4 h-4" />
					</DenteButton>
				</div>

				<div>
					<strong style={{ fontSize: "0.9375rem" }}>{consent.titleRu}</strong>
					<p style={{ fontSize: "0.8125rem", color: "var(--pc-text-muted)", margin: "4px 0 0 0" }}>
						{consent.summaryTextRu}
					</p>
				</div>

				{/* Mode Switcher */}
				<DenteSegmented
					size="sm"
					fullWidth
					ariaLabel="Способ подписания согласия"
					value={consentSignMode}
					onChange={onSetConsentSignMode}
					options={[
						{
							value: "sms_otp",
							label: "SMS-код",
							icon: <Smartphone className="w-3.5 h-3.5" />,
						},
						{
							value: "cabinet_pep",
							label: "Подтверждение в кабинете",
							icon: <FileCheck className="w-3.5 h-3.5" />,
						},
					]}
				/>

				{consentSignMode === "sms_otp" ? (
					<>
						<div style={{ background: "var(--pc-surface)", padding: "12px", borderRadius: "var(--pc-radius-sm)", fontSize: "0.8125rem" }}>
							Мы отправили одноразовый 6-значный SMS-код на ваш номер <strong>{phone}</strong>:
							{signatureAttached && (
								<div style={{ marginTop: "6px", fontSize: "0.75rem", color: "var(--pc-accent-text)", fontWeight: 600 }}>
									Ваша подпись сохранена и отправится вместе с кодом из SMS.
								</div>
							)}
						</div>

						{/* 6-Digit PIN Inputs */}
						<div className="pc-otp-container">
							{otpDigits.map((digit, idx) => (
								<DenteInput
									key={idx}
									id={`pc-otp-${idx}`}
									type="text"
									inputMode="numeric"
									maxLength={1}
									value={digit}
									onChange={(e) => onOtpDigitChange(idx, e.target.value)}
									containerClassName="w-11 shrink-0"
									className="pc-otp-digit !px-0 text-center font-mono text-lg font-bold"
									aria-label={`Цифра ${idx + 1} SMS кода`}
									autoFocus={idx === 0}
								/>
							))}
						</div>

						{otpError && (
							<div style={{ color: "var(--pc-danger-fg)", fontSize: "0.8125rem", textAlign: "center", fontWeight: 700 }}>
								{otpError}
							</div>
						)}

						<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
							<DenteButton
								variant="secondary"
								size="sm"
								className="pc-btn-secondary"
								onClick={onResendOtp}
								leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${otpCountdown > 0 ? "animate-spin" : ""}`} />}
								title={
									otpCountdown > 0
										? `Код отправлен на ${phone}. Вы можете запросить повторный код или подождать ${otpCountdown} сек.`
										: "Отправить SMS-код повторно"
								}
							>
								{otpCountdown > 0
									? `Отправить повторно (${otpCountdown} сек.)`
									: "Отправить код повторно"}
							</DenteButton>
						</div>

						<div style={{ display: "flex", gap: "10px", marginTop: "10px" }}>
							<DenteButton
								variant="primary"
								size="lg"
								fullWidth
								className="pc-btn-primary"
								onClick={onConfirmOtp}
								leftIcon={<Lock className="w-4 h-4" />}
								data-testid="verify-otp-btn"
							>
								Подписать документ онлайн
							</DenteButton>
						</div>
					</>
				) : (
					<div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
						<div style={{ background: "var(--pc-surface)", padding: "12px", borderRadius: "var(--pc-radius-sm)", fontSize: "0.8125rem", display: "flex", flexDirection: "column", gap: "6px" }}>
							<div style={{ fontWeight: 700, color: "var(--pc-text-main)" }}>
								Подтверждение через личный кабинет
							</div>
							<div style={{ color: "var(--pc-text-muted)" }}>
								Пациент: <strong>{patientName}</strong> ({phone})
							</div>
							<div style={{ fontSize: "0.75rem", color: "var(--pc-text-muted)" }}>
								Отправим одноразовый SMS-код на номер {phone}, чтобы подтвердить подпись документа.
								{signatureAttached ? " Нарисованная подпись сохранена и отправится вместе с кодом." : ""}
							</div>
						</div>
						<DenteButton
							variant="primary"
							size="lg"
							fullWidth
							className="pc-btn-primary"
							onClick={onSignCabinetPep}
							leftIcon={<CheckCircle2 className="w-4 h-4" />}
							data-testid="confirm-touch-signature-btn"
						>
							Получить SMS-код и подписать
						</DenteButton>
					</div>
				)}
			</div>
		</div>
	);
};
