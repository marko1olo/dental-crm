/**
 * CbctMeasurementFlyout.tsx — Reusable `Измерения` portal flyout menu for CBCT tool rail.
 *
 * Canonical hotkey spec (`08AA §2.2`):
 *   D — Расстояние
 *   A — Угол
 *   R — Площадь
 *   P — Плотность в точке
 *   T — Стрелка с подписью
 *   G — Ширина гребня
 *   V — Объём очага
 *
 * Zero-Dead-Buttons invariant: items without a live callback in `handlers` are filtered out
 * and never rendered or triggered. Renders via `createPortal(..., document.body)` so
 * `overflow-hidden` ancestors never clip the menu.
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
	ArrowUpRight,
	BoxSelect,
	ChevronRight,
	Crosshair,
	MoveHorizontal,
	Ruler,
	Scan,
	TriangleRight,
	X,
} from "lucide-react";
import { DenteButton } from "../../../ui";
import { getToolBtnClass } from "../../CbctColormapFlyout";
import { isEditableElement } from "../../useCbctKeyboardShortcuts";

export type CbctMeasurementActionId =
	| "distance"
	| "angle"
	| "area"
	| "density_point"
	| "arrow_label"
	| "ridge_width"
	| "lesion_volume";

export interface CbctMeasurementItemSpec {
	readonly id: CbctMeasurementActionId;
	readonly labelRu: string;
	readonly hotkey: "D" | "A" | "R" | "P" | "T" | "G" | "V";
	readonly hotkeyRu: string;
	readonly testId: string;
}

export const CBCT_MEASUREMENT_ITEMS: readonly CbctMeasurementItemSpec[] = [
	{ id: "distance", labelRu: "Расстояние", hotkey: "D", hotkeyRu: "в", testId: "cbct-measure-item-distance" },
	{ id: "angle", labelRu: "Угол", hotkey: "A", hotkeyRu: "ф", testId: "cbct-measure-item-angle" },
	{ id: "area", labelRu: "Площадь", hotkey: "R", hotkeyRu: "к", testId: "cbct-measure-item-area" },
	{ id: "density_point", labelRu: "Плотность в точке", hotkey: "P", hotkeyRu: "з", testId: "cbct-measure-item-density-point" },
	{ id: "arrow_label", labelRu: "Стрелка с подписью", hotkey: "T", hotkeyRu: "е", testId: "cbct-measure-item-arrow-label" },
	{ id: "ridge_width", labelRu: "Ширина гребня", hotkey: "G", hotkeyRu: "п", testId: "cbct-measure-item-ridge-width" },
	{ id: "lesion_volume", labelRu: "Объём очага", hotkey: "V", hotkeyRu: "м", testId: "cbct-measure-item-lesion-volume" },
];

export type CbctMeasurementHandlers = Readonly<Partial<Record<CbctMeasurementActionId, () => void>>>;

/**
 * Returns only measurement menu items that have a live executable handler.
 * Guarantees zero dead clicks in the flyout menu.
 */
export function getAvailableMeasurementItems(
	handlers: CbctMeasurementHandlers,
): readonly CbctMeasurementItemSpec[] {
	return CBCT_MEASUREMENT_ITEMS.filter((item) => typeof handlers[item.id] === "function");
}

/**
 * Pure hotkey dispatcher for `D / A / R / P / T / G / V` (including matching Russian keycaps).
 * Ignores events from editable fields, modifier combos, or actions without a live handler.
 */
export function handleMeasurementFlyoutHotkey(
	event: {
		readonly key: string;
		readonly code?: string;
		readonly ctrlKey?: boolean;
		readonly metaKey?: boolean;
		readonly altKey?: boolean;
		readonly target?: unknown;
		preventDefault?: () => void;
		stopPropagation?: () => void;
	},
	handlers: CbctMeasurementHandlers,
	onAfterSelect?: () => void,
): CbctMeasurementActionId | null {
	if (event.ctrlKey || event.metaKey || event.altKey) return null;
	if (isEditableElement(event.target)) return null;
	const lowerKey = event.key.toLowerCase();
	const code = event.code ?? "";
	const matched = CBCT_MEASUREMENT_ITEMS.find(
		(item) =>
			lowerKey === item.hotkey.toLowerCase() ||
			lowerKey === item.hotkeyRu ||
			code === `Key${item.hotkey}`,
	);
	if (!matched) return null;
	const action = handlers[matched.id];
	if (typeof action !== "function") return null;
	event.preventDefault?.();
	event.stopPropagation?.();
	action();
	onAfterSelect?.();
	return matched.id;
}

