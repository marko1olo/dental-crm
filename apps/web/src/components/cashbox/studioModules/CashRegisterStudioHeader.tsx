/**
 * apps/web/src/components/cashbox/studioModules/CashRegisterStudioHeader.tsx
 *
 * Header component for CashRegisterStudioModal.
 * Governed by Apple HIG (Drag Handle 36x5px, touch >=44px) and Mandate 8am (Segmented controls).
 */

import React from "react";
import { useIsMobile } from "../../../hooks/useIsMobile.js";
import type { CashRegisterStudioTab } from "../cashRegisterCatalogData.js";
import { DenteSegmented } from "../../ui/DenteSegmented.js";
import { DenteSelect } from "../../ui/DenteSelect.js";

export interface CashRegisterStudioHeaderProps {
	readonly modalTitleId?: string | undefined;
	readonly title?: string | undefined;
	readonly isShiftActive: boolean;
	readonly shiftNumber: number;
	readonly cashierFullName: string;
	readonly activeTab: CashRegisterStudioTab;
	readonly onTabChange: (tab: CashRegisterStudioTab) => void;
	readonly onClose?: (() => void) | undefined;
}

const TABS: readonly { readonly value: CashRegisterStudioTab; readonly label: string }[] = [
	{ value: "checkout", label: "Приём оплаты" },
	{ value: "shift", label: "Смена и Z-отчёт" },
	{ value: "tape", label: "Чековая лента" },
];

export const CashRegisterStudioHeader: React.FC<CashRegisterStudioHeaderProps> = ({
	activeTab,
	onTabChange,
}) => {
	const isMobile = useIsMobile(769);

	return (
		<div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[var(--line-subtle)]">
			{isMobile ? (
				<div className="w-full min-w-0">
					<DenteSelect
						ariaLabel="Раздел кассовой студии"
						testId="cashbox-mobile-tab-select"
						className="[&>button]:max-[769px]:min-h-[44px] [&>button]:max-[769px]:h-11"
						value={activeTab}
						onChange={(val) => {
							const found = TABS.find((tab) => tab.value === val);
							if (found) onTabChange(found.value);
						}}
						options={TABS}
					/>
				</div>
			) : (
				<DenteSegmented
					size="sm"
					value={activeTab}
					onChange={onTabChange}
					ariaLabel="Разделы кассовой студии"
					options={TABS}
				/>
			)}
		</div>
	);
};
