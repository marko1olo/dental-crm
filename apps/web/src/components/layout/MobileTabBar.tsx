import React, { useEffect, useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useShallow } from "zustand/react/shallow";
import type { LucideIcon } from "lucide-react";
import {
	BarChart3,
	CalendarDays,
	ChevronRight,
	CreditCard,
	Database,
	FileText,
	FlaskConical,
	Image as ImageIcon,
	LayoutDashboard,
	Megaphone,
	MessageSquare,
	MoreHorizontal,
	Package,
	Palette,
	ScanLine,
	Stethoscope,
	UserPlus,
	Users,
	X,
} from "lucide-react";
import { triggerHaptic } from "../../native/mobileBridge";
import { DenteButton } from "../ui";
import { ThemeSwitcherModal } from "../theme/ThemeSwitcherModal";
import { OVERLAY_PRIORITY, useOverlayEscapeStack } from "../../hooks/useOverlayEscapeStack";
import { useClinicShellStore } from "../../store/useClinicShellStore";
import { useClinicalDialogsStore } from "../../store/useClinicalDialogsStore";
import type { AppView } from "../../utils/routeUtils";
import { getLocalizedViewLabel, useTranslation, type I18nKey } from "../../i18n";
import type { WorkspacePreloadIntent } from "../../workspacePreload";
import "./MobileTabBar.css";

export interface MobileTabBarProps {
	readonly currentView: AppView;
	readonly onSelectView: (view: AppView) => void;
	readonly onViewIntent?: (view: AppView, intent?: WorkspacePreloadIntent) => void;
	readonly allowedViews?: readonly AppView[];
	readonly initialMoreOpen?: boolean | undefined;
}

/**
 * Основные 4 вкладки Natural Thumb Zone по канонам Apple HIG & DENTE:
 * [ 📅 Расписание ] [ 👥 Пациенты ] [ 🩺 Приём ] [ 💳 Касса ] [ ⋯ Ещё ]
 */
interface TabItemConfig {
	readonly id: AppView;
	readonly labelKey: I18nKey;
	readonly icon: LucideIcon;
}

const PRIMARY_TABS: readonly TabItemConfig[] = [
	{ id: "schedule", labelKey: "nav.mobileSchedule", icon: CalendarDays },
	{ id: "patients", labelKey: "nav.patients", icon: Users },
	{ id: "visit", labelKey: "nav.visit", icon: Stethoscope },
	{ id: "finance", labelKey: "nav.billing", icon: CreditCard },
];

interface DrawerSectionItem {
	readonly id: AppView;
	readonly labelKey: I18nKey;
	readonly subtitleKey: I18nKey;
	readonly icon: LucideIcon;
	readonly badgeBg: string;
	readonly iconColor: string;
}

interface DrawerSection {
	readonly id: "clinical" | "management" | "system";
	readonly titleKey: I18nKey;
	readonly items: readonly DrawerSectionItem[];
}

