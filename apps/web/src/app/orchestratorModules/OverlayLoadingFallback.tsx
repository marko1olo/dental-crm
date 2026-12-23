import React from "react";

export interface OverlayLoadingFallbackProps {
	readonly label?: string | undefined;
}

/**
 * Каноническая лёгкая неблокирующая плашка загрузки для ленивых модалок, шторок и студий.
 * Без белой вспышки, без блокировки интерфейса, без тяжёлых зависимостей.
 */
export const OverlayLoadingFallback: React.FC<OverlayLoadingFallbackProps> = ({
	label = "Открытие раздела…",
}) => (
	<div
		className="pointer-events-none fixed top-0 left-1/2 -translate-x-1/2 z-[var(--z-modal-overlay,110)] pt-2"
		data-testid="orchestrator-loading-fallback"
		role="status"
		aria-live="polite"
	>
		<div className="px-4 py-1.5 rounded-full bg-[var(--paper)] border border-[var(--line-strong)] text-xs font-medium text-[var(--ink)] shadow-md flex items-center gap-2">
			<span
				aria-hidden="true"
				className="inline-block w-3.5 h-3.5 rounded-full border-2 border-[var(--primary)] border-t-transparent animate-spin shrink-0"
			/>
			<span>{label}</span>
		</div>
	</div>
);

/**
 * Лёгкий zero-CLS скелетон загрузки для ленивых вкладок и рабочих панелей.
 * Без GPU-блюра, без белых вспышек в Dark Mode, на семантических токенах.
 */
export const InlinePanelLoadingFallback: React.FC<OverlayLoadingFallbackProps> = ({
	label = "Загрузка раздела…",
}) => (
	<div
		className="w-full min-h-[160px] rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] p-4 flex flex-col justify-between gap-3 box-border"
		data-testid="inline-panel-loading-fallback"
		role="status"
		aria-live="polite"
	>
		<div className="flex items-center gap-2.5 text-xs font-medium text-[var(--ink-muted)]">
			<span
				aria-hidden="true"
				className="inline-block w-3.5 h-3.5 rounded-full border-2 border-[var(--primary)] border-t-transparent animate-spin shrink-0"
			/>
			<span>{label}</span>
		</div>
		<div aria-hidden="true" className="space-y-2.5">
			<div className="h-3.5 w-2/5 rounded-md bg-[var(--line)]" />
			<div className="h-3 w-full rounded-md bg-[var(--line)] opacity-75" />
			<div className="h-3 w-4/5 rounded-md bg-[var(--line)] opacity-60" />
		</div>
	</div>
);
