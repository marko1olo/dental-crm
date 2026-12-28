import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileSignature, Lock, MoreHorizontal, Printer, Send } from "lucide-react";
import { OVERLAY_PRIORITY, pushModalBackHandler } from "../../../native/mobile/modalBackStack";
import { DenteButton } from "../../ui/DenteButton";

export interface StudioHeaderMoreMenuProps {
	readonly handleExportPdf: () => void;
	readonly onOpenSignature?: (() => void) | undefined;
	readonly onSendTelegramFollowup?: (() => void) | undefined;
	readonly isSendingTelegram?: boolean | undefined;
	readonly onTogglePriceFreeze?: (() => void) | undefined;
	readonly isPriceFrozen?: boolean | undefined;
	readonly priceFrozenUntilLabel?: string | null | undefined;
}

export interface StudioMoreMenuRect {
	readonly top: number;
	readonly left: number;
	readonly width: number;
}

const MENU_WIDTH_PX = 220;
const MENU_EDGE_MARGIN_PX = 8;
const MENU_TRIGGER_GAP_PX = 6;
const DEFAULT_MENU_HEIGHT_PX = 180;

/**
 * Computes clamped portal coordinates for the overflow menu.
 * Automatically flips upward above the trigger when opening downward would overflow the viewport bottom.
 */
export function computeClampedPopoverPosition(params: {
	readonly triggerTop: number;
	readonly triggerBottom: number;
	readonly triggerRight: number;
	readonly viewportWidth: number;
	readonly viewportHeight: number;
	readonly menuHeight?: number | undefined;
	readonly menuWidth?: number | undefined;
}): StudioMoreMenuRect {
	const width = params.menuWidth ?? MENU_WIDTH_PX;
	const height =
		params.menuHeight && Number.isFinite(params.menuHeight) && params.menuHeight > 0
			? params.menuHeight
			: DEFAULT_MENU_HEIGHT_PX;
	const left = Math.max(
		MENU_EDGE_MARGIN_PX,
		Math.min(params.viewportWidth - width - MENU_EDGE_MARGIN_PX, params.triggerRight - width),
	);
	const spaceBelow = params.viewportHeight - MENU_EDGE_MARGIN_PX - (params.triggerBottom + MENU_TRIGGER_GAP_PX);
	const top =
		spaceBelow < height
			? Math.max(MENU_EDGE_MARGIN_PX, params.triggerTop - height - MENU_TRIGGER_GAP_PX)
			: Math.max(
					MENU_EDGE_MARGIN_PX,
					Math.min(
						params.viewportHeight - height - MENU_EDGE_MARGIN_PX,
						params.triggerBottom + MENU_TRIGGER_GAP_PX,
					),
				);
	return { top, left, width };
}