const DRAWER_SECTIONS: readonly DrawerSection[] = [
	{
		id: "clinical",
		titleKey: "nav.sectionClinical",
		items: [
			{
				id: "shift",
				labelKey: "nav.mobileShiftLabel",
				subtitleKey: "nav.mobileShiftSubtitle",
				icon: LayoutDashboard,
				badgeBg: "rgba(13, 148, 136, 0.15)",
				iconColor: "var(--teal, #0d9488)",
			},
			{
				id: "imaging",
				labelKey: "nav.mobileImagingLabel",
				subtitleKey: "nav.mobileImagingSubtitle",
				icon: ImageIcon,
				badgeBg: "rgba(168, 85, 247, 0.15)",
				iconColor: "var(--purple-fg, #a855f7)",
			},
			{
				id: "documents",
				labelKey: "nav.mobileDocumentsLabel",
				subtitleKey: "nav.mobileDocumentsSubtitle",
				icon: FileText,
				badgeBg: "rgba(59, 130, 246, 0.15)",
				iconColor: "var(--blue-fg, #3b82f6)",
			},
			{
				id: "lab",
				labelKey: "nav.mobileLabLabel",
				subtitleKey: "nav.mobileLabSubtitle",
				icon: FlaskConical,
				badgeBg: "rgba(245, 158, 11, 0.15)",
				iconColor: "var(--warn-fg, #f59e0b)",
			},
			{
				id: "scanner",
				labelKey: "nav.mobileSterilizationLabel",
				subtitleKey: "nav.mobileSterilizationSubtitle",
				icon: ScanLine,
				badgeBg: "rgba(16, 185, 129, 0.15)",
				iconColor: "var(--ok-fg, #10b981)",
			},
		],
	},
	{
		id: "management",
		titleKey: "nav.sectionManagement",
		items: [
			{
				id: "inventory",
				labelKey: "nav.mobileInventoryLabel",
				subtitleKey: "nav.mobileInventorySubtitle",
				icon: Package,
				badgeBg: "rgba(59, 130, 246, 0.15)",
				iconColor: "var(--blue-fg, #3b82f6)",
			},
			{
				id: "analytics",
				labelKey: "nav.mobileAnalyticsLabel",
				subtitleKey: "nav.mobileAnalyticsSubtitle",
				icon: BarChart3,
				badgeBg: "rgba(16, 185, 129, 0.15)",
				iconColor: "var(--ok-fg, #10b981)",
			},
			{
				id: "leads",
				labelKey: "nav.mobileLeadsLabel",
				subtitleKey: "nav.mobileLeadsSubtitle",
				icon: UserPlus,
				badgeBg: "rgba(249, 115, 22, 0.15)",
				iconColor: "var(--orange-fg, #f97316)",
			},
			{
				id: "marketing",
				labelKey: "nav.mobileMarketingLabel",
				subtitleKey: "nav.mobileMarketingSubtitle",
				icon: Megaphone,
				badgeBg: "rgba(236, 72, 153, 0.15)",
				iconColor: "var(--pink-fg, #ec4899)",
			},
			{
				id: "communications",
				labelKey: "nav.mobileCommunicationsLabel",
				subtitleKey: "nav.mobileCommunicationsSubtitle",
				icon: MessageSquare,
				badgeBg: "rgba(6, 182, 212, 0.15)",
				iconColor: "var(--cyan-fg, #06b6d4)",
			},
		],
	},
	{
		id: "system",
		titleKey: "nav.sectionSystem",
		items: [
			{
				id: "settings",
				labelKey: "nav.mobileSettingsLabel",
				subtitleKey: "nav.mobileSettingsSubtitle",
				icon: Database,
				badgeBg: "rgba(100, 116, 139, 0.15)",
				iconColor: "var(--muted, #64748b)",
			},
		],
	},
];

