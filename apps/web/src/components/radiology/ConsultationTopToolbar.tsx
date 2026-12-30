/**
 * DENTE CRM — EzDent-i Consultation Top Toolbar
 *
 * Implements:
 * 1. Branded EzDent-i consultation badge
 * 2. Real-time patient telemetry banner (Screenshot 25 top right)
 * 3. Left vs Right active viewport focus selector
 * 4. Chairside interactive tools (Pan, Laser Pointer, Arrow, Pencil, Eraser)
 * 5. Synchronous Pan & Zoom toggle ([🔗 Синхронно: ВКЛ/ВЫКЛ])
 * 6. Reset view & Grayscale Negative invert
 * 7. Snapshot (Camera) capture button
 * 8. 1-Click Form 043/u protocol injection
 *
 * Mandate 8b: Decomposed helper module (<250 lines).
 * Mandate 8e: Single-row desktop toolbar density (32-36px).
 */

import React from "react";
import {
	ArrowUpRight,
	BookOpen,
	Camera,
	Eraser,
	Flame,
	Link2,
	Link2Off,
	Maximize2,
	Minimize2,
	Move,
	Pencil,
	SplitSquareHorizontal,
	X,
	Zap,
} from "lucide-react";
import type { ConsultationSlot } from "./consultationCanvasRenderers.js";
import { DenteButton } from "../ui";

export type ConsultationSplitMode = "comparison" | "atlas" | "consultation" | "dynamics";

export interface ConsultationTopToolbarProps {
	readonly patientName?: string | undefined;
	readonly patientCardNumber?: string | undefined;
	readonly patientAge?: string | number | undefined;
	readonly patientGender?: string | undefined;
	readonly activeSlot: ConsultationSlot;
	readonly onSelectSlot: (slot: ConsultationSlot) => void;
	readonly splitMode?: ConsultationSplitMode | undefined;
	readonly onToggleSplitMode?: (() => void) | undefined;
	readonly activeTool: "pan" | "laser" | "arrow" | "pencil" | "eraser";
	readonly onSelectTool: (tool: "pan" | "laser" | "arrow" | "pencil" | "eraser") => void;
	readonly isSyncNav: boolean;
	readonly onToggleSyncNav: () => void;
	readonly onResetView: () => void;
	readonly onToggleInvert: () => void;
	readonly onClearAnnotations: () => void;
	readonly onTakeSnapshot: () => void;
	readonly onInsertProtocol: () => void;
	readonly isFullscreen: boolean;
	readonly onToggleFullscreen: () => void;
	readonly onClose?: (() => void) | undefined;
}