function renderMeasurementIcon(id: CbctMeasurementActionId): React.ReactNode {
	const cls = "w-4 h-4 shrink-0 text-[var(--palette-teal-200)]";
	switch (id) {
		case "distance":
			return <Ruler className={cls} />;
		case "angle":
			return <TriangleRight className={cls} />;
		case "area":
			return <BoxSelect className={cls} />;
		case "density_point":
			return <Crosshair className={cls} />;
		case "arrow_label":
			return <ArrowUpRight className={cls} />;
		case "ridge_width":
			return <MoveHorizontal className={cls} />;
		case "lesion_volume":
			return <Scan className={cls} />;
	}
}

interface FlyoutPosition {
	readonly top: number;
	readonly left: number;
	readonly maxHeight: number;
	readonly width: number;
}

const FLYOUT_WIDTH = 248;

function computeFlyoutPosition(triggerEl: HTMLElement | null): FlyoutPosition {
	if (typeof window === "undefined" || !triggerEl) {
		return { top: 140, left: 84, maxHeight: 420, width: FLYOUT_WIDTH };
	}
	const vw = window.innerWidth;
	const vh = window.innerHeight;
	const pad = 8;
	const width = Math.min(FLYOUT_WIDTH, Math.max(210, vw - pad * 2));
	const rect = triggerEl.getBoundingClientRect();
	const preferredLeft = rect.right + 8;
	const left =
		preferredLeft + width + pad <= vw
			? preferredLeft
			: Math.max(pad, Math.min(vw - width - pad, rect.left));
	const maxHeight = Math.max(180, Math.min(440, vh - pad * 2));
	const top = Math.max(pad, Math.min(vh - Math.min(340, maxHeight) - pad, rect.top));
	return { top, left, maxHeight, width };
}

export interface CbctMeasurementFlyoutProps {
	readonly handlers: CbctMeasurementHandlers;
	readonly activeMeasurementId?: CbctMeasurementActionId | null | undefined;
	readonly initialOpen?: boolean | undefined;
	readonly isOpen?: boolean | undefined;
	readonly onOpenChange?: ((next: boolean) => void) | undefined;
	readonly triggerLabel?: string | undefined;
}

