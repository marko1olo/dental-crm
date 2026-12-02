import React from "react";
import { DenteButton } from "../../ui/index.js";
import { SANPIN_CANONICAL_TABS, type SanpinRegisterTab } from "../sanpinNavigationConfig";

export interface SanpinRegisterTabsNavProps {
	readonly activeTab: SanpinRegisterTab;
	readonly onSelectTab: (tabId: SanpinRegisterTab) => void;
}

export const SanpinRegisterTabsNav: React.FC<SanpinRegisterTabsNavProps> = ({
	activeTab,
	onSelectTab,
}) => {
	return (
		<div className="sanpin-unified-nav w-full max-w-full overflow-x-auto scrollbar-none py-1">
			<div
				className="sanpin-tabs-strip inline-flex gap-1 items-center bg-[var(--paper-soft)] p-1 rounded-xl border border-[var(--line)] min-w-max shrink-0"
				role="tablist"
				aria-label="Разделы учёта стерилизации и дезинфекции"
			>
				{SANPIN_CANONICAL_TABS.map((tab) => {
					const Icon = tab.icon;
					const isActive = activeTab === tab.id;
					return (
						<DenteButton
							key={tab.id}
							type="button"
							role="tab"
							aria-selected={isActive}
							variant="ghost"
							size="sm"
							onClick={() => onSelectTab(tab.id)}
							data-testid={`tab-${tab.id}-btn`}
							leftIcon={<Icon className={`w-4 h-4 ${isActive ? "text-[var(--primary)]" : ""}`} />}
							className={`sanpin-tab-btn shrink-0 ${
								isActive
									? "active bg-[var(--paper)] text-[var(--primary)] shadow-xs font-semibold"
									: "text-[var(--ink-muted)]"
							}`}
						>
							<span className="hidden sm:inline">{tab.label}</span>
							<span className="inline sm:hidden">{tab.shortLabel}</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};

export default SanpinRegisterTabsNav;
