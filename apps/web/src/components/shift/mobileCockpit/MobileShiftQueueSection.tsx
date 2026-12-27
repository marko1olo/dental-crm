import React from "react";
import { Calendar, CreditCard, FileText } from "lucide-react";
import { money } from "../../../AppHelpers";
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
		{ id: "all" as const, label: `Все (${totalAppointmentsCount})` },
		{ id: "in_chair" as const, label: `В кресле (${inChairCount})` },
		{ id: "waiting" as const, label: `Ожидают (${derivedWaitingCount})` },
		...(showPaymentTab ? [{ id: "payment" as const, label: `Оплата (${derivedPaymentCount})` }] : []),
	];

	return (
		<section aria-label="Пациенты сегодня" className="flex flex-col gap-2">
			<div className="mobile-shift-section-title">
				<span>Пациенты сегодня ({totalAppointmentsCount})</span>
				<span dir="ltr" className="inline-block text-xs font-semibold">
					Принято: {completedCount} из {totalAppointmentsCount}
				</span>
			</div>

			{totalAppointmentsCount === 0 ? (
				<div className="px-3.5 py-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2.5">
					<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
						Очередь на сегодня пуста — новые записи появятся здесь после оформления в расписании.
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
							<span>Открыть расписание</span>
						</DenteButton>
					)}
				</div>
			) : (
				<>
					<DenteSegmented<"all" | "in_chair" | "waiting" | "payment">
						size="sm"
						fullWidth
						mobileLayout={tabs.length >= 4 ? "grid2" : "default"}
						value={activePatientFilter}
						onChange={setActivePatientFilter}
						ariaLabel="Фильтр пациентов сегодня"
						className="w-full"
						options={tabs.map((tab) => ({ value: tab.id, label: tab.label }))}
					/>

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
													{apt.priceRub > 0 ? ` · ${money(apt.priceRub)}` : ""}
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
												<span>На кассу</span>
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
											<span>Медкарта</span>
										</DenteButton>
									</div>
								</div>
							))
						) : (
							<div className="px-3.5 py-4 text-center text-[var(--muted)] text-sm">
								Пациентов в этой очереди нет.
							</div>
						)}
					</div>
				</>
			)}
		</section>
	);
};
