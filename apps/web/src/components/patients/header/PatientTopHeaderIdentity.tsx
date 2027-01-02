import React, { useEffect, useRef, useState } from "react";
import { Copy, Eye, EyeOff, ShieldAlert } from "lucide-react";
import { revealPatientPhoneApi } from "../../../services/patientsApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { formatPhoneInputForLocale, useClinicLocale } from "../../../i18n";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { copyToClinicClipboard } from "../../ui/CopyableValue";

export interface PatientTopHeaderIdentityProps {
	readonly patientId?: string | undefined;
	readonly fullName: string;
	readonly initials: string;
	readonly birthDateStr: string;
	readonly phone: string;
	readonly cardNumber: string;
	readonly allergyText?: string | null;
	readonly isActiveVisit?: boolean;
}

export function PatientTopHeaderIdentity({
	patientId,
	fullName,
	initials,
	birthDateStr,
	phone,
	cardNumber,
	allergyText,
	isActiveVisit,
}: PatientTopHeaderIdentityProps) {
	const { countryCode } = useClinicLocale();
	const [revealedPhone, setRevealedPhone] = useState<string | null>(null);
	const [isRevealingPhone, setIsRevealingPhone] = useState(false);
	const revealReqIdRef = useRef(0);

	useEffect(() => {
		revealReqIdRef.current += 1;
		setRevealedPhone(null);
		setIsRevealingPhone(false);
	}, [patientId, phone]);

	const activePhone = revealedPhone ?? phone;
	const formattedPhone = activePhone ? formatPhoneInputForLocale(activePhone, countryCode) : "";
	const isMaskedPhone = /[*•]/.test(phone);
	const canTogglePhoneReveal = Boolean(patientId) && (isMaskedPhone || Boolean(revealedPhone));

	const handleCopyPhone = async () => {
		const ok = await copyToClinicClipboard(formattedPhone || activePhone);
		showToast(
			ok
				? "Телефон скопирован в буфер"
				: "Не удалось скопировать телефон — выделите и скопируйте вручную",
			ok ? "success" : "warning",
		);
	};

	const handleToggleRevealPhone = async () => {
		if (!patientId || isRevealingPhone) return;
		if (revealedPhone) {
			setRevealedPhone(null);
			return;
		}
		const reqId = ++revealReqIdRef.current;
		setIsRevealingPhone(true);
		try {
			const res = await revealPatientPhoneApi(patientId, {
				reason: "reception",
				mode: "reveal",
			});
			if (reqId !== revealReqIdRef.current) return;
			const phoneValue = typeof res.phone === "string" && res.phone.trim() ? res.phone.trim() : phone;
			setRevealedPhone(phoneValue);
			showToast("Номер телефона открыт (доступ зафиксирован в журнале)", "info");
		} catch (err: unknown) {
			if (reqId !== revealReqIdRef.current) return;
			clientLogger.warn("[PatientTopHeaderIdentity] Ошибка раскрытия телефона", err, {
				module: "PatientTopHeaderIdentity",
				patientId,
			});
			showToast(
				err instanceof Error ? err.message : "Не удалось показать номер телефона пациента",
				"error",
			);
		} finally {
			if (reqId === revealReqIdRef.current) {
				setIsRevealingPhone(false);
			}
		}
	};

	return (
		<div className="flex items-center gap-3.5 min-w-0 w-full">
			<div
				className="w-10 h-10 rounded-xl bg-[var(--primary-soft)] text-[var(--primary-text)] border border-[var(--line)] font-bold text-sm flex items-center justify-center shrink-0"
				title={fullName}
			>
				{initials}
			</div>

			<div className="min-w-0 flex-1 flex flex-col gap-0.5">
				<div className="flex items-center gap-2 flex-wrap min-w-0">
					<h2
						className="text-[17px] font-bold text-[var(--ink)] leading-tight tracking-tight break-words whitespace-normal max-w-full"
						title={fullName}
					>
						{fullName}
					</h2>
					{isActiveVisit && (
						<span className="px-2 py-0.5 rounded-full bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0">
							<span className="w-1.5 h-1.5 rounded-full bg-[var(--ok-fg)] shrink-0" />
							В клинике
						</span>
					)}
					{allergyText ? (
						<span
							className="px-2 py-0.5 rounded-md bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)] text-xs font-semibold inline-flex items-center gap-1 max-w-full min-w-0 break-words whitespace-normal leading-snug"
							title={`Аллергический статус: ${allergyText}`}
						>
							<ShieldAlert size={12} className="text-current shrink-0" />
							<span className="min-w-0 break-words">{allergyText}</span>
						</span>
					) : null}
				</div>

				<div className="flex items-center gap-x-3 gap-y-0.5 text-xs text-[var(--muted)] flex-wrap min-w-0">
					{birthDateStr && <span className="whitespace-nowrap">{birthDateStr}</span>}
					{cardNumber && <span className="font-mono font-semibold whitespace-nowrap">{cardNumber}</span>}
					{formattedPhone && (
						<span className="inline-flex items-center gap-1 font-sans tabular-nums font-semibold text-[var(--ink)] whitespace-nowrap">
							<bdi dir="ltr" data-testid="patient-header-phone-value">{formattedPhone}</bdi>
							{canTogglePhoneReveal && (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									disabled={isRevealingPhone}
									onClick={() => void handleToggleRevealPhone()}
									data-testid="btn-reveal-patient-phone"
									className="max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] md:w-7 md:h-7 md:min-w-0 md:min-h-0 p-0 text-[var(--muted)] hover:text-[var(--primary-text)] shrink-0"
									title={revealedPhone ? "Скрыть раскрытый номер" : "Показать номер телефона"}
									aria-label={revealedPhone ? "Скрыть раскрытый номер" : "Показать номер телефона"}
									leftIcon={
										revealedPhone ? (
											<EyeOff className="w-3.5 h-3.5 shrink-0 text-current" aria-hidden="true" />
										) : (
											<Eye className="w-3.5 h-3.5 shrink-0 text-current" aria-hidden="true" />
										)
									}
								/>
							)}
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={handleCopyPhone}
								className="max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] md:w-7 md:h-7 md:min-w-0 md:min-h-0 p-0 text-[var(--muted)] hover:text-[var(--primary-text)] shrink-0"
								title="Скопировать телефон"
								aria-label="Скопировать телефон"
								leftIcon={<Copy className="w-3.5 h-3.5 shrink-0 text-current" aria-hidden="true" />}
							/>
						</span>
					)}
				</div>
			</div>
		</div>
	);
}
