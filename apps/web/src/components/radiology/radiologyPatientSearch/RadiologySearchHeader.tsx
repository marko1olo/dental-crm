/**
 * RadiologySearchHeader.tsx — Layer 4: Шапка рентгенологического поиска и быстрый поисковый инпут
 * Соответствует Apple HIG и DENTE-эргономике (0 наездов иконки, чистый русский язык, 0 эмодзи).
 */

import React from "react";
import { CalendarDays, Search, X } from "lucide-react";
import { DenteButton } from "../../ui";

export interface RadiologySearchHeaderProps {
	readonly searchQuery: string;
	readonly onSearchQueryChange: (query: string) => void;
	readonly onSearchTrigger: () => void;
	readonly onClose: () => void;
}

export const RadiologySearchHeader: React.FC<RadiologySearchHeaderProps> = ({
	searchQuery,
	onSearchQueryChange,
	onSearchTrigger,
	onClose,
}) => {
	return (
		<>
			{/* 1. Лаконичный заголовок в стиле Apple HIG / DENTE */}
			<div className="flex items-center justify-between px-5 py-3.5 bg-[var(--paper)] text-[var(--ink)] border-b border-[var(--line)] shrink-0">
				<div className="flex items-center gap-2.5">
					<div className="flex items-center justify-center w-8 h-8 rounded-lg bg-[var(--paper-soft)] text-[var(--primary)] border border-[var(--line)]">
						<CalendarDays className="w-4 h-4" />
					</div>
					<div>
						<div className="flex items-center gap-2">
							<h2 id="tactile-search-title" className="text-sm font-semibold text-[var(--ink)]">
								Снимки визиографа по датам и визитам
							</h2>
							<span className="text-xs font-medium px-2 py-0.5 rounded-full bg-[var(--paper-soft)] text-[var(--ink-muted)] border border-[var(--line)]">
								Визиограф RVG
							</span>
						</div>
						<p className="text-xs text-[var(--ink-muted)] leading-tight">
							Быстрый выбор прицельных снимков по дате приёма, зубу и врачу
						</p>
					</div>
				</div>

				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onClose}
					className="w-8 h-8 px-0 text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)]"
					aria-label="Закрыть модальное окно фильтра"
					data-testid="btn-close-tactile-search"
				>
					<X className="w-4 h-4 shrink-0" />
				</DenteButton>
			</div>

			{/* 2. Быстрый поиск (Зуб, Врач, Заметка) */}
			<div className="flex items-center gap-2 px-5 py-2.5 bg-[var(--paper-soft)] border-b border-[var(--line)] shrink-0">
				<div className="dente-search-wrap flex-1">
					<Search className="dente-search-icon" />
					<input
						type="text"
						value={searchQuery}
						onChange={(e) => onSearchQueryChange(e.target.value)}
						placeholder="Поиск по зубу (например: 16, 26, 46), врачу или приёму..."
						className="dente-search-input"
						data-testid="tactile-search-query-input"
					/>
					{searchQuery && (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => onSearchQueryChange("")}
							className="dente-search-clear h-auto min-h-0 px-1"
							title="Очистить строку поиска"
							aria-label="Очистить поиск"
						>
							✕
						</DenteButton>
					)}
				</div>
				<DenteButton
					variant="primary"
					onClick={onSearchTrigger}
					className="px-3.5 text-xs gap-1.5 shadow-sm"
					data-testid="btn-search-trigger"
					leftIcon={<Search className="w-4 h-4 shrink-0" />}
				>
					<span>Найти</span>
				</DenteButton>
			</div>
		</>
	);
};
