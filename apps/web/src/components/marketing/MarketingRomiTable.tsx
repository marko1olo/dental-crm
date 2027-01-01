/**
 * MarketingRomiTable.tsx — Owner Marketing ROMI & Acquisition Channels Table (F9-B).
 * Includes <DenteChartCard> + <DenteBarChart> with 100% payback threshold line,
 * <DenteVirtualTable>, and zero duplicate MarketingDashboardView modals.
 */

import React, { useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, HelpCircle } from "lucide-react";
import {
	type AdvertisingChannelMetric,
	minorToMajorNumber,
	type WorldCurrencyCode,
} from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { getCurrencyInputMeta } from "../../i18n/formatDisplayMoney";
import { MarketingRomiKpiStrip, formatAppointmentsCount } from "./MarketingRomiKpiStrip.js";
import { MarketingRomiAddChannelForm } from "./MarketingRomiAddChannelForm.js";
import { MarketingRomiEmptyState } from "./MarketingRomiEmptyState.js";
import {
	MarketingRomiRemoveButton,
	MarketingRomiStatusBadge,
} from "./MarketingRomiTableRow.js";
import { MarketingRomiTableFooter } from "./MarketingRomiTableFooter.js";
import { MarketingRomiMobileCard } from "./MarketingRomiMobileCard.js";
import { MarketingRomiTableHeader } from "./MarketingRomiTableHeader.js";
import { MarketingSourcesCardsGrid } from "./MarketingSourcesCardsGrid.js";
import { useMarketingRomiChannels } from "./useMarketingRomiChannels.js";
import { useIsMobile } from "../../hooks/useIsMobile";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import { DenteMoney } from "../ui/DenteMoney";
import { DenteVirtualTable, type DenteVirtualColumn } from "../ui/DenteVirtualTable";
import { DenteBarChart, DenteChartCard, type ChartDataRow } from "../ui/charts";
import "./marketingRomi.css";

function shortenChannelName(name: string): string {
	const trimmed = name.trim();
	const parenIdx = trimmed.indexOf("(");
	return parenIdx > 3 ? trimmed.slice(0, parenIdx).trim() : trimmed;
}

/**
 * Pure ROMI Bar Chart data builder for paid acquisition channels (excludes 0-spend organic).
 */
export function buildRomiBarChartData(
	metrics: readonly AdvertisingChannelMetric[],
): ChartDataRow[] {
	return metrics
		.filter((m) => m.romiPercent !== null && Number.isFinite(m.romiPercent))
		.map((m) => ({
			channel: shortenChannelName(m.nameRu),
			romiPercent: Number((m.romiPercent ?? 0).toFixed(1)),
		}));
}

