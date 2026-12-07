/**
 * NetworkHqDashboardTab.tsx — Консолидированный пульт сети клиник HQ.
 *
 * Включает:
 * - Сводный KPI-ряд (<DenteMoney />) по всем филиалам или выбранному филиалу
 * - Матрицу филиалов на <DenteVirtualTable> с выручкой, расходами, EBITDA, клирингом и загрузкой кресел
 * - Графики сравнения филиалов (<DenteBarChart />) и моста прибыли сети (<DenteWaterfallChart />)
 * - Управление связями франшизы и межклиническим обменом медкартами
 * - Строго 0px в solo_doctor или при <= 1 филиале.
 */

import React, { useMemo, useRef, useState } from "react";
import { Building2, Calendar, RefreshCw } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteMoney,
	DenteSkeleton,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../components/ui/index.js";
import {
	DenteBarChart,
	DenteChartCard,
	DenteWaterfallChart,
	type ChartDataRow,
	type DenteWaterfallStep,
} from "../../components/ui/charts/index.js";
import type { NetworkBranchPnlBreakdown } from "./networkHqSchemas.js";
import {
	useActiveBranchContext,
	useNetworkConsolidatedPnlQuery,
} from "./useNetworkHqApi.js";
import { CrossOrgEmrConsentsCard } from "./CrossOrgEmrConsentsCard.js";

export function defaultPeriodBounds(now: Date = new Date()): { from: string; to: string } {
	const year = now.getFullYear();
	const month = String(now.getMonth() + 1).padStart(2, "0");
	const day = String(now.getDate()).padStart(2, "0");
	return {
		from: `${year}-${month}-01`,
		to: `${year}-${month}-${day}`,
	};
}

export function formatRuDateLabel(isoDate: string): string {
	const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
	if (!match) return isoDate;
	return `${match[3]}.${match[2]}.${match[1]}`;
}

interface RuDatePickerFieldProps {
	readonly label: string;
	readonly value: string;
	readonly onChange: (nextIso: string) => void;
	readonly testId: string;
}

const RuDatePickerField: React.FC<RuDatePickerFieldProps> = ({
	label,
	value,
	onChange,
	testId,
}) => {
	const inputRef = useRef<HTMLInputElement | null>(null);
	const displayDate = formatRuDateLabel(value);
	return (
		<div className="flex flex-col gap-1.5 min-w-0 w-36">
			<span className="text-xs font-medium leading-4 text-[var(--ink-2)]">
				{label}
			</span>
			<div
				className="relative flex items-center justify-between gap-2 h-9 min-h-[36px] max-md:h-11 max-md:min-h-[44px] px-3 rounded-lg max-md:rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] hover:border-[var(--primary)] transition-colors cursor-pointer"
				onClick={() => {
					const el = inputRef.current;
					if (el && "showPicker" in el && typeof el.showPicker === "function") {
						try {
							el.showPicker();
						} catch {
							el.focus();
						}
					}
				}}
			>
				<span
					className="text-sm font-medium text-[var(--ink)] font-mono tabular-nums whitespace-nowrap select-none pointer-events-none"
					data-testid={`${testId}-display`}
				>
					{displayDate}
				</span>
				<Calendar className="w-4 h-4 text-[var(--ink-muted)] shrink-0 pointer-events-none" aria-hidden="true" />
				<input
					ref={inputRef}
					type="date"
					aria-label={label}
					data-testid={testId}
					value={value}
					onChange={(e) => {
						if (e.target.value) onChange(e.target.value);
					}}
					className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
				/>
			</div>
		</div>
	);
};

function formatBpsPercent(bps: number): string {
	return (bps * 1e-2).toFixed(1);
}

