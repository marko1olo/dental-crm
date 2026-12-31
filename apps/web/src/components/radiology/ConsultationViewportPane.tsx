/**
 * DENTE CRM — EzDent-i Consultation Viewport Pane (ConsultationViewportPane)
 *
 * Dedicated dual-view viewport pane for chairside consultation:
 * - High-contrast clinical X-ray presentation
 * - 3px #00C853 emerald active slot focus border (Screenshot 25 invariant)
 * - Header telemetry pill: "ДО ЛЕЧЕНИЯ" / "ПОСЛЕ ЛЕЧЕНИЯ" / "АТЛАС ПАТОЛОГИИ"
 * - HTML5 Canvas with Pan/Zoom, Laser spotlight, and Vector markers
 *
 * Mandate 8b: Decomposed helper module (<150 lines).
 */

import React from "react";
import type { ConsultationSlot, ViewportState } from "./consultationCanvasRenderers.js";
import type { ConsultationSplitMode } from "./ConsultationTopToolbar.js";

export interface ConsultationViewportPaneProps {
	readonly slot: ConsultationSlot;
	readonly isActive: boolean;
	readonly state: ViewportState;
	readonly splitMode: ConsultationSplitMode;
	readonly canvasRef: React.RefObject<HTMLCanvasElement | null>;
	readonly activeTool: "pan" | "laser" | "arrow" | "pencil" | "eraser";
	readonly onSelectSlot: (slot: ConsultationSlot) => void;
	readonly onWheel: (slot: ConsultationSlot, e: React.WheelEvent<HTMLCanvasElement>) => void;
	readonly onMouseDown: (slot: ConsultationSlot, e: React.MouseEvent<HTMLCanvasElement>) => void;
	readonly onMouseMove: (slot: ConsultationSlot, e: React.MouseEvent<HTMLCanvasElement>) => void;
	readonly onMouseUp: (slot: ConsultationSlot) => void;
}

export const ConsultationViewportPane: React.FC<ConsultationViewportPaneProps> = ({
	slot,
	isActive,
	state,
	splitMode,
	canvasRef,
	activeTool,
	onSelectSlot,
	onWheel,
	onMouseDown,
	onMouseMove,
	onMouseUp,
}) => {
	const isLeft = slot === "left";
	const isAtlas = splitMode === "atlas";

	// Status badge configuration
	const badgeColor = isLeft ? "var(--ok-fg)" : isAtlas ? "var(--palette-teal-300)" : "var(--info-fg)";
	const badgeBg = isLeft
		? "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[rgba(74,222,128,0.45)]"
		: isAtlas
			? "bg-[var(--teal-soft)] text-[var(--palette-teal-200)] border-[rgba(94,234,212,0.45)]"
			: "bg-[var(--info-bg)] text-[var(--info-fg)] border-[rgba(56,189,248,0.45)]";
	const badgeLabel = isLeft
		? "До лечения"
		: isAtlas
			? "Атлас патологии"
			: "После лечения";

	return (
		<div
			data-testid={`viewport-${slot}-container`}
			onClick={() => onSelectSlot(slot)}
			style={{
				flex: 1,
				position: "relative",
				borderRadius: "8px",
				overflow: "hidden",
				backgroundColor: "var(--palette-graphite-950)",
				border: isActive ? "3px solid var(--teal, #0d9488)" : "1px solid var(--line, #1e293b)",
				boxShadow: isActive ? "0 0 16px rgba(0, 200, 83, 0.4)" : "none",
			}}
			className={`viewport-${slot} flex flex-col transition-all duration-150`}
		>
			{/* Top Header Floating Telemetry Pill */}
			<div
				style={{
					backgroundColor: "color-mix(in srgb, var(--palette-graphite-950) 94%, transparent)",
					borderColor: "var(--line-strong)",
					color: "var(--palette-graphite-100)",
					boxShadow: "0 2px 8px rgba(0, 0, 0, 0.5)",
				}}
				className="absolute top-2 left-2 z-10 flex items-center gap-2 px-2.5 py-1 rounded border border-[var(--line-strong)] select-none"
			>
				<span
					style={{ backgroundColor: badgeColor }}
					className="w-2.5 h-2.5 rounded-full animate-pulse"
				/>
				<span
					className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${badgeBg}`}
				>
					{badgeLabel}
				</span>
				<span className="text-[11px] font-bold max-w-[260px] truncate text-[var(--palette-graphite-100)]">
					{state.title}
				</span>
				{state.toothCode && (
					<span
						style={{
							backgroundColor: isLeft ? "var(--ok-fg)" : "var(--palette-teal-300)",
							color: "var(--palette-graphite-950)",
						}}
						className="text-[10px] font-mono font-bold px-1 rounded"
					>
						#{state.toothCode}
					</span>
				)}
				<span className="text-[10px] font-mono text-[var(--palette-graphite-300)]">{state.subtitle}</span>
			</div>

			{/* HTML5 Diagnostic Canvas */}
			<canvas
				ref={canvasRef}
				data-testid={`consultation-canvas-${slot}`}
				className="w-full h-full block"
				style={{
					cursor:
						activeTool === "pan"
							? "grab"
							: activeTool === "laser"
								? "none"
								: "crosshair",
				}}
				onWheel={(e) => onWheel(slot, e)}
				onMouseDown={(e) => onMouseDown(slot, e)}
				onMouseMove={(e) => onMouseMove(slot, e)}
				onMouseUp={() => onMouseUp(slot)}
				onContextMenu={(e) => e.preventDefault()}
			/>
		</div>
	);
};
