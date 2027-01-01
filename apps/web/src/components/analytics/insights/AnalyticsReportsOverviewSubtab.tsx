/**
 * AnalyticsReportsOverviewSubtab.tsx — Сводка операционных и финансовых отчётов клиники.
 * Подключает 11 живых бэкенд-маршрутов (/api/reports/* + /api/analytics/{dashboard,utilization,ai-diagnostics})
 * с соблюдением 12-ролевого RBAC (`showFinancialTab`) и соло-режима (`isSoloDoctor`).
 */

import React, { useCallback, useEffect, useState } from "react";
import {
	Activity,
	AlertCircle,
	Armchair,
	Bell,
	CalendarCheck,
	Clock,
	RefreshCw,
	ScanLine,
	TrendingUp,
	Users,
} from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMinorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import {
	fetchAiDiagnosticsAnalyticsApi,
	fetchAnalyticsDashboardApi,
	fetchAppointmentFunnelReportApi,
	fetchChairLoadReportApi,
	fetchChairUtilizationAnalyticsApi,
	fetchDoctorPerformanceReportApi,
	fetchFinancialSummaryReportApi,
	fetchPatientFlowReportApi,
	fetchReminderEffectReportApi,
	fetchRevenueTimelineReportApi,
	fetchScheduleLoadReportApi,
	type AiDiagnosticsAnalytics,
	type AnalyticsDashboardReport,
	type AppointmentFunnelReport,
	type ChairLoadReport,
	type ChairUtilizationAnalytics,
	type DoctorPerformanceReport,
	type FinancialSummaryReport,
	type PatientFlowReport,
	type ReminderEffectReport,
	type RevenueTimelineReport,
	type ScheduleLoadReport,
} from "../../../services/analyticsApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui";

export interface AnalyticsReportsOverviewSubtabProps {
	readonly period: string;
	readonly showFinancialTab: boolean;
	readonly isSoloDoctor: boolean;
	readonly clinicTimezone?: string | null | undefined;
}

interface ReportsOverviewState {
	readonly appointments: AppointmentFunnelReport | null;
	readonly patientFlow: PatientFlowReport | null;
	readonly scheduleLoad: ScheduleLoadReport | null;
	readonly reminderEffect: ReminderEffectReport | null;
	readonly chairs: ChairLoadReport | null;
	readonly doctors: DoctorPerformanceReport | null;
	readonly aiDiagnostics: AiDiagnosticsAnalytics | null;
	readonly financialSummary: FinancialSummaryReport | null;
	readonly revenueTimeline: RevenueTimelineReport | null;
	readonly dashboard: AnalyticsDashboardReport | null;
	readonly utilization: ChairUtilizationAnalytics | null;
}

const EMPTY_OVERVIEW: ReportsOverviewState = {
	appointments: null,
	patientFlow: null,
	scheduleLoad: null,
	reminderEffect: null,
	chairs: null,
	doctors: null,
	aiDiagnostics: null,
	financialSummary: null,
	revenueTimeline: null,
	dashboard: null,
	utilization: null,
};

type ReportSourceKey =
	| "appointments"
	| "patientFlow"
	| "scheduleLoad"
	| "reminderEffect"
	| "chairs"
	| "aiDiagnostics"
	| "doctors"
	| "financialSummary"
	| "revenueTimeline"
	| "dashboard"
	| "utilization";

const REPORT_SOURCE_LABELS_RU: Readonly<Record<ReportSourceKey, string>> = {
	appointments: "воронка записей",
	patientFlow: "поток пациентов",
	scheduleLoad: "пик расписания",
	reminderEffect: "эффект напоминаний",
	chairs: "загрузка кресел",
	aiDiagnostics: "анализ снимков",
	doctors: "выработка врачей",
	financialSummary: "выручка",
	revenueTimeline: "динамика выручки",
	dashboard: "принятие планов",
	utilization: "себестоимость кресла",
};

