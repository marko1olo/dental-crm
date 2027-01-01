/**
 * DENTE Dental CRM — Controls, Toolbar & Summary Bar for Price Diff View
 * Unified SSOT Presentation Module (Mandates 8b, 8zi)
 */

import type { WorldCurrencyCode } from "@dental/shared";
import { AlertTriangle, Check, CheckCheck, Search, Sparkles, X } from "lucide-react";
import React from "react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { DenteButton, DenteInput, DenteSegmented } from "../../ui";
import type {
	PriceDiffStats,
	PriceDiffSummaryBarProps,
	PriceDiffToolbarProps,
	PriceMappingDiffFilterTab,
} from "./types";

export const PriceDiffFilterNav: React.FC<{
	readonly stats: PriceDiffStats;
	readonly filterTab: PriceMappingDiffFilterTab;
	readonly onFilterTabChange: (tab: PriceMappingDiffFilterTab) => void;
}> = ({ stats, filterTab, onFilterTabChange }) => {
	const options: { value: PriceMappingDiffFilterTab; label: string; count: number }[] = [
		{ value: "all", label: "Все", count: stats.total },
		{ value: "new", label: "Новые", count: stats.newCount },
		{ value: "update", label: "Обновление", count: stats.updateCount },
		...(stats.attentionCount > 0
			? [{ value: "attention" as const, label: "Проверить", count: stats.attentionCount }]
			: []),
	];

	return (
		<div className="pricelist-diff-toolbar-left">
			<div
				className="pricelist-diff-stat-chip accent"
				title="Всего распознано / С кодами услуг / Средняя уверенность"
			>
				<Sparkles size={12} />
				<span>{`Всего: ${stats.total} | Коды: ${stats.exactCount} | ${stats.avgConfidence}%`}</span>
			</div>

			{stats.attentionCount > 0 && (
				<div
					className="pricelist-diff-stat-chip warning"
					title="Позиции с низкой уверенностью: требуют ручного выбора"
				>
					<AlertTriangle size={12} />
					<span>{`Внимание: ${stats.attentionCount}`}</span>
				</div>
			)}

			<DenteSegmented
				size="sm"
				ariaLabel="Фильтры сопоставления"
				value={filterTab}
				onChange={onFilterTabChange}
				options={options}
			/>
		</div>
	);
};

export const PriceDiffBatchGroup: React.FC<{
	readonly onBatchMarkup: (percent: number) => void;
	readonly onBatchRounding: (roundTo?: number) => void;
	readonly onBatchSetZero: () => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}> = ({ onBatchMarkup, onBatchRounding, onBatchSetZero, currencyCode, locale }) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const formatStep = (amount: number): string =>
		formatMajorDisplayMoney(amount, {
			currencyCode: effectiveCurrency,
			...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
			trimWholeFraction: true,
		});
	const zeroLabel = formatStep(0);
	const step100Label = formatStep(100);
	const step500Label = formatStep(500);

	return (
		<div className="pricelist-diff-toolbar-middle">
			<div className="pricelist-diff-batch-group">
				<span
					className="pricelist-diff-batch-label"
					title="Пакетные операции с ценами выбранных позиций"
				>
					Пакетное изменение цен:
				</span>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onBatchMarkup(5)}
					title="Прибавить 5% к ценам"
					data-testid="batch-markup-5"
				>
					+5%
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onBatchMarkup(10)}
					title="Прибавить 10% к ценам"
					data-testid="batch-markup-10"
				>
					+10%
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onBatchSetZero}
					title={`Установить ${zeroLabel} (Гарантия) для выбранных услуг`}
					data-testid="batch-set-zero"
				>
					{`${zeroLabel} (Гарантия)`}
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onBatchRounding(100)}
					title={`Округлить цены до ${step100Label}`}
					data-testid="batch-round-100"
				>
					{`До ${step100Label}`}
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onBatchRounding(500)}
					title={`Округлить цены до ${step500Label}`}
					data-testid="batch-round-500"
				>
					{`До ${step500Label}`}
				</DenteButton>
			</div>
		</div>
	);
};

