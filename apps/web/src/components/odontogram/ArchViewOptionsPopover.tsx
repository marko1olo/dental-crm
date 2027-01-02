/**
 * DENTE Dental CRM — Compact Arch View Options Popover ("Вид")
 * Consolidates perspective (Врач/Пациент), render style (3D-вид/Вектор),
 * and gingival margin toggle into a single portal popover so view options never
 * compete with primary mode tabs or clutter the occlusal midline / mobile arch header.
 */

import type { OdontogramPerspective } from "@dental/shared";
import { ChevronDown, Eye } from "lucide-react";
import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { OVERLAY_PRIORITY, useOverlayEscapeStack } from "../../hooks/useOverlayEscapeStack";
import { DenteButton } from "../ui/DenteButton";
import { DenteSegmented } from "../ui/DenteSegmented";
import { useOdontogram3dDisplayStore, type OdontogramRenderMode } from "./gate0/hybrid3d";

const PERSPECTIVE_OPTIONS: ReadonlyArray<{
	value: OdontogramPerspective;
	label: string;
	testId: string;
}> = [
	{ value: "doctor", label: "Врач", testId: "btn-perspective-doctor" },
	{ value: "patient", label: "Пациент", testId: "btn-perspective-patient" },
];

const RENDER_MODE_OPTIONS: ReadonlyArray<{
	value: OdontogramRenderMode;
	label: string;
	testId: string;
}> = [
	{ value: "raster3d", label: "3D-вид", testId: "btn-render-mode-raster3d" },
	{ value: "vector25d", label: "Вектор", testId: "btn-render-mode-vector25d" },
];

export interface ArchViewOptionsPopoverProps {
	readonly perspective?: OdontogramPerspective | undefined;
	readonly onPerspectiveChange?: ((perspective: OdontogramPerspective) => void) | undefined;
	readonly hidePerspectiveSwitcher?: boolean | undefined;
	readonly renderMode?: OdontogramRenderMode | undefined;
	readonly onRenderModeChange?: ((mode: OdontogramRenderMode) => void) | undefined;
	readonly showGingivalMargin?: boolean | undefined;
	readonly onShowGingivalMarginChange?: ((show: boolean) => void) | undefined;
	readonly hideRenderModeSwitcher?: boolean | undefined;
	readonly triggerClassName?: string | undefined;
	readonly testId?: string | undefined;
}

