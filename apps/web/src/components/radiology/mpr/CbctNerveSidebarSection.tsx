/**
 * DENTE CRM — CBCT Mandibular Nerve Sidebar Section
 * Planmeca Romexis / Vatech Ez3D 2-Seed Semi-Automatic Tracing Controls
 *
 * Mandate 8b compliant (strictly <= 800 lines).
 * Mandate 8e: Doctor Autonomy (1-click reset, bilateral switching, node adjustment).
 */

import { Info, RotateCcw, Route, Trash2 } from "lucide-react";
import React from "react";
import type { Point3D } from "../cbctMprMath.js";
import { formatNerveStepStatus } from "./cbctNerveHitTest.js";
import {
	formatNerveNodesPlural,
	type NerveCanalSide,
} from "./cbctStudioTypes.js";
import { DenteButton } from "../../ui";

export interface CbctNerveSidebarSectionProps {
	readonly activeSide?: NerveCanalSide | undefined;
	readonly onSwitchSide?: ((side: NerveCanalSide) => void) | undefined;
	readonly nervePoints: readonly Point3D[];
	readonly setNervePoints: React.Dispatch<React.SetStateAction<Point3D[]>>;
	readonly nerveTotalLengthMm: number;
	readonly selectedNerveNodeIdx: number | null;
	readonly setSelectedNerveNodeIdx: (idx: number | null) => void;
	readonly onAutoTraceCanal?: (() => void) | undefined;
	readonly autoTraceNoticeRu?: string | null | undefined;
	readonly onShowToast?: (msg: string, type: "info" | "success" | "error") => void;
}

