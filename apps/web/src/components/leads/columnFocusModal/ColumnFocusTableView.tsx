/**
 * DENTE Dental CRM — Column Focus Spreadsheet Table View (Layer 2)
 * Mandate 8b (<= 120 lines)
 */

import { CheckSquare, MessageSquare, Square } from "lucide-react";
import React from "react";
import { formatWhatsAppUrl, parseStrictRublesToKopecks, sanitizeTelHref } from "@dental/shared";
import type { Lead } from "../../../store/leadsStore";
import { useAppStore } from "../../../store/appStore";
import { formatLeadWhatsAppMessage } from "../card/leadCardFormatters";
import { CHANNEL_DISPLAY_NAMES } from "../../telephony/telephonyAttribution";
import { normalizeMarketingChannel } from "../leadsFunnelTypes";
import { getLeadSlaStatus } from "../leadsKanbanTypes";
import { LeadAudioPlayerWidget } from "../LeadAudioPlayerWidget";
import { ColumnFocusCardItem } from "./ColumnFocusCardItem";
import { ColumnFocusTableNameCell } from "./ColumnFocusTableNameCell";
import { ColumnFocusTableRowActions } from "./ColumnFocusTableRowActions";
import type { ColumnFocusTableViewProps } from "./types";
import { DenteButton } from "../../ui/DenteButton";
import { DenteMoney } from "../../ui/DenteMoney";
import { DenteVirtualTable, type DenteVirtualColumn } from "../../ui/DenteVirtualTable";

