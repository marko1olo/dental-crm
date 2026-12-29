import React from "react";

export interface AppBootSplashProps {
	readonly subtitle?: string | undefined;
}

/**
 * Единый SSOT сплэш-экран загрузки приложения (main.tsx + AppShell.tsx).
 * Inline-safe до загрузки CSS-бандла, 0 тяжёлых иконок, 0 скачков формы.
 */
export const AppBootSplash: React.FC<AppBootSplashProps> = ({
	subtitle = "Подготовка рабочего места",
}) => (
	<div
		data-testid="app-boot-splash"
		className="boot-state"
		role="status"
		aria-live="polite"
		style={{
			minHeight: "100dvh",
			width: "100%",
			display: "flex",
			flexDirection: "column",
			alignItems: "center",
			justifyContent: "center",
			gap: "12px",
			padding: "24px",
			textAlign: "center",
			boxSizing: "border-box",
			background: "var(--bg, var(--paper, #f7faf9))",
			color: "var(--ink, #111827)",
			fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
		}}
	>
		<div
			className="boot-logo-box"
			style={{
				width: "56px",
				height: "56px",
				borderRadius: "14px",
				background: "var(--paper-soft, rgba(13, 148, 136, 0.12))",
				borderWidth: "1px",
				borderStyle: "solid",
				borderColor: "var(--line, rgba(13, 148, 136, 0.25))",
				color: "var(--primary, #0d9488)",
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
			}}
			aria-hidden="true"
		>
			<svg
				className="boot-logo"
				viewBox="0 0 24 24"
				width="32"
				height="32"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
				strokeLinejoin="round"
				aria-hidden="true"
			>
				<path d="M4.8 2.3A.3.3 0 1 0 5 2H4a2 2 0 0 0-2 2v5a6 6 0 0 0 6 6v0a6 6 0 0 0 6-6V4a2 2 0 0 0-2-2h-1a.2.2 0 1 0 .3.3" />
				<path d="M8 15v1a6 6 0 0 0 6 6v0a6 6 0 0 0 6-6v-4" />
				<circle cx="20" cy="10" r="2" />
			</svg>
		</div>
		<div className="boot-title" style={{ fontSize: "24px", fontWeight: 800, letterSpacing: "-0.02em" }}>
			Dental CRM
		</div>
		<div className="boot-subtitle" style={{ fontSize: "14px", fontWeight: 500, color: "var(--ink-muted, #52635e)" }}>
			{subtitle}
		</div>
	</div>
);
