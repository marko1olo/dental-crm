import React from "react";
import { Armchair, ChevronRight, CreditCard, Phone, Plus, Stethoscope, User, UserCheck } from "lucide-react";
import { sanitizeTelHref, type Appointment, type Dashboard } from "@dental/shared";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { playIntercomChime } from "../../../lib/intercomSound";
import { usePatientStore } from "../../../store/patientStore";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import type { QuickBookingSlotInfo } from "../QuickBookingDrawer";
import { openVisitWithBackendSync } from "../appointmentCardActions/visitSyncHelper";
import {
	formatDoctorShortName,
	formatPatientDisplayFio,
	formatProcedureAndTeethDisplay,
	getCanonicalScheduleQuickAction,
	sanitizeScheduleCardText,
} from "../appointmentCardHelpers";
import { getStatusTheme } from "./scheduleMobileAgendaTypes";
import { resolveAppointmentSpanOnDate } from "../grid/useScheduleGridController";

export interface ScheduleMobileGridModeProps {
	chairs: Array<{ id: string; name: string; room?: string | null | undefined; active?: boolean | undefined }>;
	appointments: Appointment[];
	effectiveDateKey: string;
	selectedChairId?: string | null | undefined;
	selectedDoctorId: string | null;
	dashboard: Dashboard | null | undefined;
	patientName: (patients: Dashboard["patients"], id: string | null) => string;
	appointmentLabels: Record<string, string>;
	formatTime?: ((iso: string) => string) | undefined;
	toDateTimeLocalValue?: ((iso: string, timezone?: string | null) => string) | undefined;
	timezone?: string | undefined;
	onSlotClick?: ((slot: QuickBookingSlotInfo) => void) | undefined;
	onQuickBooking?: (() => void) | undefined;
	onSelectMobileAppt: (appt: Appointment) => void;
	onQuickStatusChange?: ((appointmentId: string, status: Appointment["status"]) => Promise<boolean> | boolean | void) | undefined;
	onOpenVisit?: ((appointment?: Appointment) => void) | undefined;
	isSoloDoctor?: boolean | undefined;
}

