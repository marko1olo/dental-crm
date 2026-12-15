import type { LucideIcon } from "lucide-react";
import React, { useEffect, useRef } from "react";
import { extractHashRouteToken } from "../appModules/appRoutingHelpers";
import { type AppView, appViews, viewHints, viewLabels } from "../utils/routeUtils";
import { collapsedNavLabels, sidebarHints, sidebarIcons } from "./sidebarNavigationData";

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
	const rawHash =
		locationHash ?? (typeof window !== "undefined" ? window.location.hash ?? "" : "");
	const activeView = resolveEffectiveSidebarView(currentView, allowedViews, rawHash);
	const activeLinkRef = useRef<HTMLAnchorElement | null>(null);

	useEffect(() => {
		if (typeof activeLinkRef.current?.scrollIntoView === "function") {
			activeLinkRef.current.scrollIntoView({ block: "nearest" });
		}
	}, [activeView]);

	const navSlotClass = collapsed
		? "flex w-full min-w-0 flex-col items-center gap-[0.1875rem] text-center"
		: "flex w-full min-w-0 items-center gap-[0.5rem]";
	const navCaptionClass = collapsed
		? "block w-full px-1 text-[10px] font-medium leading-[1.15] text-center whitespace-nowrap"
		: "hidden";

	return (
		<nav aria-label="Навигация">
			{appViews.map((view) =>
				allowedViews.includes(view) ? (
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
						aria-label={`${viewLabels[view]}: ${sidebarHints[view] || viewHints[view]}`}
						title={`${viewLabels[view]}: ${sidebarHints[view] || viewHints[view]}`}
						onPointerEnter={() => onViewIntent?.(view, "hover")}
						onPointerLeave={() => onViewIntent?.(view, "cancel")}
						onFocus={() => onViewIntent?.(view, "hover")}
						onBlur={() => onViewIntent?.(view, "cancel")}
						onTouchStart={() => onViewIntent?.(view, "hover")}
					>
						<span className={navSlotClass}>
							<SidebarIcon section={view} />
							<span className="nav-copy min-w-0 overflow-hidden flex-1 pr-1">
								<span className="nav-label truncate min-w-0 block">{viewLabels[view]}</span>
								<small className="nav-hint truncate min-w-0 block">{sidebarHints[view] || viewHints[view]}</small>
							</span>
							{!collapsed && view === "inventory" && reorderItemsCount > 0 && (
								<span
									className="sidebar-nav-badge shrink-0 ml-auto"
									data-testid="sidebar-inventory-reorder-badge"
									title={`Требуется закупка: ${reorderItemsCount} позиций`}
								>
									{reorderItemsCount}
								</span>
							)}
							<span className={navCaptionClass}>
								{view === "inventory" && reorderItemsCount > 0 ? (
									<span
										className="sidebar-nav-badge inline-flex text-[9px] px-1 py-0"
										data-testid="sidebar-inventory-reorder-badge"
										title={`Требуется закупка: ${reorderItemsCount} позиций`}
									>
										{reorderItemsCount}
									</span>
								) : (
									collapsedNavLabels[view] || viewLabels[view]
								)}
							</span>
						</span>
					</a>
				) : null,
			)}
		</nav>
	);
}