export const ColumnFocusTableView: React.FC<ColumnFocusTableViewProps> = ({
	displayLeads,
	visibleLeads,
	selectedLeadIds,
	onToggleSelectLead,
	onToggleSelectAll,
	onEditLead,
	onStatusChange,
	onScheduleLead,
	onCreatePatient,
	onClose,
	nextStageInfo,
	visibleLimit,
	onLoadMore,
	clinicName,
}) => {
	const storeClinicName = useAppStore(
		(s) => s.dashboard?.clinicSettings?.profile?.clinicName || s.dashboard?.clinicName || "",
	);
	const allSelected =
		selectedLeadIds.size >= displayLeads.length && displayLeads.length > 0;

	const columns: readonly DenteVirtualColumn<Lead>[] = [
		{
			key: "select",
			header: allSelected ? "☑" : "☐",
			align: "center",
			widthClass: "w-10",
			render: (lead) => {
				const isSelected = selectedLeadIds.has(lead.id);
				return (
					<DenteButton
						variant="ghost"
						size="sm"
						className="expanded-focus-checkbox-btn !w-7 !h-7 !min-h-0 !px-0"
						aria-label="Выбрать строку"
						onClick={(e) => {
							e.stopPropagation();
							onToggleSelectLead(lead.id, e);
						}}
					>
						{isSelected ? (
							<CheckSquare className="w-3.5 h-3.5 text-[var(--primary-text)]" />
						) : (
							<Square className="w-3.5 h-3.5 text-[var(--muted)] opacity-60" />
						)}
					</DenteButton>
				);
			},
		},
		{
			key: "name",
			header: "Пациент / Имя",
			render: (lead) => (
				<ColumnFocusTableNameCell
					lead={lead}
					onEditLead={onEditLead}
					onClose={onClose}
				/>
			),
		},
		{
			key: "phone",
			header: "Телефон",
			render: (lead) => {
				const telHref = sanitizeTelHref(lead.phone);
				return lead.phone ? (
					<div className="flex items-center gap-1.5">
						{telHref ? (
							<a
								href={telHref}
								onClick={(e) => e.stopPropagation()}
								className="expanded-focus-phone-link"
							>
								{lead.phone}
							</a>
						) : (
							<span>{lead.phone}</span>
						)}
						<a
							href={formatWhatsAppUrl(
								lead.phone,
								formatLeadWhatsAppMessage(lead.name, clinicName ?? storeClinicName),
							)}
							target="_blank"
							rel="noopener noreferrer"
							onClick={(e) => e.stopPropagation()}
							className="expanded-focus-whatsapp-link"
							title="Написать в WhatsApp"
						>
							<MessageSquare size={11} />
						</a>
					</div>
				) : (
					<span className="text-[var(--muted)]">—</span>
				);
			},
		},
		{
			key: "source",
			header: "Канал",
			render: (lead) => {
				const channelKey = lead.source ? normalizeMarketingChannel(lead.source) : null;
				const channelLabel = (channelKey && CHANNEL_DISPLAY_NAMES[channelKey]) || lead.source || "—";
				return (
					<span className="expanded-focus-table-source" title={`Канал: ${channelLabel}`}>
						{channelLabel}
					</span>
				);
			},
		},
		{
			key: "notes",
			header: "Жалобы / Запрос",
			render: (lead) => (
				<div className="expanded-focus-table-notes" title={lead.notes || ""}>
					{lead.status === "trash" && lead.dropReason && (
						<span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-semibold bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-fg)]/40 mr-1 shrink-0">
							Срыв: {lead.dropReason}
						</span>
					)}
					{lead.notes || <span className="text-[var(--muted)]">—</span>}
				</div>
			),
		},
		{
			key: "audio",
			header: "Запись звонка",
			render: (lead) => (
				<LeadAudioPlayerWidget
					audioUrl={lead.audioRecordUrl}
					transcriptionSnippet={lead.transcriptionSnippet}
					durationSeconds={lead.audioDurationSeconds}
					compact
				/>
			),
		},
		{
			key: "sla",
			header: "SLA / Ожидание",
			render: (lead) => {
				const sla = getLeadSlaStatus(lead);
				return (
					<span
						className={`expanded-focus-table-sla ${sla.isBreached ? "lead-sla-breached-pulse" : ""}`}
						style={{
							background: sla.badgeBg,
							color: sla.badgeColor,
							borderColor: sla.badgeBorder,
						}}
						title={`SLA: ${sla.formattedDuration}`}
					>
						{sla.label}
					</span>
				);
			},
		},
		{
			key: "revenue",
			header: "Выручка",
			align: "right",
			render: (lead) => {
				const kopecks = lead.expectedRevenue !== undefined && lead.expectedRevenue !== null && lead.expectedRevenue !== ""
					? parseStrictRublesToKopecks(lead.expectedRevenue)
					: null;
				return kopecks !== null ? (
					<DenteMoney
						kopecks={kopecks}
						size="xs"
						className="font-semibold"
					/>
				) : (
					<span className="text-[var(--muted)]">—</span>
				);
			},
		},
		{
			key: "actions",
			header: "Действия",
			align: "right",
			render: (lead) => (
				<ColumnFocusTableRowActions
					lead={lead}
					nextStageInfo={nextStageInfo}
					onStatusChange={onStatusChange}
					onScheduleLead={onScheduleLead}
					onCreatePatient={onCreatePatient}
					onClose={onClose}
				/>
			),
		},
	];

	return (
		<div className="expanded-focus-table-container space-y-2">
			<div className="flex items-center justify-between px-1">
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onToggleSelectAll}
					leftIcon={
						allSelected ? (
							<CheckSquare className="w-3.5 h-3.5 text-[var(--primary-text)]" />
						) : (
							<Square className="w-3.5 h-3.5 text-[var(--muted)]" />
						)
					}
					aria-label="Выбрать все строки"
				>
					{allSelected ? "Снять выделение со всех" : "Выбрать все строки"}
				</DenteButton>
			</div>

			<DenteVirtualTable
				ariaLabel="Таблица обращений этапа воронки"
				rows={visibleLeads}
				columns={columns}
				getRowKey={(lead) => lead.id}
				containerHeightPx={460}
				rowHeightPx={46}
				onRowClick={(lead) => onEditLead(lead)}
				renderMobileCard={(lead) => (
					<ColumnFocusCardItem
						lead={lead}
						isSelected={selectedLeadIds.has(lead.id)}
						nextStageInfo={nextStageInfo}
						onToggleSelectLead={onToggleSelectLead}
						onEditLead={onEditLead}
						onStatusChange={onStatusChange}
						onScheduleLead={onScheduleLead}
						onCreatePatient={onCreatePatient}
						onClose={onClose}
						clinicName={clinicName ?? storeClinicName}
					/>
				)}
			/>

			{visibleLimit < displayLeads.length && (
				<div className="flex justify-center p-3">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onLoadMore}
					>
						Показать ещё 60 (показано {visibleLeads.length} из{" "}
						{displayLeads.length})
					</DenteButton>
				</div>
			)}
		</div>
	);
};
