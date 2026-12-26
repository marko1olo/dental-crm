import React, { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { FOCUSABLE_ELEMENTS_SELECTOR, trapTabKey } from "../../hooks/useModalA11y";
import { OVERLAY_PRIORITY, useOverlayEscapeStack } from "../../hooks/useOverlayEscapeStack";
import "./uiPrimitives.css";

export interface DenteDrawerProps {
	readonly open: boolean;
	readonly onClose: () => void;
	readonly title: string;
	readonly subtitle?: string | undefined;
	readonly side?: "right" | "left" | undefined;
	readonly widthPx?: number | undefined;
	readonly panelClassName?: string | undefined;
	readonly headerActions?: React.ReactNode | undefined;
	/** Embedded 380px panel mode (e.g. EMR template sidebar) without portal overlay on desktop */
	readonly embedded?: boolean | undefined;
	readonly footer?: React.ReactNode | undefined;
	readonly testId?: string | undefined;
	readonly children: React.ReactNode;
}

/**
 * 380px side drawer on desktop (`createPortal` overlay or embedded panel) and BottomSheet on <=768px.
 * Replaces nested modal-on-modal patterns (Max Modal Depth = 1).
 */
export const DenteDrawer: React.FC<DenteDrawerProps> = ({
	open,
	onClose,
	title,
	subtitle,
	side = "right",
	widthPx = 380,
	panelClassName,
	headerActions,
	embedded = false,
	footer,
	testId = "dente-drawer",
	children,
}) => {
	const titleId = useId();
	const subtitleId = useId();
	const backId = useId();
	const panelRef = useRef<HTMLDivElement | null>(null);
	const previousActiveRef = useRef<HTMLElement | null>(null);

	useOverlayEscapeStack({
		id: `dente-drawer-${backId}`,
		isOpen: open && !embedded,
		priority: OVERLAY_PRIORITY.DRAWER,
		onClose: () => {
			if (document.querySelector(".dente-popover-panel")) return false;
			onClose();
			return true;
		},
	});

	useEffect(() => {
		if (!open || embedded) return;

		previousActiveRef.current =
			document.activeElement instanceof HTMLElement ? document.activeElement : null;

		const focusTimer = window.setTimeout(() => {
			const panel = panelRef.current;
			if (!panel) return;
			const first = panel.querySelector<HTMLElement>(FOCUSABLE_ELEMENTS_SELECTOR);
			if (first) first.focus();
			else panel.focus();
		}, 16);

		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Tab" && panelRef.current) {
				trapTabKey(event, panelRef.current, document.activeElement);
			}
		};

		window.addEventListener("keydown", handleKeyDown, false);
		return () => {
			window.clearTimeout(focusTimer);
			window.removeEventListener("keydown", handleKeyDown, false);
			const prev = previousActiveRef.current;
			if (prev && prev.isConnected) {
				prev.focus();
			}
		};
	}, [open, embedded]);

	if (!open) return null;

	const headerNode = (
		<div className="h-14 px-4 border-b border-[var(--line-strong)] shrink-0 flex items-center justify-between gap-3">
			<div className="min-w-0 flex-1">
				<h2
					id={titleId}
					className="m-0 text-sm sm:text-base font-semibold leading-snug text-[var(--ink)] truncate"
				>
					{title}
				</h2>
				{subtitle ? (
					<p
						id={subtitleId}
						className="m-0 text-xs leading-4 text-[var(--ink-muted)] truncate"
					>
						{subtitle}
					</p>
				) : null}
			</div>
			<div className="flex flex-wrap items-center justify-end gap-1 shrink-0">
				{headerActions}
				<button
					type="button"
					aria-label="Закрыть"
					data-testid={`${testId}-close-btn`}
					onClick={onClose}
					className="dente-ui-control appearance-none border-0 bg-transparent inline-flex items-center justify-center w-8 h-8 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)] cursor-pointer transition-colors"
				>
					<X className="w-4 h-4 shrink-0" strokeWidth={1.75} />
				</button>
			</div>
		</div>
	);

	if (embedded) {
		return (
			<aside
				aria-labelledby={titleId}
				aria-describedby={subtitle ? subtitleId : undefined}
				data-testid={testId}
				style={{ width: widthPx }}
				className={[
					"shrink-0 bg-[var(--paper)] text-[var(--ink)] flex flex-col min-h-0 max-w-full",
					side === "left"
						? "border-r border-[var(--line)]"
						: "border-l border-[var(--line)]",
				].join(" ")}
			>
				{headerNode}
				<div className="p-4 overflow-y-auto space-y-3 flex-1 min-h-0">{children}</div>
				{footer ? (
					<div className="modal-footer p-4 border-t border-[var(--line-strong)] bg-[var(--paper-soft)] shrink-0">
						{footer}
					</div>
				) : null}
			</aside>
		);
	}

	const drawerTree = (
		<div
			data-testid={`${testId}-backdrop`}
			role="presentation"
			onClick={onClose}
			className={[
				"dente-drawer-backdrop fixed inset-0 bg-black/40",
				"flex items-stretch",
				side === "left" ? "justify-start" : "justify-end",
				"max-md:items-end max-md:justify-center",
			].join(" ")}
		>
			<div
				ref={panelRef}
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
				aria-describedby={subtitle ? subtitleId : undefined}
				tabIndex={-1}
				data-testid={testId}
				onClick={(event) => event.stopPropagation()}
				className={[
					"box-border bg-[var(--paper)] text-[var(--ink)] shadow-2xl flex flex-col overflow-hidden max-w-[100vw]",
					panelClassName ?? "w-[380px]",
					"h-full border-[var(--line)]",
					side === "left"
						? "dente-drawer-panel--left border-r"
						: "dente-drawer-panel border-l",
					"max-md:w-full max-md:h-auto max-md:max-h-[90dvh] max-md:border-l-0 max-md:border-r-0 max-md:border-t",
					"max-md:rounded-t-[24px] max-md:pb-[env(safe-area-inset-bottom,0px)]",
				].join(" ")}
			>
				<div
					aria-hidden="true"
					className="hidden max-md:flex justify-center pt-3 pb-1 shrink-0"
				>
					<div className="w-9 h-1.5 rounded-full bg-[var(--line-strong)] pointer-events-none" />
				</div>
				{headerNode}
				<div className="p-4 overflow-y-auto space-y-3 flex-1 min-h-0 overscroll-contain">
					{children}
				</div>
				{footer ? (
					<div className="modal-footer relative z-10 px-4 py-3 border-t border-[var(--line-strong)] bg-[var(--paper)] flex items-center justify-end gap-2 shrink-0 max-md:flex-col-reverse max-md:items-stretch max-md:gap-2.5 max-md:pb-[max(16px,env(safe-area-inset-bottom,16px))]">
						{footer}
					</div>
				) : null}
			</div>
		</div>
	);

	return typeof document !== "undefined"
		? createPortal(drawerTree, document.body)
		: drawerTree;
};
