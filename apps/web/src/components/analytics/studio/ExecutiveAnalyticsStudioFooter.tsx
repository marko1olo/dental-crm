/**
 * apps/web/src/components/analytics/studio/ExecutiveAnalyticsStudioFooter.tsx
 *
 * Подвал экрана аналитики: экспорт CSV/Excel, печать и РОВНО ОДНА Primary CTA кнопка #0d9488
 * (Мандат 8am: Единый дизайн-код, 1 Primary CTA).
 */

import React from "react";
import { CheckCircle2, Download, FileDown, Printer, RefreshCw } from "lucide-react";
import { DenteButton } from "../../ui";

export interface ExecutiveAnalyticsStudioFooterProps {
	readonly isLoading: boolean;
	readonly exportSuccess: boolean;
	readonly onRefresh: () => void;
	readonly onPrint: () => void;
	readonly onExport: () => void;
	readonly onExportPdf?: (() => void) | undefined;
}

export const ExecutiveAnalyticsStudioFooter: React.FC<ExecutiveAnalyticsStudioFooterProps> = ({
	isLoading,
	exportSuccess,
	onRefresh,
	onPrint,
	onExport,
	onExportPdf,
}) => {
	return (
		<footer className="studio-footer bg-[var(--paper-strong)]">
			<div className="flex items-center gap-2 min-w-0">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onRefresh}
					clinicalAutonomy
					leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />}
					title="Обновить показатели"
				>
					<span className="hidden sm:inline">Обновить</span>
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onPrint}
					clinicalAutonomy
					leftIcon={<Printer className="w-3.5 h-3.5" />}
					title="Распечатать отчёт"
				>
					<span className="hidden sm:inline">Печать</span>
				</DenteButton>

				{onExportPdf ? (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onExportPdf}
						clinicalAutonomy
						leftIcon={<FileDown className="w-4 h-4 shrink-0" />}
						title="Скачать управленческий отчёт в PDF"
						aria-label="Скачать управленческий отчёт в PDF"
						data-testid="studio-export-pdf-btn"
					>
						<span aria-hidden="true" className="hidden sm:inline">Скачать PDF</span>
						<span aria-hidden="true" className="sm:hidden">PDF</span>
					</DenteButton>
				) : null}

				<span className="text-[11px] text-[var(--ink-muted)] truncate hidden md:inline">
					Данные из кассы актуальны
				</span>
			</div>

			<DenteButton
				variant="primary"
				size="md"
				onClick={onExport}
				clinicalAutonomy
				aria-label={exportSuccess ? "Отчёт сохранён" : "Скачать отчёт"}
				className="primary-button studio-primary-cta"
				data-testid="studio-primary-export-btn"
				leftIcon={
					exportSuccess ? (
						<CheckCircle2 className="w-4 h-4" />
					) : (
						<Download className="w-4 h-4" />
					)
				}
			>
				{exportSuccess ? (
					<span>Отчёт сохранён</span>
				) : (
					<>
						<span aria-hidden="true" className="hidden sm:inline">Скачать отчёт</span>
						<span aria-hidden="true" className="sm:hidden">Отчёт</span>
					</>
				)}
			</DenteButton>
		</footer>
	);
};
