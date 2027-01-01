import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "../sections/integrations/integrationsSection.css";
import { ChevronLeft, ChevronRight, SlidersHorizontal, Sparkles, Wrench } from "lucide-react";
import type { SettingDefinition, SettingsSectionId } from "@dental/shared/settings";
import { DenteBadge, DenteButton, DenteSelect } from "../../../components/ui/index.js";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { safeLocalStorageSetItem } from "../../../lib/safeLocalStorage";
import { buildOrgScopedStorageKey } from "../../../lib/orgScope";
import { scrollIntoLocalOrWindow } from "../../../utils/scrollIntoLocalOrWindow";
import { useCopilotStore } from "../../../store/copilotStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { navigateClinicHash, subscribeClinicHashRoute } from "../../../router/hashRouteBus";
import { hasExplicitSettingsTargetInHash, resolveSettingsRouteFromHash } from "../../../utils/routeUtils";
import { SettingsMoreActionsDropdown } from "../../../views/settingsView/SettingsMoreActionsDropdown.js";
import type {
	SettingsStaffUser,
	SettingsViewFeatureFlags,
	SettingsViewLogicBag,
} from "../../../views/settingsView/types.js";
import { SettingsDirtySaveBar } from "./SettingsDirtySaveBar.js";
import { SettingsScopeSelector } from "./SettingsScopeSelector.js";
import { SettingsSearchBar } from "./SettingsSearchBar.js";
import { SettingsSectionContent } from "./SettingsSectionContent.js";
import type { ItAdminTabId } from "../sections/it-admin/ItAdminConsoleSection.js";
import {
	SETTINGS_MOBILE_SUMMARY_BY_ID,
	SETTINGS_SECTION_BLUEPRINTS,
	canRoleOpenExplicitSettingsDeepLink,
	canRoleUseItAdminMode,
	getVisibleSettingsSections,
	getVisibleSubTabsForSection,
	resolveSubTabForSetting,
	type SettingsNavigationOptions,
	type SettingsVisibilityContext,
} from "./types.js";
import { useSettingsV2 } from "./useSettingsV2.js";

export interface SettingsWorkspaceShellProps {
	readonly activeStaffUser?: SettingsStaffUser | null | undefined;
	readonly settingsProps: Record<string, unknown>;
	readonly logic: SettingsViewLogicBag;
	readonly flags: SettingsViewFeatureFlags;
	readonly reopenOnboarding?: (() => void) | undefined;
	readonly organizationId?: string | null | undefined;
}

const SETTING_FOCUS_HIGHLIGHT_DURATION_MS = 2_000;

const SETTINGS_MOBILE_TITLE_BY_ID: Readonly<Partial<Record<SettingsSectionId, string>>> = {
	profile: "Профиль",
	clinic: "Клиника",
	team: "Команда",
	finance: "Финансы",
	clinical: "Медкарта",
	hardware: "Оборудование",
	integrations: "Каналы связи",
	ai: "Ассистент и голос",
	data: "Данные и копии",
	it_admin: "Обслуживание",
};

const SETTINGS_DESKTOP_NAV_LABEL_BY_ID: Readonly<Partial<Record<SettingsSectionId, string>>> = {
	profile: "Профиль и вход",
	clinic: "Клиника",
	team: "Команда и права",
	clinical: "Медкарта и прейскурант",
	finance: "Финансы и касса",
	hardware: "Оборудование",
	integrations: "Каналы связи",
	ai: "Ассистент и голос",
	data: "Данные и копии",
	it_admin: "Обслуживание",
};

export function resolveSettingsMobileHeaderTitle(
	sectionId: SettingsSectionId,
	activeSubTab: string,
	fallbackTitle: string,
): string {
	if (sectionId === "clinical" && activeSubTab === "prices") {
		return "Прейскурант";
	}
	if (sectionId === "team") {
		if (activeSubTab === "staff") return "Сотрудники";
		if (activeSubTab === "access") return "Доступы";
	}
	return SETTINGS_MOBILE_TITLE_BY_ID[sectionId] ?? fallbackTitle;
}

