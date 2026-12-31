/**
 * @file StatusBlockQuickActions.tsx
 * @description Theme, typography scale, accessibility, and session locking (Mandate 8b <= 120 lines).
 */

import React from "react";
import { Building2, Glasses, Layers, Lock, Moon, Sparkles, Sun } from "lucide-react";
import { useAppStore } from "../../../store/appStore.js";
import { useThemeStore } from "../../../store/themeStore.js";
import { AccessibilityModeButton } from "../HeaderUserMenu.js";
import type { StatusBlockQuickActionsProps } from "./headerStatusTypes.js";
import { useShallow } from "zustand/react/shallow";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { navigateClinicHash } from "../../../router/hashRouteBus.js";
import { useTranslation } from "../../../i18n";
import { DenteButton, DenteSegmented } from "../../ui";

export function StatusBlockQuickActions({ onClose, onLockSession }: StatusBlockQuickActionsProps) {
	const { t } = useTranslation("nav");
	const theme = useThemeStore(useShallow((s) => s));
	const setCurrentView = useAppStore((s) => s.setCurrentView);
	const isLight = theme.themeMode === "light" || theme.themeMode === "warm_sand" || theme.themeMode === "sakura";
	const fontSizes = [
		{ size: "normal" as const, label: "A", title: t("nav.ccFontNormal") },
		{ size: "large" as const, label: "A+", title: t("nav.ccFontLarge") },
		{ size: "x-large" as const, label: "A++", title: t("nav.ccFontXLarge") },
		{ size: "xx-large" as const, label: "A+++", title: t("nav.ccFontXXLarge") },
	];

	const navigateToSettings = () => {
		onClose(); setCurrentView("settings");
		navigateClinicHash({ view: "settings", preserveParams: true });
	};

	return (
		<div className="dnt-cc-section">
			<div className="dnt-cc-section-header">
				<span className="dnt-cc-section-title">
					<Glasses size={13} className="text-[var(--teal-text)]" />
					<span>{t("nav.ccA11yScaleSection")}</span>
				</span>
				<fieldset className="flex items-center gap-1 bg-[var(--paper-soft)] p-0.5 rounded-lg border border-[var(--line)] m-0" aria-label={t("nav.ccFontSizeAria")}>
					{fontSizes.map((btn) => (
						<DenteButton
							key={btn.size}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => theme.setA11yFontSize(btn.size)}
							className={`!h-7 !min-h-[28px] max-md:!min-h-[44px] min-w-[32px] px-2 text-xs font-bold ${
								theme.a11yFontSize === btn.size
									? "!bg-[var(--teal-surface)] !text-[var(--primary-text)] !border-[var(--primary)] shadow-xs"
									: "!bg-transparent !border-transparent text-[var(--muted)]"
							}`}
							title={btn.title}
							aria-pressed={theme.a11yFontSize === btn.size}
						>
							{btn.label}
						</DenteButton>
					))}
				</fieldset>
			</div>

			<div className="pt-1.5 pb-1 flex flex-wrap items-center justify-between gap-2">
				<span className="text-xs font-semibold text-[var(--muted)] shrink-0">{t("nav.ccThemeRowLabel")}</span>
				<DenteSegmented<"light" | "dark">
					size="sm"
					value={isLight ? "light" : "dark"}
					onChange={(next) => theme.setThemeMode(next)}
					ariaLabel={t("nav.ccThemeSwitchAria")}
					options={[
						{
							value: "light",
							label: t("common.themeLight"),
							icon: <Sun className="w-3.5 h-3.5 text-[var(--warn-fg)]" aria-hidden="true" />,
							testId: "header-theme-toggle-light",
						},
						{
							value: "dark",
							label: t("common.themeDark"),
							icon: <Moon className="w-3.5 h-3.5 text-[var(--info-fg)]" aria-hidden="true" />,
							testId: "header-theme-toggle-dark",
						},
					]}
				/>
			</div>

			<div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
				<AccessibilityModeButton className="flex-1 min-w-[175px] min-h-[44px] md:min-h-[34px] px-2.5" onToggle={theme.toggleAccessibilityMode} />
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => { onClose(); emitClinicEvent("ui:open-theme-switcher"); }}
					className="dnt-cc-btn dnt-cc-btn--secondary shrink-0 px-3 max-md:min-h-[44px]"
					data-testid="header-palette-picker-btn"
					leftIcon={<Sparkles className="w-3.5 h-3.5 text-[var(--teal-text)]" />}
				>
					{t("nav.ccThemePaletteBtn")}
				</DenteButton>
			</div>

			<div className="pt-1.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.18fr)] gap-1.5">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={navigateToSettings}
					className="px-2"
					data-testid="header-quick-clinic-settings-btn"
					leftIcon={<Building2 className="w-3.5 h-3.5 text-[var(--teal-text)]" />}
				>
					{t("nav.ccQuickProfile")}
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={navigateToSettings}
					className="px-2"
					data-testid="header-quick-branches-btn"
					leftIcon={<Layers className="w-3.5 h-3.5 text-[var(--teal-text)]" />}
				>
					{t("nav.ccQuickBranches")}
				</DenteButton>
				{onLockSession && (
					<DenteButton
						type="button"
						variant="destructive-ghost"
						size="sm"
						onClick={() => { onClose(); onLockSession(); }}
						className="border border-[var(--line)] bg-[var(--paper)] px-2"
						title={t("nav.ccQuickLockTitle")}
						leftIcon={<Lock className="w-3.5 h-3.5" />}
					>
						{t("nav.ccQuickLock")}
					</DenteButton>
				)}
			</div>
		</div>
	);
}
