import React, {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import {
	useHotkeyScope,
	useRegisterHotkeys,
} from "../../lib/hotkeys/HotkeyScopeRegistry";
import { OVERLAY_PRIORITY, useOverlayEscapeStack } from "../../hooks/useOverlayEscapeStack";
import { triggerHaptic } from "../../native/mobile";

export interface DenteContextMenuItem {
	readonly id: string;
	readonly label: string;
	readonly icon?: React.ReactNode | undefined;
	readonly shortcutHint?: string | undefined;
	readonly destructive?: boolean | undefined;
	readonly disabled?: boolean | undefined;
	readonly dividerBefore?: boolean | undefined;
	readonly onSelect: () => void;
	readonly testId?: string | undefined;
}

export interface DenteContextMenuPoint {
	readonly x: number;
	readonly y: number;
}

export interface DenteContextMenuProps {
	readonly open: boolean;
	readonly anchorPoint: DenteContextMenuPoint | null;
	readonly items: readonly DenteContextMenuItem[];
	readonly onClose: () => void;
	readonly title?: string | undefined;
	readonly testId?: string | undefined;
}

const VIEWPORT_MARGIN_PX = 8;

export function computeContextMenuCoordinates(
	anchor: DenteContextMenuPoint,
	menuWidth: number,
	menuHeight: number,
	viewportWidth: number,
	viewportHeight: number,
): DenteContextMenuPoint {
	let left = anchor.x;
	let top = anchor.y;

	if (left + menuWidth + VIEWPORT_MARGIN_PX > viewportWidth) {
		left = Math.max(VIEWPORT_MARGIN_PX, anchor.x - menuWidth);
	}
	if (top + menuHeight + VIEWPORT_MARGIN_PX > viewportHeight) {
		top = Math.max(VIEWPORT_MARGIN_PX, anchor.y - menuHeight);
	}
	left = Math.max(
		VIEWPORT_MARGIN_PX,
		Math.min(left, Math.max(VIEWPORT_MARGIN_PX, viewportWidth - menuWidth - VIEWPORT_MARGIN_PX)),
	);
	top = Math.max(
		VIEWPORT_MARGIN_PX,
		Math.min(top, Math.max(VIEWPORT_MARGIN_PX, viewportHeight - menuHeight - VIEWPORT_MARGIN_PX)),
	);

	return { x: left, y: top };
}

/**
 * Контекстное меню (F11-C Craft Base):
 * - Портал в document.body поверх backdrop-filter контейнеров;
 * - Автоматический разворот у правого/нижнего края экрана;
 * - Управление клавиатурой (Esc / ↑ / ↓ / Enter) через HotkeyScopeRegistry;
 * - На мобильных — тач-цели >=44px.
 */
export const DenteContextMenu: React.FC<DenteContextMenuProps> = ({
	open,
	anchorPoint,
	items,
	onClose,
	title,
	testId = "dente-context-menu",
}) => {
	const menuRef = useRef<HTMLDivElement | null>(null);
	const [coords, setCoords] = useState<DenteContextMenuPoint>(() => anchorPoint ?? { x: 16, y: 16 });
	const [activeIndex, setActiveIndex] = useState(0);

	const enabledItems = items.filter((item) => !item.disabled);

	useHotkeyScope("modal", open, "context-menu");

	useOverlayEscapeStack({
		id: `dente-context-menu-${testId}`,
		isOpen: open,
		priority: OVERLAY_PRIORITY.MENU,
		onClose,
	});

	useRegisterHotkeys(
		[
			{
				id: "context-menu-down",
				combo: "arrowdown",
				scope: "modal",
				priority: 20,
				allowInInputs: true,
				handler: () => {
					if (items.length === 0) return false;
					setActiveIndex((prev) => (prev + 1) % items.length);
					return true;
				},
			},
			{
				id: "context-menu-up",
				combo: "arrowup",
				scope: "modal",
				priority: 20,
				allowInInputs: true,
				handler: () => {
					if (items.length === 0) return false;
					setActiveIndex((prev) => (prev <= 0 ? items.length - 1 : prev - 1));
					return true;
				},
			},
			{
				id: "context-menu-enter",
				combo: "enter",
				scope: "modal",
				priority: 20,
				allowInInputs: true,
				handler: () => {
					const chosen = items[activeIndex] ?? enabledItems[0];
					if (!chosen || chosen.disabled) return false;
					onClose();
					chosen.onSelect();
					return true;
				},
			},
		],
		open,
	);

	useEffect(() => {
		if (!open) return;
		const firstEnabled = items.findIndex((i) => !i.disabled);
		setActiveIndex(firstEnabled >= 0 ? firstEnabled : 0);
	}, [open, items]);

	useLayoutEffect(() => {
		if (!open || !anchorPoint || typeof window === "undefined") return;
		const rect = menuRef.current?.getBoundingClientRect();
		const width = rect?.width && rect.width > 0 ? rect.width : 240;
		const height = rect?.height && rect.height > 0 ? rect.height : Math.max(120, items.length * 40 + 16);
		setCoords(
			computeContextMenuCoordinates(
				anchorPoint,
				width,
				height,
				window.innerWidth,
				window.innerHeight,
			),
		);
	}, [open, anchorPoint, items.length]);

	useEffect(() => {
		if (!open || typeof document === "undefined") return;
		const handleOutside = (event: MouseEvent | TouchEvent) => {
			const target = event.target as Node | null;
			if (menuRef.current && target && menuRef.current.contains(target)) {
				return;
			}
			onClose();
		};
		const handleScroll = () => onClose();
		document.addEventListener("mousedown", handleOutside, true);
		document.addEventListener("touchstart", handleOutside, { passive: true, capture: true });
		window.addEventListener("scroll", handleScroll, true);
		return () => {
			document.removeEventListener("mousedown", handleOutside, true);
			document.removeEventListener("touchstart", handleOutside, true);
			window.removeEventListener("scroll", handleScroll, true);
		};
	}, [open, onClose]);

	if (!open || !anchorPoint) return null;

	const menuNode = (
		<div
			ref={menuRef}
			role="menu"
			data-testid={testId}
			style={{
				position: "fixed",
				left: `${coords.x}px`,
				top: `${coords.y}px`,
			}}
			onClick={(e) => e.stopPropagation()}
			onContextMenu={(e) => e.preventDefault()}
			className="dente-popover-panel z-[150] min-w-[228px] max-w-[300px] rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] shadow-2xl p-1.5 space-y-0.5 animate-in fade-in zoom-in-95 duration-100"
		>
			{title && (
				<div className="px-2.5 py-1.5 text-xs font-semibold text-[var(--ink-muted)] border-b border-[var(--line)] mb-1 truncate">
					{title}
				</div>
			)}

			{items.map((item, idx) => (
				<React.Fragment key={item.id}>
					{item.dividerBefore && (
						<div className="my-1 border-t border-[var(--line)]" role="separator" />
					)}
					<button
						type="button"
						role="menuitem"
						disabled={item.disabled}
						data-testid={item.testId ?? `context-menu-item-${item.id}`}
						onMouseEnter={() => setActiveIndex(idx)}
						onClick={(e) => {
							e.stopPropagation();
							if (item.disabled) return;
							onClose();
							item.onSelect();
						}}
						className={`w-full text-left px-2.5 h-8 min-h-[32px] max-md:min-h-[44px] max-md:h-11 rounded-lg border-0 appearance-none flex items-center justify-between gap-2 text-xs max-md:text-sm font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
							item.destructive
								? "bg-transparent text-[var(--bad-fg)] hover:bg-[var(--bad-bg)]"
								: idx === activeIndex
									? "bg-[var(--paper-soft)] text-[var(--ink)]"
									: "bg-transparent text-[var(--ink)] hover:bg-[var(--paper-soft)]"
						}`}
					>
						<span className="flex items-center gap-2 min-w-0">
							{item.icon && (
								<span className="w-4 h-4 shrink-0 inline-flex items-center justify-center [&>svg]:w-4 [&>svg]:h-4">
									{item.icon}
								</span>
							)}
							<span className="truncate">{item.label}</span>
						</span>
						{item.shortcutHint && (
							<kbd className="px-1.5 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-xs font-mono text-[var(--ink-muted)] shrink-0">
								{item.shortcutHint}
							</kbd>
						)}
					</button>
				</React.Fragment>
			))}
		</div>
	);

	if (typeof document !== "undefined") {
		return createPortal(menuNode, document.body);
	}
	return menuNode;
};

export interface UseContextMenuTriggerResult {
	readonly isOpen: boolean;
	readonly anchorPoint: DenteContextMenuPoint | null;
	readonly openAt: (x: number, y: number) => void;
	readonly close: () => void;
	readonly triggerProps: {
		onContextMenu: (e: React.MouseEvent) => void;
		onTouchStart: (e: React.TouchEvent) => void;
		onTouchMove: (e: React.TouchEvent) => void;
		onTouchEnd: () => void;
		onTouchCancel: () => void;
	};
}

/**
 * Хук правого клика (ПК) и долгого удержания 450мс (мобайл) для DenteContextMenu.
 */
export function useContextMenuTrigger(longPressDelayMs = 450): UseContextMenuTriggerResult {
	const [isOpen, setIsOpen] = useState(false);
	const [anchorPoint, setAnchorPoint] = useState<DenteContextMenuPoint | null>(null);
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const touchStartRef = useRef<DenteContextMenuPoint | null>(null);

	const clearTimer = useCallback(() => {
		if (timerRef.current) {
			clearTimeout(timerRef.current);
			timerRef.current = null;
		}
	}, []);

	useEffect(() => clearTimer, [clearTimer]);

	const openAt = useCallback((x: number, y: number) => {
		setAnchorPoint({ x, y });
		setIsOpen(true);
	}, []);

	const close = useCallback(() => {
		setIsOpen(false);
	}, []);

	const onContextMenu = useCallback(
		(e: React.MouseEvent) => {
			e.preventDefault();
			e.stopPropagation();
			openAt(e.clientX, e.clientY);
		},
		[openAt],
	);

	const onTouchStart = useCallback(
		(e: React.TouchEvent) => {
			clearTimer();
			const touch = e.touches[0];
			if (!touch) return;
			const startX = touch.clientX;
			const startY = touch.clientY;
			touchStartRef.current = { x: startX, y: startY };
			timerRef.current = setTimeout(() => {
				triggerHaptic("light");
				openAt(startX, startY);
			}, longPressDelayMs);
		},
		[clearTimer, longPressDelayMs, openAt],
	);

	const onTouchMove = useCallback(
		(e: React.TouchEvent) => {
			if (!touchStartRef.current || !timerRef.current) return;
			const touch = e.touches[0];
			if (!touch) return;
			const dx = touch.clientX - touchStartRef.current.x;
			const dy = touch.clientY - touchStartRef.current.y;
			if (Math.hypot(dx, dy) > 10) {
				clearTimer();
			}
		},
		[clearTimer],
	);

	return {
		isOpen,
		anchorPoint,
		openAt,
		close,
		triggerProps: {
			onContextMenu,
			onTouchStart,
			onTouchMove,
			onTouchEnd: clearTimer,
			onTouchCancel: clearTimer,
		},
	};
}