export function formatWeekdayLabel(isoWeekday: number, locale: string): string {
	const safeDay = Number.isInteger(isoWeekday) && isoWeekday >= 1 && isoWeekday <= 7 ? isoWeekday : null;
	if (safeDay === null) return "День";
	try {
		// 2024-01-01 is Monday (ISO weekday 1)
		const refDate = new Date(Date.UTC(2024, 0, safeDay, 12, 0, 0));
		const raw = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(refDate);
		return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : "День";
	} catch (err: unknown) {
		clientLogger.warn("Некорректная локаль при форматировании дня недели", err, {
			module: "AnalyticsReportsOverviewSubtab",
			locale,
		});
		return "День";
	}
}

export function buildPartialReportsErrorSummary(
	failedLabels: readonly string[],
	totalRequested: number,
): string {
	const shown = failedLabels.slice(0, 4).join(", ");
	const suffix = failedLabels.length > 4 ? ` и ещё ${failedLabels.length - 4}` : "";
	return `Загружена часть отчётов (не ответили ${failedLabels.length} из ${totalRequested}): ${shown}${suffix}. Нажмите «Повторить».`;
}

function formatLocalizedInteger(value: number, locale: string): string {
	const safe = Number.isFinite(value) ? value : 0;
	try {
		return new Intl.NumberFormat(locale).format(safe);
	} catch (err: unknown) {
		clientLogger.warn("Некорректная локаль при форматировании числа отчёта", err, {
			module: "AnalyticsReportsOverviewSubtab",
			locale,
		});
		return String(safe);
	}
}

function mapPeriodToAnalyticsRange(period: string): string {
	if (period === "day") return "today";
	if (period === "week" || period === "month" || period === "quarter" || period === "year") {
		return period;
	}
	return "month";
}

function formatRatioPct(ratio: number | null | undefined): string {
	if (typeof ratio !== "number" || !Number.isFinite(ratio)) return "—";
	return `${Math.round(ratio * 100)}%`;
}

export function formatIntervalCountRu(count: number): string {
	const safe = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
	if (safe === 0) return "нет записей";
	const mod100 = safe % 100;
	const mod10 = safe % 10;
	if (mod100 >= 11 && mod100 <= 14) return `${safe} интервалов`;
	if (mod10 === 1) return `${safe} интервал`;
	if (mod10 >= 2 && mod10 <= 4) return `${safe} интервала`;
	return `${safe} интервалов`;
}

export function classifyReportsLoadError(reasons: readonly unknown[]): string {
	for (const reason of reasons) {
		if (reason instanceof HttpResponseError) {
			if (reason.status === 400 || reason.status === 422) {
				return reason.message
					? `Параметры отчёта отклонены сервером: ${reason.message}`
					: "Параметры выбранного периода отклонены сервером. Выберите другой период или нажмите «Повторить».";
			}
			if (reason.status === 403) {
				return "Недостаточно прав для просмотра сводных отчётов клиники.";
			}
			if (reason.status >= 500) {
				return "Сервер отчётов временно недоступен. Попробуйте обновить чуть позже.";
			}
			return reason.message || "Не удалось загрузить отчёты клиники. Нажмите «Повторить».";
		}
	}
	return "Не удалось загрузить отчёты клиники — нет связи с сервером. Нажмите «Повторить».";
}

