/**
 * DENTE Dental CRM — Leads Mobile Segmented Stage Control & SLA Banner
 * Mandate 8b (<= 120 lines), Apple HIG
 */

import { AlertTriangle } from "lucide-react";
import React from "react";
import type { LeadStatus } from "../../../store/leadsStore";
import { DenteSegmented } from "../../ui/DenteSegmented";

interface LeadsMobileSegmentedBarProps {
	activeTab: LeadStatus | "all";
	setActiveTab: (tab: LeadStatus | "all") => void;
	counts: Record<string, number>;
	breachedCount: number;
}

const TABS: { id: LeadStatus | "all"; label: string; testId: string }[] = [
	{ id: "all", label: "Все", testId: "mobile-tab-all" },
	{ id: "new", label: "Новые", testId: "mobile-tab-new" },
	{ id: "contacted", label: "Работа", testId: "mobile-tab-contacted" },
	{
		id: "consult_booked",
		label: "Записан",
		testId: "mobile-tab-consult_booked",
	},
	{ id: "showed_up", label: "Дошли", testId: "mobile-tab-showed_up" },
	{ id: "trash", label: "Архив", testId: "mobile-tab-trash" },
];

export const LeadsMobileSegmentedBar: React.FC<
	LeadsMobileSegmentedBarProps
> = ({ activeTab, setActiveTab, counts, breachedCount }) => {
	return (
		<>
			<div className="leads-mobile-segmented-wrap max-w-full">
				<DenteSegmented
					size="sm"
					mobileLayout="grid2"
					ariaLabel="Статусы воронки"
					value={activeTab}
					onChange={setActiveTab}
					className="leads-mobile-segmented-scroller w-full md:flex [&_[role=tab]]:justify-center [&_[role=tab]]:px-1.5 [&_[role=tab]]:text-xs"
					options={TABS.map((t) => ({
						value: t.id,
						label: t.label,
						count: counts[t.id] || 0,
						testId: t.testId,
					}))}
				/>
			</div>

			{breachedCount > 0 && (
				<div
					onClick={() => setActiveTab("new")}
					className="leads-mobile-sla-alert"
					title="Нажмите для перехода к просроченным обращениям"
					data-testid="mobile-sla-alert-banner"
				>
					<div className="leads-mobile-sla-alert-text">
						<AlertTriangle size={16} className="shrink-0" />
						<span>
							Внимание: {breachedCount} обр. ждут ответа {">"} 15 мин!
						</span>
					</div>
					<span className="text-[12px] underline shrink-0">Открыть</span>
				</div>
			)}
		</>
	);
};
