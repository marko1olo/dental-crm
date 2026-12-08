import React, { useEffect, useRef, useState } from "react";
import { DenteButton } from "../../../ui";
import type { ViewLayoutMode } from "../cbctStudioTypes";
import type { WorkspaceCommonProps } from "./workspaceTypes";

export interface MprQuadWorkspaceProps extends WorkspaceCommonProps {
	readonly viewLayout: ViewLayoutMode;
}

export const MprQuadWorkspace: React.FC<MprQuadWorkspaceProps> = ({
	volume,
	crosshairMm,
	onChangeCrosshairMm,
	activePresetId,
	onSelectClinicalPreset,
	windowWidth,
	windowLevel,
	renderers,
	maximizedViewport,
	mobileActiveTab,
	viewLayout,
}) => {
	// 4-Way Interactive 2x2 Grid Resizer State
	const [splitX, setSplitX] = useState<number>(0.5);
	const [splitY, setSplitY] = useState<number>(0.5);
	const [isDraggingSplitter, setIsDraggingSplitter] = useState<"x" | "y" | "center" | null>(null);
	const quadGridRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		if (!isDraggingSplitter) return;

		const handlePointerMove = (e: PointerEvent) => {
			if (!quadGridRef.current) return;
			const rect = quadGridRef.current.getBoundingClientRect();
			if (rect.width <= 0 || rect.height <= 0) return;

			if (isDraggingSplitter === "x" || isDraggingSplitter === "center") {
				const relX = (e.clientX - rect.left) / rect.width;
				setSplitX(Math.max(0.2, Math.min(0.8, relX)));
			}
			if (isDraggingSplitter === "y" || isDraggingSplitter === "center") {
				const relY = (e.clientY - rect.top) / rect.height;
				setSplitY(Math.max(0.2, Math.min(0.8, relY)));
			}
		};

		const handlePointerUp = () => {
			setIsDraggingSplitter(null);
		};

		window.addEventListener("pointermove", handlePointerMove);
		window.addEventListener("pointerup", handlePointerUp);
		return () => {
			window.removeEventListener("pointermove", handlePointerMove);
			window.removeEventListener("pointerup", handlePointerUp);
		};
	}, [isDraggingSplitter]);

	if (maximizedViewport) {
		return (
			<div className="flex-1 flex min-h-0 min-w-0 w-full h-full" data-testid="cbct-mpr-maximized-grid">
				{maximizedViewport === "axial" && renderers.renderAxial("flex-1 flex flex-col w-full h-full")}
				{maximizedViewport === "coronal" && renderers.renderCoronal("flex-1 flex flex-col w-full h-full")}
				{maximizedViewport === "sagittal" && renderers.renderSagittal("flex-1 flex flex-col w-full h-full")}
				{maximizedViewport === "panoramic" && renderers.renderVolume3D("flex-1 flex flex-col w-full h-full")}
				{maximizedViewport === "cross_section" && renderers.renderCrossSection("flex-1 flex flex-col w-full h-full", true)}
			</div>
		);
	}

	if (viewLayout === "mpr_3_view") {
		return (
			<div className="flex-1 grid grid-cols-1 lg:grid-cols-3 gap-1 min-h-0 min-w-0 w-full h-full" data-testid="cbct-mpr-3-view-grid">
				{renderers.renderAxial(mobileActiveTab === "axial" ? "flex-1 flex flex-col w-full h-full" : "hidden lg:flex lg:flex-col")}
				{renderers.renderCoronal(mobileActiveTab === "coronal" ? "flex-1 flex flex-col w-full h-full" : "hidden lg:flex lg:flex-col")}
				{renderers.renderSagittal(mobileActiveTab === "sagittal" ? "flex-1 flex flex-col w-full h-full" : "hidden lg:flex lg:flex-col")}
			</div>
		);
	}

	if (viewLayout === "layout_1_plus_3") {
		return (
			<div className="flex-1 grid grid-cols-12 gap-1 min-h-0 min-w-0 w-full h-full" data-testid="cbct-mpr-axial-focus-grid">
				<div className="col-span-12 lg:col-span-8 min-h-0 min-w-0 w-full h-full">
					{renderers.renderAxial(mobileActiveTab === "axial" ? "flex-1 flex flex-col w-full h-full" : "hidden lg:flex lg:flex-col")}
				</div>
				<div className="col-span-12 lg:col-span-4 min-h-0 min-w-0 w-full h-full flex flex-col lg:grid lg:grid-rows-3 gap-1">
					{renderers.renderCoronal(mobileActiveTab === "coronal" ? "flex-1 flex flex-col w-full h-full" : "hidden lg:flex lg:flex-col")}
					{renderers.renderSagittal(mobileActiveTab === "sagittal" ? "flex-1 flex flex-col w-full h-full" : "hidden lg:flex lg:flex-col")}
					{renderers.renderVolume3D(mobileActiveTab === "panoramic" ? "flex-1 flex flex-col w-full h-full" : "hidden lg:flex lg:flex-col")}
				</div>
			</div>
		);
	}

	const renderMobileSliceControls = () => {
		if (!volume || !crosshairMm || !onChangeCrosshairMm) return null;
		const isAxial = mobileActiveTab === "axial";
		const isCoronal = mobileActiveTab === "coronal";
		const isSagittal = mobileActiveTab === "sagittal";
		if (!isAxial && !isCoronal && !isSagittal) return null;

		const totalSlices = isAxial
			? volume.dimensions.depth
			: isCoronal
				? volume.dimensions.height
				: volume.dimensions.width;
		const spacing = isAxial ? volume.spacingMm.z || 0.25 : isCoronal ? volume.spacingMm.y || 0.25 : volume.spacingMm.x || 0.25;
		const origin = isAxial ? volume.originMm.z : isCoronal ? volume.originMm.y : volume.originMm.x;
		const currentCoord = isAxial ? crosshairMm.z : isCoronal ? crosshairMm.y : crosshairMm.x;
		const currentIdx = Math.max(1, Math.min(totalSlices, Math.round((currentCoord - origin) / spacing) + 1));

		const setIdx = (nextIdx: number) => {
			const clamped = Math.max(1, Math.min(totalSlices, nextIdx));
			const nextMm = Number((origin + (clamped - 1) * spacing).toFixed(2));
			if (isAxial) onChangeCrosshairMm({ ...crosshairMm, z: nextMm });
			else if (isCoronal) onChangeCrosshairMm({ ...crosshairMm, y: nextMm });
			else onChangeCrosshairMm({ ...crosshairMm, x: nextMm });
		};

		return (
			<div
				className="lg:hidden shrink-0 bg-[var(--paper-strong)] border-t border-[var(--line)] px-2.5 py-2 flex flex-col gap-1.5 z-20"
				data-testid="cbct-mobile-slice-scrubber"
			>
				<div className="flex items-center justify-between gap-2 text-xs">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIdx(currentIdx - 1)}
						className="min-w-[44px] min-h-[44px] px-2 font-mono"
						aria-label="Предыдущий срез"
					>
						&lt;
					</DenteButton>
					<div className="flex-1 flex flex-col gap-0.5">
						<div className="flex items-center justify-between text-[11px] font-mono text-[var(--ink-muted)]">
							<span>Срез {currentIdx} / {totalSlices}</span>
							{typeof windowWidth === "number" && typeof windowLevel === "number" && (
								<span>W:{windowWidth} L:{windowLevel}</span>
							)}
						</div>
						<input
							type="range"
							min={1}
							max={Math.max(1, totalSlices)}
							value={currentIdx}
							onChange={(e) => setIdx(Number(e.target.value))}
							className="w-full h-2 accent-[var(--primary)]"
							aria-label="Позиция среза"
						/>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIdx(currentIdx + 1)}
						className="min-w-[44px] min-h-[44px] px-2 font-mono"
						aria-label="Следующий срез"
					>
						&gt;
					</DenteButton>
				</div>
			</div>
		);
	};

	return (
		<div className="flex-1 flex flex-col min-h-0 min-w-0 w-full h-full">
			<div
				ref={quadGridRef}
				style={
					{
						"--cbct-split-x": `${(splitX * 100).toFixed(2)}%`,
						"--cbct-split-y": `${(splitY * 100).toFixed(2)}%`,
					} as React.CSSProperties
				}
				className="cbct-split-quad-grid flex-1 flex flex-col min-h-0 min-w-0 w-full h-full relative"
				data-testid="cbct-mpr-quad-grid"
			>
				<div className="contents">
					{/* Ez3D-i Canonical 4-Quadrant MPR: Q1=Coronal (TL), Q2=Sagittal (TR), Q3=Axial (BL), Q4=3D Skull (BR) */}
					{renderers.renderCoronal(mobileActiveTab === "coronal" ? "flex-1 flex flex-col w-full h-full" : "hidden lg:flex lg:flex-col w-full h-full")}
					{renderers.renderSagittal(mobileActiveTab === "sagittal" ? "flex-1 flex flex-col w-full h-full" : "hidden lg:flex lg:flex-col w-full h-full")}
					{renderers.renderAxial(mobileActiveTab === "axial" ? "flex-1 flex flex-col w-full h-full" : "hidden lg:flex lg:flex-col w-full h-full")}
					{renderers.renderVolume3D(mobileActiveTab === "panoramic" || mobileActiveTab === "volume3d" ? "flex-1 flex flex-col w-full h-full" : "hidden lg:flex lg:flex-col w-full h-full")}
				</div>

			{/* Interactive Splitter Controls (Desktop only) */}
			{/* 1. Vertical Splitter Bar */}
			<div
				onPointerDown={(e) => {
					e.preventDefault();
					setIsDraggingSplitter("x");
				}}
				style={{ left: `calc(${(splitX * 100).toFixed(2)}% - 3px)` }}
				className="hidden lg:block absolute top-0 bottom-0 w-1.5 cursor-col-resize z-30 group"
				title="Перетащите для изменения ширины окон (двойной клик — сброс 50%)"
				onDoubleClick={() => setSplitX(0.5)}
				data-testid="cbct-mpr-vertical-splitter"
			>
				<div className="w-0.5 h-full mx-auto bg-[var(--line)] group-hover:bg-[var(--primary)] transition-colors" />
			</div>

			{/* 2. Horizontal Splitter Bar */}
			<div
				onPointerDown={(e) => {
					e.preventDefault();
					setIsDraggingSplitter("y");
				}}
				style={{ top: `calc(${(splitY * 100).toFixed(2)}% - 3px)` }}
				className="hidden lg:block absolute left-0 right-0 h-1.5 cursor-row-resize z-30 group"
				title="Перетащите для изменения высоты окон (двойной клик — сброс 50%)"
				onDoubleClick={() => setSplitY(0.5)}
				data-testid="cbct-mpr-horizontal-splitter"
			>
				<div className="h-0.5 w-full my-auto bg-[var(--line)] group-hover:bg-[var(--primary)] transition-colors" />
			</div>

			{/* 3. Central 4-Way Crosshair Splitter Knob */}
			<div
				onPointerDown={(e) => {
					e.preventDefault();
					setIsDraggingSplitter("center");
				}}
				onDoubleClick={() => {
					setSplitX(0.5);
					setSplitY(0.5);
				}}
				style={{
					left: `calc(${(splitX * 100).toFixed(2)}% - 7px)`,
					top: `calc(${(splitY * 100).toFixed(2)}% - 7px)`,
				}}
				className="hidden lg:flex absolute w-3.5 h-3.5 rounded-full bg-[var(--paper-strong)] border border-[var(--line)] hover:border-[var(--primary)] items-center justify-center cursor-move z-40 shadow-md group transition-transform hover:scale-125"
				title="4-сторонний сплиттер: перетащите для изменения размеров окон (двойной клик — сброс 50/50)"
				data-testid="cbct-mpr-grid-splitter-knob"
			>
				<div className="w-1 h-1 rounded-full bg-[var(--ink-muted)] group-hover:bg-[var(--primary)]" />
			</div>
			</div>
			{renderMobileSliceControls()}
		</div>
	);
};