export const AnalyticsReportsOverviewSubtab: React.FC<AnalyticsReportsOverviewSubtabProps> = ({
	period,
	showFinancialTab,
	isSoloDoctor,
	clinicTimezone,
}) => {
	const clinicLocale = useClinicLocale();
	const moneyOptions = {
		currencyCode: clinicLocale.currencyCode,
		locale: clinicLocale.staffUiLocale,
	};
	const [loading, setLoading] = useState<boolean>(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [partialError, setPartialError] = useState<string | null>(null);
	const [failedKeys, setFailedKeys] = useState<ReadonlySet<ReportSourceKey>>(() => new Set());
	const [state, setState] = useState<ReportsOverviewState>(EMPTY_OVERVIEW);

	const loadReports = useCallback(
		async (signal?: AbortSignal) => {
			setLoading(true);
			setLoadError(null);
			setPartialError(null);
			setFailedKeys(new Set());
			const reportParams = { period, clinicTimezone };
			const rangeParams = { range: mapPeriodToAnalyticsRange(period) };
			const reqOpts = signal ? { signal } : undefined;

			const [
				apptRes,
				flowRes,
				schedRes,
				remRes,
				chairsRes,
				aiRes,
				doctorsRes,
				finRes,
				revRes,
				dashRes,
				utilRes,
			] = await Promise.allSettled([
				fetchAppointmentFunnelReportApi(reportParams, reqOpts),
				fetchPatientFlowReportApi(reportParams, reqOpts),
				fetchScheduleLoadReportApi(reportParams, reqOpts),
				fetchReminderEffectReportApi(reportParams, reqOpts),
				fetchChairLoadReportApi(reportParams, reqOpts),
				fetchAiDiagnosticsAnalyticsApi(rangeParams, reqOpts),
				!isSoloDoctor
					? fetchDoctorPerformanceReportApi(reportParams, reqOpts)
					: Promise.resolve(null),
				showFinancialTab
					? fetchFinancialSummaryReportApi(reportParams, reqOpts)
					: Promise.resolve(null),
				showFinancialTab
					? fetchRevenueTimelineReportApi(reportParams, reqOpts)
					: Promise.resolve(null),
				showFinancialTab
					? fetchAnalyticsDashboardApi(rangeParams, reqOpts)
					: Promise.resolve(null),
				showFinancialTab
					? fetchChairUtilizationAnalyticsApi(rangeParams, reqOpts)
					: Promise.resolve(null),
			]);

			if (signal?.aborted) return;

			const requestedEntries: ReadonlyArray<readonly [ReportSourceKey, PromiseSettledResult<unknown>]> = [
				["appointments", apptRes],
				["patientFlow", flowRes],
				["scheduleLoad", schedRes],
				["reminderEffect", remRes],
				["chairs", chairsRes],
				["aiDiagnostics", aiRes],
				...(!isSoloDoctor ? ([["doctors", doctorsRes]] as const) : []),
				...(showFinancialTab
					? ([
							["financialSummary", finRes],
							["revenueTimeline", revRes],
							["dashboard", dashRes],
							["utilization", utilRes],
						] as const)
					: []),
			];

			const nextFailedKeys = new Set<ReportSourceKey>();
			const failedLabels: string[] = [];
			const rejectionReasons: unknown[] = [];

			for (const [key, settled] of requestedEntries) {
				if (settled.status === "rejected") {
					nextFailedKeys.add(key);
					failedLabels.push(REPORT_SOURCE_LABELS_RU[key]);
					rejectionReasons.push(settled.reason);
				}
			}

			if (rejectionReasons.length > 0) {
				clientLogger.warn("Часть аналитических отчётов не загрузилась", {
					module: "AnalyticsReportsOverviewSubtab",
					failedCount: rejectionReasons.length,
					failedKeys: Array.from(nextFailedKeys),
					firstReason:
						rejectionReasons[0] instanceof Error
							? rejectionReasons[0].message
							: String(rejectionReasons[0] ?? ""),
				});
			}

			const nextState: ReportsOverviewState = {
				appointments: apptRes.status === "fulfilled" ? apptRes.value : null,
				patientFlow: flowRes.status === "fulfilled" ? flowRes.value : null,
				scheduleLoad: schedRes.status === "fulfilled" ? schedRes.value : null,
				reminderEffect: remRes.status === "fulfilled" ? remRes.value : null,
				chairs: chairsRes.status === "fulfilled" ? chairsRes.value : null,
				aiDiagnostics: aiRes.status === "fulfilled" ? aiRes.value : null,
				doctors: doctorsRes.status === "fulfilled" ? doctorsRes.value : null,
				financialSummary: finRes.status === "fulfilled" ? finRes.value : null,
				revenueTimeline: revRes.status === "fulfilled" ? revRes.value : null,
				dashboard: dashRes.status === "fulfilled" ? dashRes.value : null,
				utilization: utilRes.status === "fulfilled" ? utilRes.value : null,
			};

			setState(nextState);
			setFailedKeys(nextFailedKeys);

			if (rejectionReasons.length === requestedEntries.length && rejectionReasons.length > 0) {
				setLoadError(classifyReportsLoadError(rejectionReasons));
			} else if (rejectionReasons.length > 0) {
				setPartialError(buildPartialReportsErrorSummary(failedLabels, requestedEntries.length));
			}
			setLoading(false);
		},
		[clinicTimezone, isSoloDoctor, period, showFinancialTab],
	);

	useEffect(() => {
		const controller = new AbortController();
		void loadReports(controller.signal);
		return () => controller.abort();
	}, [loadReports]);

	const busiestLabel =
		state.scheduleLoad?.busiestWeekday !== null &&
		state.scheduleLoad?.busiestWeekday !== undefined &&
		state.scheduleLoad?.busiestHour !== null &&
		state.scheduleLoad?.busiestHour !== undefined
			? `${formatWeekdayLabel(state.scheduleLoad.busiestWeekday, clinicLocale.staffUiLocale)}, ${String(state.scheduleLoad.busiestHour).padStart(2, "0")}:00`
			: "Пока не определился";

	return (
		<div className="space-y-3 sm:space-y-4" data-testid="analytics-reports-overview-subtab">
			<div className="flex items-center justify-between gap-2">
				<div className="min-w-0">
					<h3 className="text-sm font-semibold text-[var(--ink)] m-0 truncate">
						Операционные и сводные отчёты
					</h3>
					<p className="hidden sm:block text-xs text-[var(--ink-muted)] m-0 mt-0.5">
						Записи, поток пациентов, пики расписания, эффект напоминаний и анализ снимков
					</p>
				</div>
				<DenteButton
					variant="secondary"
					size="sm"
					clinicalAutonomy
					className="shrink-0"
					aria-label="Обновить отчёты"
					leftIcon={<RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />}
					onClick={() => void loadReports()}
				>
					<span className="hidden sm:inline">Обновить отчёты</span>
					<span className="sm:hidden">Обновить</span>
				</DenteButton>
			</div>

			{(loadError || partialError) && !loading && (
				<div
					className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 text-sm ${
						loadError
							? "border-[var(--danger)]/30 bg-[var(--danger-soft)] text-[var(--danger)]"
							: "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-fg)]"
					}`}
					role="alert"
					data-testid={loadError ? "analytics-reports-error" : "analytics-reports-partial-error"}
				>
					<div className="flex items-center gap-2 min-w-0">
						<AlertCircle className="w-4 h-4 shrink-0" />
						<span>{loadError ?? partialError}</span>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						clinicalAutonomy
						onClick={() => void loadReports()}
						data-testid="analytics-reports-retry-btn"
					>
						Повторить
					</DenteButton>
				</div>
			)}

			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
				<DenteCard padding="md">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
						<span>Воронка записей</span>
						<CalendarCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					</div>
					<div className="mt-2 text-2xl font-bold dente-money font-sans tabular-nums text-left text-[var(--ink)]">
						{loading || failedKeys.has("appointments")
							? "—"
							: formatLocalizedInteger(state.appointments?.total ?? 0, clinicLocale.staffUiLocale)}
					</div>
					<div className="mt-1.5 text-xs text-[var(--ink-muted)] flex flex-wrap gap-x-3 gap-y-0.5">
						{failedKeys.has("appointments") ? (
							<span>Ошибка загрузки</span>
						) : (
							<>
								<span>Завершено: {formatRatioPct(state.appointments?.completionRate)}</span>
								<span>Потерь: {state.appointments?.lostAppointments ?? 0}</span>
							</>
						)}
					</div>
				</DenteCard>

				<DenteCard padding="md">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
						<span>Поток пациентов</span>
						<Users className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					</div>
					<div className="mt-2 text-2xl font-bold dente-money font-sans tabular-nums text-left text-[var(--ink)]">
						{loading || failedKeys.has("patientFlow")
							? "—"
							: formatLocalizedInteger(
									(state.patientFlow?.newTotal ?? 0) +
										(state.patientFlow?.returningTotal ?? 0),
									clinicLocale.staffUiLocale,
								)}
					</div>
					<div className="mt-1.5 text-xs text-[var(--ink-muted)] flex flex-wrap gap-x-3 gap-y-0.5">
						{failedKeys.has("patientFlow") ? (
							<span>Ошибка загрузки</span>
						) : (
							<>
								<span>Новых: {state.patientFlow?.newTotal ?? 0}</span>
								<span>Повторных: {state.patientFlow?.returningTotal ?? 0}</span>
							</>
						)}
					</div>
				</DenteCard>

				<DenteCard padding="md">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
						<span>Пик загрузки расписания</span>
						<Clock className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					</div>
					<div className="mt-2 text-base font-semibold text-[var(--ink)]">
						{loading || failedKeys.has("scheduleLoad") ? "—" : busiestLabel}
					</div>
					<div className="mt-1.5 text-xs text-[var(--ink-muted)]">
						{failedKeys.has("scheduleLoad")
							? "Ошибка загрузки"
							: `Активных слотов в сетке: ${state.scheduleLoad?.cells.length ?? 0}`}
					</div>
				</DenteCard>

				<DenteCard padding="md">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
						<span>Анализ снимков</span>
						<ScanLine className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					</div>
					<div className="mt-2 text-2xl font-bold dente-money font-sans tabular-nums text-left text-[var(--ink)]">
						{loading || failedKeys.has("aiDiagnostics")
							? "—"
							: formatLocalizedInteger(state.aiDiagnostics?.aiExaminedCount ?? 0, clinicLocale.staffUiLocale)}
					</div>
					<div className="mt-1.5 text-xs text-[var(--ink-muted)] flex flex-wrap gap-x-3 gap-y-0.5">
						{failedKeys.has("aiDiagnostics") ? (
							<span>Ошибка загрузки</span>
						) : (
							<>
								<span>Отчётов: {state.aiDiagnostics?.reportsCount ?? 0}</span>
								<span>Находок: {state.aiDiagnostics?.findingsCount ?? 0}</span>
							</>
						)}
					</div>
				</DenteCard>
			</div>

			{showFinancialTab && (
				<div className="grid grid-cols-1 lg:grid-cols-3 gap-3" data-testid="analytics-reports-financial-block">
					<DenteCard padding="md">
						<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
							<span>Поступления и выручка</span>
							<TrendingUp className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
						</div>
						<div className="mt-2">
							{loading || failedKeys.has("financialSummary") ? (
								<span className="text-xl dente-money font-sans tabular-nums text-left text-[var(--ink-muted)]">—</span>
							) : (
								<DenteMoney
									kopecks={state.financialSummary?.totalRevenueKopecks ?? 0}
									size="md"
									align="left"
									className="!text-xl !font-bold"
								/>
							)}
						</div>
						<div className="mt-1.5 text-xs text-[var(--ink-muted)] space-y-0.5">
							{failedKeys.has("financialSummary") ? (
								<div>Ошибка загрузки</div>
							) : (
								<div>
									Денежный приток:{" "}
									<span className="dente-money font-sans tabular-nums text-[var(--ink)]">
										{formatMinorDisplayMoney(state.financialSummary?.cashInflowKopecks ?? 0, moneyOptions)}
									</span>
								</div>
							)}
							<div>
								{failedKeys.has("revenueTimeline")
									? "Динамика по точкам: ошибка загрузки"
									: `Динамика по точкам: ${formatIntervalCountRu(state.revenueTimeline?.points.length ?? 0)}`}
							</div>
						</div>
					</DenteCard>

					<DenteCard padding="md">
						<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
							<span>Себестоимость часа кресла</span>
							<Armchair className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
						</div>
						<div className="mt-2">
							{loading || failedKeys.has("utilization") ? (
								<span className="text-xl dente-money font-sans tabular-nums text-left text-[var(--ink-muted)]">—</span>
							) : (
								<DenteMoney
									kopecks={state.utilization?.chairHourlyCostKopecks ?? 0}
									size="md"
									align="left"
									className="!text-xl !font-bold"
								/>
							)}
						</div>
						<div className="mt-1.5 text-xs text-[var(--ink-muted)] space-y-0.5">
							<div>
								{failedKeys.has("utilization")
									? "Загрузка кресел: ошибка загрузки"
									: `Загрузка кресел: ${state.utilization?.chairOccupancyRatePercent ?? 0}%`}
							</div>
							<div>
								{failedKeys.has("chairs")
									? "Активных кресел в отчёте: ошибка загрузки"
									: `Активных кресел в отчёте: ${state.chairs?.rows.length ?? 0}`}
							</div>
						</div>
					</DenteCard>

					<DenteCard padding="md">
						<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
							<span>Принятие планов лечения</span>
							<Activity className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
						</div>
						<div className="mt-2 text-2xl font-bold dente-money font-sans tabular-nums text-left text-[var(--ink)]">
							{loading || failedKeys.has("dashboard")
								? "—"
								: state.dashboard?.tierAcceptance?.overallAcceptancePercent != null
									? `${state.dashboard.tierAcceptance.overallAcceptancePercent}%`
									: "—"}
						</div>
						<div className="mt-1.5 text-xs text-[var(--ink-muted)] space-y-0.5">
							{failedKeys.has("dashboard") ? (
								<div>Ошибка загрузки</div>
							) : (
								<>
									<div>
										Согласовано: {state.dashboard?.tierAcceptance?.acceptedPlansCount ?? 0} из{" "}
										{state.dashboard?.tierAcceptance?.totalPlansCount ?? 0}
									</div>
									<div>
										Конверсия консультаций:{" "}
										{state.dashboard?.tierAcceptance?.consultationToPlanConversionPercent != null
											? `${state.dashboard.tierAcceptance.consultationToPlanConversionPercent}%`
											: "—"}
									</div>
								</>
							)}
						</div>
					</DenteCard>
				</div>
			)}

			<DenteCard padding="md">
				<div className="flex flex-wrap items-center justify-between gap-2 mb-3">
					<div className="flex items-center gap-2">
						<Bell className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
						<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
							Эффект напоминаний о приёме
						</h4>
					</div>
					{state.reminderEffect && (
						<DenteBadge tone={state.reminderEffect.enoughData ? "success" : "neutral"}>
							{state.reminderEffect.enoughData ? "Выборка достаточна" : "Мало записей для вывода"}
						</DenteBadge>
					)}
				</div>

				{failedKeys.has("reminderEffect") ? (
					<DenteEmptyState
						compact
						variant="plain"
						title="Не удалось загрузить эффект напоминаний"
						description="Нажмите «Повторить», чтобы заново запросить сравнение записей."
						actionLabel="Повторить"
						onAction={() => void loadReports()}
					/>
				) : state.reminderEffect && !state.reminderEffect.isEmpty ? (
					<div className="space-y-2.5">
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
							<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
								<div className="font-medium text-[var(--ink)]">С напоминанием</div>
								<div className="mt-1 text-[var(--ink-muted)]">
									Приёмов: <strong className="dente-money font-sans tabular-nums text-[var(--ink)]">{state.reminderEffect.reminded.appointments}</strong> · Потери (отмены и неявки):{" "}
									<strong className="dente-money font-sans tabular-nums text-[var(--ink)]">
										{formatRatioPct(state.reminderEffect.reminded.lostRate)}
									</strong>
								</div>
							</div>
							<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
								<div className="font-medium text-[var(--ink)]">Без напоминания</div>
								<div className="mt-1 text-[var(--ink-muted)]">
									Приёмов: <strong className="dente-money font-sans tabular-nums text-[var(--ink)]">{state.reminderEffect.notReminded.appointments}</strong> · Потери (отмены и неявки):{" "}
									<strong className="dente-money font-sans tabular-nums text-[var(--ink)]">
										{formatRatioPct(state.reminderEffect.notReminded.lostRate)}
									</strong>
								</div>
							</div>
						</div>
						{state.reminderEffect.caveat && (
							<p className="text-xs text-[var(--ink-muted)] m-0">
								{state.reminderEffect.caveat}
							</p>
						)}
					</div>
				) : (
					<DenteEmptyState
						compact
						variant="plain"
						title="Сравнение напоминаний ещё собирается"
						description="Отчёт появится после завершённых записей с отправленными напоминаниями и без них."
						actionLabel="Обновить"
						onAction={() => void loadReports()}
					/>
				)}
			</DenteCard>

			{!isSoloDoctor && (state.doctors || failedKeys.has("doctors")) && (
				<DenteCard padding="md" data-testid="analytics-doctors-performance-card">
					<div className="flex flex-wrap items-center justify-between gap-2 mb-3">
						<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
							Выработка врачей за период
						</h4>
						{state.doctors && (
							<span className="text-xs text-[var(--ink-muted)]">
								Врачей в отчёте: {state.doctors.rows.length}
							</span>
						)}
					</div>

					{failedKeys.has("doctors") || !state.doctors ? (
						<DenteEmptyState
							compact
							variant="plain"
							title="Не удалось загрузить выработку врачей"
							description="Нажмите «Повторить», чтобы заново запросить отчёт по врачам."
							actionLabel="Повторить"
							onAction={() => void loadReports()}
						/>
					) : state.doctors.rows.length === 0 ? (
						<DenteEmptyState
							compact
							variant="plain"
							title="За выбранный период выработки врачей нет"
							description="Строки появятся после завершения приёмов и проведения оплат в кассе."
							actionLabel="Обновить"
							onAction={() => void loadReports()}
						/>
					) : (
						<DenteVirtualTable
							ariaLabel="Выработка врачей за период"
							rows={state.doctors.rows}
							getRowKey={(doc) => doc.doctorUserId ?? doc.doctorName}
							rowHeightPx={42}
							containerHeightPx={340}
							columns={
								[
									{
										key: "doctor",
										header: "Врач",
										render: (doc) => (
											<span className="font-medium text-[var(--ink)]">{doc.doctorName}</span>
										),
									},
									{
										key: "appointments",
										header: "Приёмы",
										align: "right",
										render: (doc) => (
											<span className="dente-money font-sans tabular-nums text-[var(--ink)]">
												{doc.appointmentsCompleted} / {doc.appointmentsTotal}
											</span>
										),
									},
									{
										key: "completion",
										header: "Явка",
										align: "right",
										render: (doc) => (
											<span className="dente-money font-sans tabular-nums text-[var(--ink-muted)]">
												{formatRatioPct(doc.completionRate)}
											</span>
										),
									},
									...(showFinancialTab
										? ([
												{
													key: "ticket",
													header: "Средний чек",
													align: "right",
													render: (doc) => {
														const ticketKop =
															doc.averageTicketKopecks !== undefined &&
															doc.averageTicketKopecks !== null
																? doc.averageTicketKopecks
																: doc.averageTicketRub !== null
																	? rublesToKopecks(doc.averageTicketRub)
																	: null;
														return ticketKop !== null ? (
															<DenteMoney kopecks={ticketKop} size="xs" emphasize="muted" />
														) : (
															<span className="dente-money font-sans tabular-nums text-[var(--ink-muted)]">—</span>
														);
													},
												},
												{
													key: "revenue",
													header: "Выручка",
													align: "right",
													render: (doc) => {
														const revKop =
															doc.revenueKopecks !== undefined
																? doc.revenueKopecks
																: rublesToKopecks(doc.revenueRub);
														return (
															<DenteMoney
																kopecks={revKop}
																size="xs"
																className="font-semibold"
															/>
														);
													},
												},
											] satisfies readonly DenteVirtualColumn<
												DoctorPerformanceReport["rows"][number]
											>[])
										: []),
								] satisfies readonly DenteVirtualColumn<DoctorPerformanceReport["rows"][number]>[]
							}
							renderMobileCard={(doc) => {
								const revKop =
									doc.revenueKopecks !== undefined
										? doc.revenueKopecks
										: rublesToKopecks(doc.revenueRub);
								return (
									<div className="space-y-1 min-w-0">
										<div className="flex items-center justify-between gap-2">
											<span className="text-sm font-semibold text-[var(--ink)] truncate">
												{doc.doctorName}
											</span>
											{showFinancialTab ? <DenteMoney kopecks={revKop} size="sm" /> : null}
										</div>
										<div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
											<span className="dente-money font-sans tabular-nums text-left">
												Приёмы: {doc.appointmentsCompleted} / {doc.appointmentsTotal}
											</span>
											<span className="dente-money font-sans tabular-nums">
												Явка: {formatRatioPct(doc.completionRate)}
											</span>
										</div>
									</div>
								);
							}}
						/>
					)}
				</DenteCard>
			)}
		</div>
	);
};
