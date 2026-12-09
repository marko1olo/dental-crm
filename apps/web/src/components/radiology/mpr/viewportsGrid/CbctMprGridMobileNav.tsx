/**
 * CbctMprGridMobileNav.tsx — Мобильная полоса переключения активного среза (Мандат 8b).
 */

import React, { useEffect, useRef } from "react";
import { DenteButton } from "../../../ui";

export type CbctMobileNavTab = "axial" | "coronal" | "sagittal" | "panoramic" | "endo" | "planner" | "volume3d";

export interface CbctMprGridMobileNavProps {
	readonly mobileActiveTab: string;
	readonly onSelectMobileTab?: ((tab: CbctMobileNavTab) => void) | undefined;
	readonly isSidebarOpen?: boolean | undefined;
	readonly onToggleSidebar?: (() => void) | undefined;
}

export const CbctMprGridMobileNav: React.FC<CbctMprGridMobileNavProps> = ({
	mobileActiveTab,
	onSelectMobileTab,
	isSidebarOpen = false,
	onToggleSidebar,
}) => {
	const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

	useEffect(() => {
		const el = tabRefs.current[mobileActiveTab];
		if (el && typeof el.scrollIntoView === "function") {
			el.scrollIntoView({ behavior: "instant", inline: "nearest", block: "nearest" });
		}
	}, [mobileActiveTab]);

	if (!onSelectMobileTab) return null;

	const tabs: Array<{ id: CbctMobileNavTab; label: string }> = [
		{ id: "axial", label: "Аксиал" },
		{ id: "panoramic", label: "ОПТГ" },
		{ id: "planner", label: "Имплант" },
		{ id: "endo", label: "Эндо" },
		{ id: "volume3d", label: "3D" },
		{ id: "coronal", label: "Коронал" },
		{ id: "sagittal", label: "Сагит" },
	];

	return (
		<div className="flex md:hidden items-center overflow-x-auto no-scrollbar scroll-px-2 gap-1 bg-[var(--paper-soft)] border-b border-[var(--line)] px-2 py-1 z-20 min-w-0">
			{tabs.map((t) => {
				const isActive = mobileActiveTab === t.id;
				return (
					<DenteButton
						key={t.id}
						ref={(el) => {
							tabRefs.current[t.id] = el;
						}}
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onSelectMobileTab(t.id)}
						data-testid={`cbct-mobile-tab-${t.id}`}
						aria-pressed={isActive}
						className={`shrink-0 min-h-[44px] h-11 px-2.5 max-md:px-2.5 inline-flex items-center justify-center text-xs max-md:text-xs rounded-lg touch-manipulation whitespace-nowrap border transition-colors ${
							isActive
								? "[&.dente-ui-btn]:bg-[var(--paper)] [&.dente-ui-btn]:text-[var(--primary)] [&.dente-ui-btn]:border-[var(--primary)] font-semibold shadow-xs"
								: "[&.dente-ui-btn]:bg-transparent [&.dente-ui-btn]:border-transparent [&.dente-ui-btn]:text-[var(--ink-muted)] hover:[&.dente-ui-btn]:text-[var(--ink)] hover:[&.dente-ui-btn]:bg-[var(--paper)]/70 font-medium"
						}`}
					>
						{t.label}
					</DenteButton>
				);
			})}
			{onToggleSidebar && (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onToggleSidebar}
					data-testid="cbct-mobile-toggle-analysis-btn"
					aria-pressed={isSidebarOpen}
					className={`shrink-0 min-h-[44px] h-11 px-2.5 max-md:px-2.5 inline-flex items-center justify-center text-xs max-md:text-xs font-semibold rounded-lg touch-manipulation whitespace-nowrap border transition-colors ${
						isSidebarOpen
							? "bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs"
							: "border-[var(--line)] bg-[var(--paper)] text-[var(--primary)]"
					}`}
				>
					Разбор
				</DenteButton>
			)}
		</div>
	);
};
