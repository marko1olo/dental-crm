/**
 * DENTE CRM — Radiology Report Studio Toolbar (Layer 1)
 * Standards: Apple HIG Segmented Controls for layout presets, tool buttons, zoom and CTAs.
 */

import React from "react";
import {
	Columns2,
	Download,
	FileText,
	Grid2X2,
	Image as ImageIcon,
	Printer,
	RotateCcw,
	Rows2,
	Settings,
	Square,
	Trash2,
	Type,
	X,
	ZoomIn,
	ZoomOut,
} from "lucide-react";
import type { RadiologyReportLayoutPreset, ReportPrintSettings } from "./types";
import { DenteButton } from "../../ui";

export interface ReportStudioToolbarProps {
	settings: ReportPrintSettings;
	activeLayout: RadiologyReportLayoutPreset;
	onApplyLayout: (layout: RadiologyReportLayoutPreset) => void;
	onAddImageFrame: () => void;
	onAddTextFrame: () => void;
	onResetFrames: () => void;
	hasSelectedFrame: boolean;
	onDeleteSelected: () => void;
	viewZoom: number;
	onZoomChange: (updater: (prev: number) => number) => void;
	onOpenSettings: () => void;
	onExportPdf: () => void;
	onPrint: () => void;
	onClose: () => void;
}

