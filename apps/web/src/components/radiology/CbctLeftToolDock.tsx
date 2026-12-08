/**
 * CbctLeftToolDock.tsx — Вертикальная панель инструментов КЛКТ (Мандат 8b <= 120 строк).
 */

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
	CbctColormapFlyout,
	CBCT_COLORMAP_PRESETS,
	type CbctLeftToolDockProps,
	getNextSharpenAmount,
} from "./CbctColormapFlyout";
import { CbctLeftDockNavGroup } from "./leftDock/CbctLeftDockNavGroup";
import { CbctLeftDockMeasureGroup } from "./leftDock/CbctLeftDockMeasureGroup";
import { CbctLeftDockFilterGroup } from "./leftDock/CbctLeftDockFilterGroup";
import { CbctLeftDockActionsGroup } from "./leftDock/CbctLeftDockActionsGroup";
import { CbctSlabFlyout } from "./CbctSlabFlyout";

export * from "./CbctColormapFlyout";

export const CbctLeftToolDock: React.FC<CbctLeftToolDockProps> = ({
	activeTool, onSelectTool, slabMode = "single", onSelectSlabMode,
	slabThicknessMm = 1.0, onChangeSlabThicknessMm, colorMap, onSelectColorMap,
	sharpenAmount = 0, onChangeSharpenAmount, onResetView, invertColors,
	onToggleInvertColors, showDentalArch, onToggleDentalArch, onOpenDicomFolder,
	className = "",
}) => {
	const [openMenu, setOpenMenu] = useState<"none" | "slab" | "colormap">("none");
	const asideRef = useRef<HTMLElement | null>(null);
	const [flyoutAnchor, setFlyoutAnchor] = useState<{ left: number; top: number }>({ left: 60, top: 160 });

	useEffect(() => {
		if (openMenu === "none" || !asideRef.current) return;
		const rect = asideRef.current.getBoundingClientRect();
		setFlyoutAnchor({
			left: Math.round(rect.right + 8),
			top: Math.max(56, Math.round(rect.top + (openMenu === "slab" ? 192 : 156))),
		});
	}, [openMenu]);

	const flyoutPortalTarget = typeof document !== "undefined" ? document.body : null;

	return (
		<aside ref={asideRef} className={`hidden md:flex w-[68px] bg-[var(--paper-strong)] border-r border-[var(--line)] flex-col items-center py-1.5 gap-2 overflow-y-auto no-scrollbar select-none flex-shrink-0 z-20 relative ${className}`}>
			<CbctLeftDockNavGroup activeTool={activeTool} onSelectTool={onSelectTool} />
			<div className="w-8 h-px bg-[var(--line)]" />
			<CbctLeftDockMeasureGroup activeTool={activeTool} onSelectTool={onSelectTool} />
			<div className="w-8 h-px bg-[var(--line)]" />
			<CbctLeftDockFilterGroup
				onToggleColormapMenu={() => setOpenMenu((p) => (p === "colormap" ? "none" : "colormap"))}
				isColormapOpen={openMenu === "colormap"}
				colorMap={colorMap}
				onToggleSlabMenu={() => setOpenMenu((p) => (p === "slab" ? "none" : "slab"))}
				isSlabOpen={openMenu === "slab"}
				sharpenAmount={sharpenAmount}
				onCycleSharpen={() => onChangeSharpenAmount?.(getNextSharpenAmount(sharpenAmount))}
				invertColors={invertColors}
				onToggleInvertColors={onToggleInvertColors}
			/>
			<div className="w-6 h-px bg-[var(--line)]" />
			<CbctLeftDockActionsGroup
				showDentalArch={showDentalArch} onToggleDentalArch={onToggleDentalArch}
				onOpenDicomFolder={onOpenDicomFolder} onResetView={onResetView}
			/>

			{openMenu === "colormap" && onSelectColorMap && flyoutPortalTarget && createPortal(
				<div className="fixed z-[150]" style={{ left: flyoutAnchor.left, top: flyoutAnchor.top }}>
					<CbctColormapFlyout
						activeColorMap={typeof colorMap === "number" ? (CBCT_COLORMAP_PRESETS[colorMap]?.id ?? "grayscale") : (colorMap ?? "grayscale")}
						onSelectColorMap={(cm) => { onSelectColorMap(cm); setOpenMenu("none"); }}
						onClose={() => setOpenMenu("none")}
					/>
				</div>,
				flyoutPortalTarget,
			)}

			{openMenu === "slab" && onSelectSlabMode && onChangeSlabThicknessMm && flyoutPortalTarget && createPortal(
				<div className="fixed z-[150]" style={{ left: flyoutAnchor.left, top: flyoutAnchor.top }}>
					<CbctSlabFlyout
						normalizedSlabMode={(slabMode === "mip" || slabMode === "average" || slabMode === "minip") ? slabMode : "single"}
						onSelectSlabMode={onSelectSlabMode}
						slabThicknessMm={slabThicknessMm}
						onChangeSlabThicknessMm={onChangeSlabThicknessMm}
						onClose={() => setOpenMenu("none")}
					/>
				</div>,
				flyoutPortalTarget,
			)}
		</aside>
	);
};