export const NetworkHqDashboardTab: React.FC = () => {
	const defaults = useMemo(() => defaultPeriodBounds(), []);
	const [fromDate, setFromDate] = useState(defaults.from);
	const [toDate, setToDate] = useState(defaults.to);

	const {
		isSoloDoctor,
		isMultiBranch,
		canViewExecutiveHq,
		activeClinicId,
		selectActiveClinic,
	} = useActiveBranchContext();

	const canDisplay = !isSoloDoctor && isMultiBranch && canViewExecutiveHq;
	const pnlQuery = useNetworkConsolidatedPnlQuery({
		from: fromDate,
		to: toDate,
		clinicId: activeClinicId,
		enabled: canDisplay,
	});

	if (!canDisplay) {
		return null;
	}

	const pnl = pnlQuery.data;
	const branches = pnl?.branches ?? [];

	const barChartData: ChartDataRow[] = branches.map((b) => ({
		branchName: b.clinicName,
		netRevenueKopecks: b.netRevenueKopecks,
		ebitdaKopecks: b.ebitdaKopecks,
		operatingExpensesKopecks: b.operatingExpensesKopecks,
	}));

	const waterfallSteps: DenteWaterfallStep[] = pnl
		? [
				{
					key: "gross",
					label: "Выручка",
					kind: "inflow",
					valueKopecks: pnl.totals.grossInflowKopecks,
				},
				{
					key: "refunds",
					label: "Возвраты",
					kind: "outflow",
					valueKopecks: Math.abs(pnl.totals.refundTotalKopecks),
				},
				{
					key: "materials",
					label: "Материалы",
					kind: "outflow",
					valueKopecks: Math.abs(pnl.totals.materialsCostKopecks),
				},
				{
					key: "lab",
					label: "ЗТЛ",
					kind: "outflow",
					valueKopecks: Math.abs(pnl.totals.labCostKopecks),
				},
				{
					key: "opex",
					label: "Расходы",
					kind: "outflow",
					valueKopecks: Math.abs(pnl.totals.operatingExpensesKopecks),
				},
				{
					key: "ebitda",
					label: "Прибыль",
					kind: "result",
					valueKopecks: pnl.totals.ebitdaKopecks,
				},
			]
		: [];

	const columns: DenteVirtualColumn<NetworkBranchPnlBreakdown>[] = [
		{
			key: "clinicName",
			header: "Филиал",
			widthClass: "min-w-[180px]",
			render: (row) => (
				<div className="min-w-0">
					<div className="font-semibold text-[var(--ink)] truncate">
						{row.clinicName}
					</div>
					<div className="text-xs text-[var(--ink-muted)] truncate">
						{row.legalInn ? `ИНН ${row.legalInn}` : "Основное юрлицо"} · {row.activeChairsCount} кр.
					</div>
				</div>
			),
		},
		{
			key: "netRevenueKopecks",
			header: "Чистая выручка",
			align: "right",
			render: (row) => <DenteMoney kopecks={row.netRevenueKopecks} />,
		},
		{
			key: "ebitdaKopecks",
			header: "EBITDA",
			align: "right",
			render: (row) => (
				<DenteMoney
					kopecks={row.ebitdaKopecks}
					emphasize={row.ebitdaKopecks >= 0 ? "positive" : "debt"}
				/>
			),
		},
		{
			key: "netClearingKopecks",
			header: "Клиринг",
			align: "right",
			render: (row) => (
				<DenteMoney kopecks={row.netClearingKopecks} showSign />
			),
		},
		{
			key: "utilizationBps",
			header: "Загрузка кресел",
			align: "right",
			render: (row) => {
				const pct = formatBpsPercent(row.utilizationBps);
				const sharePct = formatBpsPercent(row.revenueShareBps);
				return (
					<div className="text-right">
						<DenteBadge tone={row.utilizationBps >= 7000 ? "success" : "neutral"}>
							{pct}%
						</DenteBadge>
						<div className="text-xs text-[var(--ink-muted)] mt-0.5">
							Доля {sharePct}%
						</div>
					</div>
				);
			},
		},
	];

	return (
		<div className="space-y-4" data-testid="network-hq-dashboard-tab">
			{/* Панель периода и контекста сети */}
			<DenteCard className="p-4">
				<div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
					<div className="space-y-1 min-w-0">
						<div className="flex items-center gap-2">
							<Building2 className="w-4 h-4 text-[var(--primary)] shrink-0" />
							<h2 className="text-base font-semibold text-[var(--ink)]">
								Консолидированный срез сети клиник
							</h2>
						</div>
						<p className="text-xs text-[var(--ink-muted)]">
							Финансовые показатели, операционная прибыль, загрузка кресел и межфилиальные расчёты
						</p>
					</div>

					<div className="flex flex-wrap items-end gap-2 shrink-0">
						<RuDatePickerField
							label="С даты"
							value={fromDate}
							onChange={setFromDate}
							testId="network-hq-date-from"
						/>
						<RuDatePickerField
							label="По дату"
							value={toDate}
							onChange={setToDate}
							testId="network-hq-date-to"
						/>
						{activeClinicId && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => selectActiveClinic(null)}
							>
								Показать все филиалы
							</DenteButton>
						)}
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={pnlQuery.isFetching}
							leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
							onClick={() => void pnlQuery.refetch()}
						>
							Обновить
						</DenteButton>
					</div>
				</div>
			</DenteCard>

			{pnlQuery.isError && (
				<DenteCard className="p-4 flex items-center justify-between gap-3 bg-[var(--danger-soft)] border-[var(--danger)]/30">
					<span className="text-sm text-[var(--danger)]">
						{pnlQuery.error?.message || "Не удалось загрузить отчёт по сети"}
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void pnlQuery.refetch()}
					>
						Повторить
					</DenteButton>
				</DenteCard>
			)}

			{pnlQuery.isLoading && !pnl && (
				<div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
					<DenteSkeleton variant="card" />
					<DenteSkeleton variant="card" />
					<DenteSkeleton variant="card" />
					<DenteSkeleton variant="card" />
				</div>
			)}

			{pnl && (
				<>
					{/* KPI карточки */}
					<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
						<DenteCard className="p-3.5 space-y-1">
							<div className="text-xs text-[var(--ink-muted)]">Чистая выручка сети</div>
							<div className="text-lg font-semibold text-[var(--ink)]">
								<DenteMoney kopecks={pnl.totals.netRevenueKopecks} />
							</div>
							<div className="text-xs text-[var(--ink-muted)]">
								Филиалов в срезе: {pnl.totals.branchCount}
							</div>
						</DenteCard>
						<DenteCard className="p-3.5 space-y-1">
							<div className="text-xs text-[var(--ink-muted)]">Операционная прибыль</div>
							<div className="text-lg font-semibold">
								<DenteMoney
									kopecks={pnl.totals.ebitdaKopecks}
									emphasize={pnl.totals.ebitdaKopecks >= 0 ? "positive" : "debt"}
								/>
							</div>
							<div className="text-xs text-[var(--ink-muted)]">
								Расходы ЗТЛ: <DenteMoney kopecks={pnl.totals.labCostKopecks} />
							</div>
						</DenteCard>
						<DenteCard className="p-3.5 space-y-1">
							<div className="text-xs text-[var(--ink-muted)]">Расходные материалы</div>
							<div className="text-lg font-semibold text-[var(--ink)]">
								<DenteMoney kopecks={pnl.totals.materialsCostKopecks} />
							</div>
							<div className="text-xs text-[var(--ink-muted)]">
								Возвраты: <DenteMoney kopecks={pnl.totals.refundTotalKopecks} />
							</div>
						</DenteCard>
						<DenteCard className="p-3.5 space-y-1">
							<div className="text-xs text-[var(--ink-muted)]">Сальдо клиринга и роялти</div>
							<div className="text-lg font-semibold text-[var(--ink)]">
								<DenteMoney kopecks={pnl.totals.netInterBranchClearingKopecks} showSign />
							</div>
							<div className="text-xs text-[var(--ink-muted)]">
								Роялти сети: <DenteMoney kopecks={pnl.totals.royaltyAccrualKopecks} />
							</div>
						</DenteCard>
					</div>

					{/* Графики */}
					<div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
						<DenteChartCard
							title="Сравнение филиалов: выручка и операционная прибыль"
							primaryMetricKopecks={pnl.totals.ebitdaKopecks}
							isEmpty={barChartData.length === 0}
							emptyState={{
								title: "Нет данных по филиалам",
								description: "За выбранный период нет проведённых оплат и расходов",
							}}
						>
							<DenteBarChart
								data={barChartData}
								xKey="branchName"
								valueMode="kopecks"
								series={[
									{ dataKey: "netRevenueKopecks", label: "Выручка" },
									{ dataKey: "ebitdaKopecks", label: "Операц. прибыль" },
								]}
							/>
						</DenteChartCard>

						<DenteChartCard
							title="Мост прибыли сети"
							primaryMetricKopecks={pnl.totals.netRevenueKopecks}
							isEmpty={waterfallSteps.length === 0}
						>
							<DenteWaterfallChart steps={waterfallSteps} />
						</DenteChartCard>
					</div>

					{/* Таблица филиалов */}
					<DenteCard className="p-4 space-y-3">
						<div className="flex items-center justify-between gap-2">
							<h3 className="text-sm font-semibold text-[var(--ink)]">
								Показатели по каждому филиалу
							</h3>
							<span className="text-xs text-[var(--ink-muted)]">
								Нажмите на строку для фильтрации контекста
							</span>
						</div>

						<DenteVirtualTable
							rows={branches}
							columns={columns}
							getRowKey={(row) => row.clinicId}
							containerHeightPx={360}
							onRowClick={(row) => selectActiveClinic(row.clinicId)}
							emptyState={
								<DenteEmptyState
									title="Филиалы не найдены"
									description="Добавьте филиалы в настройках клиники для расчёта сводного отчёта"
								/>
							}
							renderMobileCard={(row) => (
								<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-2">
									<div className="flex items-center justify-between gap-2">
										<span className="font-semibold text-sm text-[var(--ink)]">
											{row.clinicName}
										</span>
										<DenteBadge tone={row.utilizationBps >= 7000 ? "success" : "neutral"}>
											{formatBpsPercent(row.utilizationBps)}%
										</DenteBadge>
									</div>
									<div className="flex items-center justify-between text-xs">
										<span className="text-[var(--ink-muted)]">Чистая выручка</span>
										<DenteMoney kopecks={row.netRevenueKopecks} />
									</div>
									<div className="flex items-center justify-between text-xs">
										<span className="text-[var(--ink-muted)]">Операционная прибыль</span>
										<DenteMoney
											kopecks={row.ebitdaKopecks}
											emphasize={row.ebitdaKopecks >= 0 ? "positive" : "debt"}
										/>
									</div>
								</div>
							)}
						/>
					</DenteCard>
				</>
			)}

			<CrossOrgEmrConsentsCard showFranchiseLinks />
		</div>
	);
};
