/**
 * apps/web/src/components/analytics/ChairOccupancyReport.tsx
 *
 * Отчёт загрузки кресел клиники (SSOT) на <DenteVirtualTable>, <DenteSegmented>, <DenteButton>.
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Armchair, Printer, RefreshCw } from "lucide-react";
import { parseJsonEnvelope, isPlainRecord } from "../../lib/apiResponseHandler";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteSegmented,
	DenteVirtualTable,
	type DenteSegmentedOption,
	type DenteVirtualColumn,
} from "../ui";
import { getOccupancyStatus } from "./analyticsCatalogData";
import "./styles/analyticsStudio.css";

export interface ChairLoadApiRow {
	readonly chairId: string | null;
	readonly chairName?: string | null;
	readonly appointments?: number | null;
	readonly bookedMinutes?: number | null;
	readonly utilization?: number | null;
}

export interface ChairLoadItem {
	readonly chairId: string | null;
	readonly chairName: string;
	readonly appointments: number;
	readonly bookedMinutes: number;
	readonly utilization: number | null;
	readonly plannedHours: number;
	readonly workedHours: number;
	readonly freeHours: number;
	readonly utilizationPercent: number;
	readonly status: "low" | "optimal" | "high";
}

export interface ChairLoadBasis {
	readonly workingDays: number;
	readonly minutesPerDay: number;
	readonly totalMinutesPerChair: number;
	readonly note: string;
}

export interface ChairOccupancyReportProps {
	readonly period?: string;
	readonly onPeriodChange?: (period: string) => void;
	readonly onPrint?: () => void;
}

type OccupancyPeriod = "day" | "week" | "month" | "quarter" | "year";

const PERIOD_OPTIONS: readonly DenteSegmentedOption<OccupancyPeriod>[] = [
	{ value: "day", label: "Сегодня" },
	{ value: "week", label: "Неделя" },
	{ value: "month", label: "Месяц" },
	{ value: "quarter", label: "Квартал" },
	{ value: "year", label: "Год" },
];

function isOccupancyPeriod(value: string): value is OccupancyPeriod {
	return value === "day" || value === "week" || value === "month" || value === "quarter" || value === "year";
}

function parseChairBasis(raw: unknown): ChairLoadBasis {
	if (!isPlainRecord(raw)) {
		return { workingDays: 24, minutesPerDay: 720, totalMinutesPerChair: 17280, note: "" };
	}
	return {
		workingDays: typeof raw.workingDays === "number" ? raw.workingDays : 24,
		minutesPerDay: typeof raw.minutesPerDay === "number" ? raw.minutesPerDay : 720,
		totalMinutesPerChair: typeof raw.totalMinutesPerChair === "number" ? raw.totalMinutesPerChair : 17280,
		note: typeof raw.note === "string" ? raw.note : "",
	};
}

function parseChairRows(raw: unknown): ChairLoadApiRow[] {
	if (!Array.isArray(raw)) return [];
	return raw.flatMap((entry) => {
		if (!isPlainRecord(entry)) return [];
		return [
			{
				chairId: typeof entry.chairId === "string" ? entry.chairId : null,
				chairName: typeof entry.chairName === "string" ? entry.chairName : null,
				appointments: typeof entry.appointments === "number" ? entry.appointments : null,
				bookedMinutes: typeof entry.bookedMinutes === "number" ? entry.bookedMinutes : null,
				utilization: typeof entry.utilization === "number" ? entry.utilization : null,
			},
		];
	});
}

function getStatusBadgeMeta(status: ChairLoadItem["status"]): {
	readonly tone: "success" | "warning" | "danger";
	readonly label: string;
} {
	if (status === "optimal") return { tone: "success", label: "Норма" };
	if (status === "high") return { tone: "danger", label: "Перегруз" };
	return { tone: "warning", label: "Резерв" };
}

export const ChairOccupancyReport: React.FC<ChairOccupancyReportProps> = ({
	period = "month",
	onPeriodChange,
	onPrint,
}) => {
	const [activePeriod, setActivePeriod] = useState<OccupancyPeriod>(
		isOccupancyPeriod(period) ? period : "month",
	);
	const [loading, setLoading] = useState<boolean>(true);
	const [chairs, setChairs] = useState<ChairLoadItem[]>([]);
	const [basis, setBasis] = useState<ChairLoadBasis | null>(null);

	const handlePeriodSelect = useCallback(
		(p: OccupancyPeriod) => {
			setActivePeriod(p);
			onPeriodChange?.(p);
		},
		[onPeriodChange],
	);

	const fetchChairs = useCallback(async (p: string) => {
		setLoading(true);
		try {
			const res = await fetch(`/api/v1/manager/reports/chair-occupancy?period=${encodeURIComponent(p)}`, {
				headers: denteClinicalReadHeaders(),
			});
			if (res.ok) {
				const payload = await parseJsonEnvelope(res, isPlainRecord, "Не удалось загрузить загрузку кресел");
				const b = parseChairBasis(payload.basis);
				const plannedH = Math.round(b.totalMinutesPerChair / 60);
				const rawRows = parseChairRows(payload.chairs ?? payload.rows);
				const mappedRows: ChairLoadItem[] = rawRows.map((r) => {
					const workedH = Math.round(((r.bookedMinutes || 0) / 60) * 10) / 10;
					const uPercent = typeof r.utilization === "number" ? Math.round(r.utilization * 100) : 0;
					const freeH = Math.max(0, Math.round((plannedH - workedH) * 10) / 10);
					return {
						chairId: r.chairId,
						chairName: r.chairName || "Стоматологическое кресло",
						appointments: Number(r.appointments || 0),
						bookedMinutes: Number(r.bookedMinutes || 0),
						utilization: r.utilization ?? null,
						plannedHours: plannedH,
						workedHours: workedH,
						freeHours: freeH,
						utilizationPercent: uPercent,
						status: getOccupancyStatus(uPercent),
					};
				});

				setChairs(mappedRows);
				setBasis(b);
				setLoading(false);
				return;
			}
			clientLogger.warn(
				"Failed to fetch chair utilization from API",
				{ status: res.status, period: p },
				{ module: "ChairOccupancyReport" },
			);
			if (!isDemoShowcaseMode()) {
				showToast("Не удалось загрузить загрузку кресел", "error");
			}
		} catch (err: unknown) {
			clientLogger.warn(
				"Failed to fetch chair utilization from API",
				err,
				{ module: "ChairOccupancyReport" },
			);
			if (!isDemoShowcaseMode()) {
				showToast("Не удалось загрузить загрузку кресел", "error");
			}
		}

		if (isDemoShowcaseMode()) {
			const demoRows: ChairLoadItem[] = [
				{
					chairId: "chair-1",
					chairName: "Кресло 1 (Терапия и эндодонтия)",
					appointments: 54,
					bookedMinutes: 8100,
					utilization: 0.78,
					plannedHours: 173,
					workedHours: 135,
					freeHours: 38,
					utilizationPercent: 78,
					status: "optimal",
				},
				{
					chairId: "chair-2",
					chairName: "Кресло 2 (Ортопедия и хирургия)",
					appointments: 42,
					bookedMinutes: 6720,
					utilization: 0.65,
					plannedHours: 173,
					workedHours: 112,
					freeHours: 61,
					utilizationPercent: 65,
					status: "optimal",
				},
				{
					chairId: "chair-3",
					chairName: "Кресло 3 (Гигиена и профилактика)",
					appointments: 36,
					bookedMinutes: 4680,
					utilization: 0.45,
					plannedHours: 173,
					workedHours: 78,
					freeHours: 95,
					utilizationPercent: 45,
					status: "low",
				},
			];
			setChairs(demoRows);
			setBasis({
				workingDays: 24,
				minutesPerDay: 720,
				totalMinutesPerChair: 10380,
				note: "Знаменатель: 24 рабочих дн. × 12 ч. Отменённые приёмы в занятые часы не входят.",
			});
		} else {
			setChairs([]);
			setBasis(null);
		}
		setLoading(false);
	}, []);

	useEffect(() => {
		void fetchChairs(activePeriod);
	}, [activePeriod, fetchChairs]);

	const totalPlanned = chairs.reduce((sum, c) => sum + c.plannedHours, 0);
	const totalWorked = chairs.reduce((sum, c) => sum + c.workedHours, 0);
	const totalFree = Math.max(0, Math.round((totalPlanned - totalWorked) * 10) / 10);
	const clinicAvgUtilization =
		totalPlanned > 0 ? Math.round((totalWorked / totalPlanned) * 100) : 0;
	const clinicStatus = getOccupancyStatus(clinicAvgUtilization);
	const clinicStatusMeta = getStatusBadgeMeta(clinicStatus);

	const columns = useMemo<readonly DenteVirtualColumn<ChairLoadItem>[]>(
		() => [
			{
				key: "chair",
				header: "Кресло клиники",
				render: (chair) => (
					<div className="flex items-center gap-2 font-semibold text-[var(--ink)]">
						<Armchair className="w-4 h-4 text-[var(--primary)] shrink-0" strokeWidth={1.75} />
						<span>{chair.chairName}</span>
					</div>
				),
			},
			{
				key: "planned",
				header: "План",
				align: "right",
				render: (chair) => (
					<span className="tabular-nums text-[var(--ink-muted)]">{chair.plannedHours} ч.</span>
				),
			},
			{
				key: "worked",
				header: "Факт",
				align: "right",
				render: (chair) => (
					<span className="tabular-nums font-medium">{chair.workedHours} ч.</span>
				),
			},
			{
				key: "free",
				header: "Свободно",
				align: "right",
				render: (chair) => (
					<span className="tabular-nums text-[var(--warn-fg)]">{chair.freeHours} ч.</span>
				),
			},
			{
				key: "utilization",
				header: "Загрузка",
				align: "right",
				render: (chair) => (
					<span className="tabular-nums font-bold text-[var(--primary)]">
						{chair.utilizationPercent}%
					</span>
				),
			},
			{
				key: "status",
				header: "Статус нормы (65–85%)",
				render: (chair) => {
					const meta = getStatusBadgeMeta(chair.status);
					return (
						<DenteBadge tone={meta.tone} dot>
							{meta.label}
						</DenteBadge>
					);
				},
			},
			{
				key: "bar",
				header: "Шкала загрузки",
				widthClass: "w-36",
				render: (chair) => (
					<div className="w-full bg-[var(--line)] h-2 rounded-full overflow-hidden">
						<div
							className="bg-[var(--primary)] h-full transition-all duration-300"
							style={{ width: `${Math.min(100, chair.utilizationPercent)}%` }}
						/>
					</div>
				),
			},
		],
		[],
	);

	return (
		<div className="space-y-6" data-testid="chair-occupancy-report">
			<div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 p-2 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-sm">
				<DenteSegmented
					options={PERIOD_OPTIONS}
					value={activePeriod}
					onChange={handlePeriodSelect}
					size="sm"
					ariaLabel="Период загрузки кресел"
				/>

				<div className="flex items-center justify-end gap-2 shrink-0">
					<DenteButton
						variant="secondary"
						size="sm"
						clinicalAutonomy
						loading={loading}
						leftIcon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
						onClick={() => void fetchChairs(activePeriod)}
						title="Обновить загрузку"
						aria-label="Обновить загрузку"
					/>
					<DenteButton
						variant="secondary"
						size="sm"
						clinicalAutonomy
						leftIcon={<Printer className="w-3.5 h-3.5" strokeWidth={1.75} />}
						onClick={onPrint || (() => window.print())}
					>
						Печать отчёта
					</DenteButton>
				</div>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
				<div className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-sm">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)] mb-1">
						<span>Средняя загрузка клиники</span>
						<DenteBadge tone={clinicStatusMeta.tone}>
							{clinicStatus === "optimal" ? "Норма 65–85%" : clinicStatusMeta.label}
						</DenteBadge>
					</div>
					<div className="text-xl font-bold text-[var(--primary)] tabular-nums">
						{loading ? "..." : `${clinicAvgUtilization}%`}
					</div>
					<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
						Кресел в работе: {chairs.length}
					</div>
				</div>

				<div className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-sm">
					<div className="text-xs text-[var(--ink-muted)] mb-1">Часов в плане (база)</div>
					<div className="text-xl font-bold text-[var(--ink)] tabular-nums">
						{loading ? "..." : `${totalPlanned} ч.`}
					</div>
					<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
						{basis?.workingDays || 0} смен по {Math.round((basis?.minutesPerDay || 720) / 60)} ч.
					</div>
				</div>

				<div className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-sm">
					<div className="text-xs text-[var(--ink-muted)] mb-1">Отработано часов</div>
					<div className="text-xl font-bold text-[var(--ink)] tabular-nums">
						{loading ? "..." : `${totalWorked} ч.`}
					</div>
					<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
						Фактическое время приёмов
					</div>
				</div>

				<div className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-sm">
					<div className="text-xs text-[var(--ink-muted)] mb-1">Свободные окна (часы)</div>
					<div className="text-xl font-bold text-[var(--warn-fg)] tabular-nums">
						{loading ? "..." : `${totalFree} ч.`}
					</div>
					<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
						Резерв для дозаписи пациентов
					</div>
				</div>
			</div>

			<DenteVirtualTable
				rows={chairs}
				columns={columns}
				getRowKey={(chair, idx) => chair.chairId || `chair-${idx}`}
				rowHeightPx={48}
				containerHeightPx={440}
				ariaLabel="Загрузка кресел клиники"
				emptyState={
					<DenteEmptyState
						icon={<Armchair className="w-10 h-10" strokeWidth={1.5} />}
						title={
							loading
								? "Загрузка данных о креслах..."
								: "Нет данных о загрузке за выбранный период"
						}
						description={
							loading
								? "Получение статистики смен и занятости из расписания"
								: "За выбранный интервал приёмов на креслах не зарегистрировано или смены ещё не начаты"
						}
					/>
				}
				renderMobileCard={(chair) => {
					const meta = getStatusBadgeMeta(chair.status);
					return (
						<div className="space-y-2.5 min-w-0">
							<div className="flex items-center justify-between gap-2">
								<div className="font-semibold text-sm text-[var(--ink)] flex items-center gap-1.5 min-w-0">
									<Armchair className="w-4 h-4 text-[var(--primary)] shrink-0" strokeWidth={1.75} />
									<span className="truncate">{chair.chairName}</span>
								</div>
								<div className="flex items-center gap-1.5 shrink-0">
									<DenteBadge tone={meta.tone} dot>
										{meta.label}
									</DenteBadge>
									<DenteBadge tone="neutral">{chair.utilizationPercent}%</DenteBadge>
								</div>
							</div>

							<div className="w-full bg-[var(--line)] h-2 rounded-full overflow-hidden">
								<div
									className="bg-[var(--primary)] h-full transition-all duration-300"
									style={{ width: `${Math.min(100, chair.utilizationPercent)}%` }}
								/>
							</div>

							<div className="grid grid-cols-3 gap-2 pt-1 text-center text-xs">
								<div className="p-1.5 rounded-lg bg-[var(--paper-soft)]">
									<div className="text-[11px] text-[var(--ink-muted)]">План</div>
									<div className="font-semibold text-[var(--ink)] tabular-nums">{chair.plannedHours} ч.</div>
								</div>
								<div className="p-1.5 rounded-lg bg-[var(--paper-soft)]">
									<div className="text-[11px] text-[var(--ink-muted)]">Факт</div>
									<div className="font-semibold text-[var(--ink)] tabular-nums">{chair.workedHours} ч.</div>
								</div>
								<div className="p-1.5 rounded-lg bg-[var(--paper-soft)]">
									<div className="text-[11px] text-[var(--ink-muted)]">Окна</div>
									<div className="font-semibold text-[var(--warn-fg)] tabular-nums">{chair.freeHours} ч.</div>
								</div>
							</div>
						</div>
					);
				}}
			/>

			<div className="text-[11px] text-[var(--ink-muted)] flex items-center gap-2 px-1">
				<span className="w-2 h-2 rounded-full bg-[var(--primary)] shrink-0" />
				<span>Оптимальная клиническая загрузка кресел: норма 65–85% от сменного фонда.</span>
			</div>
		</div>
	);
};
