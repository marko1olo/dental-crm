import React from "react";
import { DenteButton } from "../../ui";
import type { VisitTabItem, VisitTabNavProps } from "./types";

export const VISIT_VIEW_TABS: VisitTabItem[] = [
	{ id: "odontogram", testId: "visit-subtab-odontogram", label: "1. Зубная формула" },
	{ id: "emk", testId: "visit-subtab-emk", label: "2. Дневник приёма" },
	{ id: "diagnostics", testId: "visit-subtab-diagnostics", label: "3. Диагностика и снимки" },
	{ id: "plan", testId: "visit-subtab-plan", label: "4. План лечения" },
	{ id: "consents", testId: "visit-subtab-consents", label: "5. Согласия" },
	{ id: "anamnesis", testId: "visit-subtab-anamnesis", label: "6. Анамнез" },
];

export function VisitTabNav({ activeTab, onTabChange, trailingSlot }: VisitTabNavProps) {
	return (
		<div className="relative flex flex-wrap items-center justify-between gap-1.5 px-2 py-1 border-t border-[var(--line)] bg-[var(--paper-soft)]/80 rounded-b-xl min-h-[36px] max-w-full">
			<div className="relative flex-1 min-w-0 overflow-hidden">
				<div
					role="tablist"
					aria-label="Разделы текущего приёма"
					className="flex items-center gap-1 h-7 overflow-x-auto scrollbar-none flex-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden touch-pan-x pr-5 sm:pr-0"
				>
					{VISIT_VIEW_TABS.map((tab) => {
						const isActive = activeTab === tab.id;
						return (
							<DenteButton
								key={tab.id}
								type="button"
								variant="ghost"
								size="sm"
								role="tab"
								aria-selected={isActive}
								data-testid={tab.testId}
								className={`h-7 min-h-[28px] px-2.5 text-xs rounded-lg whitespace-nowrap shrink-0 border transition-colors visit-subtab-btn ${
									isActive
										? "active border-[var(--teal-border)] bg-[var(--paper)] text-[var(--primary-text)] shadow-2xs font-semibold"
										: "border-transparent bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]/70 font-medium"
								}`}
								onClick={() => onTabChange(tab.id)}
							>
								{tab.label}
							</DenteButton>
						);
					})}
				</div>
				<div
					className="sm:hidden pointer-events-none absolute right-0 top-0 bottom-0 w-6 bg-gradient-to-l from-[var(--paper-soft)] to-transparent"
					aria-hidden="true"
				/>
			</div>
			{trailingSlot ? (
				<div className="flex items-center gap-1.5 shrink-0 max-w-full">
					{trailingSlot}
				</div>
			) : null}
		</div>
	);
}
