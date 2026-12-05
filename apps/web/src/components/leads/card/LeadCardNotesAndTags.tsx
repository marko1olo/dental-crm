/**
 * DENTE Dental CRM — Lead Card Notes & Clinical Tags
 * Mandate 8b (<= 120 lines)
 */

import { FileText, Tag } from "lucide-react";
import React from "react";
import type { Lead } from "../../../store/leadsStore";

interface LeadCardNotesAndTagsProps {
	lead: Lead;
}

const SERVICE_TAG_LABELS: Record<string, string> = {
	bot_telegram: "Telegram",
	bot_vk: "ВКонтакте",
	bot_whatsapp: "WhatsApp",
	bot_max: "MAX",
};

function formatLeadTagLabel(tag: string): string {
	return SERVICE_TAG_LABELS[tag] ?? tag;
}

const RAW_CHANNEL_PREFIX_RE = /^(?:Диалог\s+)?(TELEGRAM|VK|WHATSAPP|MAX):[^:\s]+:\s*/i;
const RAW_CHANNEL_NAMES: Record<string, string> = {
	TELEGRAM: "Telegram",
	VK: "ВКонтакте",
	WHATSAPP: "WhatsApp",
	MAX: "MAX",
};

function formatLeadNotesText(notes: string): string {
	const match = notes.match(RAW_CHANNEL_PREFIX_RE);
	if (!match) return notes;
	const chKey = (match[1] ?? "").toUpperCase();
	const humanChannel = RAW_CHANNEL_NAMES[chKey] ?? "Чат";
	return `${humanChannel}: ${notes.slice(match[0].length)}`;
}

export const LeadCardNotesAndTags: React.FC<LeadCardNotesAndTagsProps> = ({ lead }) => {
	return (
		<>
			{Array.isArray(lead.clinicalTags) && lead.clinicalTags.length > 0 && (
				<div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 6 }}>
					{lead.clinicalTags.map((tag) => (
						<span
							key={tag}
							style={{
								fontSize: 10.5,
								fontWeight: 600,
								background: "var(--paper-soft)",
								color: "var(--ink)",
								border: "1px solid var(--line)",
								padding: "1px 6px",
								borderRadius: 4,
								display: "inline-flex",
								alignItems: "center",
								gap: 3.5,
							}}
							title={`Желаемая услуга / направление: ${tag}`}
						>
							<Tag size={9} />
							<span>Услуга: {formatLeadTagLabel(tag)}</span>
						</span>
					))}
				</div>
			)}

			{lead.notes && (
				<div
					style={{
						display: "flex",
						alignItems: "flex-start",
						gap: 5,
						fontSize: 11.5,
						color: "var(--ink-muted, var(--muted))",
						background: "var(--paper-soft)",
						padding: "4px 7px",
						borderRadius: 6,
						marginBottom: 6,
						minWidth: 0,
					}}
					title={`Примечание: ${formatLeadNotesText(lead.notes)}`}
				>
					<FileText size={11} className="shrink-0 mt-0.5 text-[var(--ink-muted,var(--muted))]" />
					<span
						style={{
							display: "-webkit-box",
							WebkitLineClamp: 2,
							WebkitBoxOrient: "vertical",
							overflow: "hidden",
							lineHeight: 1.3,
							minWidth: 0,
						}}
					>
						{formatLeadNotesText(lead.notes)}
					</span>
				</div>
			)}
		</>
	);
};