export interface MarketingRomiTableProps {
	readonly onOpenChannelFunnel?: ((channelKey: string) => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export function MarketingRomiTable({
	onOpenChannelFunnel,
	currencyCode,
	locale,
}: MarketingRomiTableProps = {}) {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const moneyProps = {
		currencyCode: effectiveCurrency,
		...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
	};
	const isMobile = useIsMobile(768);
	const [isAddingChannel, setIsAddingChannel] = useState(false);
	const {
		channels,
		summary,
		calculatedMetrics,
		syncMessage,
		loadError,
		reloadFromServer,
		getInputValue,
		handleInputChange,
		handleInputBlur,
		handleSyncWithCrm,
		handleSaveNewChannel,
		handleRemoveChannel,
		handleResetDefaults,
	} = useMarketingRomiChannels({
		currencyCode: effectiveCurrency,
		...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
	});

	const romiChartData = useMemo(
		() => buildRomiBarChartData(calculatedMetrics),
		[calculatedMetrics],
	);

	const columns = useMemo<readonly DenteVirtualColumn<AdvertisingChannelMetric>[]>(() => [
		{
			key: "nameRu",
			header: "Канал рекламы",
			render: (m) => (
				<div className="romi-channel-info max-w-[160px]">
					{onOpenChannelFunnel ? (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => onOpenChannelFunnel(m.channelKey)}
							className="romi-channel-name px-0 py-0 h-auto text-left justify-start hover:text-[var(--primary-text)] hover:underline"
							title={`Открыть воронку канала «${m.nameRu}»`}
						>
							{m.nameRu}
						</DenteButton>
					) : (
						<strong className="romi-channel-name">{m.nameRu}</strong>
					)}
					<span className="romi-channel-badge">{m.categoryRu}</span>
				</div>
			),
		},
		{
			key: "spent",
			header: `Расход, ${inputMeta.symbol}`,
			align: "right",
			render: (m) => (
				<DenteInput
					type="number"
					min="0"
					step={inputMeta.step}
					inputMode={inputMeta.inputMode}
					placeholder={inputMeta.placeholder}
					value={getInputValue(m.id, "spent", minorToMajorNumber(m.spentKopecks, effectiveCurrency).toString())}
					onChange={(e) => handleInputChange(m.id, "spent", e.target.value)}
					onBlur={() => handleInputBlur(m.id, "spent")}
					aria-label={`Затраты на ${m.nameRu}`}
					containerClassName="w-20 ml-auto"
					className="romi-inline-input h-8 px-1.5 text-right tabular-nums font-sans shadow-none"
				/>
			),
		},
		{
			key: "leads",
			header: "Лиды",
			align: "center",
			render: (m) => (
				<DenteInput
					type="number"
					min="0"
					step="1"
					value={getInputValue(m.id, "leads", m.leadsCount.toString())}
					onChange={(e) => handleInputChange(m.id, "leads", e.target.value)}
					onBlur={() => handleInputBlur(m.id, "leads")}
					aria-label={`Лиды ${m.nameRu}`}
					containerClassName="w-12 mx-auto"
					className="romi-inline-input h-8 px-1 text-center tabular-nums font-sans shadow-none"
				/>
			),
		},
		{
			key: "showUp",
			header: "Доходимость",
			align: "center",
			render: (m) => <span className="font-semibold text-[var(--ok-fg)] tabular-nums font-sans">{m.showUpRatePercent}%</span>,
		},
		{
			key: "patients",
			header: "Первичные",
			align: "center",
			render: (m) => (
				<DenteInput
					type="number"
					min="0"
					step="1"
					value={getInputValue(m.id, "patients", m.primaryPatientsCount.toString())}
					onChange={(e) => handleInputChange(m.id, "patients", e.target.value)}
					onBlur={() => handleInputBlur(m.id, "patients")}
					aria-label={`Первичные ${m.nameRu}`}
					containerClassName="w-12 mx-auto"
					className="romi-inline-input h-8 px-1 text-center tabular-nums font-sans shadow-none"
				/>
			),
		},
		{
			key: "revenue",
			header: `Выручка, ${inputMeta.symbol}`,
			align: "right",
			render: (m) => (
				<DenteInput
					type="number"
					min="0"
					step={inputMeta.step}
					inputMode={inputMeta.inputMode}
					placeholder={inputMeta.placeholder}
					value={getInputValue(m.id, "revenue", minorToMajorNumber(m.revenueKopecks, effectiveCurrency).toString())}
					onChange={(e) => handleInputChange(m.id, "revenue", e.target.value)}
					onBlur={() => handleInputBlur(m.id, "revenue")}
					aria-label={`Выручка ${m.nameRu}`}
					containerClassName="w-20 ml-auto"
					className="romi-inline-input h-8 px-1.5 text-right tabular-nums font-sans shadow-none"
				/>
			),
		},
		{
			key: "avgCheck",
			header: "Средний чек",
			align: "right",
			render: (m) => <DenteMoney kopecks={m.averageCheckKopecks} size="xs" {...moneyProps} />,
		},
		{
			key: "repeatVisits",
			header: "Повторные",
			align: "center",
			render: (m) => (
				<DenteInput
					type="number"
					min="0"
					step="1"
					value={getInputValue(m.id, "repeatVisits", m.repeatVisitsCount.toString())}
					onChange={(e) => handleInputChange(m.id, "repeatVisits", e.target.value)}
					onBlur={() => handleInputBlur(m.id, "repeatVisits")}
					aria-label={`Повторные ${m.nameRu}`}
					containerClassName="w-12 mx-auto"
					className="romi-inline-input h-8 px-1 text-center tabular-nums font-sans shadow-none"
				/>
			),
		},
		{
			key: "repeatRate",
			header: "Повторные, %",
			align: "center",
			render: (m) => <span className="text-[var(--ink-muted)] tabular-nums font-sans">{m.repeatRatePercent}%</span>,
		},
		{
			key: "ltv",
			header: "Ценность клиента",
			align: "right",
			render: (m) => (
				<DenteMoney
					kopecks={m.ltvKopecks}
					size="xs"
					className="font-semibold text-[var(--ok-fg)]"
					{...moneyProps}
				/>
			),
		},
		{
			key: "romi",
			header: "Окупаемость",
			align: "center",
			render: (m) => <MarketingRomiStatusBadge metric={m} />,
		},
		{
			key: "cac",
			header: "Цена пациента",
			headerTitle: "Расход на одного первичного пациента",
			align: "right",
			render: (m) => (
				<DenteMoney
					kopecks={m.cacKopecks}
					size="xs"
					emphasize="muted"
					{...moneyProps}
				/>
			),
		},
		{
			key: "actions",
			header: "",
			align: "center",
			widthClass: "w-12",
			render: (m) => <MarketingRomiRemoveButton metric={m} onRemoveChannel={handleRemoveChannel} />,
		},
	], [effectiveCurrency, effectiveLocale, getInputValue, handleInputBlur, handleInputChange, handleRemoveChannel, inputMeta.inputMode, inputMeta.placeholder, inputMeta.step, inputMeta.symbol, onOpenChannelFunnel]);

	return (
		<section className="marketing-romi-card" aria-label="Окупаемость рекламы и каналов привлечения" data-testid="marketing-romi-table-section">
			<MarketingRomiTableHeader
				onSyncWithCrm={handleSyncWithCrm}
				onResetDefaults={handleResetDefaults}
				isAddingChannel={isAddingChannel}
				onToggleAddChannel={() => setIsAddingChannel(!isAddingChannel)}
			/>

			{loadError && (
				<div
					className="p-3 rounded-xl border border-[var(--danger-line,var(--danger-soft))] bg-[var(--danger-soft)] text-[var(--danger)] flex items-center justify-between gap-3 text-sm mb-3"
					role="alert"
					data-testid="romi-error-banner"
				>
					<div className="flex items-center gap-2 min-w-0">
						<AlertCircle className="w-4 h-4 shrink-0" />
						<span className="truncate">{loadError}</span>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={reloadFromServer}
						clinicalAutonomy
					>
						Повторить
					</DenteButton>
				</div>
			)}

			{syncMessage && (
				<div className="romi-sync-banner" data-testid="romi-sync-banner">
					<CheckCircle2 className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					<span>{syncMessage}</span>
				</div>
			)}

			<MarketingRomiKpiStrip summary={summary} />

			{isAddingChannel && (
				<MarketingRomiAddChannelForm
					channelsCount={channels.length}
					onSaveChannel={(ch) => {
						handleSaveNewChannel(ch);
						setIsAddingChannel(false);
					}}
					onCancel={() => setIsAddingChannel(false)}
					{...moneyProps}
				/>
			)}

			{channels.length === 0 && !isAddingChannel ? (
				<MarketingRomiEmptyState
					onAddChannel={() => setIsAddingChannel(true)}
					onSyncWithCrm={handleSyncWithCrm}
					onResetDefaults={handleResetDefaults}
				/>
			) : (
				<>
					<div data-testid="romi-table" className="-mx-3 sm:-mx-3.5 border-t border-[var(--line)]">
						<DenteVirtualTable<AdvertisingChannelMetric>
							rows={[...calculatedMetrics]}
							columns={columns}
							getRowKey={(m) => m.id}
							className="border-0 rounded-none bg-transparent [&_th]:whitespace-normal [&_th]:leading-tight [&_th]:px-1 [&_td]:px-1 [&_th]:text-[11px]"
							rowHeightPx={isMobile ? 250 : 40}
							containerHeightPx={
								isMobile
									? calculatedMetrics.length <= 20
										? Math.max(480, calculatedMetrics.length * 260 + 24)
										: 1600
									: Math.min(720, Math.max(240, calculatedMetrics.length * 41 + 38))
							}
							renderMobileCard={(metric) => (
								<MarketingRomiMobileCard
									metric={metric}
									getInputValue={getInputValue}
									onInputChange={handleInputChange}
									onInputBlur={handleInputBlur}
									onRemoveChannel={handleRemoveChannel}
									{...moneyProps}
								/>
							)}
						/>
						<MarketingRomiTableFooter summary={summary} />
					</div>

					<DenteChartCard
						title="Окупаемость рекламных каналов"
						subtitle="Рентабельность платных каналов с порогом окупаемости 100%"
						primaryMetricFormatted={summary.overallRomiFormatted}
						isEmpty={romiChartData.length === 0}
						emptyState={{
							title: "Нет платных каналов с заданным бюджетом",
							description: "Укажите рекламные расходы хотя бы по одному каналу, чтобы построить график окупаемости.",
						}}
						heightDesktopPx={200}
						heightMobilePx={170}
					>
						<DenteBarChart
							data={romiChartData}
							xKey="channel"
							valueMode="percent"
							referenceValue={100}
							referenceLabel="Окупаемость 100%"
							height={190}
							series={[
								{
									dataKey: "romiPercent",
									label: "Окупаемость, %",
									color: "var(--chart-series-1)",
								},
							]}
						/>
					</DenteChartCard>

					<div className="mt-3 pt-3 border-t border-[var(--line)]">
						<MarketingSourcesCardsGrid
							metrics={calculatedMetrics}
							onSyncWithCrm={handleSyncWithCrm}
							onOpenChannelFunnel={onOpenChannelFunnel}
						/>
					</div>
				</>
			)}

			<div className="romi-footer-hint">
				<HelpCircle className="w-4 h-4 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />
				<p>
					<strong>Справочник каналов:</strong> Реальные каналы стоматологии (Яндекс.Карты, 2ГИС, ПроДокторов, Сарафанное радио, Сайт, Telegram). Автоматический расчёт первичных, доходимости и выручки по реальным картам и чекам оплат.
				</p>
			</div>
		</section>
	);
}