export const CbctMeasurementFlyout: React.FC<CbctMeasurementFlyoutProps> = ({
	handlers,
	activeMeasurementId = null,
	initialOpen = false,
	isOpen: controlledOpen,
	onOpenChange,
	triggerLabel = "Измерения",
}) => {
	const [uncontrolledOpen, setUncontrolledOpen] = useState<boolean>(initialOpen);
	const isOpen = controlledOpen ?? uncontrolledOpen;
	const setIsOpen = useCallback(
		(next: boolean) => {
			if (controlledOpen === undefined) setUncontrolledOpen(next);
			onOpenChange?.(next);
		},
		[controlledOpen, onOpenChange],
	);

	const [pos, setPos] = useState<FlyoutPosition>({
		top: 140,
		left: 84,
		maxHeight: 420,
		width: FLYOUT_WIDTH,
	});
	const triggerWrapRef = useRef<HTMLDivElement | null>(null);
	const menuRef = useRef<HTMLDivElement | null>(null);

	const availableItems = getAvailableMeasurementItems(handlers);

	useLayoutEffect(() => {
		if (!isOpen || typeof window === "undefined") return;
		const update = () => setPos(computeFlyoutPosition(triggerWrapRef.current));
		update();
		window.addEventListener("resize", update);
		window.addEventListener("scroll", update, true);
		return () => {
			window.removeEventListener("resize", update);
			window.removeEventListener("scroll", update, true);
		};
	}, [isOpen]);

	useEffect(() => {
		if (!isOpen || typeof document === "undefined") return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				setIsOpen(false);
				return;
			}
			handleMeasurementFlyoutHotkey(event, handlers, () => setIsOpen(false));
		};
		const onPointerDown = (event: MouseEvent) => {
			const target = event.target;
			if (!(target instanceof Node)) return;
			if (triggerWrapRef.current?.contains(target) || menuRef.current?.contains(target)) {
				return;
			}
			setIsOpen(false);
		};
		document.addEventListener("keydown", onKeyDown, true);
		document.addEventListener("mousedown", onPointerDown);
		return () => {
			document.removeEventListener("keydown", onKeyDown, true);
			document.removeEventListener("mousedown", onPointerDown);
		};
	}, [isOpen, handlers, setIsOpen]);

	if (availableItems.length === 0) {
		return null;
	}

	const flyoutBody = isOpen ? (
		<div
			ref={menuRef}
			role="menu"
			aria-label="Измерения"
			data-testid="cbct-measurement-flyout"
			data-radiology-darkroom="true"
			data-theme="dark"
			style={
				typeof document !== "undefined"
					? {
							position: "fixed",
							top: pos.top,
							left: pos.left,
							width: pos.width,
							maxHeight: pos.maxHeight,
						}
					: undefined
			}
			className="z-[120] overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--paper-strong)] p-2 shadow-2xl text-xs text-[var(--ink)] flex flex-col gap-1"
		>
			<div className="flex items-center justify-between gap-2 px-1.5 pb-1.5 mb-0.5 border-b border-[var(--line)]">
				<span className="font-semibold text-[var(--ink)]">Измерения</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setIsOpen(false)}
					aria-label="Закрыть меню измерений"
					data-testid="cbct-measurement-flyout-close-btn"
					className="[&.dente-ui-btn]:h-7 [&.dente-ui-btn]:w-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:min-w-[28px] [&.dente-ui-btn]:p-0 max-md:[&.dente-ui-btn]:h-11 max-md:[&.dente-ui-btn]:w-11 max-md:[&.dente-ui-btn]:min-h-[44px] max-md:[&.dente-ui-btn]:min-w-[44px] shrink-0"
					leftIcon={<X className="w-4 h-4 shrink-0" />}
				/>
			</div>

			{availableItems.map((item) => {
				const handler = handlers[item.id];
				if (!handler) return null;
				const isActive = activeMeasurementId === item.id;
				return (
					<DenteButton
						key={item.id}
						type="button"
						variant="ghost"
						size="sm"
						role="menuitem"
						onClick={() => {
							handler();
							setIsOpen(false);
						}}
						data-testid={item.testId}
						className={`w-full justify-between text-left [&.dente-ui-btn]:min-h-[34px] max-md:[&.dente-ui-btn]:min-h-[44px] max-md:[&.dente-ui-btn]:h-11 px-2 py-1.5 gap-2 rounded-lg border ${
							isActive
								? "[&.dente-ui-btn]:bg-[rgba(94,234,212,0.16)] [&.dente-ui-btn]:border-[rgba(94,234,212,0.55)] [&.dente-ui-btn]:text-[var(--ink)] font-semibold"
								: "[&.dente-ui-btn]:border-transparent hover:[&.dente-ui-btn]:bg-[var(--paper-soft)]"
						}`}
						leftIcon={renderMeasurementIcon(item.id)}
						rightIcon={
							<kbd className="text-[11px] font-sans tabular-nums px-1.5 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)] shrink-0">
								{item.hotkey}
							</kbd>
						}
					>
						<span className="truncate">{item.labelRu}</span>
					</DenteButton>
				);
			})}
		</div>
	) : null;

	return (
		<div ref={triggerWrapRef} className="relative flex items-center justify-center">
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				onClick={() => setIsOpen(!isOpen)}
				aria-expanded={isOpen}
				aria-haspopup="menu"
				title="Меню измерений (D, A, R, P, T, G, V)"
				data-testid="cbct-tool-measurements-flyout-trigger"
				className={`relative ${getToolBtnClass(isOpen || activeMeasurementId !== null)}`}
			>
				<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
					<span className="relative inline-flex items-center">
						<Ruler className="w-3.5 h-3.5 shrink-0" />
						<ChevronRight className="w-2.5 h-2.5 absolute -right-2.5 text-[var(--ink-muted)]" />
					</span>
					<span className="text-[10px] leading-none font-medium whitespace-nowrap">{triggerLabel}</span>
				</span>
			</DenteButton>
			{flyoutBody && (typeof document !== "undefined" ? createPortal(flyoutBody, document.body) : flyoutBody)}
		</div>
	);
};
