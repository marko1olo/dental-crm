/**
 * DENTE Dental CRM — Compact Toolbar & Filter Navigation for Price Diff
 * Unified SSOT Presentation Module (Mandates 8b, 8zi, 8am, 8e)
 */

import {
	AlertTriangle,
	CheckCheck,
	Search,
	Sparkles,
	TrendingUp,
	X,
} from "lucide-react";
import React from "react";
import { DenteButton, DenteInput, DenteSegmented } from "../../../ui";
import type { ExtendedDiffFilter } from "./usePriceDiffPanesState";

export interface PanesToolbarStats {
	readonly total: number;
	readonly approvedCount: number;
	readonly exactCount: number;
	readonly newCount: number;
	readonly updateCount: number;
	readonly attentionCount: number;
	readonly increasedCount: number;
	readonly decreasedCount: number;
	readonly unchangedCount: number;
	readonly avgConfidence: number;
	readonly totalDeltaRub: number;
}

export interface PriceDiffPanesToolbarProps {
	readonly stats: PanesToolbarStats;
	readonly filterTab: ExtendedDiffFilter;
	readonly onFilterTabChange: (tab: ExtendedDiffFilter) => void;
	readonly searchTerm: string;
	readonly onSearchTermChange: (term: string) => void;
	readonly searchInputId?: string | undefined;
	readonly onAcceptAll?: (() => void) | undefined;
	readonly onDeselectAll?: (() => void) | undefined;
}

export const PriceDiffToolbar: React.FC<PriceDiffPanesToolbarProps> = ({
	stats,
	filterTab,
	onFilterTabChange,
	searchTerm,
	onSearchTermChange,
	searchInputId = "panes-diff-search",
	onAcceptAll,
	onDeselectAll,
}) => {
	return (
		<header
			className="pricelist-diff-toolbar"
			data-testid="panes-diff-toolbar"
			role="toolbar"
			aria-label="Фильтры сопоставления прейскуранта"
		>
			<div className="pricelist-diff-toolbar-left">
				<div
					className="pricelist-diff-stat-chip accent"
					title="Распознано услуг / Точные коды / Средняя клиническая уверенность"
				>
					<Sparkles size={12} />
					<span>{`Всего: ${stats.total} | Коды: ${stats.exactCount} | ${stats.avgConfidence}%`}</span>
				</div>

				{stats.attentionCount > 0 && (
					<div
						className="pricelist-diff-stat-chip warning"
						title="Позиции с низкой уверенностью: требуют внимания врача или управляющего"
					>
						<AlertTriangle size={12} />
						<span>{`Внимание: ${stats.attentionCount}`}</span>
					</div>
				)}

				<DenteSegmented<ExtendedDiffFilter>
					size="sm"
					ariaLabel="Фильтры списка"
					value={filterTab}
					onChange={onFilterTabChange}
					options={[
						{ value: "all", label: "Все", count: stats.total },
						{ value: "new", label: "Новые", count: stats.newCount },
						{
							value: "changed",
							label: "Изменены",
							count: stats.increasedCount + stats.decreasedCount,
							icon: <TrendingUp className="w-3 h-3" />,
						},
						{ value: "update", label: "Обновления", count: stats.updateCount },
						...(stats.attentionCount > 0
							? [{ value: "attention" as const, label: "Проверить", count: stats.attentionCount }]
							: []),
					]}
				/>
			</div>

			<div className="pricelist-diff-toolbar-right">
				<div className="dente-search-wrap pricelist-diff-search-box">
					<Search size={14} className="dente-search-icon pricelist-diff-search-icon" />
					<DenteInput
						id={searchInputId}
						type="text"
						containerClassName="min-w-0"
						className="dente-search-input pricelist-diff-search-input"
						placeholder="Поиск по услугам..."
						value={searchTerm}
						onChange={(e) => onSearchTermChange(e.target.value)}
						data-testid="panes-diff-search-input"
					/>
					{searchTerm && (
						<DenteButton
							variant="ghost"
							size="sm"
							className="dente-search-clear pricelist-diff-search-clear"
							onClick={() => onSearchTermChange("")}
							aria-label="Очистить строку поиска"
							leftIcon={<X className="w-3.5 h-3.5" />}
						/>
					)}
				</div>

				{onAcceptAll && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onAcceptAll}
						title="Принять все сопоставления прейскуранта"
						data-testid="panes-btn-accept-all"
						leftIcon={<CheckCheck className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
					>
						{`Принять всё (${stats.total})`}
					</DenteButton>
				)}

				{onDeselectAll && stats.approvedCount > 0 && stats.approvedCount < stats.total && (
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onDeselectAll}
						title="Снять выбор со всех позиций"
					>
						Снять выбор
					</DenteButton>
				)}
			</div>
		</header>
	);
};
