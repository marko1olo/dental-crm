import { Copy, MessageSquare, Phone, Send } from "lucide-react";
import React, { useCallback } from "react";
import { openWhatsAppChat } from "../../../store/telephonyStore";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { copyToClinicClipboard } from "../../ui/CopyableValue";

export interface MobilePatientCommGridProps {
	readonly phone: string;
	readonly cleanPhone: string;
	readonly fullName: string;
}

export function MobilePatientCommGrid({ phone, cleanPhone, fullName }: MobilePatientCommGridProps) {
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
		openWhatsAppChat(phone, `Здравствуйте, ${fullName}! Стоматологическая клиника DENTE приветствует вас.`);
	}, [phone, fullName]);

	const handleOpenTelegram = useCallback(() => {
		if (!cleanPhone) {
			showToast("Телефон не указан для Telegram", "error");
			return;
		}
		window.open(`https://t.me/+${cleanPhone}`, "_blank", "noopener,noreferrer");
	}, [cleanPhone]);

	return (
		<div className="grid grid-cols-2 gap-2 pt-1" data-testid="mobile-comm-grid">
			{phone ? (
				<a
					href={`tel:${phone}`}
					className="inline-flex items-center justify-center gap-2 w-full min-h-[44px] px-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] hover:bg-[var(--line)] text-[var(--ink)] text-xs font-semibold transition-colors"
					title={`Позвонить: ${phone}`}
					data-testid="mobile-btn-call"
				>
					<Phone size={16} className="text-teal-600 dark:text-teal-400 shrink-0" />
					<span>Звонок</span>
				</a>
			) : (
				<div
					className="inline-flex items-center justify-center gap-2 w-full min-h-[44px] px-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] opacity-50 text-[var(--muted)] text-xs font-semibold cursor-not-allowed"
					title="Телефон не указан"
				>
					<Phone size={16} className="shrink-0" />
					<span>Звонок</span>
				</div>
			)}

			<DenteButton
				type="button"
				variant="secondary"
				onClick={handleOpenWhatsapp}
				className="w-full min-h-[44px] px-3 justify-center text-xs font-semibold bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-500/20"
				title="Написать в WhatsApp"
				data-testid="mobile-btn-whatsapp"
				leftIcon={<MessageSquare size={16} className="text-emerald-600 dark:text-emerald-400 shrink-0" />}
			>
				<span>WhatsApp</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				onClick={handleOpenTelegram}
				className="w-full min-h-[44px] px-3 justify-center text-xs font-semibold bg-sky-500/10 hover:bg-sky-500/20 text-sky-800 dark:text-sky-300 border-sky-500/20"
				title="Написать в Telegram"
				data-testid="mobile-btn-telegram"
				leftIcon={<Send size={16} className="text-sky-600 dark:text-sky-400 shrink-0" />}
			>
				<span>Telegram</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				onClick={handleCopyPhone}
				className="w-full min-h-[44px] px-3 justify-center text-xs font-semibold bg-[var(--paper-soft)] hover:bg-[var(--line)] text-[var(--ink)]"
				title="Скопировать номер телефона"
				data-testid="mobile-btn-copy-phone"
				leftIcon={<Copy size={16} className="text-[var(--muted)] shrink-0" />}
			>
				<span>Копировать</span>
			</DenteButton>
		</div>
	);
}