export const StudioHeaderMoreMenu: React.FC<StudioHeaderMoreMenuProps> = ({
	handleExportPdf,
	onOpenSignature,
	onSendTelegramFollowup,
	isSendingTelegram = false,
	onTogglePriceFreeze,
	isPriceFrozen = false,
	priceFrozenUntilLabel,
}) => {
	const moreMenuId = useId();
	const [isMoreOpen, setIsMoreOpen] = useState(false);
	const [moreMenuPos, setMoreMenuPos] = useState<StudioMoreMenuRect | null>(null);
	const moreTriggerRef = useRef<HTMLButtonElement | null>(null);
	const moreMenuRef = useRef<HTMLDivElement | null>(null);

	const updateMoreMenuPos = useCallback(() => {
		const trigger = moreTriggerRef.current;
		if (!trigger || typeof window === "undefined") return;
		const rect = trigger.getBoundingClientRect();
		const measuredHeight = moreMenuRef.current?.offsetHeight || DEFAULT_MENU_HEIGHT_PX;
		setMoreMenuPos(
			computeClampedPopoverPosition({
				triggerTop: rect.top,
				triggerBottom: rect.bottom,
				triggerRight: rect.right,
				viewportWidth: window.innerWidth,
				viewportHeight: window.innerHeight,
				menuHeight: measuredHeight,
			}),
		);
	}, []);

	useLayoutEffect(() => {
		if (!isMoreOpen) return;
		updateMoreMenuPos();
		// Re-measure once mounted portal ref has real offsetHeight
		const rafId = typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
			? window.requestAnimationFrame(() => updateMoreMenuPos())
			: null;
		return () => {
			if (rafId !== null && typeof window !== "undefined") {
				window.cancelAnimationFrame(rafId);
			}
		};
	}, [isMoreOpen, updateMoreMenuPos]);

	useEffect(() => {
		if (!isMoreOpen) return;
		const handleReposition = () => updateMoreMenuPos();
		const handlePointerDown = (event: MouseEvent) => {
			const target = event.target;
			if (!(target instanceof Node)) return;
			if (moreTriggerRef.current?.contains(target) || moreMenuRef.current?.contains(target)) {
				return;
			}
			setIsMoreOpen(false);
		};
		const unregisterBack = pushModalBackHandler(
			`studio-header-more-${moreMenuId}`,
			() => {
				setIsMoreOpen(false);
				moreTriggerRef.current?.focus();
				return true;
			},
			OVERLAY_PRIORITY.POPOVER,
		);
		window.addEventListener("resize", handleReposition);
		window.addEventListener("scroll", handleReposition, true);
		document.addEventListener("mousedown", handlePointerDown);
		return () => {
			unregisterBack();
			window.removeEventListener("resize", handleReposition);
			window.removeEventListener("scroll", handleReposition, true);
			document.removeEventListener("mousedown", handlePointerDown);
		};
	}, [isMoreOpen, moreMenuId, updateMoreMenuPos]);

	const moreTriggerVisibilityClass = onSendTelegramFollowup
		? "min-[1400px]:!hidden"
		: onOpenSignature
			? "lg:!hidden"
			: "sm:!hidden";

	const moreMenuPopover =
		isMoreOpen && moreMenuPos ? (
			<div
				ref={moreMenuRef}
				id={moreMenuId}
				role="menu"
				aria-label="Дополнительные действия плана лечения"
				data-testid="studio-header-more-menu"
				style={{
					position: "fixed",
					top: moreMenuPos.top,
					left: moreMenuPos.left,
					width: moreMenuPos.width,
				}}
				className="z-[110] rounded-xl border border-[var(--line)] bg-[var(--paper-strong)] text-[var(--ink)] shadow-xl p-1.5 flex flex-col gap-1"
			>
				{onTogglePriceFreeze ? (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						role="menuitem"
						onClick={() => {
							setIsMoreOpen(false);
							onTogglePriceFreeze();
						}}
						data-testid="studio-more-price-freeze-btn"
						className="sm:!hidden !w-full !justify-start min-h-[44px] px-3 py-2 text-sm font-medium text-[var(--ink)]"
						leftIcon={<Lock className={`w-4 h-4 shrink-0 ${isPriceFrozen ? "text-[var(--primary-text)]" : "text-[var(--ink-muted)]"}`} />}
					>
						{isPriceFrozen && priceFrozenUntilLabel
							? `Фиксация до ${priceFrozenUntilLabel}`
							: "Фиксация цены"}
					</DenteButton>
				) : null}
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					role="menuitem"
					onClick={() => {
						setIsMoreOpen(false);
						handleExportPdf();
					}}
					data-testid="studio-more-print-plan-btn"
					className="sm:!hidden !w-full !justify-start min-h-[44px] px-3 py-2 text-sm font-medium text-[var(--ink)]"
					leftIcon={<Printer className="w-4 h-4 shrink-0 text-[var(--ink-muted)]" />}
				>
					Печать плана
				</DenteButton>
				{onOpenSignature ? (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						role="menuitem"
						onClick={() => {
							setIsMoreOpen(false);
							onOpenSignature();
						}}
						data-testid="studio-more-sign-plan-btn"
						className="lg:!hidden !w-full !justify-start min-h-[44px] px-3 py-2 text-sm font-medium text-[var(--ink)]"
						leftIcon={<FileSignature className="w-4 h-4 shrink-0 text-[var(--ink-muted)]" />}
					>
						Подписать план
					</DenteButton>
				) : null}
				{onSendTelegramFollowup ? (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						role="menuitem"
						loading={isSendingTelegram}
						onClick={() => {
							setIsMoreOpen(false);
							onSendTelegramFollowup();
						}}
						data-testid="studio-more-telegram-plan-btn"
						className="min-[1400px]:!hidden !w-full !justify-start min-h-[44px] px-3 py-2 text-sm font-medium text-[var(--ink)]"
						leftIcon={<Send className="w-4 h-4 shrink-0 text-[var(--ink-muted)]" />}
					>
						Отправить пациенту
					</DenteButton>
				) : null}
			</div>
		) : null;

	return (
		<>
			<DenteButton
				ref={moreTriggerRef}
				variant="ghost"
				size="sm"
				onClick={() => setIsMoreOpen((prev) => !prev)}
				className={`${moreTriggerVisibilityClass} max-md:min-h-[44px] max-md:min-w-[44px] !px-0`}
				aria-label="Ещё действия плана лечения"
				aria-haspopup="menu"
				aria-expanded={isMoreOpen}
				aria-controls={isMoreOpen ? moreMenuId : undefined}
				title="Ещё: печать, подпись, отправка"
				data-testid="studio-header-more-btn"
				leftIcon={<MoreHorizontal className="w-4 h-4 shrink-0" />}
			/>

			{moreMenuPopover && typeof document !== "undefined"
				? createPortal(moreMenuPopover, document.body)
				: moreMenuPopover}
		</>
	);
};
