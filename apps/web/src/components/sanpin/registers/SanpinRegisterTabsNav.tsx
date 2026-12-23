import React from "react";
import { DenteButton, DenteSelect } from "../../ui/index.js";
import { SANPIN_CANONICAL_TABS, type SanpinRegisterTab } from "../sanpinNavigationConfig";

export interface SanpinRegisterTabsNavProps {
	readonly activeTab: SanpinRegisterTab;
	readonly onSelectTab: (tabId: SanpinRegisterTab) => void;
}

function parseSanpinRegisterTab(val: string): SanpinRegisterTab {
	const found = SANPIN_CANONICAL_TABS.find((t) => t.id === val);
	return found ? found.id : "autoclave";
}

export const SanpinRegisterTabsNav: React.FC<SanpinRegisterTabsNavProps> = ({
	activeTab,
	onSelectTab,
}) => {
	const normalizedActiveId: SanpinRegisterTab =
		SANPIN_CANONICAL_TABS.some((t) => t.id === activeTab) ? activeTab : "autoclave";

	return (
		<>
			{/* Мобильный 1-строчный селектор разделов без вылета табов за 390px (VC-09 / R2-03) */}
			<div className="md:hidden w-full max-w-full">
				<DenteSelect
					ariaLabel="Раздел учёта стерилизации и дезинфекции"
					value={normalizedActiveId}
					onChange={(val) => onSelectTab(parseSanpinRegisterTab(val))}
					options={SANPIN_CANONICAL_TABS.map((t) => ({
						value: t.id,
						label: t.label,
					}))}
					testId="sanpin-mobile-register-select"
				/>
			</div>

			{/* Десктопная панель вкладок (внешний plain div защищает hidden от unlayered .sanpin-unified-nav) */}
			<div className="hidden md:block w-full max-w-full">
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
									title={tab.label}
									leftIcon={<Icon className={`w-4 h-4 ${isActive ? "text-[var(--primary)]" : ""}`} />}
									className={`sanpin-tab-btn shrink-0 ${
										isActive
											? "active bg-[var(--paper)] text-[var(--primary)] shadow-xs font-semibold"
											: "text-[var(--ink-muted)]"
									}`}
								>
									<span>{tab.shortLabel}</span>
								</DenteButton>
							);
						})}
					</div>
				</div>
			</div>
		</>
	);
};

export default SanpinRegisterTabsNav;
