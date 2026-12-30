import React from "react";
import { DenteButton, DenteSelect } from "../../ui/index.js";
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
		<div className="w-full max-w-full">
			<div className="sanpin-unified-nav w-full max-w-full overflow-x-auto scrollbar-none py-0.5">
				<div
					className="sanpin-tabs-strip inline-flex gap-1 items-center bg-[var(--paper-soft)] p-1 rounded-xl border border-[var(--line)] max-md:w-full md:min-w-max shrink-0"
					role="tablist"
					aria-label="Разделы журнала автоклавирования"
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
								title={tab.label}
								leftIcon={<Icon className={`w-4 h-4 shrink-0 ${isActive ? "text-[var(--primary-text)]" : ""}`} />}
								className={`sanpin-tab-btn shrink-0 max-md:flex-1 max-md:min-h-[44px] ${
									isActive
										? "active bg-[var(--paper)] text-[var(--primary-text)] shadow-xs font-semibold"
										: "text-[var(--ink-muted)]"
								}`}
							>
								<span className="max-md:hidden">{tab.label}</span>
								<span className="md:hidden">{tab.id === "autoclave" ? "Журнал" : "Оборудование"}</span>
							</DenteButton>
						);
					})}
				</div>
			</div>
		</div>
	);
};

export default SanpinRegisterTabsNav;
