import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { FOCUSABLE_ELEMENTS_SELECTOR, trapTabKey } from "../../hooks/useModalA11y";
import { OVERLAY_PRIORITY, useOverlayEscapeStack } from "../../hooks/useOverlayEscapeStack";
import { useRootInertLock } from "../../hooks/useRootInertLock";
import { triggerHaptic } from "../../native/mobile";
import { DenteButton } from "./DenteButton";
import "./uiPrimitives.css";

export type ResponsiveModalSize = "sm" | "md" | "lg" | "xl" | "studio" | "full";

export interface ResponsiveModalPrimaryAction {
	readonly label: string;
	readonly onClick: () => void;
	readonly loading?: boolean | undefined;
	readonly variant?: "primary" | "destructive" | undefined;
}

export interface ResponsiveModalSurfaceProps {
	readonly open: boolean;
	readonly onClose: () => void;
	readonly title: string;
	readonly mobileTitle?: string | undefined;
	readonly subtitle?: string | undefined;
	readonly size?: ResponsiveModalSize | undefined;
	readonly placement?: "center" | "top" | undefined;
	readonly hideHeader?: boolean | undefined;
	readonly titleId?: string | undefined;
	readonly escapePriority?: number | undefined;
	readonly mobilePresentation?: "bottom-sheet" | "fullscreen-sheet" | undefined;
	readonly headerActions?: React.ReactNode | undefined;
	readonly footer?: React.ReactNode | undefined;
	readonly cancelLabel?: string | undefined;
	readonly primaryAction?: ResponsiveModalPrimaryAction | undefined;
	readonly dirty?: boolean | undefined;
	readonly onSaveDraft?: (() => void) | undefined;
	readonly closeOnBackdrop?: boolean | undefined;
	readonly backHandlerId?: string | undefined;
	readonly onRegisterBackHandler?:
		| ((id: string, handler: () => boolean | void) => () => void)
		| undefined;
	readonly testId?: string | undefined;
	readonly initialFocus?: "auto" | "surface" | "first-input" | undefined;
	readonly disablePortal?: boolean | undefined;
	readonly opaqueBackdrop?: boolean | undefined;
	readonly fillBody?: boolean | undefined;
	readonly inlineMobileHeaderActions?: boolean | undefined;
	readonly hideSubtitleOnMobile?: boolean | undefined;
	readonly children: React.ReactNode;
}

function isMobileModalViewport(): boolean {
	if (typeof window === "undefined") return false;
	const isNarrow =
		typeof window.matchMedia === "function"
			? window.matchMedia("(max-width: 767.98px)").matches
			: window.innerWidth < 768;
	const hasTouchShell =
		typeof document !== "undefined" &&
		document.documentElement?.classList?.contains("mobile-touch-shell") === true;
	return isNarrow || hasTouchShell;
}

const SIZE_CLASSES: Readonly<Record<ResponsiveModalSize, string>> = {
	sm: "max-w-[440px]",
	md: "max-w-[560px]",
	lg: "max-w-[760px]",
	xl: "max-w-[980px]",
	studio: "max-w-[92vw]",
	full: "w-full max-w-none h-[100dvh] max-h-[100dvh] rounded-none border-0 shadow-none",
};

/**
 * Unified responsive modal & mobile BottomSheet surface (Mandates 8d, 8al, 8ze).
 * Guarantees: createPortal(..., document.body), z-[var(--z-studio,100)],
 * unique useId() aria-labelledby, focus-trap + focus restoration, Escape + Android back stack,
 * strictly ONE [X] close button in DOM, and native mobile BottomSheet swipe-to-dismiss.
 */