export const ArchViewOptionsPopover: React.FC<ArchViewOptionsPopoverProps> = React.memo(({
	perspective: perspectiveProp,
	onPerspectiveChange,
	hidePerspectiveSwitcher = false,
	renderMode: renderModeProp,
	onRenderModeChange,
	showGingivalMargin: showGingivalMarginProp,
	onShowGingivalMarginChange,
	hideRenderModeSwitcher = false,
	triggerClassName = "",
	testId = "btn-arch-view-options",
}) => {
	const [isOpen, setIsOpen] = useState(false);
	const triggerRef = useRef<HTMLButtonElement | null>(null);
	const popoverRef = useRef<HTMLDivElement | null>(null);
	const escapeId = useId();
	const [pos, setPos] = useState<{ top: number; left: number; width: number }>({
		top: 0,
		left: 8,
		width: 248,
	});

	const storePerspective = useOdontogram3dDisplayStore((s) => s.perspective);
	const setStorePerspective = useOdontogram3dDisplayStore((s) => s.setPerspective);
	const storeRenderMode = useOdontogram3dDisplayStore((s) => s.renderMode);
	const setStoreRenderMode = useOdontogram3dDisplayStore((s) => s.setRenderMode);
	const storeShowGingival = useOdontogram3dDisplayStore((s) => s.showGingivalMargin);
	const setStoreShowGingival = useOdontogram3dDisplayStore((s) => s.setShowGingivalMargin);

	const effectivePerspective = perspectiveProp ?? storePerspective;
	const effectiveRenderMode = renderModeProp ?? storeRenderMode;
	const effectiveShowGingival = showGingivalMarginProp ?? storeShowGingival;

	const handleSelectPerspective = useCallback(
		(next: OdontogramPerspective) => {
			if (onPerspectiveChange) onPerspectiveChange(next);
			else setStorePerspective(next);
		},
		[onPerspectiveChange, setStorePerspective],
	);

	const handleSelectRenderMode = useCallback(
		(next: OdontogramRenderMode) => {
			if (onRenderModeChange) onRenderModeChange(next);
			else setStoreRenderMode(next);
		},
		[onRenderModeChange, setStoreRenderMode],
	);

	const handleToggleGingival = useCallback(() => {
		const next = !effectiveShowGingival;
		if (onShowGingivalMarginChange) onShowGingivalMarginChange(next);
		else setStoreShowGingival(next);
	}, [effectiveShowGingival, onShowGingivalMarginChange, setStoreShowGingival]);

	const updatePosition = useCallback(() => {
		if (typeof window === "undefined" || !triggerRef.current) return;
		const rect = triggerRef.current.getBoundingClientRect();
		const width = Math.min(264, Math.max(228, window.innerWidth - 16));
		const maxLeft = Math.max(8, window.innerWidth - width - 8);
		const left = Math.min(Math.max(8, rect.right - width), maxLeft);
		const estimatedHeight = 200;
		const fitsBelow = rect.bottom + 6 + estimatedHeight <= window.innerHeight - 8;
		const top = fitsBelow
			? Math.round(rect.bottom + 6)
			: Math.max(8, Math.round(rect.top - estimatedHeight - 6));
		setPos({ top, left: Math.round(left), width });
	}, []);

	useEffect(() => {
		if (!isOpen || typeof window === "undefined") return;
		updatePosition();
		const handleReposition = () => updatePosition();
		const handleOutsideClick = (event: MouseEvent) => {
			if (!(event.target instanceof Node)) return;
			if (triggerRef.current?.contains(event.target) || popoverRef.current?.contains(event.target)) {
				return;
			}
			setIsOpen(false);
		};
		window.addEventListener("resize", handleReposition);
		window.addEventListener("scroll", handleReposition, true);
		document.addEventListener("mousedown", handleOutsideClick);
		return () => {
			window.removeEventListener("resize", handleReposition);
			window.removeEventListener("scroll", handleReposition, true);
			document.removeEventListener("mousedown", handleOutsideClick);
		};
	}, [isOpen, updatePosition]);

	useOverlayEscapeStack({
		id: `arch-view-options-${escapeId}`,
		isOpen,
		priority: OVERLAY_PRIORITY.MENU,
		onClose: () => setIsOpen(false),
	});

	if (hidePerspectiveSwitcher && hideRenderModeSwitcher) return null;

	const popoverNode = isOpen ? (
		<div
			ref={popoverRef}
			role="dialog"
			aria-label="Параметры отображения зубной дуги"
			data-testid="arch-view-options-popover"
			style={{
				position: "fixed",
				top: `${pos.top}px`,
				left: `${pos.left}px`,
				width: `${pos.width}px`,
			}}
			className="z-[var(--z-modal-popover,150)] rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-xl p-3 flex flex-col gap-3 text-[var(--ink)]"
		>
			{!hidePerspectiveSwitcher && (
				<div className="flex flex-col gap-1.5" data-testid="odontogram-perspective-switcher">
					<span className="text-xs font-medium text-[var(--ink-muted)]">Ракурс</span>
					<DenteSegmented<OdontogramPerspective>
						size="sm"
						value={effectivePerspective}
						onChange={handleSelectPerspective}
						ariaLabel="Ракурс зубной формулы"
						className="w-full [&_button]:flex-1 max-md:[&_button]:min-h-[44px]"
						options={PERSPECTIVE_OPTIONS}
					/>
				</div>
			)}

			{!hideRenderModeSwitcher && (
				<div className="flex flex-col gap-2" data-testid="odontogram-render-mode-controls">
					<div className="flex flex-col gap-1.5" data-testid="odontogram-render-mode-switcher">
						<span className="text-xs font-medium text-[var(--ink-muted)]">Отображение зубов</span>
						<DenteSegmented<OdontogramRenderMode>
							size="sm"
							value={effectiveRenderMode}
							onChange={handleSelectRenderMode}
							ariaLabel="Стиль отображения зубов"
							className="w-full [&_button]:flex-1 max-md:[&_button]:min-h-[44px]"
							options={RENDER_MODE_OPTIONS}
						/>
					</div>

					<DenteButton
						type="button"
						variant={effectiveShowGingival ? "secondary" : "ghost"}
						size="sm"
						aria-pressed={effectiveShowGingival}
						data-testid="btn-arch-gingival-toggle"
						onClick={handleToggleGingival}
						title="Показать или скрыть линию десны"
						className="w-full justify-between px-2.5 max-md:min-h-[44px] max-md:h-11 border border-[var(--line)]"
					>
						<span className="inline-flex items-center gap-2">
							<span
								className={`inline-block w-1.5 h-1.5 rounded-full shrink-0 ${
									effectiveShowGingival ? "bg-current" : "opacity-40 bg-current"
								}`}
								aria-hidden="true"
							/>
							<span>Линия десны</span>
						</span>
						<span className="text-[11px] font-medium text-[var(--ink-muted)]">
							{effectiveShowGingival ? "Вкл" : "Выкл"}
						</span>
					</DenteButton>
				</div>
			)}
		</div>
	) : null;

	return (
		<>
			<DenteButton
				ref={triggerRef}
				type="button"
				variant="secondary"
				size="sm"
				aria-expanded={isOpen}
				aria-haspopup="dialog"
				data-testid={testId}
				onClick={() => setIsOpen((prev) => !prev)}
				title="Ракурс, стиль зубов и линия десны"
				leftIcon={<Eye className="w-3.5 h-3.5 shrink-0 text-current" aria-hidden="true" />}
				rightIcon={
					<ChevronDown
						className={`w-3.5 h-3.5 shrink-0 text-current transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`}
						aria-hidden="true"
					/>
				}
				className={`shrink-0 h-7 min-h-[28px] px-2.5 text-xs ${isOpen ? "odontogram-tools-trigger-btn--active" : ""} ${triggerClassName}`.trim()}
			>
				<span>Вид</span>
			</DenteButton>
			{popoverNode &&
				(typeof document !== "undefined" && document.body
					? createPortal(popoverNode, document.body)
					: popoverNode)}
		</>
	);
});
ArchViewOptionsPopover.displayName = "ArchViewOptionsPopover";