export const MobileTabBar: React.FC<MobileTabBarProps> = React.memo(({
	currentView: currentViewProp,
	onSelectView: onSelectViewProp,
	onViewIntent,
	allowedViews,
	initialMoreOpen = false,
}) => {
	const { t } = useTranslation("nav");
	const { shellCurrentView, shellSetCurrentView } = useClinicShellStore(
		useShallow((s) => ({
			shellCurrentView: s.currentView,
			shellSetCurrentView: s.setCurrentView,
		})),
	);
	const { storeIsMoreOpen, setIsMoreOpen } = useClinicalDialogsStore(
		useShallow((s) => ({
			storeIsMoreOpen: s.isMobileMoreDrawerOpen,
			setIsMoreOpen: s.setMobileMoreDrawerOpen,
		})),
	);
	const isMoreOpen = storeIsMoreOpen || initialMoreOpen;
	const [isThemeSwitcherOpen, setIsThemeSwitcherOpen] = useState(false);
	const currentView = currentViewProp ?? shellCurrentView;
	const onSelectView = onSelectViewProp ?? shellSetCurrentView;
	const touchStartYRef = useRef<number | null>(null);
	const touchDeltaYRef = useRef(0);

	// Блокировка скролла фона при открытом Bottom Sheet
	useEffect(() => {
		if (isMoreOpen) {
			const originalOverflow = document.body.style.overflow;
			document.body.style.overflow = "hidden";
			return () => {
				document.body.style.overflow = originalOverflow;
			};
		}
		return undefined;
	}, [isMoreOpen]);

	// Единый LIFO-стек Escape (физический event.code для RU/EN раскладок)
	useOverlayEscapeStack({
		id: "mobile-tab-bar-more-sheet",
		isOpen: isMoreOpen,
		priority: OVERLAY_PRIORITY.DRAWER,
		onClose: () => setIsMoreOpen(false),
	});

	const visiblePrimaryTabs = allowedViews
		? PRIMARY_TABS.filter((tab) => allowedViews.includes(tab.id))
		: PRIMARY_TABS;
	const isPrimaryTabActive = visiblePrimaryTabs.some((tab) => tab.id === currentView);
	const isMoreTabActive = !isPrimaryTabActive;

	const handleTabClick = useCallback(
		(view: AppView) => {
			triggerHaptic("selection");
			onSelectView(view);
			setIsMoreOpen(false);
		},
		[onSelectView, setIsMoreOpen],
	);

	const handleMoreClick = useCallback(() => {
		triggerHaptic("light");
		setIsMoreOpen(!useClinicalDialogsStore.getState().isMobileMoreDrawerOpen);
	}, [setIsMoreOpen]);

	const closeMoreDrawer = useCallback(() => {
		setIsMoreOpen(false);
	}, [setIsMoreOpen]);

	const handleOpenThemeSwitcher = useCallback(() => {
		triggerHaptic("light");
		setIsMoreOpen(false);
		setIsThemeSwitcherOpen(true);
	}, [setIsMoreOpen]);

	const handleSheetTouchStart = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
		touchStartYRef.current = e.touches[0]?.clientY ?? null;
		touchDeltaYRef.current = 0;
	}, []);

	const handleSheetTouchMove = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
		if (touchStartYRef.current === null) return;
		const y = e.touches[0]?.clientY ?? 0;
		touchDeltaYRef.current = Math.max(0, y - touchStartYRef.current);
	}, []);

	const handleSheetTouchEnd = useCallback(() => {
		if (touchDeltaYRef.current > 72) {
			triggerHaptic("light");
			setIsMoreOpen(false);
		}
		touchStartYRef.current = null;
		touchDeltaYRef.current = 0;
	}, [setIsMoreOpen]);

	const moreDrawerNode = isMoreOpen ? (
		<div
			className="ios-bottom-sheet-backdrop"
			onClick={closeMoreDrawer}
			role="presentation"
		>
			<div
				className="ios-bottom-sheet-surface"
				role="dialog"
				aria-modal="true"
				aria-label={t("nav.allSectionsClinic")}
				data-testid="mobile-more-sheet"
				data-dente-modal-surface="true"
				onClick={(e) => e.stopPropagation()}
			>
				{/* Tactile Drag Handle */}
				<div
					className="ios-bottom-sheet-handle-wrap"
					onClick={closeMoreDrawer}
					onTouchStart={handleSheetTouchStart}
					onTouchMove={handleSheetTouchMove}
					onTouchEnd={handleSheetTouchEnd}
					aria-hidden="true"
				>
					<div className="ios-bottom-sheet-handle" />
				</div>

				{/* Sheet Header */}
				<div className="ios-bottom-sheet-header">
					<h2 className="ios-bottom-sheet-title">{t("nav.allSections")}</h2>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className="ios-bottom-sheet-close-btn"
						onClick={closeMoreDrawer}
						aria-label={t("nav.closeDrawer")}
						leftIcon={<X size={18} aria-hidden="true" />}
					/>
				</div>

				{/* Sheet Content: Apple Grouped Lists */}
				<div className="ios-bottom-sheet-body">
					{DRAWER_SECTIONS.map((section) => {
						const filteredItems = section.items.filter(
							(item) => !allowedViews || allowedViews.includes(item.id),
						);
						const isSystemSection = section.id === "system";
						if (filteredItems.length === 0 && !isSystemSection) return null;

						return (
							<div key={section.id} className="ios-grouped-section">
								<div className="ios-grouped-section-title">
									{t(section.titleKey)}
								</div>
								<div className="ios-grouped-card">
									{filteredItems.map((item) => {
										const isActive = currentView === item.id;
										const ItemIcon = item.icon;
										return (
											<DenteButton
												key={item.id}
												type="button"
												variant="ghost"
												multiline
												className={`ios-grouped-row ${
													isActive ? "active" : ""
												}`}
												onClick={() => handleTabClick(item.id)}
												onPointerEnter={() =>
													onViewIntent?.(item.id, "hover")
												}
											>
												<div className="flex w-full items-center justify-between">
												<div className="ios-row-left">
													<div
														className="ios-row-icon-badge"
														style={{
															background: item.badgeBg,
															color: item.iconColor,
														}}
													>
														<ItemIcon size={18} aria-hidden="true" />
													</div>
													<div className="ios-row-texts">
														<span className="ios-row-title">
															{getLocalizedViewLabel(item.id, t) || t(item.labelKey)}
														</span>
														<span className="ios-row-subtitle">
															{t(item.subtitleKey)}
														</span>
													</div>
												</div>
												<ChevronRight
													size={16}
													className="ios-row-chevron"
													aria-hidden="true"
												/>
												</div>
											</DenteButton>
										);
									})}
									{isSystemSection ? (
										<DenteButton
											type="button"
											variant="ghost"
											multiline
											className="ios-grouped-row"
											data-testid="mobile-more-theme-switcher-btn"
											onClick={handleOpenThemeSwitcher}
										>
											<div className="flex w-full items-center justify-between">
												<div className="ios-row-left">
													<div
														className="ios-row-icon-badge"
														style={{
															background: "rgba(13, 148, 136, 0.14)",
															color: "var(--primary, #0d9488)",
														}}
													>
														<Palette size={18} aria-hidden="true" />
													</div>
													<div className="ios-row-texts">
														<span className="ios-row-title">
															{t("nav.mobileThemeTitle")}
														</span>
														<span className="ios-row-subtitle">
															{t("nav.mobileThemeSubtitle")}
														</span>
													</div>
												</div>
												<ChevronRight
													size={16}
													className="ios-row-chevron"
													aria-hidden="true"
												/>
											</div>
										</DenteButton>
									) : null}
								</div>
							</div>
						);
					})}
				</div>
			</div>
		</div>
	) : null;

	return (
		<>
			{/* NATIVE IOS BOTTOM TAB BAR */}
			<nav
				className="dnt-bottom-nav mobile-tab-bar"
				data-testid="mobile-tab-bar"
				aria-label={t("nav.mobileNavigation")}
				role="navigation"
			>
				{visiblePrimaryTabs.map((tab) => {
					const isActive = currentView === tab.id;
					const Icon = tab.icon;
					const label = t(tab.labelKey);
					return (
						<a
							key={tab.id}
							href={`#${tab.id}`}
							className={`mobile-tab-item ${isActive ? "active" : ""}`}
							aria-current={isActive ? "page" : undefined}
							aria-label={label}
							onClick={(e) => {
								e.preventDefault();
								handleTabClick(tab.id);
							}}
							onPointerEnter={() => onViewIntent?.(tab.id, "hover")}
							onPointerLeave={() => onViewIntent?.(tab.id, "cancel")}
						>
							<div className="mobile-tab-icon-wrap">
								<Icon className="mobile-tab-icon" aria-hidden="true" />
							</div>
							<span className="mobile-tab-label">{label}</span>
						</a>
					);
				})}

				{/* Таб "⋯ Ещё" */}
				<DenteButton
					type="button"
					variant="ghost"
					multiline
					className={`mobile-tab-item ${isMoreTabActive ? "active" : ""}`}
					aria-expanded={isMoreOpen}
					aria-label={t("nav.allSections")}
					onClick={handleMoreClick}
				>
					<div className="flex w-full flex-col items-center">
						<div className="mobile-tab-icon-wrap">
							<MoreHorizontal className="mobile-tab-icon" aria-hidden="true" />
						</div>
						<span className="mobile-tab-label">{t("common.more")}</span>
					</div>
				</DenteButton>
			</nav>

			{/* NATIVE APPLE IOS BOTTOM SHEET DRAWER */}
			{moreDrawerNode &&
				(typeof document !== "undefined"
					? createPortal(moreDrawerNode, document.body)
					: moreDrawerNode)}

			<ThemeSwitcherModal
				isOpen={isThemeSwitcherOpen}
				onClose={() => setIsThemeSwitcherOpen(false)}
			/>
		</>
	);
});