export const PriceDiffSearchActions: React.FC<{
	readonly searchTerm: string;
	readonly onSearchTermChange: (term: string) => void;
	readonly searchInputId: string;
	readonly stats: PriceDiffStats;
	readonly onAcceptAll: () => void;
	readonly onDeselectAll: () => void;
}> = ({
	searchTerm,
	onSearchTermChange,
	searchInputId,
	stats,
	onAcceptAll,
	onDeselectAll,
}) => {
	return (
		<div className="pricelist-diff-toolbar-right">
			<div className="dente-search-wrap pricelist-diff-search-box">
				<Search
					size={14}
					className="dente-search-icon pricelist-diff-search-icon"
				/>
				<DenteInput
					id={searchInputId}
					type="text"
					containerClassName="min-w-0"
					className="dente-search-input pricelist-diff-search-input"
					placeholder="Поиск..."
					value={searchTerm}
					onChange={(e) => onSearchTermChange(e.target.value)}
					data-testid="pricelist-diff-search"
				/>
				{searchTerm && (
					<DenteButton
						variant="ghost"
						size="sm"
						className="dente-search-clear pricelist-diff-search-clear"
						onClick={() => onSearchTermChange("")}
						aria-label="Очистить поиск"
						leftIcon={<X className="w-3.5 h-3.5" />}
					/>
				)}
			</div>

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={onAcceptAll}
				title="Принять все сопоставления прейскуранта"
				data-testid="btn-select-all"
				leftIcon={<CheckCheck className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
			>
				{`Принять всё (${stats.total})`}
			</DenteButton>

			{stats.approvedCount > 0 && stats.approvedCount < stats.total && (
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onDeselectAll}
					title="Снять отметки выбора"
					data-testid="btn-deselect-all"
				>
					Снять выбор
				</DenteButton>
			)}
		</div>
	);
};

export const PriceDiffToolbar: React.FC<
	PriceDiffToolbarProps & {
		readonly currencyCode?: WorldCurrencyCode | undefined;
		readonly locale?: string | undefined;
	}
> = ({
	stats,
	filterTab,
	onFilterTabChange,
	searchTerm,
	onSearchTermChange,
	searchInputId,
	onBatchMarkup,
	onBatchRounding,
	onBatchSetZero,
	onAcceptAll,
	onDeselectAll,
	currencyCode,
	locale,
}) => {
	return (
		<header
			className="pricelist-diff-toolbar"
			data-testid="pricelist-diff-toolbar"
		>
			<PriceDiffFilterNav
				stats={stats}
				filterTab={filterTab}
				onFilterTabChange={onFilterTabChange}
			/>

			<PriceDiffBatchGroup
				onBatchMarkup={onBatchMarkup}
				onBatchRounding={onBatchRounding}
				onBatchSetZero={onBatchSetZero}
				currencyCode={currencyCode}
				locale={locale}
			/>

			<PriceDiffSearchActions
				searchTerm={searchTerm}
				onSearchTermChange={onSearchTermChange}
				searchInputId={searchInputId}
				stats={stats}
				onAcceptAll={onAcceptAll}
				onDeselectAll={onDeselectAll}
			/>
		</header>
	);
};

export const PriceDiffSummaryBar: React.FC<PriceDiffSummaryBarProps> = ({
	approvedCount,
	totalCount,
	isLoading = false,
	onApply,
	onCancel,
}) => {
	const countToLoad = approvedCount || totalCount;

	return (
		<footer className="pricelist-diff-footer">
			<div className="pricelist-diff-footer-summary">
				{`Будет добавлено / обновлено ${approvedCount} услуг в каталог клиники`}
			</div>

			<div className="pricelist-diff-footer-actions">
				{onCancel && (
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onCancel}
					>
						Отмена
					</DenteButton>
				)}

				<DenteButton
					variant="primary"
					size="md"
					loading={isLoading}
					clinicalAutonomy
					onClick={onApply}
					title="Загрузить все утверждённые услуги в каталог клиники"
					leftIcon={<Check className="w-4 h-4" />}
				>
					{isLoading ? (
						"Загружаем"
					) : (
						<>
							<span className="sm:hidden">{`Загрузить (${countToLoad})`}</span>
							<span className="hidden sm:inline">
								{`Загрузить в прейскурант (${countToLoad})`}
							</span>
						</>
					)}
				</DenteButton>
			</div>
		</footer>
	);
};