export const ConsultationTopToolbar: React.FC<ConsultationTopToolbarProps> = ({
	patientName = "",
	patientCardNumber = "",
	patientAge,
	patientGender,
	activeSlot,
	onSelectSlot,
	splitMode = "comparison",
	onToggleSplitMode,
	activeTool,
	onSelectTool,
	isSyncNav,
	onToggleSyncNav,
	onResetView,
	onToggleInvert,
	onClearAnnotations,
	onTakeSnapshot,
	onInsertProtocol,
	isFullscreen,
	onToggleFullscreen,
	onClose,
}) => {
	const isAtlasMode = splitMode === "atlas";

	return (
		<div
			data-testid="consultation-top-toolbar"
			className="flex items-center justify-between px-3 py-1 bg-[var(--paper,#0f172a)] border-b border-[var(--line,#1e293b)] text-xs h-9 min-h-[34px] max-h-[36px] shrink-0 select-none"
		>
			{/* Left: Brand Badge, Mode Switcher, Telemetry & Active Viewport Switcher */}
			<div className="flex items-center gap-2">
				<span className="px-2 py-0.5 rounded font-bold text-[11px] bg-[#00C853] text-[#022c15] flex items-center gap-1 shrink-0">
					<SplitSquareHorizontal size={13} />
					<span>
						{isAtlasMode ? "Консультация · Атлас" : "Клинический сплит «До / После»"}
					</span>
				</span>

				{onToggleSplitMode && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onToggleSplitMode}
						className={`h-auto px-2.5 py-0.5 rounded text-[11px] font-bold gap-1.5 shadow-none ${
							isAtlasMode
								? "bg-[#164e63] border-[#06b6d4] text-[#67e8f9] hover:bg-[#164e63]/90"
								: "bg-[#064e3b] border-[#00C853] text-[#34d399] hover:bg-[#064e3b]/90"
						}`}
						data-testid="btn-toggle-split-mode"
						title={
							isAtlasMode
								? "Переключить на клиническое сравнение снимков До/После"
								: "Переключить на Анатомический атлас патологий"
						}
					>
						{isAtlasMode ? (
							<>
								<BookOpen size={12} className="text-[#38bdf8]" />
								<span>Анатомический атлас</span>
							</>
						) : (
							<>
								<SplitSquareHorizontal size={12} className="text-[#00C853]" />
								<span>Снимки «До / После»</span>
							</>
						)}
					</DenteButton>
				)}

				{/* Patient Telemetry (Screenshot 25 banner) */}
				{(patientName || patientCardNumber) && (
					<span className="text-[11px] text-slate-300 font-mono hidden 2xl:inline whitespace-nowrap truncate max-w-[260px]">
						{patientCardNumber && <>{patientCardNumber} </>}
						{patientName && <strong className="text-white font-sans">{patientName}</strong>}
						{(patientAge || patientGender) && (
							<span className="ml-1 text-slate-400">
								{[patientAge, patientGender].filter(Boolean).join(" ")}
							</span>
						)}
					</span>
				)}

				{/* Active Window Focus Indicator */}
				<div className="flex items-center gap-1 bg-[var(--paper-soft)] p-0.5 rounded-lg border border-[var(--line)] ml-1 shrink-0">
					<DenteButton
						type="button"
						variant={activeSlot === "left" ? "primary" : "ghost"}
						size="sm"
						onClick={() => onSelectSlot("left")}
						className="h-auto px-2 py-0.5 rounded text-[11px] font-semibold"
						data-testid="btn-select-slot-left"
					>
						Слева (До)
					</DenteButton>
					<DenteButton
						type="button"
						variant={activeSlot === "right" ? "primary" : "ghost"}
						size="sm"
						onClick={() => onSelectSlot("right")}
						className="h-auto px-2 py-0.5 rounded text-[11px] font-semibold"
						data-testid="btn-select-slot-right"
					>
						{isAtlasMode ? "Справа (Атлас)" : "Справа (После)"}
					</DenteButton>
				</div>
			</div>

			{/* Center: Interactive Viewport Tools */}
			<div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
				<div className="flex items-center gap-1 bg-[var(--paper-soft)] p-0.5 rounded-lg border border-[var(--line)] shrink-0">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onSelectTool("pan")}
						className={`h-auto px-2 py-0.5 rounded text-[11px] font-semibold gap-1 ${
							activeTool === "pan"
								? "bg-[var(--teal-surface)] text-[var(--palette-teal-200)]"
								: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
						}`}
						data-testid="btn-tool-pan"
						title="Панорамирование снимка (Рука)"
						leftIcon={<Move size={12} />}
					>
						<span>Рука</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onSelectTool("laser")}
						className={`h-auto px-2 py-0.5 rounded text-[11px] font-semibold gap-1 ${
							activeTool === "laser"
								? "bg-rose-500/20 text-rose-500 font-bold shadow-xs hover:bg-rose-500/20 hover:text-rose-500"
								: "text-rose-500 hover:text-rose-400"
						}`}
						data-testid="btn-tool-laser"
						title="Лазерная указка для демонстрации пациенту"
						leftIcon={<Flame size={12} className="text-rose-500 animate-pulse" />}
					>
						<span>Лазер</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onSelectTool("arrow")}
						className={`h-auto px-2 py-0.5 rounded text-[11px] font-semibold gap-1 ${
							activeTool === "arrow"
								? "bg-[var(--teal-surface)] text-[var(--palette-teal-200)]"
								: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
						}`}
						data-testid="btn-tool-arrow"
						title="Векторная стрелка патологии"
						leftIcon={<ArrowUpRight size={12} />}
					>
						<span>Стрелка</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onSelectTool("pencil")}
						className={`h-auto px-2 py-0.5 rounded text-[11px] font-semibold gap-1 ${
							activeTool === "pencil"
								? "bg-[var(--teal-surface)] text-[var(--palette-teal-200)]"
								: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
						}`}
						data-testid="btn-tool-pencil"
						title="Карандаш (свободное рисование)"
						leftIcon={<Pencil size={12} />}
					>
						<span>Маркер</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onClearAnnotations}
						className="h-auto px-1.5 py-0.5 rounded text-slate-400 hover:text-rose-400 text-[11px]"
						data-testid="btn-tool-eraser"
						title="Очистить аннотации активного окна"
					>
						<Eraser size={12} />
					</DenteButton>
				</div>

				{/* Synchronized Zoom/Pan Toggle (Screenshot 25 Invariant) */}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onToggleSyncNav}
					className={`h-auto px-2 py-0.5 rounded text-[11px] font-semibold gap-1 shadow-none ${
						isSyncNav
							? "bg-[#064e3b] border-[#00C853] text-[#34d399] hover:bg-[#064e3b]/90"
							: "bg-[var(--palette-graphite-900)] border-[rgba(150,180,172,0.28)] text-[var(--palette-graphite-200)] hover:text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-850)]"
					}`}
					data-testid="btn-toggle-sync-nav"
					title={
						isSyncNav
							? "Синхронная навигация обоих окон включена"
							: "Раздельная навигация окон"
					}
					leftIcon={isSyncNav ? <Link2 size={12} /> : <Link2Off size={12} />}
				>
					<span>{isSyncNav ? "Синхронно: ВКЛ" : "Раздельно"}</span>
				</DenteButton>

				{/* Reset Zoom & Center */}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onResetView}
					className="h-auto px-2 py-0.5 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] text-[11px] shadow-none"
					data-testid="btn-reset-view"
					title="Сбросить масштаб и положение (1:1 / Центр)"
				>
					1:1 / Центр
				</DenteButton>

				{/* Invert Grayscale */}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onToggleInvert}
					className="h-auto px-2 py-0.5 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] text-[11px] shadow-none"
					data-testid="btn-toggle-invert"
					title="Инверсия шкалы серого (Негатив)"
				>
					Негатив
				</DenteButton>

				{/* Snapshot / Camera tool (Screenshot 25) */}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onTakeSnapshot}
					className="h-auto px-2 py-0.5 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] text-[11px] gap-1 shadow-none"
					data-testid="btn-consultation-snapshot"
					title="Сохранить снимок сплит-сравнения в карту пациента"
					leftIcon={<Camera size={12} className="text-emerald-500" />}
				>
					<span>Снимок</span>
				</DenteButton>
			</div>

			{/* Right: Clinical Note, Fullscreen, Close */}
			<div className="flex items-center gap-2 shrink-0">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onInsertProtocol}
					className="h-auto px-2.5 py-1 rounded font-bold text-[11px] bg-[var(--teal-surface)] border-[rgba(94,234,212,0.45)] text-[var(--palette-teal-200)] hover:bg-[var(--palette-teal-700)] hover:text-white gap-1 shadow-none"
					data-testid="btn-insert-consultation-note"
					title="Внести факт проведения визуальной консультации в медицинскую карту"
					leftIcon={<Zap size={12} />}
				>
					<span>Внести в карту</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onToggleFullscreen}
					className="h-auto p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] shadow-none"
					data-testid="btn-consultation-fullscreen"
					title={isFullscreen ? "Выйти из полного экрана (Esc)" : "Полноэкранный режим консультации"}
				>
					{isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
				</DenteButton>

				{onClose && (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onClose}
						className="h-auto p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] border border-[var(--line)]"
						data-testid="btn-consultation-close"
						title="Закрыть консультацию (Esc)"
					>
						<X size={14} />
					</DenteButton>
				)}
			</div>
		</div>
	);
};
