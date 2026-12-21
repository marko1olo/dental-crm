/**
 * CbctMprGridMobileNav.tsx — Мобильная полоса переключения активного среза (Мандат 8b).
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { DenteButton } from "../../../ui";

export type CbctMobileNavTab = "axial" | "coronal" | "sagittal" | "panoramic" | "endo" | "planner" | "volume3d" | "trg";

export interface CbctMprGridMobileNavProps {
	readonly mobileActiveTab: string;
	readonly onSelectMobileTab?: ((tab: CbctMobileNavTab) => void) | undefined;
	readonly isSidebarOpen?: boolean | undefined;
	readonly onToggleSidebar?: (() => void) | undefined;
	readonly isTrgFovLimited?: boolean | undefined;
}

export const CbctMprGridMobileNav: React.FC<CbctMprGridMobileNavProps> = ({
	mobileActiveTab,
	onSelectMobileTab,
	isTrgFovLimited = false,
}) => {
	const navRef = useRef<HTMLElement | null>(null);
	const [hasMoreRight, setHasMoreRight] = useState(true);

	const updateScrollFade = useCallback(() => {
		const el = navRef.current;
		if (!el) return;
		setHasMoreRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
	}, []);

	useEffect(() => {
		updateScrollFade();
		window.addEventListener("resize", updateScrollFade);
		return () => window.removeEventListener("resize", updateScrollFade);
	}, [updateScrollFade]);

	if (!onSelectMobileTab) return null;

	const tabs: Array<{ id: CbctMobileNavTab; label: string; fullLabel: string }> = [
		{ id: "axial", label: "Аксиальный", fullLabel: "Аксиальный срез" },
		{ id: "coronal", label: "Корональный", fullLabel: "Корональный срез" },
		{ id: "sagittal", label: "Сагиттальный", fullLabel: "Сагиттальный срез" },
		{ id: "volume3d", label: "3D", fullLabel: "3D-объём" },
		{ id: "panoramic", label: "Панорама", fullLabel: "Панорама" },
		{ id: "planner", label: "Имплантация", fullLabel: "Имплантация" },
		{ id: "endo", label: "Эндо", fullLabel: "Эндодонтия" },
		{ id: "trg", label: "ТРГ", fullLabel: "ТРГ из КТ" },
	];

	return (
		<div className="relative md:hidden mx-1 my-1 min-w-0 shrink-0 overflow-x-clip">
			<nav
				ref={navRef}
				onScroll={updateScrollFade}
				aria-label="Режимы просмотра КЛКТ"
				data-testid="cbct-mobile-nav-strip"
				className="flex items-center gap-1 p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] z-20 min-w-0 w-full overflow-x-auto no-scrollbar"
			>
				{tabs.map((t) => {
					const isActive = mobileActiveTab === t.id;
					return (
						<DenteButton
							key={t.id}
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => onSelectMobileTab(t.id)}
							data-testid={`cbct-mobile-tab-${t.id}`}
							aria-label={t.fullLabel}
							aria-pressed={isActive}
							title={t.fullLabel}
							style={{ minHeight: "44px", height: "44px" }}
							className={`shrink-0 min-w-[44px] [&.dente-ui-btn]:min-h-[44px] [&.dente-ui-btn]:h-11 [&.dente-ui-btn]:px-3 [&.dente-ui-btn]:min-w-[44px] inline-flex items-center justify-center [&.dente-ui-btn]:text-xs [&.dente-ui-btn]:leading-none rounded-lg touch-manipulation whitespace-nowrap border transition-colors ${
								isActive
									? "[&.dente-ui-btn]:bg-[var(--paper)] [&.dente-ui-btn]:text-[var(--primary)] [&.dente-ui-btn]:border-[var(--primary)]/70 font-semibold shadow-xs"
									: "[&.dente-ui-btn]:bg-transparent [&.dente-ui-btn]:border-transparent [&.dente-ui-btn]:text-[var(--ink-2)] hover:[&.dente-ui-btn]:text-[var(--ink)] hover:[&.dente-ui-btn]:bg-[var(--paper)]/70 font-medium"
							}`}
						>
							{t.label}
							{t.id === "trg" && isTrgFovLimited && (
								<span
									aria-hidden="true"
									data-testid="cbct-mobile-tab-trg-fov-dot"
									className="ml-1 w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
								/>
							)}
						</DenteButton>
					);
				})}
			</nav>
			{hasMoreRight && (
				<div
					aria-hidden="true"
					data-testid="cbct-mobile-nav-scroll-fade"
					className="pointer-events-none absolute top-px right-px bottom-px w-8 rounded-r-xl z-30"
					style={{ background: "linear-gradient(to left, var(--paper-soft) 20%, transparent)" }}
				/>
			)}
		</div>
	);
};
