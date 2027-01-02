import React, { useState } from "react";
import { Calendar, ChevronDown, ClipboardCheck, Zap } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { useClinicLocale } from "../../../i18n";
import { DenteButton } from "../../ui";
import { DoctorShiftEarningsCard } from "../cashSection/DoctorShiftEarningsCard";
import {
	canViewMobileShiftCashDrawer,
	isDoctorEarningsRoleVisible,
} from "./mobileShiftRbac";
import { useMobileShiftCockpit } from "./useMobileShiftCockpit";
import { ShiftMetricsHeader } from "./ShiftMetricsHeader";
import { MobileShiftCockpitUI } from "./MobileShiftCockpitUI";
import { ShiftActionsToolbar } from "./ShiftActionsToolbar";
import type { MobileShiftCockpitProps } from "./types";

export const MobileShiftCockpit: React.FC<MobileShiftCockpitProps> = (props) => {
	const { t, formatMoney } = useClinicLocale();
	const state = useMobileShiftCockpit(props);
	const [isFinanceSummaryOpen, setIsFinanceSummaryOpen] = useState(false);
	const showDoctorEarningsCard =
		props.userRole !== undefined && isDoctorEarningsRoleVisible(props.userRole);
	const isCashShiftOperator = canViewMobileShiftCashDrawer(props.userRole);
	const isSoloDoctor = props.userRole === "solo_doctor";
	const appointments = props.appointments ?? [];
	const heroAppt =
		appointments.find((apt) => apt.statusKey === "in_chair") ??
		appointments.find((apt) => apt.statusKey === "waiting") ??
		appointments[0] ??
		null;
	const revenueDisplay = formatMoney(rublesToKopecks(props.totalRevenueRub ?? 0));
	const payoutValue = isSoloDoctor ? (props.totalRevenueRub ?? 0) : (props.estimatedDoctorPayoutRub ?? 0);
	const payoutDisplay = formatMoney(rublesToKopecks(payoutValue));
	const payoutIsZero = payoutValue === 0;

	return (
		<main
			className="mobile-shift-cockpit min-w-0"
			data-testid="mobile-shift-cockpit"
			aria-label={t("nav.shiftMobileAria")}
		>
			<div className="mobile-shift-body">
				<ShiftMetricsHeader {...props} {...state} topbarOnly />

				<div className="flex items-center justify-start gap-2 text-xs text-[var(--ink-muted)] px-0.5 -mt-1">
					{props.doctorName?.trim() ? (
						<span className="truncate font-medium text-[var(--ink)]">
							{props.doctorName.trim().replace(/^(доктор|д-р|врач|dr\.?|د\.?)\s+/i, "").trim()}
						</span>
					) : null}
					<span className="shrink-0 px-2 py-0.5 rounded-md bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] font-semibold text-[var(--ink)]">
						{props.cabinetName || t("nav.shiftDefaultCabinet")}
					</span>
				</div>

				{/* Первый экран Mobile HIG: сразу Hero-карточка текущего/следующего пациента или открытия смены с 1 Primary CTA */}
				<section
					className="rounded-2xl bg-[var(--paper)] border border-[var(--line)] p-3.5 space-y-3 shadow-xs"
					aria-label={t("nav.shiftMobileHeroAria")}
					data-testid="mobile-shift-hero-action-card"
				>
					{!props.isShiftOpen ? (
						<>
							<div className="space-y-1">
								<div className="flex items-center justify-between gap-2">
									<span className="text-xs font-semibold text-[var(--ink-muted)]">
										{t("nav.shiftHeroPreparing")}
									</span>
									{heroAppt && (
										<span dir="ltr" className="inline-block text-xs font-sans tabular-nums font-semibold text-[var(--primary-text,var(--primary))]">
											{heroAppt.timeStart}–{heroAppt.timeEnd}
										</span>
									)}
								</div>
								{heroAppt ? (
									<>
										<h2 className="m-0 text-base font-bold text-[var(--ink)] leading-snug">
											{heroAppt.patientName}
										</h2>
										<p className="m-0 text-xs text-[var(--ink-muted)] leading-snug">
											{heroAppt.serviceTitle}
										</p>
									</>
								) : (
									<p className="m-0 text-sm text-[var(--ink-muted)] leading-snug">
										{t("nav.shiftMobileHeroOpenPrompt")}
									</p>
								)}
							</div>

							<div className="flex flex-col gap-2">
								<DenteButton
									type="button"
									variant="primary"
									size="lg"
									fullWidth
									className="min-h-[48px] h-12 rounded-xl text-[15px] font-semibold"
									onClick={props.onToggleShift}
									leftIcon={<Zap className="w-4 h-4 shrink-0" aria-hidden="true" />}
									data-testid="btn-mobile-hero-primary-cta"
								>
									<span>{t("nav.shiftToggleOpenBtn")}</span>
								</DenteButton>
								{heroAppt && props.onOpenPatientEmk && (
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										fullWidth
										className="min-h-[44px] h-11 rounded-xl text-sm"
										onClick={() => props.onOpenPatientEmk?.(heroAppt.patientId)}
										leftIcon={<ClipboardCheck className="w-4 h-4 shrink-0" aria-hidden="true" />}
									>
										<span>{t("nav.shiftHeroOpenVisitBtn")}</span>
									</DenteButton>
								)}
							</div>
						</>
					) : heroAppt ? (
						<>
							<div className="space-y-1">
								<div className="flex items-center justify-between gap-2">
									<span className="text-xs font-semibold text-[var(--ink-muted)]">
										{heroAppt.statusKey === "in_chair" ? t("nav.shiftHeroInChairEyebrow") : t("nav.shiftHeroNextEyebrow")}
									</span>
									<span dir="ltr" className="inline-block text-xs font-sans tabular-nums font-semibold text-[var(--primary-text,var(--primary))]">
										{heroAppt.timeStart}–{heroAppt.timeEnd}
									</span>
								</div>
								<h2 className="m-0 text-base font-bold text-[var(--ink)] leading-snug">
									{heroAppt.patientName}
								</h2>
								<p className="m-0 text-xs text-[var(--ink-muted)] leading-snug">
									{heroAppt.serviceTitle}
								</p>
							</div>

							<DenteButton
								type="button"
								variant="primary"
								size="lg"
								fullWidth
								className="min-h-[48px] h-12 rounded-xl text-[15px] font-semibold"
								onClick={() =>
									props.onOpenPatientEmk
										? props.onOpenPatientEmk(heroAppt.patientId)
										: props.onSelectAppointment?.(heroAppt.id)
								}
								leftIcon={<ClipboardCheck className="w-4 h-4 shrink-0" aria-hidden="true" />}
								data-testid="btn-mobile-hero-primary-cta"
							>
								<span>{heroAppt.statusKey === "in_chair" ? t("nav.shiftHeroOpenVisitBtn") : t("nav.shiftHeroStartVisitBtn")}</span>
							</DenteButton>
						</>
					) : (
						<>
							<div className="space-y-1">
								<h2 className="m-0 text-base font-bold text-[var(--ink)] leading-snug">
									{t("nav.shiftVisitsEmptyTitle")}
								</h2>
								<p className="m-0 text-xs text-[var(--ink-muted)] leading-snug">
									{t("nav.shiftMobileEmptyDesc")}
								</p>
							</div>
							{props.onOpenSchedule && (
								<DenteButton
									type="button"
									variant="primary"
									size="lg"
									fullWidth
									className="min-h-[48px] h-12 rounded-xl text-[15px] font-semibold"
									onClick={props.onOpenSchedule}
									leftIcon={<Calendar className="w-4 h-4 shrink-0" aria-hidden="true" />}
									data-testid="btn-mobile-hero-primary-cta"
								>
									<span>{t("nav.shiftVisitsOpenScheduleBtn")}</span>
								</DenteButton>
							)}
						</>
					)}
				</section>

				{/* Второй блок: сразу чистый список очереди пациентов (Grouped Cards) */}
				<MobileShiftCockpitUI {...props} {...state} embeddedInCockpit />

				{/* Третий блок: компактная сворачиваемая финансовая строка смены */}
				{showDoctorEarningsCard ? (
					<section
						className="rounded-2xl bg-[var(--paper)] border border-[var(--line)] overflow-hidden"
						data-testid="mobile-shift-finance-summary"
						aria-label={t("nav.shiftMobileFinanceAria")}
					>
						<DenteButton
							type="button"
							variant="ghost"
							size="md"
							fullWidth
							multiline
							clinicalAutonomy
							aria-expanded={isFinanceSummaryOpen}
							data-testid="mobile-shift-finance-summary-toggle"
							onClick={() => setIsFinanceSummaryOpen((prev) => !prev)}
							className="rounded-none border-0 px-3.5 py-3 min-h-[48px] justify-between text-xs hover:bg-[var(--paper-soft)]/50"
							rightIcon={
								<ChevronDown
									className={`w-4 h-4 shrink-0 text-[var(--ink-muted)] transition-transform duration-150 ${
										isFinanceSummaryOpen ? "rotate-180" : ""
									}`}
									aria-hidden="true"
								/>
							}
						>
							<span className="flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1">
								<span className="font-semibold text-[var(--ink)] whitespace-nowrap">{t("nav.shiftMobileFinanceAria")}</span>
								<span className="flex items-center gap-1.5 text-[var(--ink-muted)] dente-money font-sans tabular-nums whitespace-nowrap">
									<span className="whitespace-nowrap"><bdi dir="ltr">{t("nav.shiftMobileFinanceServices", { amount: revenueDisplay })}</bdi></span>
									<span className="opacity-40" aria-hidden="true">·</span>
									<span className={`font-semibold whitespace-nowrap ${payoutIsZero ? "text-[var(--ink-muted)]" : "text-[var(--primary-text,var(--primary))]"}`}>
										<bdi dir="ltr">
											{isSoloDoctor
												? t("nav.shiftMobileFinanceTotal", { amount: payoutDisplay })
												: t("nav.shiftMobileFinanceAccrued", { amount: payoutDisplay })}
										</bdi>
									</span>
								</span>
							</span>
						</DenteButton>
						{isFinanceSummaryOpen ? (
							<div className="px-3 pb-3 pt-2 border-t border-[var(--line-subtle,var(--line))]">
								<DoctorShiftEarningsCard
									totalRevenueRub={props.totalRevenueRub ?? 0}
									doctorCommissionPct={props.doctorCommissionPct ?? null}
									estimatedDoctorPayoutRub={props.estimatedDoctorPayoutRub ?? 0}
									doctorId={props.doctorId}
									userRole={props.userRole}
									doctorFullName={props.doctorName}
									completedPatientsCount={props.completedCount ?? 0}
									totalAppointmentsCount={props.totalAppointmentsCount ?? 0}
									onPrintStatement={() => {
										if (typeof window !== "undefined") {
											window.print();
										}
									}}
								/>
							</div>
						) : null}
					</section>
				) : (
					<ShiftMetricsHeader {...props} {...state} heroOnly hideRevenueSummary={!isCashShiftOperator} />
				)}
			</div>

			<ShiftActionsToolbar {...props} {...state} primaryShiftToggleVariant="secondary" hideShiftToggleWhenClosed hideCashOpsWhenInTabBar />
		</main>
	);
};
