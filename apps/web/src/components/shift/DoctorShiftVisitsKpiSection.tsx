import React, { useEffect, useMemo, useRef, useState } from "react";
import { useClinicLocale } from "../../i18n";
import { DoctorShiftVisitItem } from "./visitsKpi/DoctorShiftVisitItem";
import { DoctorShiftVisitsHeader } from "./visitsKpi/DoctorShiftVisitsHeader";
import { DoctorShiftQueueFilterTabs, type QueueFilterId } from "./visitsKpi/DoctorShiftQueueFilterTabs";
import { DoctorShiftVisitsEmptyState } from "./visitsKpi/DoctorShiftVisitsEmptyState";
import {
	formatClockTime,
	type DoctorShiftVisitsKpiSectionProps,
	type ShiftVisitAppointment,
} from "./visitsKpi/visitsKpiTypes";

export type { DoctorShiftVisitsKpiSectionProps };

export const DoctorShiftVisitsKpiSection: React.FC<DoctorShiftVisitsKpiSectionProps> = ({
	todayAppointments,
	inChairAppointments,
	waitingAppointments,
	awaitingPaymentAppointments,
	patientsById,
	staffById,
	currentPatient,
	inChairAppointment,
	manyDoctors = false,
	onOpenAppointmentEmk,
	onOpenCashier,
	onOpenQueueBoardModal,
	onOpenSchedule,
	canOpenCashier = false,
	className = "",
}) => {
	const { t, staffUiLocale, clinicTimeZone } = useClinicLocale();
	const [queueFilter, setQueueFilter] = useState<QueueFilterId>("all");
	const listRef = useRef<HTMLDivElement | null>(null);

	const displayedAppointments = useMemo(() => {
		if (queueFilter === "in_chair") return inChairAppointments;
		if (queueFilter === "waiting") return waitingAppointments;
		if (queueFilter === "payment" && canOpenCashier) return awaitingPaymentAppointments;
		return todayAppointments;
	}, [queueFilter, todayAppointments, inChairAppointments, waitingAppointments, awaitingPaymentAppointments, canOpenCashier]);
	const singlePatientMatchesHero =
		queueFilter === "all" &&
		todayAppointments.length === 1 &&
		Boolean(currentPatient?.id) &&
		todayAppointments[0]?.patientId === currentPatient?.id;

	useEffect(() => {
		const activeEl = listRef.current?.querySelector<HTMLElement>(".today-schedule-item.current-active");
		if (activeEl && typeof activeEl.scrollIntoView === "function") {
			activeEl.scrollIntoView({ block: "nearest" });
		}
	}, [queueFilter, inChairAppointment?.id, displayedAppointments.length]);

	return (
		<div
			className={`today-schedule-box min-w-0 ${className}`.trim()}
			data-testid="doctor-shift-visits-kpi-section"
		>
			<DoctorShiftVisitsHeader
				count={todayAppointments.length}
				onOpenQueueBoardModal={todayAppointments.length > 0 ? onOpenQueueBoardModal : undefined}
				onOpenSchedule={todayAppointments.length > 0 ? onOpenSchedule : undefined}
			/>

			{todayAppointments.length === 0 ? (
				<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
					{t("nav.shiftVisitsEmptyQueueInline")}
				</p>
			) : (
				<>
					<DoctorShiftQueueFilterTabs
						queueFilter={queueFilter}
						onSelectFilter={setQueueFilter}
						allCount={todayAppointments.length}
						inChairCount={inChairAppointments.length}
						waitingCount={waitingAppointments.length}
						paymentCount={awaitingPaymentAppointments.length}
						showPaymentTab={canOpenCashier}
					/>

					{singlePatientMatchesHero && todayAppointments[0] ? (
						<div
							className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)] leading-snug"
							data-testid="shift-single-patient-hero-note"
						>
							<span className="today-schedule-time inline-block font-sans tabular-nums shrink-0 self-start text-start"><bdi dir="ltr">{formatClockTime(todayAppointments[0].startsAt, staffUiLocale, clinicTimeZone)}–{formatClockTime(todayAppointments[0].endsAt, staffUiLocale, clinicTimeZone)}</bdi></span>
							<span>{t("nav.shiftSinglePatientHeroNote")}</span>
						</div>
					) : displayedAppointments.length > 0 ? (
						<div ref={listRef} className="today-schedule-list">
							{displayedAppointments.map((app: ShiftVisitAppointment) => {
								const patient = app.patientId ? patientsById.get(app.patientId) : undefined;
								const isCurrent = Boolean(
									(inChairAppointment && inChairAppointment.id === app.id) ||
										["in_chair", "in_treatment", "in_progress"].includes(
											String(app.status || app.appointmentStatus || app.state || "").toLowerCase(),
										),
								);
								const doctor = staffById.get(app.doctorUserId ?? app.doctorId ?? "");

								return (
									<DoctorShiftVisitItem
										key={app.id}
										app={app}
										patient={patient}
										doctor={doctor}
										isCurrent={isCurrent}
										manyDoctors={manyDoctors}
										onOpenAppointmentEmk={onOpenAppointmentEmk}
										onOpenCashier={canOpenCashier ? onOpenCashier : undefined}
									/>
								);
							})}
						</div>
					) : (
						<DoctorShiftVisitsEmptyState
							hasAnyAppointments={todayAppointments.length > 0}
							totalCount={todayAppointments.length}
							onResetFilter={() => setQueueFilter("all")}
							onOpenSchedule={onOpenSchedule}
						/>
					)}
				</>
			)}
		</div>
	);
};
