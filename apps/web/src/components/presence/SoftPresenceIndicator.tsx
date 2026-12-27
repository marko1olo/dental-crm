/**
 * SoftPresenceIndicator.tsx — DENTE CRM Passive Soft Presence Capsule
 *
 * Инварианты:
 * 1. Mandate 8e (Doctor Autonomy): нулевой визуальный барьер, никакой блокировки ввода.
 * 2. Mandate 8c (Quiet Telemetry): когда врач работает один, компонент скрыт (null).
 *    Когда карту открыл коллега, ненавязчиво отображается тихий бейдж с аватаром.
 * 3. 44x44px touch target доступность при клике на подробности.
 */

import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Eye, Users, Info } from "lucide-react";
import { DenteButton } from "../ui";
import { computePopoverPosition } from "../ui/popoverPositionMath";
import type { SoftPeerPresence } from "../../hooks/useSoftPresence";

export interface SoftPresenceTooltipState {
	readonly isHovered: boolean;
	readonly isPinned: boolean;
}

export type SoftPresenceTooltipEvent = "hover_enter" | "hover_leave" | "click" | "dismiss";

export function reduceSoftPresenceTooltipState(
	state: SoftPresenceTooltipState,
	event: SoftPresenceTooltipEvent,
): SoftPresenceTooltipState {
	switch (event) {
		case "hover_enter":
			return state.isHovered ? state : { ...state, isHovered: true };
		case "hover_leave":
			return state.isHovered ? { ...state, isHovered: false } : state;
		case "click":
			if (state.isPinned) {
				return { isHovered: false, isPinned: false };
			}
			return { ...state, isPinned: true };
		case "dismiss":
			return state.isHovered || state.isPinned
				? { isHovered: false, isPinned: false }
				: state;
	}
}

interface TooltipCoords {
	readonly top: number;
	readonly left: number;
	readonly width: number;
	readonly maxHeight: number;
	readonly openUpward: boolean;
}

export interface SoftPresenceIndicatorProps {
	readonly activePeers: readonly SoftPeerPresence[];
	readonly summaryText: string | null;
	readonly className?: string | undefined;
	readonly showLabelOnMobile?: boolean | undefined;
}

