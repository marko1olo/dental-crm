import {
	ChevronDown,
	Droplets,
	Eye,
	Flame,
	Flower2,
	Laptop,
	Moon,
	Palette,
	Sparkles,
	Sun,
	Trees,
	Waves,
	Zap,
} from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { type ThemeMode, useThemeStore } from "../../store/themeStore";
import { ThemeSwitcherModal } from "../theme/ThemeSwitcherModal";
import { DenteButton } from "../ui/DenteButton";
import { DENTE_THEMES, type ThemeMetadata } from "../theme/themeData";
import { onClinicEvent } from "../../lib/clinicEventBus";

const THEME_ICONS: Record<
	ThemeMode,
	React.ComponentType<{ size?: number; className?: string }>
> = {
	light: Sun,
	dark: Moon,
	night: Sparkles,
	ocean: Droplets,
	sakura: Flower2,
	emerald: Trees,
	cyber_xray: Zap,
	warm_sand: Flame,
	calm_teal: Waves,
	contrast: Eye,
	auto: Laptop,
};

export interface ThemeQuickAccessWidgetProps {
	readonly className?: string;
	readonly collapsed?: boolean;
	readonly variant?: "sidebar" | "topbar" | "footer";
}

/**
 * Quiet UI / System Silence Theme Access Control (Mandates 8p, 8c, 8e, Art Director's Bible).
 * Provides a quiet, noble control to preview and switch between all 10 clinical themes.
 * Zero neon glow, zero carnival colors, strict adherence to System Silence.
 * Supports desktop topbar (32px, 8px radius) and sidebar (collapsed icon or expanded bar) variants.
 */
