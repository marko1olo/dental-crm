/**
 * apps/web/src/components/analytics/studio/ExecutiveAnalyticsStudioFooter.tsx
 *
 * Подвал экрана аналитики: экспорт CSV/Excel, печать и РОВНО ОДНА Primary CTA кнопка #0d9488
 * (Мандат 8am: Единый дизайн-код, 1 Primary CTA).
 */

import React from "react";
import { CheckCircle2, Download, Printer, RefreshCw } from "lucide-react";
import { DenteButton } from "../../ui";

export interface ExecutiveAnalyticsStudioFooterProps {
	readonly isLoading: boolean;
	readonly exportSuccess: boolean;
	readonly onRefresh: () => void;
	readonly onPrint: () => void;
	readonly onExport: () => void;
}

export const ExecutiveAnalyticsStudioFooter: React.FC<ExecutiveAnalyticsStudioFooterProps> = ({
	isLoading,
	exportSuccess,
	onRefresh,
	onPrint,
	onExport,
}) => {
	return (
		<footer className="studio-footer">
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

				<span className="text-[11px] text-[var(--ink-muted)] truncate hidden md:inline">
					Данные синхронизированы с кассой
				</span>
			</div>

			<DenteButton
				variant="primary"
				size="md"
				onClick={onExport}
				clinicalAutonomy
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
					<span>Отчет сохранен!</span>
				) : (
					<>
						<span className="hidden sm:inline">✓ Экспорт управленческого отчёта</span>
						<span className="sm:hidden">Экспорт отчёта</span>
					</>
				)}
			</DenteButton>
		</footer>
	);
};
