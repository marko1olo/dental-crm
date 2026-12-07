/**
 * CbctMprGridMobileNav.tsx — Мобильная полоса переключения активного среза (Мандат 8b).
 */

import React from "react";
import { DenteButton } from "../../../ui";

export interface CbctMprGridMobileNavProps {
	readonly mobileActiveTab: string;
	readonly onSelectMobileTab?: ((tab: "axial" | "coronal" | "sagittal" | "panoramic" | "planner") => void) | undefined;
}

export const CbctMprGridMobileNav: React.FC<CbctMprGridMobileNavProps> = ({
	mobileActiveTab,
	onSelectMobileTab,
}) => {
	if (!onSelectMobileTab) return null;

	const tabs: Array<{ id: "axial" | "coronal" | "sagittal" | "panoramic" | "planner"; label: string }> = [
		{ id: "axial", label: "Аксиал" },
		{ id: "coronal", label: "Коронал" },
		{ id: "sagittal", label: "Сагиттал" },
		{ id: "panoramic", label: "ОПТГ" },
		{ id: "planner", label: "Имплант" },
	];

	return (
		<div className="flex md:hidden items-center justify-between bg-[var(--paper-soft)] border-b border-[var(--line)] p-1 z-20 gap-1 overflow-x-auto">
			{tabs.map((t) => {
				const isActive = mobileActiveTab === t.id;
				return (
					<DenteButton
						key={t.id}
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onSelectMobileTab(t.id)}
						style={
							isActive
								? {
									paddingInline: 6,
									fontSize: 11,
									backgroundColor: "color-mix(in srgb, var(--primary) 16%, transparent)",
									color: "var(--primary)",
									borderColor: "var(--primary)",
								}
								: { paddingInline: 6, fontSize: 11 }
						}
						data-testid={`cbct-mobile-tab-${t.id}`}
						aria-pressed={isActive}
						className={`flex-1 min-w-0 min-h-[44px] h-11 font-semibold rounded-lg touch-manipulation whitespace-nowrap border ${
							isActive
								? "font-bold shadow-xs"
								: "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
						}`}
					>
						{t.label}
					</DenteButton>
				);
			})}
		</div>
	);
};
