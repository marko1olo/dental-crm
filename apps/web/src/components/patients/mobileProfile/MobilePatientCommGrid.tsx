import { Copy, MessageSquare, Phone, Send } from "lucide-react";
import React, { useCallback } from "react";
import { sanitizeTelHref } from "@dental/shared";
import { openWhatsAppChat } from "../../../store/telephonyStore";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { copyToClinicClipboard } from "../../ui/CopyableValue";

export interface MobilePatientCommGridProps {
	readonly phone: string;
	readonly cleanPhone: string;
	readonly fullName: string;
	readonly clinicName?: string | undefined;
}

export function buildPatientWhatsAppGreeting(
	fullName: string,
	clinicName?: string | undefined,
): string {
	const trimmedClinic = clinicName?.trim() || "";
	return trimmedClinic
		? `Здравствуйте, ${fullName}! ${trimmedClinic} приветствует вас.`
		: `Здравствуйте, ${fullName}!`;
}

export function MobilePatientCommGrid({ phone, cleanPhone, fullName, clinicName }: MobilePatientCommGridProps) {
	const telHref = sanitizeTelHref(phone);
	const handleCopyPhone = useCallback(async () => {
		if (!phone) {
			showToast("Телефон не указан", "info");
			return;
		}
		const ok = await copyToClinicClipboard(phone);
		showToast(
			ok
				? `Телефон скопирован: ${phone}`
				: "Не удалось скопировать телефон — выделите и скопируйте вручную",
			ok ? "success" : "warning",
		);
	}, [phone]);

	const handleOpenWhatsapp = useCallback(() => {
		if (!phone) {
			showToast("Телефон не указан для WhatsApp", "error");
			return;
		}
		openWhatsAppChat(phone, buildPatientWhatsAppGreeting(fullName, clinicName));
	}, [phone, fullName, clinicName]);

	const handleOpenTelegram = useCallback(() => {
		if (!cleanPhone) {
			showToast("Телефон не указан для Telegram", "error");
			return;
		}
		window.open(`https://t.me/+${cleanPhone}`, "_blank", "noopener,noreferrer");
	}, [cleanPhone]);

	return (
		<div className="grid grid-cols-4 gap-2" data-testid="mobile-comm-grid">
			{telHref ? (
				<a
					href={telHref}
					className="inline-flex items-center justify-center w-full min-h-[44px] h-11 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] hover:bg-[var(--line)] text-[var(--primary-text)] transition-colors"
					title={`Позвонить: ${phone}`}
					aria-label="Позвонить"
					data-testid="mobile-btn-call"
				>
					<Phone className="w-4 h-4 shrink-0" aria-hidden="true" />
				</a>
			) : (
				<div
					className="inline-flex items-center justify-center w-full min-h-[44px] h-11 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-[var(--muted)] cursor-not-allowed"
					title="Телефон не указан"
					aria-label="Телефон не указан"
				>
					<Phone className="w-4 h-4 shrink-0" aria-hidden="true" />
				</div>
			)}

			<DenteButton
				type="button"
				variant="secondary"
				onClick={handleOpenWhatsapp}
				className="w-full max-md:w-full justify-self-stretch min-h-[44px] h-11 px-0 justify-center rounded-xl bg-[var(--paper-soft)] hover:bg-[var(--line)] text-[var(--ink)] border-[var(--line)]"
				title="Написать в WhatsApp"
				aria-label="WhatsApp"
				data-testid="mobile-btn-whatsapp"
				leftIcon={<MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />}
			/>

			<DenteButton
				type="button"
				variant="secondary"
				onClick={handleOpenTelegram}
				className="w-full max-md:w-full justify-self-stretch min-h-[44px] h-11 px-0 justify-center rounded-xl bg-[var(--paper-soft)] hover:bg-[var(--line)] text-[var(--ink)] border-[var(--line)]"
				title="Написать в Telegram"
				aria-label="Telegram"
				data-testid="mobile-btn-telegram"
				leftIcon={<Send className="w-4 h-4 shrink-0" aria-hidden="true" />}
			/>

			<DenteButton
				type="button"
				variant="secondary"
				onClick={handleCopyPhone}
				className="w-full max-md:w-full justify-self-stretch min-h-[44px] h-11 px-0 justify-center rounded-xl bg-[var(--paper-soft)] hover:bg-[var(--line)] text-[var(--ink)] border-[var(--line)]"
				title="Скопировать телефон"
				aria-label="Скопировать телефон"
				data-testid="mobile-btn-copy-phone"
				leftIcon={<Copy className="w-4 h-4 shrink-0" aria-hidden="true" />}
			/>
		</div>
	);
}
