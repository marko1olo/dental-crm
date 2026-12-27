import type { LucideIcon } from "lucide-react";
import React, { useEffect, useRef } from "react";
import { extractHashRouteToken } from "../appModules/appRoutingHelpers";
import { type AppView, appViews } from "../utils/routeUtils";
import {
	getLocalizedCollapsedNavLabel,
	getLocalizedViewHint,
	getLocalizedViewLabel,
	useTranslation,
} from "../i18n";
import { sidebarIcons } from "./sidebarNavigationData";

export interface SidebarNavListProps {
	readonly allowedViews: AppView[];
	readonly currentView: AppView;
	readonly locationHash?: string | undefined;
	readonly collapsed?: boolean | undefined;
	readonly onViewIntent?: ((view: AppView, intent: "hover" | "cancel") => void) | undefined;
	readonly reorderItemsCount: number;
}

export function resolveEffectiveSidebarView(
	currentView: AppView,
	allowedViews: readonly AppView[],
	rawHash: string,
): AppView {
	const token = extractHashRouteToken(rawHash);
	if (
		currentView === "analytics" &&
		(token === "marketing" || token === "romi" || token === "campaigns") &&
		allowedViews.includes("marketing")
	) {
		return "marketing";
	}
	return currentView;
}

export function SidebarIcon({ section }: { section: AppView }) {
	const Glyph: LucideIcon = sidebarIcons[section];
	return Glyph ? <Glyph aria-hidden="true" strokeWidth={1.75} /> : null;
}

export function ActionIcon({ section }: { section: AppView }) {
	const Glyph: LucideIcon = sidebarIcons[section];
	return Glyph ? <Glyph aria-hidden="true" strokeWidth={1.75} /> : null;
}

export function SidebarNavList({
	allowedViews,
	currentView,
	locationHash,
	collapsed = false,
	onViewIntent,
	reorderItemsCount,
}: SidebarNavListProps) {
	const { t } = useTranslation("nav");
	const rawHash =
		locationHash ?? (typeof window !== "undefined" ? window.location.hash ?? "" : "");
	const activeView = resolveEffectiveSidebarView(currentView, allowedViews, rawHash);
	const navRef = useRef<HTMLElement | null>(null);
	const activeLinkRef = useRef<HTMLAnchorElement | null>(null);

	useEffect(() => {
		const navEl = navRef.current;
		const linkEl = activeLinkRef.current;
		if (!navEl || !linkEl) return;
		if (
			typeof navEl.getBoundingClientRect !== "function" ||
			typeof linkEl.getBoundingClientRect !== "function"
		) {
			return;
		}
		const navRect = navEl.getBoundingClientRect();
		const linkRect = linkEl.getBoundingClientRect();
		if (linkRect.top < navRect.top) {
			navEl.scrollTop = Math.max(0, navEl.scrollTop - (navRect.top - linkRect.top) - 8);
		} else if (linkRect.bottom > navRect.bottom) {
			navEl.scrollTop += linkRect.bottom - navRect.bottom + 8;
		}
	}, [activeView]);

	const navSlotClass = collapsed
		? "flex w-full min-w-0 flex-col items-center gap-[0.1875rem] text-center"
		: "flex w-full min-w-0 items-center gap-[0.5rem]";
	const navCaptionClass = collapsed
		? "block w-full px-1 text-[10px] font-medium leading-[1.15] text-center whitespace-nowrap"
		: "hidden";

	return (
		<nav ref={navRef} aria-label={t("nav.mainNavigation")}>
			{appViews.map((view) => {
				if (!allowedViews.includes(view)) return null;
				const label = getLocalizedViewLabel(view, t);
				const hint = getLocalizedViewHint(view, t);
				const shortLabel = getLocalizedCollapsedNavLabel(view, t);
				const reorderTitle = t("nav.inventoryReorderTitle", { count: reorderItemsCount });
				return (
					<a
						ref={activeView === view ? activeLinkRef : undefined}
						className={`nav-item ${activeView === view ? "active" : ""}`}
						href={`#${view}`}
						data-tour={
							view === "visit"
								? "visit-diary"
								: view === "finance"
									? "fast-cashier"
									: view === "schedule"
										? "schedule-nav"
										: view === "imaging"
											? "imaging-nav"
											: view === "documents"
												? "documents-nav"
												: undefined
						}
						key={view}
						aria-current={activeView === view ? "page" : undefined}
						aria-label={`${label}: ${hint}`}
						title={`${label}: ${hint}`}
						onPointerEnter={() => onViewIntent?.(view, "hover")}
						onPointerLeave={() => onViewIntent?.(view, "cancel")}
						onFocus={() => onViewIntent?.(view, "hover")}
						onBlur={() => onViewIntent?.(view, "cancel")}
						onTouchStart={() => onViewIntent?.(view, "hover")}
					>
						<span className={navSlotClass}>
							<SidebarIcon section={view} />
							<span className="nav-copy min-w-0 overflow-hidden flex-1 pe-1">
								<span className="nav-label truncate min-w-0 block">{label}</span>
								<small className="nav-hint truncate min-w-0 block">{hint}</small>
							</span>
							{!collapsed && view === "inventory" && reorderItemsCount > 0 && (
								<span
									className="sidebar-nav-badge shrink-0 ms-auto"
									data-testid="sidebar-inventory-reorder-badge"
									title={reorderTitle}
								>
									{reorderItemsCount}
								</span>
							)}
							<span className={navCaptionClass}>
								{view === "inventory" && reorderItemsCount > 0 ? (
									<span
										className="sidebar-nav-badge inline-flex text-[9px] px-1 py-0"
										data-testid="sidebar-inventory-reorder-badge"
										title={reorderTitle}
									>
										{reorderItemsCount}
									</span>
								) : (
									shortLabel
								)}
							</span>
						</span>
					</a>
				);
			})}
		</nav>
	);
}
