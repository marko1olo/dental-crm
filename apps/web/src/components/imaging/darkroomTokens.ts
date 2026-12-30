import type React from "react";

export type DarkroomTokenScope = React.CSSProperties & { [key: `--${string}`]: string };

/**
 * Canonical emerald-graphite Darkroom clear color for WebGL 3D viewports.
 * Matches `--palette-graphite-950` (#0b1110) in `styles/layers/01-tokens.css`.
 */
export const DARKROOM_CLEAR_COLOR_HEX = 0x0b1110;

/**
 * Canonical emerald-graphite Darkroom CSS variable scope shared across
 * imaging viewers, modals, toolbars, and side drawers so surfaces stay
 * high-contrast (>= 4.5:1) and free of light-mode bleed or blue-slate hexes.
 */
export const DARKROOM_TOKEN_SCOPE: DarkroomTokenScope = {
	"--bg": "var(--palette-graphite-950)",
	"--surface": "var(--palette-graphite-950)",
	"--paper": "var(--palette-graphite-900)",
	"--paper-soft": "var(--palette-graphite-800)",
	"--paper-strong": "var(--palette-graphite-850)",
	"--glass-border": "rgba(150, 180, 172, 0.22)",
	"--ink": "var(--palette-graphite-100)",
	"--ink-2": "var(--palette-graphite-200)",
	"--ink-muted": "var(--palette-graphite-300)",
	"--muted": "var(--palette-graphite-300)",
	"--line": "rgba(150, 180, 172, 0.22)",
	"--line-strong": "rgba(150, 180, 172, 0.34)",
	"--primary": "var(--palette-teal-700)",
	"--primary-fg": "#ffffff",
	"--primary-text": "var(--palette-teal-300)",
	"--teal-text": "var(--palette-teal-300)",
	"--teal-soft": "rgba(45, 212, 191, 0.16)",
	"--teal-surface": "rgba(45, 212, 191, 0.1)",
	"--warning": "#fbbf24",
	"--warning-soft": "rgba(251, 191, 36, 0.14)",
	"--warn-fg": "#fbbf24",
	"--warn-bg": "rgba(251, 191, 36, 0.14)",
	"--danger": "#fca5a5",
	"--danger-soft": "rgba(248, 113, 113, 0.15)",
	"--bad-fg": "#fca5a5",
	"--bad-bg": "rgba(248, 113, 113, 0.15)",
	"--ok-fg": "#4ade80",
	"--ok-bg": "rgba(74, 222, 128, 0.14)",
};
