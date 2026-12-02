/**
 * MarketingRomiTable.tsx — Owner Marketing ROMI & Acquisition Channels Table.
 * Governed by Mandate 8b (<= 120 lines), Mandate 8e, 8am, 8ze (Touch Ergonomics, Pure Domain).
 */

import React, { useMemo, useState } from "react";
import { CheckCircle2, HelpCircle } from "lucide-react";
import { type AdvertisingChannelMetric, kopecksToRubles } from "@dental/shared";
import { MarketingDashboardView } from "../../pages/MarketingDashboardView.js";
import { MarketingRomiKpiStrip } from "./MarketingRomiKpiStrip.js";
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
import { DenteVirtualTable, type DenteVirtualColumn } from "../ui/DenteVirtualTable";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import "./marketingRomi.css";

export function MarketingRomiTable() {
	const [isRoiModalOpen, setIsRoiModalOpen] = useState(false);
	const [isAddingChannel, setIsAddingChannel] = useState(false);
	const {
		channels,
		summary,
		calculatedMetrics,
		syncMessage,
		getInputValue,
		handleInputChange,
		handleInputBlur,
		handleSyncWithCrm,
		handleSaveNewChannel,
		handleRemoveChannel,
		handleResetDefaults,
	} = useMarketingRomiChannels();

	const columns = useMemo<readonly DenteVirtualColumn<AdvertisingChannelMetric>[]>(() => [
		{
			key: "nameRu",
			header: "Канал рекламы",
			render: (m) => (
				<div className="romi-channel-info">
					<strong className="romi-channel-name">{m.nameRu}</strong>
					<span className="romi-channel-badge">{m.categoryRu}</span>
				</div>
			),
		},
		{
			key: "spentRub",
			header: "Потрачено (₽)",
			align: "right",
			render: (m) => (
				<input
					type="number"
					min="0"
					step="500"
					value={getInputValue(m.id, "spentRub", kopecksToRubles(m.spentKopecks).toString())}
					onChange={(e) => handleInputChange(m.id, "spentRub", e.target.value)}
					onBlur={() => handleInputBlur(m.id, "spentRub")}
					aria-label={`Затраты на ${m.nameRu}`}
					className="romi-table-input text-right tabular-nums font-mono w-24"
				/>
			),
		},
		{
			key: "leads",
			header: "Лиды",
			align: "center",
			render: (m) => (
				<input
					type="number"
					min="0"
					step="1"
					value={getInputValue(m.id, "leads", m.leadsCount.toString())}
					onChange={(e) => handleInputChange(m.id, "leads", e.target.value)}
					onBlur={() => handleInputBlur(m.id, "leads")}
					aria-label={`Лиды ${m.nameRu}`}
					className="romi-table-input text-center tabular-nums font-mono w-16"
				/>
			),
		},
		{
			key: "showUp",
			header: "Доход.",
			align: "center",
			render: (m) => <span className="font-bold text-[var(--primary)] tabular-nums font-mono">{m.showUpRatePercent}%</span>,
		},
		{
			key: "patients",
			header: "Первичные",
			align: "center",
			render: (m) => (
				<input
					type="number"
					min="0"
					step="1"
					value={getInputValue(m.id, "patients", m.primaryPatientsCount.toString())}
					onChange={(e) => handleInputChange(m.id, "patients", e.target.value)}
					onBlur={() => handleInputBlur(m.id, "patients")}
					aria-label={`Первичные ${m.nameRu}`}
					className="romi-table-input text-center tabular-nums font-mono w-16"
				/>
			),
		},
		{
			key: "revenueRub",
			header: "Выручка (₽)",
			align: "right",
			render: (m) => (
				<input
					type="number"
					min="0"
					step="1000"
					value={getInputValue(m.id, "revenueRub", kopecksToRubles(m.revenueKopecks).toString())}
					onChange={(e) => handleInputChange(m.id, "revenueRub", e.target.value)}
					onBlur={() => handleInputBlur(m.id, "revenueRub")}
					aria-label={`Выручка ${m.nameRu}`}
					className="romi-table-input text-right tabular-nums font-mono w-28"
				/>
			),
		},
		{
			key: "avgCheck",
			header: "Ср. чек",
			align: "right",
			render: (m) => <span className="font-medium tabular-nums font-mono">{m.averageCheckFormatted}</span>,
		},
		{
			key: "repeatVisits",
			header: "Повт.",
			align: "center",
			render: (m) => (
				<input
					type="number"
					min="0"
					step="1"
					value={getInputValue(m.id, "repeatVisits", m.repeatVisitsCount.toString())}
					onChange={(e) => handleInputChange(m.id, "repeatVisits", e.target.value)}
					onBlur={() => handleInputBlur(m.id, "repeatVisits")}
					aria-label={`Повторные ${m.nameRu}`}
					className="romi-table-input text-center tabular-nums font-mono w-16"
				/>
			),
		},
		{
			key: "repeatRate",
			header: "Доля повт.",
			align: "center",
			render: (m) => <span className="text-[var(--ink-muted)] tabular-nums font-mono">{m.repeatRatePercent}%</span>,
		},
		{
			key: "ltv",
			header: "LTV",
			align: "right",
			render: (m) => <span className="font-semibold text-[var(--primary)] tabular-nums font-mono">{m.ltvFormatted}</span>,
		},
		{
			key: "romi",
			header: "ROMI",
			align: "center",
			render: (m) => <MarketingRomiStatusBadge metric={m} />,
		},
		{
			key: "cac",
			header: "CAC",
			align: "right",
			render: (m) => <span className="font-medium text-[var(--ink-muted)] tabular-nums font-mono">{m.cacFormatted}</span>,
		},
		{
			key: "actions",
			header: "",
			align: "center",
			widthClass: "w-12",
			render: (m) => <MarketingRomiRemoveButton metric={m} onRemoveChannel={handleRemoveChannel} />,
		},
	], [getInputValue, handleInputBlur, handleInputChange, handleRemoveChannel]);

	return (
		<section className="marketing-romi-card" aria-label="Окупаемость рекламы и каналов привлечения (ROMI)" data-testid="marketing-romi-table-section">
			<MarketingRomiTableHeader onSyncWithCrm={handleSyncWithCrm} onOpenRoiModal={() => setIsRoiModalOpen(true)} onResetDefaults={handleResetDefaults} isAddingChannel={isAddingChannel} onToggleAddChannel={() => setIsAddingChannel(!isAddingChannel)} />

			{syncMessage && (
				<div className="romi-sync-banner" data-testid="romi-sync-banner">
					<CheckCircle2 className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
					<span>{syncMessage}</span>
				</div>
			)}

			<MarketingRomiKpiStrip summary={summary} />

			{isAddingChannel && (
				<MarketingRomiAddChannelForm channelsCount={channels.length} onSaveChannel={(ch) => { handleSaveNewChannel(ch); setIsAddingChannel(false); }} onCancel={() => setIsAddingChannel(false)} />
			)}

			{channels.length === 0 && !isAddingChannel ? (
				<MarketingRomiEmptyState onAddChannel={() => setIsAddingChannel(true)} onSyncWithCrm={handleSyncWithCrm} onResetDefaults={handleResetDefaults} />
			) : (
				<>
					<div data-testid="romi-table">
						<DenteVirtualTable<AdvertisingChannelMetric>
							rows={[...calculatedMetrics]}
							columns={columns}
							getRowKey={(m) => m.id}
							rowHeightPx={56}
							containerHeightPx={Math.min(480, Math.max(220, calculatedMetrics.length * 56 + 44))}
							renderMobileCard={(metric) => (
								<MarketingRomiMobileCard
									metric={metric}
									getInputValue={getInputValue}
									onInputChange={handleInputChange}
									onInputBlur={handleInputBlur}
									onRemoveChannel={handleRemoveChannel}
								/>
							)}
						/>
						<MarketingRomiTableFooter summary={summary} />
					</div>

					<div className="mt-4 pt-4 border-t border-[var(--line)]">
						<MarketingSourcesCardsGrid metrics={calculatedMetrics} onSyncWithCrm={handleSyncWithCrm} />
					</div>
				</>
			)}

			<div className="romi-footer-hint">
				<HelpCircle className="w-4 h-4 shrink-0 text-[var(--primary)]" aria-hidden="true" />
				<p>
					<strong>Справочник каналов:</strong> Реальные каналы стоматологии (Яндекс.Карты, 2ГИС, ПроДокторов, Сарафанное радио, Сайт, Telegram). Автоматический расчет первичных, доходимости и выручки по реальным картам и чекам оплат.
				</p>
			</div>

			<ResponsiveModalSurface
				open={isRoiModalOpen}
				onClose={() => setIsRoiModalOpen(false)}
				title="Сквозная аналитика маркетинга и воронки"
				size="studio"
				testId="marketing-roi-modal"
			>
				<MarketingDashboardView embedded={true} />
			</ResponsiveModalSurface>
		</section>
	);
}
