/**
 * apps/web/src/components/cashbox/studioModules/CashRegisterStudioHeader.tsx
 *
 * Header component for CashRegisterStudioModal.
 * Governed by Apple HIG (Drag Handle 36x5px, touch >=44px) and Mandate 8am (Segmented controls).
 */

import React from "react";
import { ShieldCheck } from "lucide-react";
import type { CashRegisterStudioTab } from "../cashRegisterCatalogData.js";
import { DenteSegmented } from "../../ui/DenteSegmented.js";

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
	isShiftActive,
	shiftNumber,
	cashierFullName,
	activeTab,
	onTabChange,
}) => {
	return (
		<div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[var(--line-subtle)]">
			<DenteSegmented
				size="sm"
				value={activeTab}
				onChange={onTabChange}
				ariaLabel="Разделы кассовой студии"
				options={TABS}
			/>
		</div>
	);
};
