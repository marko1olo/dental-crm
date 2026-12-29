/**
 * DENTE Dental CRM — Leads Mobile Card Quick Action Buttons
 * Touch Targets >= 44x44px for Call, WhatsApp, Schedule (Apple HIG)
 * Mandate 8b (<= 120 lines)
 */

import { Calendar, MessageSquare, Phone } from "lucide-react";
import React from "react";
import type { Lead } from "../../../store/leadsStore";
import { formatWhatsAppUrl, sanitizeTelHref } from "@dental/shared";
import { useAppStore } from "../../../store/appStore";
import { formatLeadWhatsAppMessage } from "../card/leadCardFormatters";
import { DenteButton } from "../../ui/DenteButton";

interface LeadMobileCardActionButtonsProps {
	lead: Lead;
	rawPhone: string;
	onSchedule: (id: string) => void;
	onQuickSchedule?: ((id: string) => Promise<void> | void) | undefined;
	clinicName?: string | undefined;
}

export const LeadMobileCardActionButtons: React.FC<
	LeadMobileCardActionButtonsProps
> = ({ lead, rawPhone, onSchedule, onQuickSchedule, clinicName }) => {
	const storeClinicName = useAppStore(
		(s) => s.dashboard?.clinicSettings?.profile?.clinicName || s.dashboard?.clinicName || "",
	);
	const handleScheduleClick = () => {
		if (onQuickSchedule) onQuickSchedule(lead.id);
		else onSchedule(lead.id);
	};

	const trimmedPhone = lead.phone?.trim() ?? "";
	const hasPhone = trimmedPhone.length > 0;
	const telHref = sanitizeTelHref(trimmedPhone);

	return (
		<div
			className={`leads-mobile-actions-bar ${telHref ? "" : "leads-mobile-actions-bar--two"}`}
			onClick={(e) => e.stopPropagation()}
		>
			{telHref && (
				<a
					href={telHref}
					className="leads-mobile-action-btn leads-mobile-action-btn--call"
					title="Прямой звонок пациенту"
					data-testid={`quick-call-btn-${lead.id}`}
				>
					<Phone size={15} />
					<span>Звонок</span>
				</a>
			)}

			{hasPhone ? (
				<a
					href={formatWhatsAppUrl(
						trimmedPhone,
						formatLeadWhatsAppMessage(lead.name, clinicName ?? storeClinicName),
					)}
					target="_blank"
					rel="noopener noreferrer"
					className="leads-mobile-action-btn leads-mobile-action-btn--whatsapp"
					title="Открыть диалог в WhatsApp"
					data-testid={`quick-chat-btn-${lead.id}`}
				>
					<MessageSquare size={15} />
					<span>Чат</span>
				</a>
			) : (
				<DenteButton
					variant="secondary"
					size="md"
					onClick={handleScheduleClick}
					leftIcon={<MessageSquare className="w-4 h-4" />}
					className="leads-mobile-action-btn leads-mobile-action-btn--whatsapp"
					title="Открыть или продолжить диалог с пациентом"
					data-testid={`quick-chat-btn-${lead.id}`}
				>
					Чат
				</DenteButton>
			)}

			<DenteButton
				variant="secondary"
				size="md"
				onClick={handleScheduleClick}
				leftIcon={<Calendar className="w-4 h-4" />}
				className="leads-mobile-action-btn leads-mobile-action-btn--schedule"
				title="Записать на приём в расписание"
				data-testid={`quick-schedule-btn-${lead.id}`}
			>
				Записать
			</DenteButton>
		</div>
	);
};