export const SoftPresenceIndicator: React.FC<SoftPresenceIndicatorProps> = ({
	activePeers,
	summaryText,
	className = "",
	showLabelOnMobile = false,
}) => {
	const [tooltipState, setTooltipState] = useState<SoftPresenceTooltipState>({
		isHovered: false,
		isPinned: false,
	});
	const [coords, setCoords] = useState<TooltipCoords | null>(null);
	const isTooltipOpen = tooltipState.isHovered || tooltipState.isPinned;
	const containerRef = useRef<HTMLDivElement | null>(null);
	const tooltipRef = useRef<HTMLDivElement | null>(null);
	const tooltipId = `soft-presence-tooltip-${useId().replace(/:/g, "")}`;
	const primaryPeer = activePeers?.[0];
	const primaryRole = primaryPeer?.role;

	const updateTooltipCoords = useCallback(() => {
		const el = containerRef.current;
		if (!el || typeof window === "undefined") return;
		const rect = el.getBoundingClientRect();
		const width = Math.min(256, Math.max(180, window.innerWidth - 16));
		const tooltipHeight = tooltipRef.current?.offsetHeight || 136;
		const computed = computePopoverPosition({
			anchorRect: rect,
			panelWidth: width,
			panelHeight: tooltipHeight,
			viewportWidth: window.innerWidth,
			viewportHeight: window.innerHeight,
			align: "start",
			preferredSide: "bottom",
			gapPx: 4,
			marginPx: 8,
		});
		setCoords((prev) =>
			prev &&
			prev.top === computed.top &&
			prev.left === computed.left &&
			prev.width === width &&
			prev.maxHeight === computed.maxHeight &&
			prev.openUpward === computed.openUpward
				? prev
				: {
						top: computed.top,
						left: computed.left,
						width,
						maxHeight: computed.maxHeight,
						openUpward: computed.openUpward,
					},
		);
	}, []);

	useLayoutEffect(() => {
		if (!isTooltipOpen) {
			setCoords(null);
			return;
		}
		updateTooltipCoords();
	}, [isTooltipOpen, updateTooltipCoords]);

	const isTooltipMounted = isTooltipOpen && coords !== null;
	useLayoutEffect(() => {
		if (!isTooltipMounted) return;
		updateTooltipCoords();
	}, [isTooltipMounted, updateTooltipCoords]);

	useEffect(() => {
		if (!isTooltipOpen || typeof document === "undefined") return;
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setTooltipState((prev) => reduceSoftPresenceTooltipState(prev, "dismiss"));
			}
		};
		const handlePointerDown = (event: PointerEvent) => {
			const target = event.target;
			if (!(target instanceof Node)) return;
			if (containerRef.current?.contains(target) || tooltipRef.current?.contains(target)) {
				return;
			}
			setTooltipState((prev) => reduceSoftPresenceTooltipState(prev, "dismiss"));
		};
		const handleViewportChange = () => updateTooltipCoords();
		document.addEventListener("keydown", handleKeyDown);
		document.addEventListener("pointerdown", handlePointerDown);
		window.addEventListener("resize", handleViewportChange, { passive: true });
		window.addEventListener("scroll", handleViewportChange, true);
		return () => {
			document.removeEventListener("keydown", handleKeyDown);
			document.removeEventListener("pointerdown", handlePointerDown);
			window.removeEventListener("resize", handleViewportChange);
			window.removeEventListener("scroll", handleViewportChange, true);
		};
	}, [isTooltipOpen, updateTooltipCoords]);

	const roleLabelRu = useMemo(() => {
		switch (primaryRole) {
			case "doctor":
				return "Врач";
			case "head_doctor":
				return "Главный врач";
			case "curator":
				return "Координатор";
			case "nurse":
			case "assistant":
				return "Ассистент";
			case "senior_nurse":
				return "Старшая медсестра";
			case "admin":
			case "senior_admin":
			case "registrar":
				return "Регистратор";
			case "accountant":
				return "Бухгалтер";
			case "call_center":
				return "Контакт-центр";
			case "marketer":
				return "Маркетолог";
			default:
				return "Коллега";
		}
	}, [primaryRole]);

	if (!activePeers || activePeers.length === 0 || !primaryPeer) {
		return null;
	}

	const tooltipNode = isTooltipOpen ? (
		<div
			ref={tooltipRef}
			id={tooltipId}
			style={
				coords
					? {
							position: "fixed",
							top: coords.top,
							left: coords.left,
							width: coords.width,
							maxHeight: coords.maxHeight,
						}
					: undefined
			}
			className={`${coords ? "" : "absolute left-0 top-full mt-1 w-64 "}overflow-y-auto p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] shadow-xl z-50 text-xs animate-in fade-in zoom-in-95 duration-100`}
			role="tooltip"
		>
			<div className="flex items-start gap-1.5 mb-1 text-[var(--primary)] font-semibold">
				<Users className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
				<span>Совместный просмотр карты</span>
			</div>
			<p className="text-xs text-[var(--muted)] leading-relaxed mb-2">
				{summaryText || "Коллеги просматривают этот визит."}
			</p>
			<div className="flex items-center gap-1.5 text-xs text-[var(--ok-fg)] font-medium bg-[var(--ok-bg)] p-1.5 rounded-md">
				<Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
				<span>Блокировок нет: вы свободно сохраняете любые данные</span>
			</div>
		</div>
	) : null;

	return (
		<div
			ref={containerRef}
			className={`relative inline-flex items-center min-w-0 shrink max-w-full ${className}`}
			data-testid="soft-presence-indicator"
		>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => setTooltipState((prev) => reduceSoftPresenceTooltipState(prev, "click"))}
				onMouseEnter={() => setTooltipState((prev) => reduceSoftPresenceTooltipState(prev, "hover_enter"))}
				onMouseLeave={() => setTooltipState((prev) => reduceSoftPresenceTooltipState(prev, "hover_leave"))}
				aria-expanded={isTooltipOpen}
				aria-pressed={tooltipState.isPinned}
				aria-describedby={isTooltipOpen ? tooltipId : undefined}
				className="h-7 min-h-[28px] max-md:h-11 max-md:min-h-[44px] max-sm:min-w-[44px] max-sm:px-2 px-2.5 rounded-full border border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink)] hover:bg-[var(--paper)]"
				leftIcon={
					<span className="inline-flex items-center gap-1.5 shrink-0">
						<span className="relative inline-flex rounded-full h-2 w-2 bg-[var(--primary)]" />
						<Eye className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" aria-hidden="true" />
					</span>
				}
				aria-label={summaryText || "Коллега просматривает эту карту"}
				title={summaryText || "Коллега просматривает эту карту"}
			>
				<span className={showLabelOnMobile ? "inline truncate max-w-[240px] sm:max-w-[220px]" : "hidden sm:inline truncate max-w-[220px]"}>
					{activePeers.length === 1
						? `${roleLabelRu}: ${primaryPeer.staffName}`
						: `${roleLabelRu}: ${primaryPeer.staffName} +${activePeers.length - 1}`}
				</span>
				{!showLabelOnMobile && activePeers.length > 1 ? (
					<span className="sm:hidden text-xs font-semibold tabular-nums">
						+{activePeers.length - 1}
					</span>
				) : null}
			</DenteButton>

			{/* Quiet Clinical Tooltip (portaled out of overflow-hidden headers) */}
			{tooltipNode && typeof document !== "undefined" && coords
				? createPortal(tooltipNode, document.body)
				: tooltipNode}
		</div>
	);
};

export default SoftPresenceIndicator;
