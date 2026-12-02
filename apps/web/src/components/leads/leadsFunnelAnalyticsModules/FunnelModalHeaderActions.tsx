import React from "react";
/**
 * DENTE Dental CRM — Funnel Modal Header Actions Toolbar
 * Mandate 8b (<= 120 lines)
 */

import { Clock, Copy, Download, X } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

export interface FunnelModalHeaderActionsProps {
	readonly onOpenLeakDetector?: (() => void) | undefined;
	readonly onCopySummary: () => void;
	readonly onExportCsv: () => void;
	readonly onClose: () => void;
}

export function FunnelModalHeaderActions({
	onOpenLeakDetector,
	onCopySummary,
	onExportCsv,
	onClose,
}: FunnelModalHeaderActionsProps) {
	return (
		<div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
			{onOpenLeakDetector && (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onOpenLeakDetector}
					leftIcon={<Clock className="w-3.5 h-3.5" />}
					className="!text-[var(--primary)] !border-[var(--primary)]/40"
					data-testid="btn-analytics-open-leak-detector"
					title="Детектор клинических утечек CRM (210+ дней)"
					aria-label="Детектор утечек"
				>
					Детектор утечек
				</DenteButton>
			)}

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={onCopySummary}
				leftIcon={<Copy className="w-3.5 h-3.5" />}
				title="Скопировать текстовую сводку для руководителя / Telegram"
				aria-label="Скопировать сводку"
			>
				Скопировать дайджест
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={onExportCsv}
				leftIcon={<Download className="w-3.5 h-3.5" />}
				title="Выгрузить полный отчёт в формате CSV (Excel)"
				aria-label="Экспорт в CSV"
			>
				Экспорт CSV
			</DenteButton>

			<DenteButton
				variant="ghost"
				size="sm"
				onClick={onClose}
				className="!w-8 !h-8 !px-0"
				aria-label="Закрыть окно"
			>
				<X className="w-5 h-5" />
			</DenteButton>
		</div>
	);
}
