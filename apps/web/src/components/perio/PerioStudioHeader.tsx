/**
 * apps/web/src/components/perio/PerioStudioHeader.tsx
 *
 * Шапка кабинета пародонтологии: статус PSR, индексы BOP/карманы, печать, сохранение и кнопка закрытия.
 * Mandate 8b: < 90 строк.
 */

import React from "react";
import type { PerioChartSummary } from "@dental/shared";
import { Activity, Info, Printer, X } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";

export interface PerioStudioHeaderProps {
	readonly psrFormula: string;
	readonly patientName: string;
	readonly summary: PerioChartSummary;
	readonly syncStatus?: "idle" | "saving" | "saved" | undefined;
	readonly isModal: boolean;
	readonly onPrintProtocol: () => void;
	readonly onToggleIndices: () => void;
	readonly onSave?: (() => void) | undefined;
	readonly onClose?: (() => void) | undefined;
}

export const PerioStudioHeader: React.FC<PerioStudioHeaderProps> = React.memo(({
	psrFormula,
	patientName,
	summary,
	isModal,
	onPrintProtocol,
	onToggleIndices,
	onClose,
}) => {
	return (
		<div className="relative flex flex-col md:flex-row md:items-center justify-between gap-2 pb-2 border-b border-[var(--line)] perio-header-row">
			<div className="flex items-center gap-2.5 min-w-0 pr-12 md:pr-0">
				<div className="w-8 h-8 rounded-lg bg-[var(--teal-surface)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
					<Activity className="w-4 h-4" />
				</div>
				<div className="min-w-0">
					<h2 className="text-sm font-bold text-[var(--ink)] leading-tight flex flex-wrap items-center gap-2">
						Пародонтология и гигиена
						<span className="text-[11px] px-2 py-0.5 rounded-full font-medium bg-[var(--paper-soft)] text-[var(--ink-muted)] whitespace-nowrap shrink-0">
							{psrFormula}
						</span>
					</h2>
					{patientName ? (
						<p className="text-xs text-[var(--muted)] truncate max-w-xs sm:max-w-sm">{patientName}</p>
					) : null}
				</div>
			</div>

			<div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 shrink-0 perio-toolbar-actions">
				<div className="flex items-center gap-1.5 px-2.5 py-1 min-h-[36px] rounded-lg bg-[var(--paper-soft)] text-xs whitespace-nowrap shrink-0 perio-indices-badge">
					<span className="text-[var(--muted)] font-medium">Кровоточивость:</span>
					<span className="font-semibold tabular-nums text-[var(--ink)]">{summary.fmbsPercent}%</span>
					<span className="text-[var(--line)]">·</span>
					<span className="text-[var(--muted)] font-medium">Карманы:</span>
					<span
						className={`font-semibold tabular-nums ${
							summary.deepPocketsCount > 0 ? "text-[var(--danger,#e11d48)]" : "text-[var(--ink)]"
						}`}
					>
						{summary.deepPocketsCount}
					</span>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onPrintProtocol}
					data-testid="perio-print-protocol-btn"
					leftIcon={<Printer className="w-4 h-4 shrink-0" />}
					className="min-h-[44px] sm:min-h-[36px] sm:h-9 px-3 rounded-xl text-xs font-semibold hover:border-[var(--teal-border)] whitespace-nowrap"
					title="Печать карты"
				>
					<span>Печать</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onToggleIndices}
					data-testid="perio-calc-indices-btn"
					leftIcon={<Info className="w-4 h-4 shrink-0" />}
					className="min-h-[44px] sm:min-h-[36px] sm:h-9 px-3 rounded-xl text-xs font-semibold hover:border-[var(--teal-border)] whitespace-nowrap"
					title="Индексы"
				>
					<span>Индексы</span>
				</DenteButton>
				{onClose && (
					<DenteButton
						type="button"
						variant="ghost"
						size="md"
						onClick={onClose}
						data-testid="perio-modal-close-btn"
						leftIcon={<X className="w-4 h-4" />}
						className="max-md:absolute max-md:top-0 max-md:right-0 min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] sm:h-9 sm:w-9 px-0 shrink-0 rounded-xl text-[var(--muted)] hover:text-[var(--ink)] perio-close-btn"
						aria-label={isModal ? "Закрыть" : "Свернуть перио-карту"}
						title={isModal ? "Закрыть" : "Свернуть перио-карту"}
					/>
				)}
			</div>
		</div>
	);
});

PerioStudioHeader.displayName = "PerioStudioHeader";
