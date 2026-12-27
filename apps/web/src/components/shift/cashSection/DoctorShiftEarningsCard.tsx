import React, { useState } from "react";
import { Award, FileText, RefreshCw, TrendingUp } from "lucide-react";
import { basisPointsFromPercent, percentageOfKopecks, rublesToKopecks } from "@dental/shared";
import { countLabel } from "../../../lib/russianPlural";
import { useSettingsStore } from "../../../store/settingsStore";
import { DenteBadge, DenteButton, DenteCard, DenteMoney, DenteRingGauge } from "../../ui";
import { DenteSparkline, type DenteSparklineHoverPoint } from "../../ui/charts";
import {
	useDoctorShiftEarnings30d,
	type DoctorEarningsTimeseriesPoint,
} from "./useDoctorShiftEarnings30d";

const DOCTOR_EARNINGS_VISIBLE_ROLES: ReadonlySet<string> = new Set([
	"doctor",
	"solo_doctor",
	"head_doctor",
	"owner",
]);

/**
 * Mandate 8n: hides personal doctor earnings card in irrelevant roles
 * (registrar, assistant, nurse, curator, marketer, lab_technician, system_admin).
 */
export function isDoctorEarningsRoleVisible(userRole?: string | undefined): boolean {
	if (userRole === undefined) return true;
	return DOCTOR_EARNINGS_VISIBLE_ROLES.has(userRole);
}

export interface DoctorShiftEarningsCardProps {
	readonly totalRevenueRub: number;
	readonly doctorCommissionPct?: number | null | undefined;
	readonly estimatedDoctorPayoutRub: number;
	readonly totalRevenueKopecks?: number | bigint | undefined;
	readonly estimatedDoctorPayoutKopecks?: number | bigint | undefined;
	readonly doctorId?: string | undefined;
	readonly userRole?: string | undefined;
	readonly clinicMode?: string | undefined;
	readonly doctorFullName?: string | undefined;
	readonly completedPatientsCount?: number | undefined;
	readonly totalAppointmentsCount?: number | undefined;
	readonly timeseries30d?: readonly DoctorEarningsTimeseriesPoint[] | undefined;
	readonly onPrintStatement?: (() => void) | undefined;
	readonly hideDuplicateKpiGrid?: boolean | undefined;
	readonly className?: string | undefined;
}

