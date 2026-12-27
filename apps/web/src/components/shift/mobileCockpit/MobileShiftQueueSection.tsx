import React from "react";
import { Calendar, CreditCard, FileText } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { useClinicLocale } from "../../../i18n";
import { DenteButton, DenteSegmented } from "../../ui";
import type { MobileShiftAppointmentSummary } from "./types";

export interface MobileShiftQueueSectionProps {
	readonly totalAppointmentsCount: number;
	readonly completedCount: number;
	readonly inChairCount: number;
	readonly waitingCount?: number | undefined;
	readonly paymentCount?: number | undefined;
	readonly activePatientFilter: "all" | "in_chair" | "waiting" | "payment";
	readonly setActivePatientFilter: (f: "all" | "in_chair" | "waiting" | "payment") => void;
	readonly filteredAppointments: readonly MobileShiftAppointmentSummary[];
	readonly onSelectAppointment?: ((id: string) => void) | undefined;
	readonly onOpenPatientEmk?: ((id: string) => void) | undefined;
	readonly onOpenCashCheckout?: ((id: string) => void) | undefined;
	readonly onOpenSchedule?: (() => void) | undefined;
	readonly showPaymentTab?: boolean | undefined;
	readonly hideEmptyState?: boolean | undefined;
}

export const MobileShiftQueueSection: React.FC<MobileShiftQueueSectionProps> = ({
	totalAppointmentsCount,
	completedCount,
	inChairCount,
	waitingCount,
	paymentCount,
	activePatientFilter,
	setActivePatientFilter,
	filteredAppointments,
	onSelectAppointment,
	onOpenPatientEmk,
	onOpenCashCheckout,
	onOpenSchedule,
	showPaymentTab = false,
	hideEmptyState = false,
}) => {
	const { t, formatMoney } = useClinicLocale();
	if (totalAppointmentsCount === 0 && hideEmptyState) {
		return null;
	}

	const derivedWaitingCount =
		waitingCount ?? filteredAppointments.filter((apt) => apt.statusKey === "waiting").length;
	const derivedPaymentCount =
		paymentCount ??
		filteredAppointments.filter(
			(apt) => apt.statusKey === "payment" || apt.statusKey === "completed",
		).length;

	const tabs = [
		{ id: "all" as const, label: t("nav.shiftQueueTabAll", { count: totalAppointmentsCount }) },
		{ id: "in_chair" as const, label: t("nav.shiftQueueTabInChair", { count: inChairCount }) },
		{ id: "waiting" as const, label: t("nav.shiftQueueTabWaiting", { count: derivedWaitingCount }) },
		...(showPaymentTab ? [{ id: "payment" as const, label: t("nav.shiftQueueTabPayment", { count: derivedPaymentCount }) }] : []),
	];

	return (
		<section aria-label={t("nav.shiftMobileTodayPatientsAria")} className="flex flex-col gap-2">
			<div className="mobile-shift-section-title">
				<span>{t("nav.shiftMobileTodayPatientsCount", { count: totalAppointmentsCount })}</span>
				<span dir="ltr" className="inline-block text-xs font-semibold">
					{t("nav.shiftMobileAcceptedProgress", { done: completedCount, total: totalAppointmentsCount })}
				</span>
			</div>

			{totalAppointmentsCount === 0 ? (
				<div className="px-3.5 py-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2.5">
					<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
						{t("nav.shiftMobileEmptyQueueDesc")}
					</p>
					{onOpenSchedule && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							fullWidth
							className="min-h-[44px] h-11 rounded-xl"
							onClick={onOpenSchedule}
							leftIcon={<Calendar className="w-4 h-4 shrink-0" aria-hidden="true" />}
							data-testid="btn-mobile-empty-open-schedule"
						>
							<span>{t("nav.shiftVisitsOpenScheduleBtn")}</span>
						</DenteButton>
					)}
				</div>
			) : (
				<>
					<div className="max-w-full overflow-x-auto no-scrollbar">
						<DenteSegmented<"all" | "in_chair" | "waiting" | "payment">
							size="sm"
							fullWidth={false}
							mobileLayout="default"
							value={activePatientFilter}
							onChange={setActivePatientFilter}
							ariaLabel={t("nav.shiftMobileFilterAria")}
							className="min-w-max"
							options={tabs.map((tab) => ({ value: tab.id, label: tab.label }))}
						/>
					</div>

					<div className="mobile-shift-consumables-card">
						{filteredAppointments.length > 0 ? (
							filteredAppointments.map((apt) => (
								<div
									key={apt.id}
									className="mobile-shift-consumable-item flex-col items-stretch gap-2"
									onClick={() => onSelectAppointment?.(apt.id)}
									role="button"
									tabIndex={0}
								>
									<div className="flex items-center justify-between gap-2 min-w-0">
										<div className="mobile-shift-consumable-left">
											<div
												dir="ltr"
												className="w-11 h-9 rounded-lg flex items-center justify-center font-mono tabular-nums font-bold text-xs shrink-0"
												style={{
													background: apt.statusKey === "in_chair" ? "var(--teal-surface)" : apt.statusKey === "completed" ? "var(--ok-bg)" : "var(--paper-soft)",
													color: apt.statusKey === "in_chair" ? "var(--primary-text,var(--primary))" : apt.statusKey === "completed" ? "var(--ok-fg)" : "var(--ink)",
												}}
											>
												{apt.timeStart}
											</div>
											<div className="mobile-shift-consumable-text">
												<span className="mobile-shift-consumable-name">{apt.patientName}</span>
												<span className="mobile-shift-consumable-sub">
													{apt.serviceTitle}
													{apt.priceRub > 0 ? (
														<>
															{" · "}
															<bdi dir="ltr">{formatMoney(rublesToKopecks(apt.priceRub))}</bdi>
														</>
													) : null}
												</span>
											</div>
										</div>
										<span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-[var(--paper-soft)] text-[var(--muted)] border border-[var(--line)] whitespace-nowrap shrink-0">
											{apt.statusLabel}
										</span>
									</div>

									<div className="flex flex-wrap items-center gap-2">
										{(apt.statusKey === "completed" || apt.statusKey === "payment") && onOpenCashCheckout ? (
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												multiline
												className="min-h-[44px] h-11 py-0 px-2.5 max-md:px-2.5 gap-1.5 rounded-xl flex-1 min-w-[126px] whitespace-nowrap text-[13.5px] max-md:text-[13.5px]"
												onClick={(e) => { e.stopPropagation(); onOpenCashCheckout(apt.patientId); }}
												leftIcon={<CreditCard className="w-4 h-4 shrink-0" aria-hidden="true" />}
											>
												<span>{t("nav.shiftVisitToCashierBtn")}</span>
											</DenteButton>
										) : null}
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											multiline
											className="min-h-[44px] h-11 py-0 px-2.5 max-md:px-2.5 gap-1.5 rounded-xl flex-1 min-w-[126px] whitespace-nowrap text-[13.5px] max-md:text-[13.5px]"
											onClick={(e) => { e.stopPropagation(); onOpenPatientEmk?.(apt.patientId); }}
											leftIcon={<FileText className="w-4 h-4 shrink-0" aria-hidden="true" />}
										>
											<span>{t("nav.shiftVisitCardBtn")}</span>
										</DenteButton>
									</div>
								</div>
							))
						) : (
							<div className="px-3.5 py-4 text-center text-[var(--muted)] text-sm">
								{t("nav.shiftMobileFilterEmpty")}
							</div>
						)}
					</div>
				</>
			)}
		</section>
	);
};