export function shouldResyncSettingsDeepLinkAfterHydration(params: {
	readonly currentLocationKey: string;
	readonly lastSyncedLocationKey: string;
	readonly activeSection: SettingsSectionId;
	readonly activeSubTab?: string | undefined;
	readonly requestedChannelTab?: string | undefined;
	readonly pendingHydrationSync?: boolean | undefined;
	readonly hash: string;
	readonly search: string;
	readonly visibility: SettingsVisibilityContext;
}): boolean {
	if (!hasExplicitSettingsTargetInHash(params.hash, params.search)) {
		return false;
	}
	if (params.currentLocationKey !== params.lastSyncedLocationKey) {
		return true;
	}
	const resolvedNow = resolveSettingsRouteFromHash(params.hash, params.search);
	if (!canRoleOpenExplicitSettingsDeepLink(resolvedNow.section, params.visibility)) {
		return false;
	}
	if (params.activeSection !== resolvedNow.section) {
		return true;
	}
	if (params.pendingHydrationSync) {
		const subTabMismatch =
			params.activeSubTab !== undefined && params.activeSubTab !== resolvedNow.subTab;
		const channelTabMismatch =
			resolvedNow.channelTab !== null &&
			params.requestedChannelTab !== resolvedNow.channelTab;
		return subTabMismatch || channelTabMismatch;
	}
	return false;
}

