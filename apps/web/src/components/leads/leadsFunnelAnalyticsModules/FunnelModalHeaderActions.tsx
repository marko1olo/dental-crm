import React from "react";
/**
 * DENTE Dental CRM — Funnel Modal Header Actions Toolbar
 * Mandate 8b (<= 120 lines)
 */

import { Clock, Copy, Download } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

export interface FunnelModalHeaderActionsProps {
	readonly onOpenLeakDetector?: (() => void) | undefined;
	readonly onCopySummary: () => void;
	readonly onExportCsv: () => void;
	readonly onClose?: (() => void) | undefined;
}

export function FunnelModalHeaderActions({
	onOpenLeakDetector,
	onCopySummary,
	onExportCsv,
}: FunnelModalHeaderActionsProps) {
	return (
		<div className="flex items-center gap-1.5 sm:gap-2 flex-wrap w-full sm:w-auto">
			{onOpenLeakDetector && (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onOpenLeakDetector}
					leftIcon={<Clock className="w-3.5 h-3.5" />}
					className="!border-[var(--primary)]/40 shrink-0 whitespace-nowrap"
					data-testid="btn-analytics-open-leak-detector"
					title="Детектор клинических утечек (210+ дней)"
					aria-label="Детектор утечек"
				>
					<span className="hidden sm:inline">Детектор утечек</span>
					<span className="sm:hidden">Утечки</span>
				</DenteButton>
			)}

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={onCopySummary}
				leftIcon={<Copy className="w-3.5 h-3.5" />}
				className="shrink-0 whitespace-nowrap"
				title="Скопировать текстовую сводку для руководителя"
				aria-label="Скопировать сводку"
			>
				<span className="hidden sm:inline">Скопировать дайджест</span>
				<span className="sm:hidden">Сводка</span>
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={onExportCsv}
				leftIcon={<Download className="w-3.5 h-3.5" />}
				className="shrink-0 whitespace-nowrap"
				title="Выгрузить полный отчёт в формате CSV"
				aria-label="Экспорт в CSV"
			>
				<span className="hidden sm:inline">Экспорт CSV</span>
				<span className="sm:hidden">CSV</span>
			</DenteButton>
		</div>
	);
}
