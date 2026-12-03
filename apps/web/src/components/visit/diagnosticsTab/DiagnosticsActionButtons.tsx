import { Camera, Columns2, FileText, FolderInput, Plus } from "lucide-react";
import React from "react";
import type { DiagnosticTabMode } from "./types";
import { DenteButton } from "../../ui";

export interface DiagnosticsActionButtonsProps {
	readonly diagnosticMode: DiagnosticTabMode;
	readonly onOpenReportStudio: () => void;
	readonly onOpenRadiologyReferral: () => void;
	readonly onOpenDirectRvg?: (() => void) | undefined;
	readonly onOpenHotFolder?: (() => void) | undefined;
	readonly onOpenDicomViewer?: (() => void) | undefined;
	readonly onOpenComparison?: (() => void) | undefined;
}

export function DiagnosticsActionButtons({
	diagnosticMode,
	onOpenReportStudio,
	onOpenRadiologyReferral,
	onOpenDirectRvg,
	onOpenHotFolder,
	onOpenDicomViewer,
	onOpenComparison,
}: DiagnosticsActionButtonsProps) {
	return (
		<div className="flex items-center gap-1.5 shrink-0 flex-nowrap">
			{/* ЕДИНСТВЕННЫЙ Primary CTA в панели диагностики */}
			{diagnosticMode === "rvg" && onOpenDirectRvg && (
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					onClick={onOpenDirectRvg}
					data-testid="btn-open-direct-rvg-modal"
					className="diag-btn-teal h-7 min-h-[28px] px-2.5 font-semibold shrink-0"
					title="Прямой захват снимка с датчика визиографа"
					leftIcon={<Camera className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>+ Захват с датчика</span>
				</DenteButton>
			)}

			{/* Вторичные нейтральные действия: тонкий 1px бордер var(--line), без радуги */}
			{diagnosticMode === "rvg" && onOpenHotFolder && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onOpenHotFolder}
					data-testid="btn-open-hot-folder-modal"
					className="diag-btn h-7 min-h-[28px] px-2 font-medium gap-1 shrink-0"
					title="Папка автозахвата снимков: автоматический импорт из каталога визиографа"
					leftIcon={<FolderInput className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />}
				>
					<span>Автозахват</span>
				</DenteButton>
			)}

			{onOpenComparison && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onOpenComparison}
					data-testid="btn-compare-visiograph-scans"
					className="diag-btn h-7 min-h-[28px] px-2.5 font-medium shrink-0"
					title="Сравнение прицельных снимков визиографа До / После лечения (EzDent-i Dual View)"
					leftIcon={<Columns2 className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />}
				>
					<span>Сравнить (До/После)</span>
				</DenteButton>
			)}

			{onOpenDicomViewer && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onOpenDicomViewer}
					data-testid="btn-open-dicom-viewer-modal"
					className="diag-btn h-7 min-h-[28px] px-2.5 font-medium gap-1 shrink-0"
					title="Открыть просмотрщик DICOM снимков"
					leftIcon={<FileText className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />}
				>
					<span>DICOM</span>
				</DenteButton>
			)}

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onOpenReportStudio}
				className="diag-btn h-7 min-h-[28px] px-2.5 font-medium gap-1 shrink-0"
				data-testid="btn-open-radiology-report-studio"
				title="Открыть студию радиологического отчёта и печати бланка A4"
				leftIcon={<FileText className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />}
			>
				<span>Отчёт (A4)</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onOpenRadiologyReferral}
				className="diag-btn h-7 min-h-[28px] px-2.5 font-medium gap-1 shrink-0"
				data-testid="btn-open-radiology-referral-modal"
				title="Выписать направление на КЛКТ / ОПТГ / ТРГ"
				leftIcon={<Plus className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />}
			>
				<span>Направление</span>
			</DenteButton>
		</div>
	);
}