export const ScheduleMobileGridMode: React.FC<ScheduleMobileGridModeProps> = ({
	chairs,
	appointments,
	effectiveDateKey,
	selectedChairId = null,
	selectedDoctorId,
	dashboard,
	patientName,
	appointmentLabels,
	formatTime,
	toDateTimeLocalValue,
	timezone,
	onSlotClick,
	onQuickBooking,
	onSelectMobileAppt,
	onQuickStatusChange,
	onOpenVisit,
	isSoloDoctor = false,
}) => {
	const formatSlotTime = (iso: string): string => {
		if (formatTime) return formatTime(iso);
		if (toDateTimeLocalValue) return toDateTimeLocalValue(iso, timezone).slice(11, 16);
		return iso.slice(11, 16);
	};

	const isAppointmentOnDate = (appt: Appointment): boolean =>
		resolveAppointmentSpanOnDate(appt, effectiveDateKey, toDateTimeLocalValue, timezone) !== null;

	const visibleChairs = selectedChairId
		? chairs.filter((chair) => chair.id === selectedChairId)
		: chairs;

	return (
		<div
			className="schedule-mobile-grid-mode px-2.5 pt-2 pb-6 flex flex-col gap-2"
			data-testid="schedule-mobile-grid-container"
		>
			{visibleChairs.length === 0 ? (
				<div className="p-6 text-center text-sm text-[var(--muted)] bg-[var(--paper)] rounded-2xl border border-[var(--line)]">
					{selectedChairId ? "Выбранный кабинет не найден" : "Кабинеты ещё не настроены"}
				</div>
			) : (
				visibleChairs.map((chair) => {
					const chairAppts = appointments
						.filter(
							(a) =>
								a.chairId === chair.id &&
								(!selectedDoctorId || a.doctorUserId === selectedDoctorId) &&
								isAppointmentOnDate(a),
						)
						.sort((a, b) => {
							const ta = Date.parse(a.startsAt);
							const tb = Date.parse(b.startsAt);
							if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
								return ta - tb;
							}
							return a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id);
						});
					return (
						<div
							key={chair.id}
							className="schedule-mobile-chair-card px-2.5 py-2 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xs flex flex-col gap-1.5"
							data-testid={`schedule-mobile-chair-card-${chair.id}`}
						>
							<div className="schedule-mobile-scroll-item flex items-center justify-between gap-2">
								<div className="flex items-center gap-2 min-w-0">
									<div className="w-7 h-7 rounded-lg bg-[var(--teal-soft)] text-[var(--teal-text)] flex items-center justify-center font-bold text-xs shrink-0">
										<Armchair size={15} />
									</div>
									<span className="text-sm font-bold text-[var(--ink)] truncate">
										{chair.name}
									</span>
								</div>
								<div className="flex items-center gap-2 shrink-0">
									<span className="text-xs text-[var(--ink-muted)] font-medium whitespace-nowrap">
										Записей: {chairAppts.length}
									</span>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										leftIcon={<Plus size={16} />}
										className="min-h-[44px] min-w-[44px] w-11 h-11 p-0 justify-center rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)]"
										aria-label={`Записать в ${chair.name}`}
										onClick={() => {
											if (onSlotClick) {
												onSlotClick({
													dateKey: effectiveDateKey,
													doctorUserId: selectedDoctorId || null,
													chairId: chair.id,
													durationMinutes: 30,
												});
											} else if (onQuickBooking) {
												onQuickBooking();
											}
										}}
									/>
								</div>
							</div>

							{chairAppts.length === 0 ? (
								<div className="schedule-mobile-scroll-item py-3 px-3 text-center text-xs font-medium text-[var(--ink-muted)] bg-[var(--paper-soft)] rounded-xl border border-dashed border-[var(--line)]">
									Свободно на весь день
								</div>
							) : (
								<div className="flex flex-col gap-1">
									{chairAppts.map((a) => {
										const {
											procedureLabel: reasonText,
											compactTeethBadge,
											fullTeethTitle,
										} = formatProcedureAndTeethDisplay(a, { sanitizeFn: sanitizeScheduleCardText });
										const docObj = a.doctorUserId
											? dashboard?.clinicSettings?.staff?.find((s) => s.id === a.doctorUserId)
											: undefined;
										const docShort = docObj?.fullName
											? formatDoctorShortName(docObj.fullName).replace(/\.([А-ЯЁA-Z]\.)/gu, ". $1")
											: null;
										const fullPatName = patientName(
											dashboard?.patients ?? [],
											a.patientId,
										);
										const formattedPatName = (() => {
											const f = formatPatientDisplayFio(fullPatName);
											if (f.length > 18 && fullPatName.trim().split(/\s+/).length >= 3) {
												return formatDoctorShortName(fullPatName);
											}
											return f;
										})();
										const statusTheme = getStatusTheme(
											a.status,
											appointmentLabels,
										);
										const patObj = a.patientId
											? dashboard?.patients?.find((p) => p.id === a.patientId)
											: undefined;
										const patPhone = typeof patObj?.phone === "string" ? patObj.phone : null;
										const patTelHref = sanitizeTelHref(patPhone);
										const quickAction = getCanonicalScheduleQuickAction(a.status, true);
										return (
											<div
												key={a.id}
												onClick={() => onSelectMobileAppt(a)}
												data-testid={`schedule-mobile-grid-card-${a.id}`}
												className="schedule-mobile-card schedule-mobile-scroll-item relative overflow-hidden px-2.5 py-1.5 pl-3 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xs flex flex-col gap-0.5 text-xs cursor-pointer active:scale-[0.99] transition-all"
											>
												<div
													className={`absolute top-0 bottom-0 left-0 w-[3px] ${statusTheme.stripe}`}
													aria-hidden="true"
												/>
												<div className="schedule-mobile-card-header flex items-center justify-between gap-2">
													<span className="font-sans text-[12.5px] font-bold text-[var(--primary-text)] whitespace-nowrap shrink-0 tabular-nums">
														{formatSlotTime(a.startsAt)} – {formatSlotTime(a.endsAt)}
													</span>
													<div className="flex items-center gap-1 shrink-0">
														<span
															className={`text-[11px] font-bold px-2 py-0.5 rounded-lg whitespace-nowrap shrink-0 ${statusTheme.badgeBg}`}
														>
															{statusTheme.label}
														</span>
														<ChevronRight size={15} className="text-[var(--muted)] opacity-60 shrink-0" aria-hidden="true" />
													</div>
												</div>
												<div className="schedule-mobile-card-row flex items-center gap-1.5 min-w-0 flex-wrap">
													<span className="text-[14px] font-bold text-[var(--ink)] leading-snug break-words" title={fullPatName}>
														{formattedPatName}
													</span>
													{compactTeethBadge && (
														<span
															className="schedule-mobile-tooth-badge px-1.5 py-0.2 rounded text-[11px] font-sans tabular-nums font-bold bg-[var(--paper-soft)] text-[var(--ink)] border border-[var(--line)] shrink-0"
															title={fullTeethTitle}
														>
															{compactTeethBadge}
														</span>
													)}
												</div>
												{reasonText ? (
													<div className="schedule-mobile-card-row schedule-mobile-procedure-text min-w-0">
														{reasonText}
													</div>
												) : null}
												<div className="schedule-mobile-card-footer flex items-center justify-between gap-2 pt-1 border-t border-[var(--line)]/50 mt-0.5 min-w-0 w-full flex-nowrap">
													<div className="flex items-center gap-1 min-w-0 flex-1 text-[11.5px] text-[var(--ink)]">
														{!isSoloDoctor && docShort ? (
															<span className="flex items-center gap-1 font-medium truncate">
																<User size={11} className="shrink-0 text-[var(--teal-text)]" />
																<span className="truncate">{docShort}</span>
															</span>
														) : null}
													</div>
													<div className="flex items-center gap-1.5 shrink-0">
														{patTelHref && patPhone ? (
															<a
																href={patTelHref}
																onClick={(e) => e.stopPropagation()}
																className="min-h-[44px] min-w-[44px] w-11 h-11 shrink-0 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)] flex items-center justify-center hover:bg-[var(--paper-hover)] active:scale-95 transition-all"
																title={`Позвонить пациенту: ${patPhone}`}
																aria-label={`Позвонить пациенту ${formattedPatName}`}
															>
																<Phone size={15} className="text-[var(--teal-text)]" />
															</a>
														) : null}
														{quickAction.kind === "arrived" ? (
															<DenteButton
																variant="secondary"
																size="sm"
																className="schedule-mobile-chair-action-btn btn-chair"
																onClick={async (e) => {
																	e.stopPropagation();
																	try {
																		const result = await onQuickStatusChange?.(a.id, "arrived");
																		if (result === false) return;
																		playIntercomChime("urgent");
																		showToast(`Пациент «${formattedPatName}» прибыл в холл`, "info");
																	} catch (err) {
																		const msg = err instanceof Error ? err.message : "Проверьте связь и попробуйте снова";
																		showToast(`Не удалось отметить приход: ${msg}`, "error");
																	}
																}}
																title={quickAction.title}
																data-testid={`mobile-grid-chair-btn-${a.id}`}
																leftIcon={<UserCheck />}
															>
																{quickAction.label}
															</DenteButton>
														) : quickAction.kind === "start_visit" ? (
															<DenteButton
																variant="secondary"
																size="sm"
																className="schedule-mobile-chair-action-btn btn-chair"
																onClick={async (e) => {
																	e.stopPropagation();
																	try {
																		const result = await onQuickStatusChange?.(a.id, "in_treatment");
																		if (result === false) return;
																		await openVisitWithBackendSync(
																			a,
																			patObj,
																			onOpenVisit ? () => onOpenVisit(a) : undefined,
																		);
																		showToast(`Пациент «${formattedPatName}» в кресле: открыта медкарта`, "success");
																	} catch (err) {
																		const msg = err instanceof Error ? err.message : "Проверьте связь и попробуйте снова";
																		showToast(`Не удалось перевести приём в кресло: ${msg}`, "error");
																	}
																}}
																title={quickAction.title}
																data-testid={`mobile-grid-chair-btn-${a.id}`}
																leftIcon={<Stethoscope />}
															>
																{quickAction.label}
															</DenteButton>
														) : quickAction.kind === "visit" ? (
															<DenteButton
																variant="secondary"
																size="sm"
																className="schedule-mobile-chair-action-btn btn-active-visit"
																onClick={async (e) => {
																	e.stopPropagation();
																	await openVisitWithBackendSync(
																		a,
																		patObj,
																		onOpenVisit ? () => onOpenVisit(a) : undefined,
																	);
																}}
																title={quickAction.title}
																data-testid={`mobile-grid-chair-btn-${a.id}`}
																leftIcon={<Stethoscope />}
															>
																{quickAction.label}
															</DenteButton>
														) : quickAction.kind === "pay" ? (
															<DenteButton
																variant="secondary"
																size="sm"
																className="schedule-mobile-chair-action-btn btn-pay bg-[var(--success-soft)] border-[var(--success-line)] text-[var(--success-ink)]"
																onClick={(e) => {
																	e.stopPropagation();
																	const pid = patObj?.id || a.patientId;
																	if (pid) usePatientStore.getState().setSelectedPatientId(pid);
																	emitClinicEvent("cashbox:open", { mode: "checkout", patientId: pid, patientName: formattedPatName });
																}}
																title={quickAction.title}
																data-testid={`mobile-grid-pay-btn-${a.id}`}
																leftIcon={<CreditCard />}
															>
																{quickAction.label}
															</DenteButton>
														) : null}
													</div>
												</div>
											</div>
										);
									})}
								</div>
							)}
						</div>
					);
				})
			)}
		</div>
	);
};
