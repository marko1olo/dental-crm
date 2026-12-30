/**
 * DENTE Dental CRM — Lead Card Contact Bar (Direct Call, WhatsApp, Audio)
 * Mandate 8b (<= 120 lines)
 */

import { MessageSquare, Phone, PhoneCall } from "lucide-react";
import React from "react";
import type { Lead } from "../../../store/leadsStore";
import { formatWhatsAppUrl, sanitizeTelHref } from "@dental/shared";
import { useAppStore } from "../../../store/appStore";
import { LeadAudioPlayerWidget } from "../LeadAudioPlayerWidget";
import { formatLeadWhatsAppMessage } from "./leadCardFormatters";

interface LeadCardContactBarProps {
	lead: Lead;
	clinicName?: string | undefined;
}

export const LeadCardContactBar: React.FC<LeadCardContactBarProps> = ({
	lead,
	clinicName,
}) => {
	const storeClinicName = useAppStore(
		(s) => s.dashboard?.clinicSettings?.profile?.clinicName || s.dashboard?.clinicName || "",
	);
	const telHref = sanitizeTelHref(lead.phone);
	return (
		<div className="flex items-center justify-between mb-1.5 gap-1.5 min-w-0">
			{lead.phone ? (
				<div className="flex items-center gap-1.5 text-xs text-[var(--muted)] min-w-0">
					<Phone size={12} className="shrink-0" />
					{telHref ? (
						<>
							<a
								href={telHref}
								onClick={(e) => e.stopPropagation()}
								className="truncate text-inherit no-underline hover:text-[var(--teal-text)] transition-colors"
								title="Позвонить контакту"
							>
								{lead.phone}
							</a>
							<a
								href={telHref}
								onClick={(e) => e.stopPropagation()}
								className="icon-button h-8 w-8 min-h-[32px] min-w-[32px] rounded-lg text-[var(--ink)] bg-[var(--paper-soft)] border border-[var(--line)] hover:border-[var(--primary)] transition-colors inline-flex items-center justify-center shrink-0"
								title="Быстрый перезвон"
								aria-label="Быстрый перезвон"
								data-testid={`lead-callback-btn-${lead.id}`}
							>
								<PhoneCall size={14} />
							</a>
						</>
					) : (
						<span className="truncate text-inherit">{lead.phone}</span>
					)}
					<a
						href={formatWhatsAppUrl(
							lead.phone,
							formatLeadWhatsAppMessage(lead.name, clinicName ?? storeClinicName),
						)}
						target="_blank"
						rel="noopener noreferrer"
						onClick={(e) => e.stopPropagation()}
						className="icon-button h-8 w-8 min-h-[32px] min-w-[32px] rounded-lg text-[var(--ink)] bg-[var(--paper-soft)] border border-[var(--line)] hover:border-[var(--primary)] inline-flex items-center justify-center shrink-0 ml-0.5"
						title="Написать пациенту в WhatsApp"
						aria-label="Написать пациенту в WhatsApp"
						data-testid={`lead-whatsapp-btn-${lead.id}`}
					>
						<MessageSquare size={13} />
					</a>
				</div>
			) : (
				<div />
			)}

			<LeadAudioPlayerWidget
				audioUrl={lead.audioRecordUrl}
				transcriptionSnippet={lead.transcriptionSnippet}
				durationSeconds={lead.audioDurationSeconds}
				compact
			/>
		</div>
	);
};