export const DoctorShiftEarningsCard: React.FC<DoctorShiftEarningsCardProps> = ({
	totalRevenueRub,
	doctorCommissionPct,
	estimatedDoctorPayoutRub,
	totalRevenueKopecks,
	estimatedDoctorPayoutKopecks,
	doctorId,
	userRole,
	clinicMode: clinicModeProp,
	doctorFullName = "",
	completedPatientsCount = 0,
	totalAppointmentsCount = 0,
	timeseries30d,
	onPrintStatement,
	hideDuplicateKpiGrid = false,
	className = "",
}) => {
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const effectiveClinicMode = clinicModeProp ?? storeClinicMode;
	const isVisible = isDoctorEarningsRoleVisible(userRole);
	const isSoloDoctor = effectiveClinicMode === "solo_doctor" || userRole === "solo_doctor";
	const [hoveredDay, setHoveredDay] = useState<DenteSparklineHoverPoint | null>(null);

	const { stats, isLoading, error, refetch } = useDoctorShiftEarnings30d({
		doctorId,
		userRole,
		enabled: isVisible,
		initialTimeseries: timeseries30d,
	});

	if (!isVisible) {
		return null;
	}

	const effectiveCommissionPct =
		doctorCommissionPct !== null && doctorCommissionPct !== undefined && doctorCommissionPct > 0
			? doctorCommissionPct
			: stats.averageCommissionPercent;
	const baseRevenueKopecks = totalRevenueKopecks ?? rublesToKopecks(totalRevenueRub);
	const revenueKopecks =
		Number(baseRevenueKopecks) > 0
			? baseRevenueKopecks
			: stats.todayGrossRevenueKopecks > 0
				? stats.todayGrossRevenueKopecks
				: baseRevenueKopecks;
	const basePayoutKopecks =
		estimatedDoctorPayoutKopecks ?? rublesToKopecks(estimatedDoctorPayoutRub);
	const payoutKopecks =
		Number(basePayoutKopecks) > 0
			? basePayoutKopecks
			: stats.todayEarnedKopecks > 0
				? stats.todayEarnedKopecks
				: Number(revenueKopecks) > 0 && effectiveCommissionPct && effectiveCommissionPct > 0
					? percentageOfKopecks(
							Number(revenueKopecks),
							basisPointsFromPercent(effectiveCommissionPct),
						)
					: basePayoutKopecks;
	const queueCount = Math.max(0, totalAppointmentsCount - completedPatientsCount);
	const has30dData = stats.hasSeriesData || stats.totalEarned30dKopecks > 0;
	const show30dBlock = Boolean(error) || has30dData;
	const hasShiftMoney = Number(payoutKopecks) > 0 || Number(revenueKopecks) > 0;

	if (hideDuplicateKpiGrid && !show30dBlock && !hasShiftMoney) {
		return null;
	}

	return (
		<DenteCard
			as="section"
			className={`doctor-shift-earnings-card ${className}`.trim()}
			aria-label="Выработка и начисления врача"
			data-testid="doctor-shift-earnings-card"
		>
			<div className="space-y-2.5 sm:space-y-3.5">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex items-center gap-2.5 min-w-0">
						<div className="w-9 h-9 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text,var(--primary))] flex items-center justify-center shrink-0">
							<TrendingUp className="w-4 h-4 shrink-0" aria-hidden="true" />
						</div>
						<div className="min-w-0">
							<h3 className="m-0 text-sm font-semibold text-[var(--ink)] leading-snug">
								Выработка за день
							</h3>
							{doctorFullName ? (
								<p className="m-0 mt-0.5 text-xs text-[var(--ink-muted)] leading-snug">
									Врач: {doctorFullName}
								</p>
							) : null}
						</div>
					</div>

					{effectiveCommissionPct !== null && effectiveCommissionPct !== undefined && effectiveCommissionPct > 0 ? (
						<div className="flex items-center gap-2 shrink-0">
							<DenteBadge
								tone="accent"
								icon={<Award className="w-3 h-3 shrink-0" aria-hidden="true" />}
							>
								{effectiveCommissionPct}% гонорар
							</DenteBadge>
						</div>
					) : null}
				</div>

				{!hideDuplicateKpiGrid && (
					<div className="grid grid-cols-2 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[var(--line-subtle,var(--line))] rounded-xl bg-[var(--paper-soft)]/55 overflow-hidden">
						<div className="col-span-2 sm:col-span-1 p-2.5 sm:p-3 bg-[var(--primary-soft)]/45 flex flex-col gap-0.5 sm:gap-1 min-w-0">
							<span className="text-[11px] font-semibold text-[var(--primary-text,var(--primary))]">
								{isSoloDoctor ? "Личный доход" : "Начислено к выплате"}
							</span>
							<DenteMoney
								kopecks={payoutKopecks}
								size="md"
								align="left"
								className="!text-xl !font-extrabold !text-[var(--primary-text,var(--primary))]"
							/>
							<span className="text-[11px] text-[var(--ink-muted)]">
								{effectiveCommissionPct !== null && effectiveCommissionPct !== undefined && effectiveCommissionPct > 0
									? `Ставка гонорара: ${effectiveCommissionPct}%`
									: "По нарядам смены"}
							</span>
						</div>

						<div className="p-2.5 sm:p-3 flex flex-col gap-0.5 sm:gap-1 min-w-0">
							<span className="text-[11px] font-semibold text-[var(--ink-muted)]">
								Выработка по услугам
							</span>
							<DenteMoney
								kopecks={revenueKopecks}
								size="md"
								align="left"
								className="!text-lg !font-extrabold"
							/>
							<span className="text-[11px] text-[var(--ink-muted)]">
								Сумма выполненных процедур
							</span>
						</div>

						<div className="p-2.5 sm:p-3 flex items-center justify-between gap-2.5 min-w-0">
							<div className="flex flex-col gap-0.5 sm:gap-1 min-w-0">
								<span className="text-[11px] font-semibold text-[var(--ink-muted)]">
									Пациенты за смену
								</span>
								<div dir="ltr" className="inline-flex items-baseline gap-1 font-mono tabular-nums">
									<strong className="text-lg font-extrabold text-[var(--ink)]">
										{completedPatientsCount}
									</strong>
									<span className="text-xs text-[var(--ink-muted)]">
										из {totalAppointmentsCount}
									</span>
								</div>
								<span className="text-[11px] text-[var(--ink-muted)]">
									{completedPatientsCount >= totalAppointmentsCount && totalAppointmentsCount > 0
										? "Все приёмы выполнены"
										: `В очереди: ${queueCount}`}
								</span>
							</div>
							{totalAppointmentsCount > 0 ? (
								<DenteRingGauge
									valuePct={Math.round(
										(completedPatientsCount / totalAppointmentsCount) * 100,
									)}
									sizePx={46}
									strokeWidth={4.5}
									tone={
										completedPatientsCount >= totalAppointmentsCount
											? "positive"
											: "primary"
									}
									ariaLabel="Выполнение приёмов смены"
									testId="doctor-shift-completion-ring"
								/>
							) : null}
						</div>
					</div>
				)}

				{show30dBlock && (
					<div
						className="pt-2.5 border-t border-[var(--line-subtle,var(--line))] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 min-w-0"
						data-testid="doctor-30d-earnings-sparkline"
					>
						<div className="min-w-0 space-y-1">
							<div className="flex items-center gap-2">
								<span className="text-xs font-semibold text-[var(--ink)]">
									{isSoloDoctor ? "Личный доход за 30 дней" : "Динамика дохода за 30 дней"}
								</span>
								<DenteBadge tone="neutral">30 дн.</DenteBadge>
							</div>

							{error ? (
								<div className="flex flex-wrap items-center gap-2 text-xs text-[var(--bad-fg)]">
									<span>{error}</span>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={refetch}
										leftIcon={<RefreshCw className="w-3 h-3 shrink-0" aria-hidden="true" />}
									>
										<span>Повторить</span>
									</DenteButton>
								</div>
							) : hoveredDay ? (
								<div className="flex items-baseline gap-2" data-testid="doctor-30d-hovered-day">
									<span className="text-base font-bold font-mono tabular-nums text-[var(--ink)]">
										{hoveredDay.formattedValue}
									</span>
									{hoveredDay.label ? (
										<span className="text-[11px] text-[var(--ink-muted)]">
											{`За ${hoveredDay.label}`}
										</span>
									) : null}
								</div>
							) : (
								<div className="flex flex-wrap items-baseline gap-2">
									<DenteMoney
										kopecks={stats.totalEarned30dKopecks}
										size="md"
										align="left"
										className="!text-base !font-bold"
									/>
									{!isLoading && stats.activeDaysCount > 0 && (
										<span className="text-[11px] text-[var(--ink-muted)] whitespace-nowrap">
											{`${countLabel(stats.activeDaysCount, "активный день", "активных дня", "активных дней")} · ${countLabel(stats.totalAppointments30d, "приём", "приёма", "приёмов")}`}
										</span>
									)}
								</div>
							)}
						</div>

						{has30dData && (
							<div className="shrink-0 self-start sm:self-center">
								<DenteSparkline
									values={stats.sparklinePoints}
									width={156}
									height={42}
									color="var(--chart-series-1)"
									valueMode="kopecks"
									interactive={true}
									onHoverPoint={setHoveredDay}
									showArea={true}
									showEndDot={true}
									ariaLabel="График заработка врача за 30 дней"
								/>
							</div>
						)}
					</div>
				)}

				<div className="pt-2 sm:pt-2.5 border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
					<span>
						{isSoloDoctor
							? "Ваш прейскурант"
							: "По прейскуранту"}
					</span>
					{onPrintStatement ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onPrintStatement}
							data-testid="btn-doctor-statement"
							title="Печать расчётного листа за смену"
							leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							<span>Ведомость смены</span>
						</DenteButton>
					) : null}
				</div>
			</div>
		</DenteCard>
	);
};

DoctorShiftEarningsCard.displayName = "DoctorShiftEarningsCard";