export const ReportStudioToolbar: React.FC<ReportStudioToolbarProps> = ({
	settings,
	activeLayout,
	onApplyLayout,
	onAddImageFrame,
	onAddTextFrame,
	onResetFrames,
	hasSelectedFrame,
	onDeleteSelected,
	viewZoom,
	onZoomChange,
	onOpenSettings,
	onExportPdf,
	onPrint,
	onClose,
}) => {
	return (
		<header className="radiology-report-toolbar">
			{/* Left: Branding & Page Specs */}
			<div className="radiology-report-brand">
				<div className="radiology-report-icon-box">
					<FileText className="w-4 h-4" />
				</div>
				<div>
					<h2 className="radiology-report-title">Конструктор отчетов А4</h2>
					<div className="radiology-report-subtitle">
						{settings.pageSize === "14x17_film" ? "14x17\" Пленка" : settings.pageSize} ·{" "}
						{settings.orientation === "portrait" ? "Книжная ориентация" : "Альбомная ориентация"}
					</div>
				</div>
			</div>

			{/* Center: Segmented Control Layout Switcher & Action Tools */}
			<div className="flex items-center gap-2">
				<div className="radiology-segmented-control" role="group" aria-label="Раскладка отчета">
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => onApplyLayout("single")}
						className={`radiology-segment-btn h-auto min-h-0 ${activeLayout === "single" ? "active" : ""}`}
						title="1 снимок на лист"
						leftIcon={<Square className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>1 снимок</span>
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => onApplyLayout("two_vertical")}
						className={`radiology-segment-btn h-auto min-h-0 ${activeLayout === "two_vertical" ? "active" : ""}`}
						title="2 снимка вертикально"
						data-testid="btn-layout-two-vert"
						leftIcon={<Rows2 className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>2 верт.</span>
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => onApplyLayout("two_horizontal")}
						className={`radiology-segment-btn h-auto min-h-0 ${activeLayout === "two_horizontal" ? "active" : ""}`}
						title="2 снимка рядом (сплит)"
						leftIcon={<Columns2 className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>2 гориз.</span>
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => onApplyLayout("grid_four")}
						className={`radiology-segment-btn h-auto min-h-0 ${activeLayout === "grid_four" ? "active" : ""}`}
						title="Сетка 4 снимка"
						leftIcon={<Grid2X2 className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>4 снимка</span>
					</DenteButton>
				</div>

				<div className="h-5 w-px bg-[var(--line)] mx-1" />

				{/* Insert & Reset Tools */}
				<DenteButton
					variant="secondary"
					onClick={onAddImageFrame}
					className="px-3.5 text-sm font-medium gap-2 shrink-0"
					data-testid="btn-add-image-frame"
					title="Добавить снимок в макет"
					leftIcon={<ImageIcon className="w-4 h-4 shrink-0" />}
				>
					<span>+ Снимок</span>
				</DenteButton>

				<DenteButton
					variant="secondary"
					onClick={onAddTextFrame}
					className="px-3.5 text-sm font-medium gap-2 shrink-0"
					data-testid="btn-add-text-frame"
					title="Добавить текстовый блок описания"
					leftIcon={<Type className="w-4 h-4 shrink-0" />}
				>
					<span>+ Текст</span>
				</DenteButton>

				<DenteButton
					variant="secondary"
					onClick={onResetFrames}
					className="px-3.5 text-sm font-medium gap-2 shrink-0"
					title="Сбросить макет к стандарту"
					leftIcon={<RotateCcw className="w-4 h-4 shrink-0" />}
				>
					<span>Сброс</span>
				</DenteButton>

				{hasSelectedFrame && (
					<DenteButton
						variant="destructive-ghost"
						onClick={onDeleteSelected}
						className="px-3.5 text-sm font-medium gap-2 shrink-0 border border-[var(--danger-soft)]"
						data-testid="btn-delete-frame"
						title="Удалить выбранную рамку"
						leftIcon={<Trash2 className="w-4 h-4 shrink-0" />}
					>
						<span>Удалить</span>
					</DenteButton>
				)}
			</div>

			{/* Right: Scale Zoom, Settings & Primary CTAs */}
			<div className="flex items-center gap-2">
				<div className="flex items-center gap-1">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onZoomChange((z) => Math.max(50, z - 10))}
						className="w-8 px-0 rounded-md"
						title="Уменьшить масштаб"
						aria-label="Уменьшить масштаб"
					>
						<ZoomOut className="w-3.5 h-3.5 shrink-0" />
					</DenteButton>
					<span className="font-mono text-xs text-[var(--ink-muted)] px-1.5 tabular-nums">{viewZoom}%</span>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onZoomChange((z) => Math.min(150, z + 10))}
						className="w-8 px-0 rounded-md"
						title="Увеличить масштаб"
						aria-label="Увеличить масштаб"
					>
						<ZoomIn className="w-3.5 h-3.5 shrink-0" />
					</DenteButton>
				</div>

				<DenteButton
					variant="secondary"
					onClick={onOpenSettings}
					className="px-3.5 text-sm font-medium gap-2 shrink-0"
					data-testid="btn-open-print-settings"
					title="Настройки параметров листа и колонтитулов"
					leftIcon={<Settings className="w-4 h-4 shrink-0" />}
				>
					<span>Параметры</span>
				</DenteButton>

				<DenteButton
					variant="secondary"
					onClick={onExportPdf}
					className="px-3.5 text-sm font-medium gap-2 shrink-0"
					title="Экспорт отчета в PDF"
					leftIcon={<Download className="w-4 h-4 shrink-0" />}
				>
					<span>Экспорт PDF</span>
				</DenteButton>

				<DenteButton
					variant="primary"
					onClick={onPrint}
					className="px-3.5 text-sm font-medium gap-2 shrink-0 shadow-sm"
					data-testid="btn-execute-print"
					title="Печать отчета (Ctrl+P)"
					leftIcon={<Printer className="w-4 h-4 shrink-0" />}
				>
					<span>Печать (Ctrl+P)</span>
				</DenteButton>

				<DenteButton
					variant="ghost"
					onClick={onClose}
					className="w-9 px-0 shrink-0 text-[var(--ink-muted)] hover:text-[var(--ink)] ml-1"
					data-testid="btn-close-report-studio"
					title="Закрыть студию отчетов (Esc)"
					aria-label="Закрыть"
				>
					<X className="w-4 h-4 shrink-0" />
				</DenteButton>
			</div>
		</header>
	);
};