export const SettingsWorkspaceShell: React.FC<SettingsWorkspaceShellProps> = ({
	activeStaffUser,
	settingsProps,
	logic,
	flags,
	reopenOnboarding,
	organizationId,
}) => {
	const isMobile = useIsMobile(768);
	const isCompactHeader = useIsMobile(1024);
	const clinicMode = useSettingsStore((s) => s.clinicMode);

	const initialRoute = useMemo(() => resolveSettingsRouteFromHash(), []);
	const canUseItAdmin = canRoleUseItAdminMode(activeStaffUser?.role);
	const [showItAdmin, setShowItAdmin] = useState(
		() => initialRoute.section === "it_admin" && canUseItAdmin,
	);

	const visibility: SettingsVisibilityContext = useMemo(
		() => ({
			role: activeStaffUser?.role,
			clinicMode,
			isSoloDoctor: clinicMode === "solo_doctor",
			showItAdmin: showItAdmin && canUseItAdmin,
			flags,
		}),
		[activeStaffUser?.role, clinicMode, showItAdmin, canUseItAdmin, flags],
	);

	const visibleSections = useMemo(
		() => getVisibleSettingsSections(visibility),
		[visibility],
	);

	const [activeSection, setActiveSection] = useState<SettingsSectionId>(() =>
		canRoleOpenExplicitSettingsDeepLink(initialRoute.section, visibility)
			? initialRoute.section
			: (visibleSections[0]?.id ?? "profile"),
	);
	const [activeSubTab, setActiveSubTab] = useState<string>(initialRoute.subTab);
	const [itAdminActiveTab, setItAdminActiveTab] = useState<ItAdminTabId>("vault");
	const [mobileShowDetail, setMobileShowDetail] = useState<boolean>(
		() => Boolean(initialRoute.focusKey) || hasExplicitSettingsTargetInHash(),
	);
	const prevIsMobileRef = useRef<boolean>(isMobile);
	useEffect(() => {
		if (!prevIsMobileRef.current && isMobile) {
			setMobileShowDetail(true);
		}
		prevIsMobileRef.current = isMobile;
	}, [isMobile]);
	const [highlightedKey, setHighlightedKey] = useState<string | null>(
		initialRoute.focusKey,
	);
	const [requestedHardwareDomain, setRequestedHardwareDomain] = useState<string | undefined>(
		undefined,
	);
	const [requestedChannelTab, setRequestedChannelTab] = useState<string | undefined>(
		() => initialRoute.channelTab ?? undefined,
	);
	const [channelTabSyncNonce, setChannelTabSyncNonce] = useState<number>(0);
	const lastSyncedHashRef = useRef<string>(
		typeof window !== "undefined" ? `${window.location.search}${window.location.hash}` : "",
	);
	const pendingHydrationSyncRef = useRef<boolean>(
		hasExplicitSettingsTargetInHash() &&
			!canRoleOpenExplicitSettingsDeepLink(initialRoute.section, visibility),
	);
	const rightPanelRef = useRef<HTMLDivElement | null>(null);
	const mobileDetailScrollRef = useRef<HTMLDivElement | null>(null);
	const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	const settingsV2 = useSettingsV2({
		organizationId,
		userId: activeStaffUser?.id ?? null,
		enableAuditFetch: activeSection === "data" || activeSection === "it_admin",
	});

	const triggerHighlight = useCallback((settingKey: string) => {
		if (highlightTimerRef.current) {
			clearTimeout(highlightTimerRef.current);
		}
		setHighlightedKey(settingKey);
		highlightTimerRef.current = setTimeout(() => {
			setHighlightedKey(null);
		}, SETTING_FOCUS_HIGHLIGHT_DURATION_MS);

		if (typeof document !== "undefined") {
			setTimeout(() => {
				const escapedKey =
					typeof CSS !== "undefined" && typeof CSS.escape === "function"
						? CSS.escape(settingKey)
						: settingKey.replace(/"/g, '\\"');
				const el = document.querySelector(`[data-setting-key="${escapedKey}"]`);
				if (!el) return;
				const panel = rightPanelRef.current;
				if (panel && panel.contains(el)) {
					const elRect = el.getBoundingClientRect();
					const panelRect = panel.getBoundingClientRect();
					const targetTop =
						panel.scrollTop +
						(elRect.top - panelRect.top) -
						panel.clientHeight / 2 +
						elRect.height / 2;
					const reducedMotion =
						typeof window !== "undefined" &&
						window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
					panel.scrollTo({
						top: Math.max(0, targetTop),
						behavior: reducedMotion ? "auto" : "smooth",
					});
					return;
				}
				scrollIntoLocalOrWindow(el, { block: "center" });
			}, 80);
		}
	}, []);

	useEffect(() => {
		return () => {
			if (highlightTimerRef.current) {
				clearTimeout(highlightTimerRef.current);
			}
		};
	}, []);

	useEffect(() => {
		if (initialRoute.focusKey) {
			triggerHighlight(initialRoute.focusKey);
		}
	}, [initialRoute.focusKey, triggerHighlight]);

	useEffect(() => {
		if (highlightedKey || typeof document === "undefined") return;
		rightPanelRef.current?.scrollTo({ top: 0, behavior: "auto" });
		mobileDetailScrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
		const workspaceEl = document.getElementById("workspace-content");
		if (workspaceEl && workspaceEl.scrollTop > 0) {
			workspaceEl.scrollTo({ top: 0, behavior: "auto" });
		}
	}, [activeSection, activeSubTab, mobileShowDetail, highlightedKey]);

	useEffect(() => {
		if (!canRoleOpenExplicitSettingsDeepLink(activeSection, visibility)) {
			const fallback = visibleSections[0]?.id ?? "profile";
			setActiveSection(fallback);
			const subTabs = getVisibleSubTabsForSection(fallback, visibility);
			setActiveSubTab(subTabs[0]?.id ?? "");
			if (typeof window !== "undefined" && hasExplicitSettingsTargetInHash()) {
				pendingHydrationSyncRef.current = true;
			}
		}
	}, [activeSection, visibility, visibleSections]);

	useEffect(() => {
		const applyResolvedHash = (hash?: string, search?: string) => {
			const resolved = resolveSettingsRouteFromHash(hash, search);
			const explicitTarget = hasExplicitSettingsTargetInHash(hash, search);
			let nextVisibility = visibility;
			if (
				resolved.section === "it_admin" &&
				canUseItAdmin &&
				!showItAdmin
			) {
				setShowItAdmin(true);
				nextVisibility = { ...visibility, showItAdmin: true };
			}
			if (canRoleOpenExplicitSettingsDeepLink(resolved.section, nextVisibility)) {
				pendingHydrationSyncRef.current = false;
				setActiveSection(resolved.section);
				setActiveSubTab(resolved.subTab);
				setRequestedChannelTab(resolved.channelTab ?? undefined);
				if (resolved.section === "integrations") {
					setChannelTabSyncNonce((n) => n + 1);
				}
				if (explicitTarget || resolved.focusKey) {
					setMobileShowDetail(true);
				}
			} else if (explicitTarget) {
				pendingHydrationSyncRef.current = true;
			}
			if (resolved.focusKey) {
				triggerHighlight(resolved.focusKey);
			}
		};

		// Re-sync deep link if role/clinicMode hydrated after initial mount and unlocked the target section/subTab.
		if (typeof window !== "undefined") {
			const currentSearch = window.location.search ?? "";
			const currentHash = window.location.hash ?? "";
			const currentLocKey = `${currentSearch}${currentHash}`;
			if (
				shouldResyncSettingsDeepLinkAfterHydration({
					currentLocationKey: currentLocKey,
					lastSyncedLocationKey: lastSyncedHashRef.current,
					activeSection,
					activeSubTab,
					requestedChannelTab,
					pendingHydrationSync: pendingHydrationSyncRef.current,
					hash: currentHash,
					search: currentSearch,
					visibility,
				})
			) {
				lastSyncedHashRef.current = currentLocKey;
				applyResolvedHash(currentHash, currentSearch);
			}
		}

		return subscribeClinicHashRoute(({ search, hash }) => {
			lastSyncedHashRef.current = `${search}${hash}`;
			applyResolvedHash(hash, search);
		});
	}, [activeSection, activeSubTab, requestedChannelTab, canUseItAdmin, showItAdmin, visibility, triggerHighlight]);

	const selectSection = useCallback(
		(
			sectionId: SettingsSectionId,
			explicitSubTab?: string,
			options?: SettingsNavigationOptions,
		) => {
			const subTabs = getVisibleSubTabsForSection(sectionId, visibility);
			const nextSub = explicitSubTab ?? subTabs[0]?.id ?? "";
			pendingHydrationSyncRef.current = false;
			setActiveSection(sectionId);
			setActiveSubTab(nextSub);
			setRequestedHardwareDomain(sectionId === "hardware" ? options?.hardwareDomain : undefined);
			if (sectionId !== "integrations") {
				setRequestedChannelTab(undefined);
			}
			setMobileShowDetail(true);
			const matchingLegacy =
				subTabs.find((t) => t.id === nextSub)?.legacyTabId ?? sectionId;
			logic.setSettingsTab?.(matchingLegacy);
			if (typeof window !== "undefined") {
				const defaultSubTab = subTabs[0]?.id ?? "";
				const nextHash = navigateClinicHash({
					view: "settings",
					subTab: sectionId,
					tab: explicitSubTab && explicitSubTab !== defaultSubTab ? explicitSubTab : undefined,
					domain: sectionId === "hardware" ? options?.hardwareDomain : undefined,
				});
				lastSyncedHashRef.current = `${window.location.search}${nextHash}`;
				window.scrollTo({ top: 0, behavior: "auto" });
			}
		},
		[logic, visibility],
	);

	const handleSelectSearchResult = useCallback(
		(def: SettingDefinition) => {
			if (def.section === "it_admin" && canUseItAdmin) {
				setShowItAdmin(true);
			}
			const subTab = resolveSubTabForSetting(def);
			setActiveSection(def.section);
			setActiveSubTab(subTab);
			setMobileShowDetail(true);
			navigateClinicHash({
				view: "settings",
				subTab: def.section,
				focus: def.key,
			});
			triggerHighlight(def.key);
		},
		[canUseItAdmin, triggerHighlight],
	);

	const activeMeta =
		visibleSections.find((s) => s.id === activeSection) ??
		(canRoleOpenExplicitSettingsDeepLink(activeSection, visibility)
			? SETTINGS_SECTION_BLUEPRINTS.find((s) => s.id === activeSection)
			: undefined) ??
		visibleSections[0];

	const handleOpenAiConfigurator = useCallback(() => {
		const sectionLabel = activeMeta?.titleRu ?? "текущего раздела клиники";
		const prompt = `Помоги настроить раздел «${sectionLabel}» для клиники и покажи предпросмотр изменений перед сохранением`;
		safeLocalStorageSetItem(buildOrgScopedStorageKey("dente_copilot_draft_text"), prompt);
		useCopilotStore.getState().expandToStudio();
		emitClinicEvent("copilot:open", { tab: "dialog" });
		emitClinicEvent("copilot:fill-input", { prompt });
	}, [activeMeta?.titleRu]);

	const isPricelistDirectView = activeSection === "clinical" && activeSubTab === "prices";

	const sectionBody = (
		<>
			{!isPricelistDirectView && (
				<SettingsScopeSelector
					branches={settingsV2.branches}
					workstations={settingsV2.workstations}
					scopeType={settingsV2.scopeType}
					onScopeTypeChange={settingsV2.setScopeType}
					selectedBranchId={settingsV2.selectedBranchId}
					onBranchChange={settingsV2.setSelectedBranchId}
					selectedWorkstationId={settingsV2.selectedWorkstationId}
					onWorkstationChange={settingsV2.setSelectedWorkstationId}
					activeSection={activeSection}
				/>
			)}

			{activeMeta ? (
				<SettingsSectionContent
					sectionId={activeMeta.id}
					activeSubTab={activeSubTab}
					onSelectSubTab={(nextSubTab) => {
						pendingHydrationSyncRef.current = false;
						setActiveSubTab(nextSubTab);
					}}
					onNavigateToSection={selectSection}
					requestedHardwareDomain={requestedHardwareDomain}
					requestedChannelTab={requestedChannelTab}
					channelTabSyncNonce={channelTabSyncNonce}
					visibility={visibility}
					settingsProps={settingsProps}
					logic={logic}
					flags={flags}
					scopeType={settingsV2.scopeType}
					selectedBranchId={settingsV2.selectedBranchId}
					branches={settingsV2.branches}
					highlightedKey={highlightedKey}
					getEffectiveEntry={settingsV2.getEffectiveEntry}
					onChangeRegistryValue={settingsV2.updateSetting}
					onResetRegistrySetting={(key) => void settingsV2.resetSettingToInherited(key)}
					auditEntries={settingsV2.auditEntries}
					isAuditLoading={settingsV2.isAuditLoading}
					isRollingBack={settingsV2.isRollingBack}
					onRollbackBatch={async (batchId) => {
						await settingsV2.rollbackBatch(batchId);
					}}
					showItAdminMeta={Boolean(showItAdmin && canUseItAdmin)}
					fieldErrors={settingsV2.fieldErrors}
					hasDirtySaveBar={settingsV2.dirtyCount > 0}
					itAdminActiveTab={itAdminActiveTab}
					onSelectItAdminTab={setItAdminActiveTab}
				/>
			) : null}

			<SettingsDirtySaveBar
				dirtyCount={settingsV2.dirtyCount}
				isSaving={settingsV2.isSaving}
				saveError={settingsV2.saveError}
				onSave={settingsV2.saveDraftChanges}
				onDiscard={settingsV2.discardDraftChanges}
			/>
		</>
	);

	if (isMobile) {
		return (
			<section
				id="settings"
				aria-label="Настройки клиники"
				data-testid="settings-view"
				className="dente-settings-shell border-0 flex flex-col flex-1 min-h-0 overflow-clip w-full min-w-0 max-w-[100vw] bg-[var(--paper)] text-[var(--ink)]"
			>
				{mobileShowDetail && activeMeta ? (
					<div className="flex flex-col flex-1 min-h-0 w-full min-w-0 overflow-clip" data-settings-mobile-detail="true">
						<div
							data-testid="mobile-settings-detail-subheader"
							className="shrink-0 z-20 bg-[var(--paper)] border-b border-[var(--line)] px-1.5 py-1 min-h-[44px] flex items-center justify-between gap-1"
						>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setMobileShowDetail(false)}
								data-testid="btn-mobile-settings-back"
								className="min-h-[44px] min-w-[44px] h-11 px-2.5 rounded-xl max-md:text-[14px] inline-flex items-center shrink-0"
								leftIcon={<ChevronLeft className="w-4 h-4 shrink-0" />}
							>
								Назад
							</DenteButton>
							<h2 className="m-0 text-[14px] sm:text-[15px] font-semibold leading-tight text-[var(--ink)] flex-1 min-w-0 text-center break-words">
								{resolveSettingsMobileHeaderTitle(activeMeta.id, activeSubTab, activeMeta.titleRu)}
							</h2>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={handleOpenAiConfigurator}
								data-testid="mobile-detail-ai-setup-chip"
								aria-label={activeMeta.id === "ai" ? "Открыть ассистента" : undefined}
								title={activeMeta.id === "ai" ? "Открыть ассистента" : undefined}
								className={
									activeMeta.id === "ai"
										? "min-h-[44px] h-11 min-w-[44px] w-11 px-0 shrink-0"
										: "min-h-[44px] h-11 px-2 max-md:text-[14px] shrink-0 whitespace-nowrap"
								}
								leftIcon={<Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							>
								{activeMeta.id === "ai" ? undefined : <span>Ассистент</span>}
							</DenteButton>
						</div>
						<div
							ref={mobileDetailScrollRef}
							className={`flex-1 min-h-0 overflow-y-auto overscroll-contain scroll-pt-4 scroll-pb-24 min-w-0 pb-[calc(76px+env(safe-area-inset-bottom,0px))] ${isPricelistDirectView ? "px-1.5 sm:px-3 py-1 space-y-1.5" : "px-1.5 sm:px-3 py-2.5 space-y-3"}`}
						>
							{sectionBody}
						</div>
					</div>
				) : (
					<div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-2.5 space-y-2.5 pb-[calc(88px+env(safe-area-inset-bottom,0px))]" data-testid="mobile-settings-grouped-list">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<h1 className="m-0 text-lg font-semibold text-[var(--ink)]">
								Настройки
							</h1>
							<div className="flex items-center gap-1.5 shrink-0">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={handleOpenAiConfigurator}
									data-testid="mobile-settings-ai-setup-chip"
									className="min-h-[44px] h-11 px-2.5 max-md:text-[14px] whitespace-nowrap"
									leftIcon={<Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
								>
									<span>Ассистент</span>
								</DenteButton>
								<SettingsMoreActionsDropdown
									reopenOnboarding={reopenOnboarding}
									activeStaffUser={activeStaffUser}
								/>
							</div>
						</div>

						<SettingsSearchBar
							visibility={visibility}
							onSelectSetting={handleSelectSearchResult}
						/>

						<div className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] overflow-hidden divide-y divide-[var(--line)]">
							{visibleSections.map((sec) => {
								const Icon = sec.icon;
								return (
									<DenteButton
										key={sec.id}
										type="button"
										variant="ghost"
										multiline={true}
										onClick={() => selectSection(sec.id)}
										data-testid={`mobile-settings-row-${sec.id}`}
										className="w-full min-h-[52px] h-auto px-3.5 py-2.5 rounded-none border-0 bg-transparent flex items-center justify-between gap-2.5 text-left hover:bg-[var(--paper-soft)]"
									>
										<span className="flex items-center justify-between gap-2.5 w-full min-w-0">
											<span className="flex items-center gap-2.5 min-w-0 flex-1">
												<span className="w-8 h-8 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex items-center justify-center text-[var(--primary-text)] shrink-0">
													<Icon className="w-4 h-4" aria-hidden="true" />
												</span>
												<span className="min-w-0 flex-1 block">
													<span className="block text-sm font-semibold text-[var(--ink)] leading-snug break-words">
														{sec.titleRu}
													</span>
													<span className="block text-xs text-[var(--ink-muted)] leading-snug mt-0.5 break-words">
														{SETTINGS_MOBILE_SUMMARY_BY_ID[sec.id] ?? sec.descriptionRu}
													</span>
												</span>
											</span>
											<ChevronRight
												className="w-4 h-4 text-[var(--ink-muted)] shrink-0"
												aria-hidden="true"
											/>
										</span>
									</DenteButton>
								);
							})}
						</div>

						{canUseItAdmin ? (
							<div className="pt-1">
								<DenteButton
									type="button"
									variant="secondary"
									size="md"
									fullWidth
									onClick={() => {
										const next = !showItAdmin;
										setShowItAdmin(next);
										if (!next && activeSection === "it_admin") {
											selectSection("profile");
										}
									}}
									data-testid="settings-toggle-it-admin"
									multiline={true}
									className="justify-between min-h-[44px]"
									leftIcon={<Wrench className="w-4 h-4 shrink-0" />}
									rightIcon={
										<DenteBadge tone={showItAdmin ? "accent" : "neutral"}>
											{showItAdmin ? "Вкл" : "Выкл"}
										</DenteBadge>
									}
								>
									Обслуживание
								</DenteButton>
							</div>
						) : null}
					</div>
				)}
			</section>
		);
	}

	return (
		<section
			id="settings"
			aria-label="Настройки клиники"
			data-testid="settings-view"
			className="dente-settings-shell border-0 flex flex-col flex-1 min-h-0 w-full min-w-0 max-w-[100vw] overflow-clip rounded-2xl bg-[var(--paper)] text-[var(--ink)] px-3.5 py-2.5 shadow-xs"
		>
			{!isPricelistDirectView && (
				<header className="shrink-0 flex flex-col md:flex-row md:items-center justify-between gap-2 pb-1 mb-1 border-b border-[var(--line)] w-full min-w-0">
					<div className={isCompactHeader ? "sr-only" : "flex items-center gap-2 min-w-0 shrink-0"}>
						<div className="w-8 h-8 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex items-center justify-center text-[var(--primary-text)] shrink-0">
							<SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
						</div>
						<div className="min-w-0">
							<h1 className="m-0 text-base lg:text-lg font-semibold leading-tight text-[var(--ink)] whitespace-nowrap">
								Настройки клиники
							</h1>
						</div>
					</div>

					<div className="flex items-center gap-2 w-full md:w-auto md:min-w-0 md:flex-1 lg:max-w-[680px] md:justify-end">
						<div className="lg:hidden w-[228px] shrink-0">
							<DenteSelect
								ariaLabel="Раздел настроек"
								testId="tablet-settings-section-select"
								value={activeMeta?.id ?? activeSection}
								onChange={(nextId) => {
									const target = visibleSections.find((s) => s.id === nextId);
									if (target) selectSection(target.id);
								}}
								options={visibleSections.map((sec) => ({
									value: sec.id,
									label: SETTINGS_DESKTOP_NAV_LABEL_BY_ID[sec.id] ?? sec.titleRu,
								}))}
							/>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={handleOpenAiConfigurator}
							data-testid="settings-ai-setup-chip"
							className="shrink-0 whitespace-nowrap"
							leftIcon={<Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							{isCompactHeader ? "Ассистент" : "Настроить с ассистентом"}
						</DenteButton>
						<div className="flex-1 min-w-[160px] lg:min-w-[200px] lg:max-w-[360px]">
							<SettingsSearchBar
								visibility={visibility}
								onSelectSetting={handleSelectSearchResult}
							/>
						</div>
						<SettingsMoreActionsDropdown
							reopenOnboarding={reopenOnboarding}
							activeStaffUser={activeStaffUser}
						/>
					</div>
				</header>
			)}

			<div className="grid grid-cols-1 lg:grid-cols-[208px_minmax(0,1fr)] gap-3 items-stretch flex-1 min-h-0 overflow-clip">
				<aside
					className="hidden lg:flex flex-col gap-1 min-w-0 min-h-0 h-full overflow-y-auto pr-1 pb-8"
					aria-label="Разделы настроек"
				>
					<nav role="tablist" aria-label="Разделы настроек" className="flex flex-col gap-0.5">
						{visibleSections.map((sec) => {
							const Icon = sec.icon;
							const isSelected = activeMeta?.id === sec.id;
							return (
								<DenteButton
									key={sec.id}
									type="button"
									role="tab"
									aria-selected={isSelected}
									variant={isSelected ? "secondary" : "ghost"}
									size="sm"
									fullWidth
									multiline={true}
									onClick={() => selectSection(sec.id)}
									data-testid={`settings-nav-${sec.id}`}
									className={[
										"justify-start px-2.5 py-1.5 min-h-[34px] text-[13px] leading-snug",
										isSelected
											? "border-[var(--primary)] bg-[var(--paper-soft)] font-semibold text-[var(--ink)]"
											: "",
									].join(" ")}
									leftIcon={
										<Icon
											className={`w-4 h-4 shrink-0 ${
												isSelected ? "text-[var(--primary-text)]" : "text-[var(--ink-muted)]"
											}`}
										/>
									}
								>
									{SETTINGS_DESKTOP_NAV_LABEL_BY_ID[sec.id] ?? sec.titleRu}
								</DenteButton>
							);
						})}
					</nav>

					{canUseItAdmin ? (
						<div className="pt-2 mt-1 pb-2 border-t border-[var(--line)] shrink-0">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								fullWidth
								multiline={true}
								onClick={() => {
									const next = !showItAdmin;
									setShowItAdmin(next);
									if (!next && activeSection === "it_admin") {
										selectSection("profile");
									}
								}}
								data-testid="settings-toggle-it-admin"
								className="justify-between px-2.5 py-1.5 min-h-[34px] text-[13px] leading-snug"
								leftIcon={<Wrench className="w-3.5 h-3.5 shrink-0" />}
									rightIcon={
										<DenteBadge
											tone={showItAdmin ? "accent" : "neutral"}
											className="text-[11px] leading-none px-1.5 py-0.5 shrink-0"
										>
											{showItAdmin ? "Вкл" : "Выкл"}
										</DenteBadge>
									}
								>
									Обслуживание
								</DenteButton>
						</div>
					) : null}
				</aside>

				<div
					ref={rightPanelRef}
					className="min-w-0 min-h-0 h-full overflow-y-auto scroll-pt-4 scroll-pb-20 pr-2 space-y-5 pb-16"
					role="tabpanel"
					aria-label={activeMeta?.titleRu ?? "Настройки"}
				>
					{sectionBody}
				</div>
			</div>
		</section>
	);
};
