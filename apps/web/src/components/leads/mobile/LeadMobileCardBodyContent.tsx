/**
 * DENTE Dental CRM — Leads Mobile Card Body Content
 * Patient Name, Phone, Clinical Tags, Existing Patient Badge, Notes Snippet
 * Mandate 8b (<= 120 lines)
 */

import { ChevronRight, Phone, UserCheck } from "lucide-react";
import React from "react";
import type { Lead } from "../../../store/leadsStore";
import { DenteButton } from "../../ui/DenteButton";

interface LeadMobileCardBodyContentProps {
	lead: Lead;
	onOpenPatientCard?: ((patientId: string) => void) | undefined;
}

const MOBILE_SERVICE_TAG_LABELS: Record<string, string> = {
	bot_telegram: "Telegram",
	bot_vk: "ВКонтакте",
	bot_whatsapp: "WhatsApp",
	bot_max: "MAX",
};

const MOBILE_RAW_CHANNEL_PREFIX_RE = /^(?:Диалог\s+)?(TELEGRAM|VK|WHATSAPP|MAX):[^:\s]+:\s*/i;
const MOBILE_CHANNEL_NAMES: Record<string, string> = {
	TELEGRAM: "Telegram",
	VK: "ВКонтакте",
	WHATSAPP: "WhatsApp",
	MAX: "MAX",
};

function formatMobileLeadNotes(notes: string): string {
	const match = notes.match(MOBILE_RAW_CHANNEL_PREFIX_RE);
	if (!match) return notes;
	const chKey = (match[1] ?? "").toUpperCase();
	return `${MOBILE_CHANNEL_NAMES[chKey] ?? "Чат"}: ${notes.slice(match[0].length)}`;
}

export const LeadMobileCardBodyContent: React.FC<
	LeadMobileCardBodyContentProps
> = ({ lead, onOpenPatientCard }) => {
	return (
		<div className="leads-mobile-card-body">
			<div className="flex items-center justify-between gap-2">
				<h3 className="leads-mobile-patient-name">{lead.name}</h3>
				<ChevronRight size={18} className="text-[var(--muted)] shrink-0" />
			</div>

			{lead.phone && (
				<span className="leads-mobile-phone-link">
					<Phone size={12} className="shrink-0" />
					<span>{lead.phone}</span>
				</span>
			)}

			{Array.isArray(lead.clinicalTags) && lead.clinicalTags.length > 0 && (
				<div className="leads-mobile-tags-row">
					{lead.clinicalTags.map((tag) => (
						<span key={tag} className="leads-mobile-tag">
							Услуга: {MOBILE_SERVICE_TAG_LABELS[tag] ?? tag}
						</span>
					))}
				</div>
			)}

			{lead.existingPatient && (() => {
				const existingPat = lead.existingPatient;
				return (
					<div className="mt-1" onClick={(e) => e.stopPropagation()}>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={(e) => {
								e.stopPropagation();
								if (onOpenPatientCard)
									onOpenPatientCard(existingPat.id);
							}}
							leftIcon={<UserCheck className="w-3.5 h-3.5 text-[var(--amber)]" />}
							className="leads-mobile-existing-patient !bg-[var(--amber-soft,rgba(245,158,11,0.15))] !border-[var(--amber,#f59e0b)] !text-[var(--ink)] text-[11px] font-semibold"
							title={`Открыть карту постоянного пациента: ${existingPat.fullName}`}
							data-testid={`mobile-lead-existing-patient-btn-${lead.id}`}
						>
							Повторный пациент: {existingPat.fullName}
						</DenteButton>
					</div>
				);
			})()}

			{lead.notes && (() => {
				const formatted = formatMobileLeadNotes(lead.notes);
				return (
					<div className="leads-mobile-notes-snippet">
						{formatted.slice(0, 95)}
						{formatted.length > 95 ? "..." : ""}
					</div>
				);
			})()}
		</div>
	);
};
