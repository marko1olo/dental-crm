/**
 * DENTE Dental CRM — Leads Mobile Cards Section & Empty State
 * Mandate 8b (<= 120 lines)
 */

import { Plus, Sparkles } from "lucide-react";
import React from "react";
import type { Lead, LeadStatus } from "../../../store/leadsStore";
import { DenteButton } from "../../ui/DenteButton";
import { LeadMobileFeedCard } from "../LeadMobileFeedCard";
import { STAGE_DISPLAY_LABELS } from "../leadsKanbanTypes";

interface LeadsMobileCardsSectionProps {
	leads: Lead[];
	onSelect: (id: string) => void;
	onSchedule: (id: string) => void;
	onQuickSchedule?: ((id: string) => Promise<void> | void) | undefined;
	onOpenPatientCard?: ((patientId: string) => void) | undefined;
	onNewLead: () => void;
	searchQuery: string;
	activeTab: LeadStatus | "all";
}

export const LeadsMobileCardsSection: React.FC<
	LeadsMobileCardsSectionProps
> = ({
	leads,
	onSelect,
	onSchedule,
	onQuickSchedule,
	onOpenPatientCard,
	onNewLead,
	searchQuery,
	activeTab,
}) => {
	if (leads.length > 0) {
		return (
			<div className="leads-mobile-cards-list">
				{leads.map((lead) => (
					<LeadMobileFeedCard
						key={lead.id}
						lead={lead}
						onSelect={onSelect}
						onSchedule={onSchedule}
						{...(onQuickSchedule ? { onQuickSchedule } : {})}
						{...(onOpenPatientCard ? { onOpenPatientCard } : {})}
					/>
				))}
			</div>
		);
	}

	return (
		<div className="leads-mobile-empty" data-testid="leads-mobile-empty-state">
			<Sparkles size={36} className="text-[var(--teal-text)] opacity-75 mb-1" />
			<h4 className="leads-mobile-empty-title">Обращений пока нет</h4>
			<p className="leads-mobile-empty-desc">
				{searchQuery
					? `По запросу «${searchQuery}» ничего не нашли. Измените запрос или создайте новое обращение.`
					: activeTab === "all"
						? "Новые заявки с сайта, звонков и мессенджеров появятся здесь."
						: `На этапе «${STAGE_DISPLAY_LABELS[activeTab] || activeTab}» пока нет обращений.`}
			</p>
			<DenteButton
				type="button"
				variant="primary"
				size="md"
				onClick={onNewLead}
				className="mt-2 min-h-[44px]"
				leftIcon={<Plus className="w-4 h-4 shrink-0" />}
				data-testid="leads-mobile-empty-create-btn"
			>
				Добавить обращение
			</DenteButton>
		</div>
	);
};
