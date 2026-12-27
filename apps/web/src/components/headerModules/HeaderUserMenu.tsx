/**
 * @file HeaderUserMenu.tsx
 * @description Doctor profile, Role badge, Light/Dark theme quick switch,
 * Accessibility mode button (GOST R 52872-2019 / WCAG AAA), and Session lock/logout.
 * Adheres to Hick's Law, Desktop Density, and Zero-Carnival Monochrome.
 */

import {
	Glasses,
	Lock,
	LogOut,
	Moon,
	Sun,
	User,
} from "lucide-react";
import React, { useState } from "react";
import { useThemeStore } from "../../store/themeStore";
import { useTranslation } from "../../i18n";
import { DenteButton, DentePopover } from "../ui";
import type { AccessibilityModeButtonProps, HeaderUserMenuProps } from "./types";

/**
 * Кнопка быстрого перехода на версию для людей с ограниченными возможностями
 * (ГОСТ Р 52872-2019 / WCAG AAA).
 */
export function AccessibilityModeButton({
	className = "",
	compact = false,
	isAccessibilityMode: isAccessibilityModeProp,
	onToggle,
}: AccessibilityModeButtonProps) {
	const { t } = useTranslation("nav");
	const storeThemeMode = useThemeStore((s) => s.themeMode);
	const storeA11y = useThemeStore((s) => s.isAccessibilityMode);
	const storeToggle = useThemeStore((s) => s.toggleAccessibilityMode);

	const isAccessibilityMode =
		isAccessibilityModeProp !== undefined
			? isAccessibilityModeProp
			: typeof window === "undefined"
				? useThemeStore.getState().isAccessibilityMode ||
					useThemeStore.getState().themeMode === "contrast"
				: storeA11y || storeThemeMode === "contrast";

	const handleToggle = onToggle || storeToggle;

	return (
		<DenteButton
			type="button"
			variant="secondary"
			size="sm"
			onClick={handleToggle}
			className={`dnt-a11y-toggle-btn ${
				isAccessibilityMode ? "dnt-a11y-toggle-btn--active" : ""
			} ${className}`}
			aria-pressed={isAccessibilityMode}
			aria-label={
				isAccessibilityMode
					? t("nav.topbarA11yDisableAria")
					: t("nav.topbarA11yEnableAria")
			}
			title={
				isAccessibilityMode
					? t("nav.topbarA11yDisableTitle")
					: t("nav.topbarA11yEnableTitle")
			}
			leftIcon={<Glasses className="w-3.5 h-3.5 shrink-0" />}
		>
			{!compact ? (isAccessibilityMode ? t("nav.topbarA11yDisable") : t("nav.topbarA11yEnable")) : undefined}
		</DenteButton>
	);
}

export function HeaderUserMenu({
	className = "",
	user = {
		name: "",
		role: "",
		specialty: "",
	},
	onLockSession,
	onLogout,
}: HeaderUserMenuProps) {
	const { t } = useTranslation("nav");
	const [isOpen, setIsOpen] = useState(false);

	const themeMode = useThemeStore((s) => s.themeMode);
	const setThemeMode = useThemeStore((s) => s.setThemeMode);
	const toggleAccessibilityMode = useThemeStore((s) => s.toggleAccessibilityMode);

	const isDark =
		themeMode === "dark" ||
		themeMode === "night" ||
		themeMode === "ocean" ||
		themeMode === "cyber_xray" ||
		themeMode === "emerald";

	return (
		<div className={`dnt-header-user-menu relative flex items-center gap-1.5 shrink-0 ${className}`}>
			{/* Theme Toggle Button (Light/Dark) */}
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => setThemeMode(isDark ? "light" : "dark")}
				className="h-8 w-8 min-h-[32px] px-0"
				title={isDark ? t("nav.topbarSwitchLight") : t("nav.topbarSwitchDark")}
				aria-label={isDark ? t("nav.topbarThemeLightAria") : t("nav.topbarThemeDarkAria")}
				leftIcon={
					isDark ? (
						<Sun className="w-4 h-4 text-amber-500" />
					) : (
						<Moon className="w-4 h-4 text-sky-500" />
					)
				}
			/>

			{/* User Profile Capsule + Portal Menu */}
			<DentePopover
				open={isOpen}
				onOpenChange={setIsOpen}
				align="end"
				widthPx={240}
				ariaLabel={t("nav.topbarUserMenuAria")}
				trigger={
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="h-8 min-h-[32px] pl-1.5 pr-2.5 [&>span.truncate]:flex [&>span.truncate]:items-center [&>span.truncate]:gap-2"
						aria-expanded={isOpen}
						aria-haspopup="menu"
						aria-label={t("nav.topbarUserMenuAria")}
						title={t("nav.topbarProfileUserTitle", { name: user.name || t("common.doctorFallback") })}
					>
						<div className="w-6 h-6 rounded-md bg-[var(--teal-surface,#0d948814)] text-[var(--teal,#0d9488)] flex items-center justify-center font-bold text-xs shrink-0">
							{user.avatarUrl ? (
								<img src={user.avatarUrl} alt="" className="w-full h-full rounded-md object-cover" />
							) : (
								<User size={13} />
							)}
						</div>

						<div className="hidden sm:flex flex-col text-left leading-tight min-w-0 max-w-[120px] lg:max-w-[160px]">
							<span className="text-xs font-semibold text-[var(--ink,#0f172a)] truncate">
								{user.name?.trim() || "—"}
							</span>
							<span className="text-[10px] text-[var(--muted,#64748b)] truncate">
								{user.role || t("common.staffFallback")}
							</span>
						</div>
					</DenteButton>
				}
			>
				<div role="menu" className="flex flex-col gap-1">
					<div className="px-2 py-1.5 mb-1 border-b border-[var(--line-subtle,#f1f5f9)]">
						<div className="text-xs font-bold text-[var(--ink,#0f172a)] truncate">
							{user.name || t("common.doctorFallback")}
						</div>
						<div className="text-[10px] text-[var(--muted,#64748b)] truncate">
							{user.specialty || user.role || t("auth.roleDoctorDental")}
						</div>
					</div>

					<div className="py-0.5">
						<AccessibilityModeButton
							className="w-full justify-start text-xs !min-h-[36px]"
							onToggle={() => {
								toggleAccessibilityMode();
								setIsOpen(false);
							}}
						/>
					</div>

					{onLockSession && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							role="menuitem"
							onClick={() => {
								setIsOpen(false);
								onLockSession();
							}}
							className="justify-start px-2.5 text-xs text-[var(--ink)]"
							leftIcon={<Lock className="w-3.5 h-3.5 text-amber-500" />}
						>
							{t("auth.lockScreen")}
						</DenteButton>
					)}

					{onLogout && (
						<DenteButton
							type="button"
							variant="destructive-ghost"
							size="sm"
							fullWidth
							role="menuitem"
							onClick={() => {
								setIsOpen(false);
								onLogout();
							}}
							className="justify-start px-2.5 text-xs border-t border-[var(--line-subtle)] mt-1 pt-1"
							leftIcon={<LogOut className="w-3.5 h-3.5" />}
						>
							{t("nav.topbarSignOutSystem")}
						</DenteButton>
					)}
				</div>
			</DentePopover>
		</div>
	);
}