export function ThemeQuickAccessWidget({
	className = "",
	collapsed = false,
	variant = "sidebar",
}: ThemeQuickAccessWidgetProps) {
	const currentMode = useThemeStore((state) => state.themeMode);
	const [isModalOpen, setIsModalOpen] = useState(false);

	// Listen for global custom event to open theme switcher from any part of the app
	useEffect(() => {
		return onClinicEvent("ui:open-theme-switcher", () => {
			setIsModalOpen(true);
		});
	}, []);

	const currentMeta = DENTE_THEMES.find(
		(t: ThemeMetadata) => t.id === currentMode,
	);
	const Icon = THEME_ICONS[currentMode] || Palette;
	const dotColor = currentMeta?.primaryDot || "#0d9488";
	const label = currentMeta?.name || "Авто-тема";
	const shortDisplayLabel = currentMeta?.shortLabel || "Авто-тема";

	if (variant === "footer") {
		const showPaletteMarker =
			currentMode !== "light" && currentMode !== "dark" && currentMode !== "auto";
		return (
			<>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					multiline={!collapsed}
					fullWidth={!collapsed}
					onClick={() => setIsModalOpen(true)}
					className={`theme-footer-control shrink-0 ${collapsed ? "w-8 h-8 p-0" : "flex-1"} ${className}`}
					aria-haspopup="dialog"
					aria-expanded={isModalOpen}
					aria-label={`Тема оформления: ${label}. Нажмите для выбора из 10 тем`}
					title={`Тема оформления: ${label} (${currentMeta?.badge || "10 тем"}). Нажмите для смены темы`}
					data-testid="sidebar-footer-theme-switcher-btn"
					leftIcon={collapsed ? <Icon size={15} className="shrink-0" aria-hidden="true" /> : undefined}
				>
					{!collapsed ? (
						<span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", gap: "8px" }}>
							<span className="inline-flex items-center gap-2 min-w-0">
								<Icon size={14} className="shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
								<span className="theme-footer-label truncate text-xs font-medium">
									{shortDisplayLabel}
								</span>
							</span>
							{showPaletteMarker ? (
								<span
									className="theme-footer-dot w-2 h-2 rounded-full shrink-0 border border-[var(--line)]"
									style={{ backgroundColor: dotColor }}
									aria-hidden="true"
								/>
							) : null}
						</span>
					) : undefined}
				</DenteButton>

				<ThemeSwitcherModal
					isOpen={isModalOpen}
					onClose={() => setIsModalOpen(false)}
				/>
			</>
		);
	}

	if (variant === "topbar") {
		return (
			<>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setIsModalOpen(true)}
					className={`theme-topbar-control shrink-0 ${className}`}
					aria-haspopup="dialog"
					aria-expanded={isModalOpen}
					aria-label={`Тема оформления: ${label}. Нажмите для выбора из 10 тем`}
					title={`Тема оформления: ${label} (${currentMeta?.badge || "10 тем"}). Нажмите для смены темы`}
					data-testid="topbar-theme-switcher-btn"
				>
					<span className="inline-flex items-center gap-1.5">
						<span
							className="w-2.5 h-2.5 rounded-full shrink-0 border"
							style={{
								backgroundColor: dotColor,
								borderColor: "var(--line)",
							}}
							aria-hidden="true"
						/>
						<Icon size={14} className="shrink-0 opacity-75" aria-hidden="true" />
						<span className="truncate" style={{ fontSize: "12px", fontWeight: 600 }}>
							{currentMeta?.shortLabel || label}
						</span>
						<ChevronDown
							size={12}
							className="opacity-50 shrink-0 ml-0.5"
							aria-hidden="true"
						/>
					</span>
				</DenteButton>

				<ThemeSwitcherModal
					isOpen={isModalOpen}
					onClose={() => setIsModalOpen(false)}
				/>
			</>
		);
	}

	if (collapsed) {
		return (
			<>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={() => setIsModalOpen(true)}
					className={`quick-theme-trigger-collapsed group relative ${className}`}
					aria-haspopup="dialog"
					aria-expanded={isModalOpen}
					aria-label={`Тема: ${label}. Нажмите для выбора из 10 тем`}
					title={`Тема: ${label}. Нажмите для выбора из 10 тем`}
					data-testid="quick-theme-trigger-collapsed"
				>
					<span className="relative inline-flex items-center justify-center">
						<Icon size={16} className="opacity-80 group-hover:opacity-100" aria-hidden="true" />
						{/* Micro status dot */}
						<span
							className="absolute bottom-1 right-1 w-2 h-2 rounded-full border"
							style={{
								backgroundColor: dotColor,
								borderColor: "var(--line)",
							}}
							aria-hidden="true"
						/>
					</span>
				</DenteButton>

				<ThemeSwitcherModal
					isOpen={isModalOpen}
					onClose={() => setIsModalOpen(false)}
				/>
			</>
		);
	}

	return (
		<>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				multiline
				fullWidth
				onClick={() => setIsModalOpen(true)}
				className={className}
				aria-haspopup="dialog"
				aria-expanded={isModalOpen}
				aria-label={`Тема оформления: ${label}. Открыть выбор из 10 тем`}
				title={`Тема: ${label} (${currentMeta?.badge || "10 специализированных палитр"}). Нажмите для смены`}
				data-testid="sidebar-theme-switcher-btn"
			>
				<span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", gap: "8px" }}>
					<span className="flex items-center gap-2 min-w-0">
						{/* Noble, quiet color dot without neon glow */}
						<span
							className="w-2.5 h-2.5 rounded-full shrink-0 border"
							style={{
								backgroundColor: dotColor,
								borderColor: "var(--line)",
							}}
							aria-hidden="true"
						/>
						<Icon size={14} className="shrink-0 opacity-70" aria-hidden="true" />
						<span className="truncate" style={{ fontSize: "12px", fontWeight: 600 }}>
							{currentMeta?.shortLabel || label}
						</span>
					</span>

					<ChevronDown
						size={12}
						className="opacity-50 shrink-0 ml-1"
						aria-hidden="true"
					/>
				</span>
			</DenteButton>

			<ThemeSwitcherModal
				isOpen={isModalOpen}
				onClose={() => setIsModalOpen(false)}
			/>
		</>
	);
}
