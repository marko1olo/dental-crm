/**
 * DocumentSmsSigningPanel.tsx — Подписание документа пациентом по одноразовому SMS-коду.
 * Без канцелярита и ведомственных аббревиатур в видимом UI (Мандаты 8x, 8e, 8zg).
 */

import React, { useEffect, useState } from "react";
import { CheckCircle2, MessageSquare, Send } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { getSamplePhoneForCountry } from "../../../i18n/phoneSample";
import {
	sendDocumentPepSmsApi,
	verifyDocumentPepSmsApi,
} from "../../../services/documentsApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { DenteButton, DenteInput } from "../../ui/index.js";

export interface DocumentSmsSigningPanelProps {
	readonly patientId?: string | undefined;
	readonly initialPhone?: string | undefined;
	readonly documentId?: string | undefined;
	readonly hasSigned: boolean;
	readonly onVerified: (verifiedAtIso: string, otpId: string) => void;
	readonly onNotify?: ((message: string, type: "success" | "error" | "info") => void) | undefined;
}

export const DocumentSmsSigningPanel: React.FC<DocumentSmsSigningPanelProps> = ({
	patientId,
	initialPhone = "",
	documentId,
	hasSigned,
	onVerified,
	onNotify,
}) => {
	const clinicLocale = useClinicLocale();
	const phonePlaceholder = getSamplePhoneForCountry(clinicLocale.countryCode);
	const [isOpen, setIsOpen] = useState(false);
	const [phone, setPhone] = useState(initialPhone);
	const [smsCode, setSmsCode] = useState("");
	const [isSending, setIsSending] = useState(false);
	const [isVerifying, setIsVerifying] = useState(false);
	const [sentTargetPhone, setSentTargetPhone] = useState<string | null>(null);
	const [cooldownSec, setCooldownSec] = useState(0);
	const [verifiedAt, setVerifiedAt] = useState<string | null>(null);
	const [errorText, setErrorText] = useState<string | null>(null);

	useEffect(() => {
		setPhone(initialPhone);
	}, [initialPhone]);

	useEffect(() => {
		if (cooldownSec <= 0) return;
		const timer = setInterval(() => {
			setCooldownSec((prev) => (prev > 1 ? prev - 1 : 0));
		}, 1000);
		return () => clearInterval(timer);
	}, [cooldownSec]);

	const handleSendCode = async () => {
		const trimmedPatientId = (patientId ?? "").trim();
		const trimmedPhone = phone.trim();
		if (!trimmedPatientId) {
			setErrorText("Сначала выберите пациента, чтобы отправить SMS-код.");
			return;
		}
		if (trimmedPhone.replace(/\D/g, "").length < 6) {
			setErrorText("Проверьте номер телефона: укажите не меньше 6 цифр.");
			return;
		}
		setIsSending(true);
		setErrorText(null);
		try {
			const res = await sendDocumentPepSmsApi({
				patientId: trimmedPatientId,
				phone: trimmedPhone,
				...(documentId?.trim() ? { documentId: documentId.trim() } : {}),
			});
			setSentTargetPhone(res.targetPhone || trimmedPhone);
			setCooldownSec(res.cooldownSeconds);
			onNotify?.(`SMS-код отправлен на ${res.targetPhone || trimmedPhone}`, "info");
		} catch (err: unknown) {
			clientLogger.warn("[DocumentSmsSigningPanel] Failed to send SMS code", err, {
				module: "DocumentSmsSigningPanel",
			});
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось отправить SMS-код. Проверьте номер и повторите попытку.";
			setErrorText(msg);
			onNotify?.(msg, "error");
		} finally {
			setIsSending(false);
		}
	};

	const handleVerifyCode = async () => {
		const trimmedPatientId = (patientId ?? "").trim();
		const trimmedCode = smsCode.trim();
		if (!trimmedPatientId) {
			setErrorText("Сначала выберите пациента для проверки кода.");
			return;
		}
		if (!trimmedCode) {
			setErrorText("Введите код из SMS-сообщения.");
			return;
		}
		setIsVerifying(true);
		setErrorText(null);
		try {
			const res = await verifyDocumentPepSmsApi({
				patientId: trimmedPatientId,
				code: trimmedCode,
				...(phone.trim() ? { phone: phone.trim() } : {}),
				...(documentId?.trim() ? { documentId: documentId.trim() } : {}),
			});
			setVerifiedAt(res.verifiedAt);
			setSmsCode("");
			onVerified(res.verifiedAt, res.otpId);
			onNotify?.("Документ подтверждён по SMS-коду", "success");
		} catch (err: unknown) {
			clientLogger.warn("[DocumentSmsSigningPanel] Failed to verify SMS code", err, {
				module: "DocumentSmsSigningPanel",
			});
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Код не подошёл или истёк срок его действия. Запросите новый SMS-код.";
			setErrorText(msg);
			onNotify?.(msg, "error");
		} finally {
			setIsVerifying(false);
		}
	};

	return (
		<div
			className="dente-signature-pad-box"
			data-testid="document-sms-signing-panel"
		>
			<div className="flex items-center justify-between gap-2">
				<span className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
					<MessageSquare size={14} className="text-[var(--primary-text)] shrink-0" />
					<span>Подписание по SMS-коду</span>
				</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setIsOpen((prev) => !prev)}
					data-testid="btn-toggle-sms-signing"
					className="text-xs text-[var(--primary-text)] hover:underline"
				>
					{isOpen ? "Скрыть" : verifiedAt ? "Подтверждено" : "Отправить код"}
				</DenteButton>
			</div>

			{!isOpen && verifiedAt && (
				<div className="text-xs font-medium text-[var(--ok-fg)] mt-1 flex items-center gap-1">
					<CheckCircle2 size={13} className="shrink-0" />
					<span>Подписано по SMS-коду</span>
				</div>
			)}

			{isOpen && (
				<div className="mt-2 space-y-2">
					<div className="flex flex-wrap items-end gap-2">
						<DenteInput
							label="Телефон пациента"
							type="tel"
							inputMode="tel"
							placeholder={phonePlaceholder}
							value={phone}
							onChange={(e) => setPhone(e.target.value)}
							containerClassName="flex-1 min-w-[140px]"
							className="h-8 text-xs"
							data-testid="input-sms-signing-phone"
						/>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							disabled={isSending || cooldownSec > 0}
							onClick={() => {
								void handleSendCode();
							}}
							data-testid="btn-send-document-sms-code"
							leftIcon={<Send size={13} />}
						>
							<span>
								{isSending
									? "Отправляем"
									: cooldownSec > 0
										? `Повтор через ${cooldownSec} с`
										: "Отправить SMS-код"}
							</span>
						</DenteButton>
					</div>

					{sentTargetPhone && (
						<p className="m-0 text-[11px] text-[var(--ink-muted)]" data-testid="sms-signing-sent-hint">
							Код отправлен на {sentTargetPhone}. Введите цифры из сообщения ниже.
						</p>
					)}

					<div className="flex flex-wrap items-end gap-2">
						<DenteInput
							label="Код из SMS"
							type="text"
							inputMode="numeric"
							maxLength={8}
							placeholder="Например: 4829"
							value={smsCode}
							onChange={(e) => setSmsCode(e.target.value.replace(/\s+/g, ""))}
							containerClassName="flex-1 min-w-[120px]"
							className="h-8 text-xs font-mono"
							data-testid="input-sms-signing-code"
						/>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							disabled={isVerifying}
							onClick={() => {
								void handleVerifyCode();
							}}
							data-testid="btn-verify-document-sms-code"
							leftIcon={<CheckCircle2 size={13} />}
						>
							<span>{isVerifying ? "Проверяем" : hasSigned ? "Подтвердить снова" : "Подтвердить код"}</span>
						</DenteButton>
					</div>

					{errorText && (
						<div
							className="rounded-lg border border-[var(--bad-line)] bg-[var(--bad-bg)] px-2.5 py-1.5 text-[11px] text-[var(--bad-fg)]"
							role="alert"
							data-testid="sms-signing-error"
						>
							{errorText}
						</div>
					)}
				</div>
			)}
		</div>
	);
};
