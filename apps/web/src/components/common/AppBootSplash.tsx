import React from "react";

export interface AppBootSplashProps {
	readonly subtitle?: string | undefined;
}

/**
 * Единый SSOT сплэш-экран загрузки приложения (main.tsx + AppShell.tsx).
 * Inline-safe до загрузки CSS-бандла, 0 тяжёлых иконок, 0 скачков D -> Stethoscope.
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
			style={{
				width: "56px",
				height: "56px",
				borderRadius: "14px",
				background: "var(--primary, #0d9488)",
				color: "#ffffff",
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				fontSize: "20px",
				fontWeight: 800,
			}}
			aria-hidden="true"
		>
			D
		</div>
		<div style={{ fontSize: "24px", fontWeight: 800, letterSpacing: "-0.02em" }}>
			DENTE
		</div>
		<div style={{ fontSize: "14px", fontWeight: 500, color: "var(--ink-muted, #52635e)" }}>
			{subtitle}
		</div>
	</div>
);