export const ResponsiveModalSurface: React.FC<ResponsiveModalSurfaceProps> = ({
	open,
	onClose,
	title,
	mobileTitle,
	subtitle,
	size = "md",
	placement = "center",
	hideHeader = false,
	titleId: externalTitleId,
	escapePriority = OVERLAY_PRIORITY.MODAL,
	mobilePresentation = "bottom-sheet",
	headerActions,
	footer,
	cancelLabel = "Отмена",
	primaryAction,
	dirty = false,
	onSaveDraft,
	closeOnBackdrop = true,
	backHandlerId,
	onRegisterBackHandler,
	testId = "dente-modal-surface",
	initialFocus = "auto",
	disablePortal = false,
	opaqueBackdrop = false,
	fillBody = false,
	inlineMobileHeaderActions = false,
	hideSubtitleOnMobile = false,
	children,
}) => {
	const generatedTitleId = useId();
	const titleId = externalTitleId || generatedTitleId;
	const subtitleId = useId();
	const autoBackId = useId();
	const effectiveBackId = backHandlerId || `dente-modal-${autoBackId}`;

	const surfaceRef = useRef<HTMLDivElement | null>(null);
	const previousActiveRef = useRef<HTMLElement | null>(null);
	const focusOptsRef = useRef({
		initialFocus,
		mobilePresentation,
		placement,
		testId,
	});
	focusOptsRef.current = {
		initialFocus,
		mobilePresentation,
		placement,
		testId,
	};
	const touchStartYRef = useRef<number | null>(null);
	const touchDeltaYRef = useRef(0);
	const [showDirtyConfirm, setShowDirtyConfirm] = useState(false);

	useRootInertLock(open && !disablePortal);

	const requestClose = useCallback(() => {
		if (dirty && !showDirtyConfirm) {
			setShowDirtyConfirm(true);
			return;
		}
		setShowDirtyConfirm(false);
		onClose();
	}, [dirty, showDirtyConfirm, onClose]);

	useEffect(() => {
		if (!open) {
			setShowDirtyConfirm(false);
			return;
		}

		previousActiveRef.current =
			document.activeElement instanceof HTMLElement ? document.activeElement : null;

		const prevOverflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";

		const focusTimer = window.setTimeout(() => {
			const surface = surfaceRef.current;
			if (!surface) return;
			const focusOpts = focusOptsRef.current;
			if (focusOpts.initialFocus === "surface") {
				surface.focus({ preventScroll: true });
				return;
			}
			const isMobileSheet =
				isMobileModalViewport() &&
				(focusOpts.mobilePresentation === "bottom-sheet" ||
					focusOpts.mobilePresentation === "fullscreen-sheet") &&
				focusOpts.placement !== "top";
			if (focusOpts.initialFocus === "auto" && isMobileSheet) {
				surface.focus({ preventScroll: true });
				return;
			}
			const autoFocusTarget = surface.querySelector<HTMLElement>("[autofocus]");
			if (autoFocusTarget) {
				autoFocusTarget.focus({ preventScroll: true });
				return;
			}
			const nonCloseTarget = Array.from(
				surface.querySelectorAll<HTMLElement>(FOCUSABLE_ELEMENTS_SELECTOR),
			).find(
				(el) =>
					el.dataset.testid !== `${focusOpts.testId}-close-btn` &&
					el.getAttribute("aria-label") !== "Закрыть" &&
					el.getAttribute("role") !== "tab" &&
					!el.classList.contains("sr-only"),
			);
			if (nonCloseTarget && nonCloseTarget.closest("[data-dente-modal-body='true']")) {
				nonCloseTarget.focus({ preventScroll: true });
			} else {
				surface.focus({ preventScroll: true });
			}
		}, 16);

		return () => {
			window.clearTimeout(focusTimer);
			document.body.style.overflow = prevOverflow;
			const prev = previousActiveRef.current;
			if (prev && prev.isConnected) {
				prev.focus();
			}
		};
	}, [open]);

	useOverlayEscapeStack({
		id: effectiveBackId,
		isOpen: open && !onRegisterBackHandler && !showDirtyConfirm,
		priority: escapePriority,
		onClose: () => {
			if (document.querySelector(".dente-popover-panel")) return false;
			requestClose();
			return true;
		},
	});

	useOverlayEscapeStack({
		id: `${effectiveBackId}-dirty-confirm`,
		isOpen: open && !onRegisterBackHandler && showDirtyConfirm,
		priority: OVERLAY_PRIORITY.SUB_OVERLAY,
		onClose: () => {
			setShowDirtyConfirm(false);
			return true;
		},
	});

	useEffect(() => {
		if (!open) return;

		const unregisterBack = onRegisterBackHandler
			? onRegisterBackHandler(effectiveBackId, () => {
					if (document.querySelector(".dente-popover-panel")) return false;
					requestClose();
					return true;
				})
			: undefined;

		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Tab" && surfaceRef.current) {
				trapTabKey(event, surfaceRef.current, document.activeElement);
			}
		};

		window.addEventListener("keydown", handleKeyDown, false);
		return () => {
			unregisterBack?.();
			window.removeEventListener("keydown", handleKeyDown, false);
		};
	}, [open, effectiveBackId, onRegisterBackHandler, requestClose]);

	const handleTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
		touchStartYRef.current = event.touches[0]?.clientY ?? null;
		touchDeltaYRef.current = 0;
	};

	const handleTouchMove = (event: React.TouchEvent<HTMLDivElement>) => {
		if (touchStartYRef.current === null || !surfaceRef.current) return;
		const y = event.touches[0]?.clientY ?? 0;
		const delta = y - touchStartYRef.current;
		if (delta > 0) {
			touchDeltaYRef.current = delta;
			surfaceRef.current.style.transform = `translateY(${delta}px)`;
		}
	};

	const handleTouchEnd = () => {
		const surface = surfaceRef.current;
		if (surface) {
			if (touchDeltaYRef.current > 96) {
				surface.style.transform = "";
				triggerHaptic("light");
				requestClose();
			} else {
				surface.style.transform = "translateY(0px)";
				surface.style.transition = "transform 180ms cubic-bezier(0.32, 0.72, 0, 1)";
				window.setTimeout(() => {
					if (surfaceRef.current) {
						surfaceRef.current.style.transition = "";
						surfaceRef.current.style.transform = "";
					}
				}, 180);
			}
		}
		touchStartYRef.current = null;
		touchDeltaYRef.current = 0;
	};

	if (!open) return null;

	const hasFooter = showDirtyConfirm || Boolean(footer) || Boolean(primaryAction);

	const modalTree = (
		<div
			data-testid={`${testId}-backdrop`}
			role="presentation"
			onClick={() => {
				if (closeOnBackdrop) requestClose();
			}}
			className={[
				"dente-modal-backdrop fixed inset-0",
				size === "full"
					? "bg-[var(--bg)] p-0 flex items-stretch justify-stretch z-[var(--z-modal-popover,150)]"
					: placement === "top"
						? `${opaqueBackdrop ? "bg-[var(--bg)]" : "bg-black/80 backdrop-blur-[4px]"} flex items-start justify-center pt-[12vh] px-4 max-md:items-start max-md:pt-3 max-md:px-2`
						: `${opaqueBackdrop ? "bg-[var(--bg)]" : "bg-black/80 backdrop-blur-[4px]"} flex items-center justify-center p-4 max-md:items-end max-md:p-0`,
			].join(" ")}
		>
			<div
				ref={surfaceRef}
				role="dialog"
				aria-modal="true"
				aria-labelledby={hideHeader ? undefined : titleId}
				aria-label={hideHeader ? title : undefined}
				aria-describedby={!hideHeader && subtitle ? subtitleId : undefined}
				tabIndex={-1}
				data-testid={testId}
				data-dente-modal-surface="true"
				data-modal-placement={placement}
				onClick={(event) => event.stopPropagation()}
				className={[
					"dente-modal-surface box-border relative w-full flex flex-col overflow-hidden focus:outline-none text-[var(--ink)]",
					size === "full"
						? "bg-[var(--bg)]"
						: "rounded-2xl border border-[var(--line)] bg-[var(--paper)] shadow-2xl",
					size === "full"
						? ""
						: size === "studio"
							? fillBody
								? "h-[88dvh] max-h-[88dvh]"
								: "max-h-[88dvh]"
							: placement === "top"
								? "max-h-[76dvh]"
								: "max-h-[88dvh]",
					size === "full"
						? ""
						: placement === "top"
							? "max-md:w-full max-md:max-w-full max-md:max-h-[72dvh] max-md:rounded-2xl"
							: [
									"max-md:w-full max-md:max-w-full max-md:rounded-t-[24px] max-md:rounded-b-none",
									"max-md:pb-[env(safe-area-inset-bottom,0px)]",
									mobilePresentation === "fullscreen-sheet"
										? "max-md:h-[88dvh] max-md:max-h-[88dvh]"
										: "max-md:max-h-[88dvh]",
								].join(" "),
					SIZE_CLASSES[size],
				].join(" ")}
			>
				{!hideHeader ? (
					<>
						{/* Mobile swipe drag handle */}
						<div
							aria-hidden="true"
							onTouchStart={handleTouchStart}
							onTouchMove={handleTouchMove}
							onTouchEnd={handleTouchEnd}
							className="hidden max-md:flex justify-center pt-3 pb-1 shrink-0 touch-pan-y cursor-grab"
						>
							<div className="w-9 h-1.5 rounded-full bg-[var(--line-strong)] pointer-events-none" />
						</div>

						{/* Responsive modal header: title + [X] share row 1; headerActions wrap cleanly below on <1024px */}
						<div
							className={[
								"min-h-14 py-2.5 px-6 border-b border-[var(--line-strong)] shrink-0 flex items-center justify-between gap-x-3 gap-y-1.5 max-md:gap-x-1.5 max-md:px-4",
								inlineMobileHeaderActions ? "flex-wrap max-md:flex-nowrap max-md:py-1.5" : "flex-wrap",
							].join(" ")}
						>
							<div
								className={[
									"flex-1 order-1",
									inlineMobileHeaderActions ? "min-w-0 max-sm:min-w-0 sm:min-w-[200px]" : "min-w-[200px] max-md:min-w-0",
								].join(" ")}
							>
								<h2
									id={titleId}
									className="m-0 text-base max-md:text-[15px] font-semibold leading-snug text-[var(--ink)] break-words"
								>
									{mobileTitle ? (
										<>
											<span className="max-md:hidden">{title}</span>
											<span className="hidden max-md:inline">{mobileTitle}</span>
										</>
									) : (
										title
									)}
								</h2>
								{subtitle ? (
									<p
										id={subtitleId}
										className={[
											"m-0 text-xs leading-4 text-[var(--ink-muted)] break-words",
											hideSubtitleOnMobile ? "max-md:hidden" : "",
										]
											.filter(Boolean)
											.join(" ")}
									>
										{subtitle}
									</p>
								) : null}
							</div>

							{headerActions ? (
								<div
									className={[
										"flex items-center shrink-0 order-2",
										inlineMobileHeaderActions
											? "gap-0.5 flex-nowrap max-sm:order-2 max-sm:w-auto max-sm:pt-0 sm:max-lg:order-3 sm:max-lg:basis-full sm:max-lg:w-full sm:max-lg:min-w-0 sm:max-lg:flex-wrap sm:max-lg:pt-1.5"
											: "gap-2 flex-wrap max-lg:order-3 max-lg:basis-full max-lg:w-full max-lg:min-w-0 max-lg:pt-1.5",
									].join(" ")}
								>
									{headerActions}
								</div>
							) : null}

							<button
								type="button"
								aria-label="Закрыть"
								data-testid={`${testId}-close-btn`}
								onClick={requestClose}
								className={[
									"dente-ui-control appearance-none border-0 bg-transparent inline-flex items-center justify-center shrink-0 order-3 w-8 h-8 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)] cursor-pointer transition-colors",
									inlineMobileHeaderActions ? "max-sm:order-3 sm:max-lg:order-2" : "max-lg:order-2",
								].join(" ")}
							>
								<X className="w-4 h-4 shrink-0" strokeWidth={1.75} />
							</button>
						</div>
					</>
				) : null}

				{/* Scrollable modal body */}
				<div
					data-dente-modal-body="true"
					className={
						hideHeader || fillBody
							? fillBody
								? "px-4 py-2.5 flex flex-col flex-1 min-h-0 overflow-hidden max-md:px-3 max-md:py-2"
								: "flex flex-col flex-1 min-h-0 overflow-hidden"
							: size === "studio"
								? "px-4 py-2.5 overflow-y-auto space-y-2 flex-1 min-h-0 overscroll-contain max-md:px-3 max-md:py-2"
								: "p-6 overflow-y-auto space-y-4 flex-1 min-h-0 overscroll-contain max-md:p-4"
					}
				>
					{children}
				</div>

				{/* Standard h-16 footer: Cancel on the left of single Primary CTA */}
				{hasFooter ? (
					<div className="modal-footer relative z-20 min-h-[64px] px-6 py-3 border-t border-[var(--line-strong)] bg-[var(--paper)] flex flex-wrap items-center justify-end gap-3 shrink-0 max-md:px-4">
						{showDirtyConfirm ? (
							<div className="flex flex-wrap items-center justify-between gap-2 w-full min-w-0">
								<span className="text-xs font-medium text-[var(--warn-fg)]">
									Есть несохранённые изменения
								</span>
								<div className="flex items-center gap-2 shrink-0">
									<DenteButton
										variant="secondary"
										size="md"
										onClick={() => {
											setShowDirtyConfirm(false);
											onClose();
										}}
									>
										Выйти без сохранения
									</DenteButton>
									{onSaveDraft ? (
										<DenteButton
											variant="primary"
											size="md"
											onClick={() => {
												onSaveDraft();
												setShowDirtyConfirm(false);
											}}
										>
											Сохранить
										</DenteButton>
									) : (
										<DenteButton
											variant="primary"
											size="md"
											onClick={() => setShowDirtyConfirm(false)}
										>
											Вернуться
										</DenteButton>
									)}
								</div>
							</div>
						) : footer ? (
							footer
						) : primaryAction ? (
							<>
								<DenteButton
									variant="secondary"
									size="md"
									onClick={requestClose}
								>
									{cancelLabel}
								</DenteButton>
								<DenteButton
									variant={primaryAction.variant ?? "primary"}
									size="md"
									loading={primaryAction.loading}
									onClick={primaryAction.onClick}
								>
									{primaryAction.label}
								</DenteButton>
							</>
						) : null}
					</div>
				) : null}
			</div>
		</div>
	);

	return !disablePortal && typeof document !== "undefined"
		? createPortal(modalTree, document.body)
		: modalTree;
};