export const CbctNerveSidebarSection: React.FC<CbctNerveSidebarSectionProps> = ({
	activeSide = "left",
	onSwitchSide = () => {},
	nervePoints,
	setNervePoints,
	nerveTotalLengthMm,
	selectedNerveNodeIdx,
	setSelectedNerveNodeIdx,
	onAutoTraceCanal,
	autoTraceNoticeRu,
	onShowToast,
}) => {
	const stepInfo = formatNerveStepStatus(
		nervePoints.length,
		nerveTotalLengthMm,
		activeSide,
	);

	const handleDeleteNode = () => {
		if (nervePoints.length === 0) {
			onShowToast?.("Трасса канала IAN пока не содержит узлов", "info");
			return;
		}
		if (
			selectedNerveNodeIdx !== null &&
			selectedNerveNodeIdx >= 0 &&
			selectedNerveNodeIdx < nervePoints.length
		) {
			setNervePoints((prev) =>
				prev.filter((_, idx) => idx !== selectedNerveNodeIdx),
			);
			setSelectedNerveNodeIdx(null);
			onShowToast?.("Удален выбранный 3D-узел нерва", "info");
		} else if (nervePoints.length > 0) {
			setNervePoints((prev) => prev.slice(0, -1));
			onShowToast?.("Удален последний узел нерва", "info");
		}
	};

	const handleResetTrace = () => {
		if (nervePoints.length === 0) {
			onShowToast?.("Трасса канала IAN уже пуста", "info");
			return;
		}
		setNervePoints([]);
		setSelectedNerveNodeIdx(null);
		onShowToast?.("Трасса канала IAN сброшена", "info");
	};

	return (
		<div
			className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col gap-2.5"
			data-testid="cbct-nerve-tracer-card"
		>
			<div className="flex items-center justify-between">
				<div className="flex items-center gap-1.5">
					<span className="w-2 h-2 rounded-full bg-[var(--palette-teal-300)] shrink-0" />
					<span className="text-xs font-semibold text-[var(--ink)]">
						Нижнечелюстной канал
					</span>
				</div>
				<span className="text-[11px] font-mono text-[var(--palette-teal-200)] font-semibold">
					{formatNerveNodesPlural(nervePoints.length)} •{" "}
					{nerveTotalLengthMm.toFixed(1)} мм
				</span>
			</div>

			{/* БИЛАТЕРАЛЬНЫЙ ПЕРЕКЛЮЧАТЕЛЬ СТОРОНЫ */}
			<div
				className="flex items-center p-0.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-[11px]"
				role="group"
				aria-label="Переключение стороны канала"
			>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => onSwitchSide("right")}
					className={`flex-1 h-7 min-h-0 py-1 rounded-md text-[11px] font-medium ${
						activeSide === "right"
							? "bg-[var(--primary)] text-[var(--primary-fg)] font-semibold shadow-xs"
							: "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)]"
					}`}
					data-testid="cbct-nerve-side-right"
				>
					Правый (4.4-4.8)
				</DenteButton>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => onSwitchSide("left")}
					className={`flex-1 h-7 min-h-0 py-1 rounded-md text-[11px] font-medium ${
						activeSide === "left"
							? "bg-[var(--primary)] text-[var(--primary-fg)] font-semibold shadow-xs"
							: "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)]"
					}`}
					data-testid="cbct-nerve-side-left"
				>
					Левый (3.4-3.8)
				</DenteButton>
			</div>

			{/* ТЕЛЕМЕТРИЯ И СТАТУС ТРАССЫ */}
			<div className="text-[11px] text-[var(--ink-muted)] bg-[var(--paper)] p-2 rounded-lg border border-[var(--line)] flex flex-col gap-1">
				<div className="flex justify-between items-center">
					<span>Выбранный узел:</span>
					<span className="font-semibold font-mono text-[var(--ink)]">
						{selectedNerveNodeIdx !== null
							? `Узел #${selectedNerveNodeIdx + 1}`
							: "—"}
					</span>
				</div>
				<div className="flex justify-between items-center">
					<span>Безопасные пороги:</span>
					<span className="font-semibold text-[var(--ink)] font-mono">
						3.0мм апекс • 1.5мм риск
					</span>
				</div>
				<div className="flex justify-between items-center">
					<span>Статус трассировки:</span>
					<span
						className={`font-mono font-semibold ${
							nervePoints.length === 0
								? "text-[var(--ink-muted)]"
								: nervePoints.length === 1
									? "text-[var(--warning)]"
									: "text-[var(--success)]"
						}`}
						data-testid="cbct-nerve-status-label"
					>
						{nervePoints.length === 0
							? "1/2: Ментальное"
							: nervePoints.length === 1
								? "2/2: Мандибулярное"
								: "Готово"}
					</span>
				</div>
			</div>

			{/* КНОПКИ УДАЛЕНИЯ И СБРОСА */}
			<div className="grid grid-cols-2 gap-1.5">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleDeleteNode}
					className="py-1.5 px-2 bg-[var(--paper)] hover:bg-[var(--danger-soft,rgba(239,68,68,0.1))] text-[var(--danger)] border-[var(--line)] text-[11px] font-medium gap-1 min-h-[36px] max-md:min-h-[44px] shadow-none"
					data-testid="cbct-delete-nerve-node-btn"
					title="Удалить выбранный или последний узел (Backspace)"
					leftIcon={<Trash2 className="w-3.5 h-3.5 mr-1" />}
				>
					<span>Удалить узел</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleResetTrace}
					className="py-1.5 px-2 bg-[var(--paper)] hover:bg-[var(--paper-strong)] text-[var(--ink)] border-[var(--line)] text-[11px] font-medium gap-1 min-h-[36px] max-md:min-h-[44px] shadow-none"
					data-testid="cbct-reset-nerve-trace-btn"
					title="Очистить все точки канала нерва"
					leftIcon={<RotateCcw className="w-3.5 h-3.5 mr-1 text-[var(--ink-muted)]" />}
				>
					<span>Сброс трассы</span>
				</DenteButton>
			</div>

			{onAutoTraceCanal && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onAutoTraceCanal}
					className="w-full py-1.5 px-2.5 bg-[var(--paper)] hover:bg-[var(--paper-strong)] text-[var(--ink)] border-[var(--line)] text-[11px] font-medium gap-1.5 min-h-[36px] max-md:min-h-[44px] shadow-none"
					data-testid="cbct-auto-trace-nerve-btn"
					title="Построить трассу канала по 2 отмеченным точкам"
					leftIcon={<Route className="w-3.5 h-3.5 text-[var(--palette-teal-200)] shrink-0" />}
				>
					<span>Построить канал</span>
				</DenteButton>
			)}

			{autoTraceNoticeRu ? (
				<div
					className="text-[11px] leading-snug text-[var(--ink-muted)] bg-[var(--paper)] px-2.5 py-1.5 rounded-lg border border-[var(--line)]"
					role="status"
					data-testid="cbct-auto-trace-notice"
				>
					{autoTraceNoticeRu}
				</div>
			) : null}

			<div className="text-[10px] text-[var(--ink-muted)] leading-tight flex items-center gap-1">
				<Info className="w-3 h-3 text-[var(--palette-teal-200)] shrink-0" />
				<span>
					Укажите 2 точки на срезах (ментальное и нижнечелюстное отверстия)
				</span>
			</div>
		</div>
	);
};

export default CbctNerveSidebarSection;
