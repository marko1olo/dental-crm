/**
 * @file apps/web/src/views/settingsView/MobileSettingsViewWrapper.tsx
 * @description Dedicated mobile wrapper for settings screens (Apple HIG touch ergonomics).
 */

import React from "react";
import { ChevronLeft } from "lucide-react";
import { DenteButton } from "../../components/ui/DenteButton";
import { MobileSettingsRootView } from "../../components/settings/mobile/MobileSettingsRootView";
import { MobileSettingsPricesView } from "../../components/settings/mobile/MobileSettingsPricesView";
import { MobileSettingsStaffView } from "../../components/settings/mobile/MobileSettingsStaffView";
import { SettingsTabRenderer } from "./settingsTabRenderer.js";
import { getMobileSectionTitle } from "./mobileSectionTitles.js";
import type { SettingsStaffUser, SettingsViewFeatureFlags, SettingsViewLogicBag } from "./types.js";

export interface MobileSettingsViewWrapperProps {
	mobileSection: string;
	setMobileSection: (secId: string) => void;
	selectSettingsTab: (tabId: string) => void;
	logic: SettingsViewLogicBag;
	settingsProps: Record<string, unknown>;
	activeStaffUser?: SettingsStaffUser | null | undefined;
	flags: SettingsViewFeatureFlags;
}

export function MobileSettingsViewWrapper({
	mobileSection,
	setMobileSection,
	selectSettingsTab,
	logic,
	settingsProps,
	activeStaffUser,
	flags,
}: MobileSettingsViewWrapperProps) {
	return (
		<section
			className="settings-zone-mobile w-full min-w-0"
			style={{
				background: "var(--paper)",
				color: "var(--ink)",
				overflowY: "auto",
				maxWidth: "100vw",
				minHeight: "100dvh",
				padding: 0,
			}}
			id="settings"
			aria-label="Настройки клиники"
			data-testid="settings-view"
		>
			{mobileSection === "prices" ? (
				<MobileSettingsPricesView
					appLogic={logic}
					onBackToSettings={() => {
						setMobileSection("root");
						selectSettingsTab("clinic");
					}}
				/>
			) : mobileSection === "staff" ? (
				<MobileSettingsStaffView
					appLogic={logic}
					onBackToSettings={() => {
						setMobileSection("root");
						selectSettingsTab("clinic");
					}}
				/>
			) : mobileSection !== "root" ? (
				<div className="flex flex-col w-full max-w-[100vw] overflow-x-clip pb-24">
					<div className="sticky top-0 z-30 bg-[var(--paper)]/95 backdrop-blur-md border-b border-[var(--line)] px-3 py-2 flex items-center justify-between gap-2">
						<DenteButton
							variant="ghost"
							size="md"
							onClick={() => {
								setMobileSection("root");
								selectSettingsTab("clinic");
							}}
							className="-ml-1 px-1.5 text-[15px] font-medium text-[var(--primary)] shrink-0"
							aria-label="Назад в настройки"
							data-testid="btn-mobile-subtab-back"
							leftIcon={<ChevronLeft size={22} className="shrink-0" />}
						>
							Назад
						</DenteButton>
						<h2 className="text-[16px] font-semibold text-[var(--ink)] tracking-tight truncate text-center flex-1 m-0">
							{getMobileSectionTitle(mobileSection)}
						</h2>
						<div className="w-11 shrink-0" />
					</div>
					<div className="p-2.5 sm:p-4 space-y-4">
						<SettingsTabRenderer
							settingsTab={mobileSection}
							settingsProps={settingsProps}
							activeStaffUser={activeStaffUser}
							logic={logic}
							flags={flags}
							telegramAdminSecretSession={logic.telegramAdminSecretSession}
							setTelegramAdminSecretDraft={logic.setTelegramAdminSecretDraft}
							unlockTelegramAdminSession={logic.unlockTelegramAdminSession}
							lockTelegramAdminSession={logic.lockTelegramAdminSession}
						/>
					</div>
				</div>
			) : (
				<MobileSettingsRootView
					appLogic={logic}
					onSelectSection={(secId) => {
						setMobileSection(secId);
						selectSettingsTab(secId);
					}}
				/>
			)}
		</section>
	);
}
