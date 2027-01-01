import React, { useMemo } from "react";
import { appointmentStatusSchema, type Appointment } from "@dental/shared";
import { getWorkplaceChairPalette } from "@dental/shared";
import { AlertTriangle, CreditCard, Lock, Stethoscope, UserCheck } from "lucide-react";
import { DenteButton, DenteSelect } from "../../ui";
import { AppointmentRefusalBanner } from "../AppointmentPaymentBadges";
import { AppointmentCardEditor } from "../appointmentEditor/index";
import { useAppointmentCardState } from "../useAppointmentCardState";
import type { AppointmentCardProps } from "../AppointmentCardTypes";
import {
	formatDoctorShortName,
	formatProcedureAndTeethDisplay,
	getCanonicalScheduleQuickAction,
} from "../appointmentCardHelpers";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { formatPatientDisplayFio } from "./AppointmentCardTeethList";
import { AppointmentCardWaitlistRecovery } from "./AppointmentCardWaitlistRecovery";
import { AppointmentCardHoverOverlay, AppointmentCardBottomPopups } from "./AppointmentCardPopups";
import { useAppointmentCardContainerInteractions } from "./useAppointmentCardContainerInteractions";
import { AppointmentCardContextMenu } from "../appointmentContextMenu/index";
import { handleStartTreatmentAndOpenVisit } from "../appointmentCardActions/visitSyncHelper";
import { playIntercomChime } from "../../../lib/intercomSound";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { resolveRealVisitId } from "../../../lib/resolveRealVisitId";
import { showToast } from "../../GlobalToast";

function getTimelineStripeClass(status: string, isCito: boolean): string {
	if (isCito) return "bg-rose-500";
	const s = String(status || "").toLowerCase();
	if (s === "confirmed") return "bg-emerald-500";
	if (s === "arrived" || s === "in_clinic" || s === "waiting") return "bg-amber-500";
	if (s === "in_treatment" || s === "in_chair" || s === "in_progress") return "bg-[var(--primary)]";
	if (s === "completed") return "bg-slate-400";
	if (s === "cancelled" || s === "no_show") return "bg-rose-400";
	return "bg-sky-500";
}

function getTimelineStatusSelectClasses(status: string): string {
	const s = String(status || "").toLowerCase();
	if (s === "confirmed") return "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]";
	if (s === "arrived" || s === "in_clinic" || s === "waiting") return "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]";
	if (s === "in_treatment" || s === "in_chair" || s === "in_progress") return "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]";
	if (s === "completed") return "bg-[var(--paper-soft)] text-[var(--muted)] border-[var(--line)]";
	if (s === "cancelled" || s === "no_show") return "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]";
	return "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]";
}

function getTimelineStatusDotClass(status: string): string {
	const s = String(status || "").toLowerCase();
	if (s === "confirmed") return "bg-emerald-500";
	if (s === "arrived" || s === "in_clinic" || s === "waiting") return "bg-amber-500";
	if (s === "in_treatment" || s === "in_chair" || s === "in_progress") return "bg-[var(--primary)]";
	if (s === "completed") return "bg-slate-400";
	if (s === "cancelled" || s === "no_show") return "bg-rose-500";
	return "bg-sky-500";
}

function formatRussianAgeShort(birthDate?: string | null): string | null {
	if (!birthDate) return null;
	const dt = new Date(birthDate);
	if (Number.isNaN(dt.getTime())) return null;
	const years = Math.floor((Date.now() - dt.getTime()) / (365.25 * 24 * 3600 * 1000));
	if (years <= 0 || years >= 120) return null;
	const mod10 = years % 10;
	const mod100 = years % 100;
	if (mod10 === 1 && mod100 !== 11) return `${years} год`;
	if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${years} года`;
	return `${years} лет`;
}

export function AppointmentCardContainer(props: AppointmentCardProps) {
	const {
		appointment,
		dashboard,
		appointmentLabels,
		appointmentDraft,
		appointmentSaveState,
		appointmentSaveError,
		appointmentDirty,
		appointmentEditing,
		appointmentHasOpenVisit,
		appointmentMissingSteps,
		appointmentReadyToSave,
		formatTime,
		openAppointmentEditor,
		repeatAppointment,
		copyAppointmentToBuffer,
		closeAppointmentEditor,
		updateAppointmentScheduleDraft,
		saveAppointmentSchedule,
		normalizedAppointmentStatus,
		toDateTimeLocalValue,
		fromDateTimeLocalValue,
		useManualSelects,
		activeVisitLockedAppointmentStatuses,
		openScheduleSuggestion,
		onOpenVisit,
	} = props;

	const state = useAppointmentCardState(props);
	const clinicLocale = useClinicLocale();
	const moneyOpts = {
		currencyCode: clinicLocale.currencyCode,
		locale: clinicLocale.staffUiLocale,
		trimWholeFraction: true,
	};
	const {
		appointmentDoctor,
		appointmentAssistant,
		appointmentChair,
		appointmentPatient,
		appointmentPatientName,
		patientBalance,
		durationMinutes,
		isMultiHour,
		slotSpan,
		collision,
		activeScheduleCollision,
		activePatients,
		activeDoctors,
		activeAssistants,
		activeChairs,
		isQuickStatusUpdating,
		isLockedStatus,
		isHoverPreviewOpen,
		setIsHoverPreviewOpen,
		isMobileSheetOpen,
		setIsMobileSheetOpen,
		hoverTimeoutRef,
		cardTeeth,
		allergyAlert,
		somaticAlert,
		labReadinessAlert,
		handleQuickStatusChange,
		handleShiftAppointmentTime,
		handleCardKeyDown,
		displayStatus,
		isCito,
	} = state;

	const {
		isSmartRecoveryOpen,
		setIsSmartRecoveryOpen,
		handleCardMouseEnter,
		handleCardMouseLeave,
		handleCardDoubleClick,
		handleFreeSlotToWaitlist,
		appointmentSuggestions,
	} = useAppointmentCardContainerInteractions(props, state);

	const statusOptions = useMemo(() => {
		const opts: Array<{ value: string; label: string; disabled?: boolean }> = [];
		for (const rawKey of Object.keys(appointmentLabels ?? {})) {
			const parsed = appointmentStatusSchema.safeParse(rawKey);
			if (!parsed.success) continue;
			const st = parsed.data;
			const rawLabel = appointmentLabels?.[st] ?? st;
			const label =
				rawLabel === "Подтвержден"
					? "Подтверждён"
					: rawLabel === "Отменен"
						? "Отменён"
						: rawLabel === "Пришел" || rawLabel === "Пришёл"
							? "В холле"
							: rawLabel === "Готово"
								? "Ожидает оплаты"
								: rawLabel;
			opts.push({ value: st, label, disabled: isLockedStatus });
		}
		return opts;
	}, [appointmentLabels, isLockedStatus]);

	const startTimeText = appointment?.startsAt ? formatTime(appointment.startsAt) : "";
	const endTimeText = appointment?.endsAt ? formatTime(appointment.endsAt) : "";
	const {
		procedureLabel: displayReasonText,
		compactTeethBadge,
		fullTeethTitle,
	} = formatProcedureAndTeethDisplay(appointment);
	const reasonText = typeof appointment?.reason === "string" ? appointment.reason : "";
	const cleanPatientName = appointmentPatientName ? formatPatientDisplayFio(appointmentPatientName) : "";
	const patientAge = formatRussianAgeShort(appointmentPatient?.birthDate);
	const rawChairColorId =
		appointmentChair && "colorId" in appointmentChair
			? appointmentChair.colorId
			: undefined;
	const chairColorKey =
		typeof rawChairColorId === "string" || typeof rawChairColorId === "number"
			? rawChairColorId
			: (appointmentChair?.id ?? 0);
	const chairPalette = appointmentChair
		? getWorkplaceChairPalette(chairColorKey)
		: null;
	const chairColor =
		(appointmentChair && "color" in appointmentChair && typeof appointmentChair.color === "string"
			? appointmentChair.color
			: null) ??
		chairPalette?.bright_code ??
		"var(--primary)";
	const chairNameClean = appointmentChair?.name?.trim() || "";
	const doctorShortName = appointmentDoctor?.fullName
		? formatDoctorShortName(appointmentDoctor.fullName)
		: "Врач не назначен";

	const visibleTeeth = cardTeeth;

	const handleOpenVisit = (e: React.MouseEvent) => {
		e.stopPropagation();
		const pid = appointmentPatient?.id || appointment.patientId;
		if (pid) usePatientStore.getState().setSelectedPatientId(pid);
		const realVisitId = resolveRealVisitId(dashboard, appointment);
		navigateClinicHash({
			view: "visit",
			patientId: pid ?? undefined,
			visitId: realVisitId,
			preserveParams: true,
		});
		if (onOpenVisit) onOpenVisit();
		else useAppStore.getState().setCurrentView("visit");
		showToast(cleanPatientName ? `Открыта карта приёма: ${cleanPatientName}` : "Открыта карта приёма", "info");
	};

	const handleOpenCheckout = (e: React.MouseEvent) => {
		e.stopPropagation();
		const pid = appointmentPatient?.id || appointment.patientId;
		if (pid) usePatientStore.getState().setSelectedPatientId(pid);
		emitClinicEvent("cashbox:open", {
			mode: "checkout",
			patientId: pid,
			patientName: cleanPatientName,
		});
	};

	const quickAction = getCanonicalScheduleQuickAction(displayStatus, true);
	const stripeClass = getTimelineStripeClass(displayStatus, Boolean(isCito));

	return (
		<div className="min-w-0 max-w-full" key={appointment.id}>
			<article
				data-testid="appointment-card"
				data-appointment-id={appointment.id}
				data-duration-minutes={durationMinutes}
				data-density="unified-row"
				data-multi-hour-block={isMultiHour ? "true" : "false"}
				data-slot-span={slotSpan}
				tabIndex={0}
				onKeyDown={handleCardKeyDown}
				onDoubleClick={handleCardDoubleClick}
				onMouseEnter={handleCardMouseEnter}
				onMouseLeave={handleCardMouseLeave}
				onFocus={handleCardMouseEnter}
				onBlur={handleCardMouseLeave}
				aria-label={`Карточка приёма${cleanPatientName ? `: ${cleanPatientName}` : ""}, ${startTimeText} - ${endTimeText}`}
				className={`appointment-card-unified-row group relative overflow-hidden rounded-xl border bg-[var(--paper)] shadow-2xs hover:shadow-sm transition-all focus:ring-2 focus:ring-[var(--primary)] focus:outline-none min-w-0 max-w-full min-h-[60px] py-2.5 px-3.5 pl-4 select-none ${
					isCito
						? "border-[var(--bad-line)] ring-1 ring-[var(--bad-line)]"
						: "border-[var(--line)] hover:border-[var(--line-strong,var(--line))]"
				}`}
			>
				{/* Левая 3.5px полоска статуса */}
				<div
					className={`absolute top-0 bottom-0 left-0 w-[3.5px] ${stripeClass}`}
					aria-hidden="true"
				/>

				<AppointmentCardHoverOverlay
					appointment={appointment}
					dashboard={dashboard}
					displayStatus={displayStatus}
					appointmentPatient={appointmentPatient}
					appointmentPatientName={appointmentPatientName}
					patientBalance={patientBalance}
					appointmentDoctor={appointmentDoctor}
					appointmentAssistant={appointmentAssistant}
					appointmentChair={appointmentChair}
					cardTeeth={cardTeeth}
					allergyAlert={allergyAlert}
					appointmentLabels={appointmentLabels}
					formatTime={formatTime}
					handleQuickStatusChange={handleQuickStatusChange}
					handleCardMouseLeave={handleCardMouseLeave}
					hoverTimeoutRef={hoverTimeoutRef}
					isHoverPreviewOpen={isHoverPreviewOpen}
					setIsHoverPreviewOpen={setIsHoverPreviewOpen}
					onOpenVisit={onOpenVisit}
				/>

				{/* Единая 4-колоночная сетка Ленты с жёсткой шириной колонок (без прыжков) */}
				<div
					className="grid grid-cols-[104px_minmax(0,1fr)_auto] md:grid-cols-[104px_minmax(0,1fr)_200px_298px] items-center gap-3 sm:gap-4 min-w-0 w-full"
					data-testid="timeline-unified-row"
				>
					{/* Колонка 1: Время + длительность */}
					<div className="w-[104px] shrink-0 flex flex-col justify-center">
						<div className="font-mono text-[13px] font-semibold text-[var(--ink)] tabular-nums whitespace-nowrap leading-tight">
							{startTimeText}
							{endTimeText ? ` – ${endTimeText}` : ""}
						</div>
						<div className="text-[11px] text-[var(--muted)] tabular-nums mt-0.5">
							{durationMinutes} мин
						</div>
					</div>

					{/* Колонка 2: Клиническая (ФИО + возраст + алерты / повод + зуб) */}
					<div className="flex-1 min-w-0 flex flex-col justify-center gap-0.5">
						<div className="flex items-center gap-2 min-w-0 flex-wrap">
							<DenteButton
								type="button"
								variant="ghost"
								size="md"
								onClick={(e) => {
									e.stopPropagation();
									openAppointmentEditor(appointment);
								}}
								onDoubleClick={handleCardDoubleClick}
								className="h-auto min-h-[28px] min-w-0 max-w-full justify-start border-0 bg-transparent p-0 text-left font-semibold text-[var(--ink)] shadow-none hover:bg-transparent hover:text-[var(--primary-text)]"
								style={{ padding: 0 }}
								title={appointmentPatientName ? `Открыть запись: ${appointmentPatientName}` : "Открыть запись"}
							>
								{cleanPatientName || "ФИО не заполнено"}
							</DenteButton>
							{patientAge && (
								<span className="text-[12px] text-[var(--muted)] shrink-0 tabular-nums">
									{patientAge}
								</span>
							)}
							{isCito && (
								<span
									className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)] shrink-0"
									data-testid="appointment-cito-badge"
								>
									Срочно
								</span>
							)}
							{typeof patientBalance === "number" && Number.isFinite(patientBalance) && patientBalance !== 0 && (
								<span
									className={`dente-money px-1.5 py-0.5 rounded text-[11px] font-sans tabular-nums font-semibold shrink-0 border ${
										patientBalance < 0
											? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]"
											: "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"
									}`}
								>
									{patientBalance < 0
										? `Долг: ${formatMajorDisplayMoney(Math.abs(patientBalance), moneyOpts)}`
										: `Аванс: ${formatMajorDisplayMoney(patientBalance, moneyOpts)}`}
								</span>
							)}
							{activeScheduleCollision && (
								<span
									className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-semibold bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)] shrink-0"
									data-testid="appointment-collision-badge"
								>
									<AlertTriangle size={11} className="text-current shrink-0" />
									<span>{activeScheduleCollision.message}</span>
								</span>
							)}
							{allergyAlert && (
								<span
									className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-semibold bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)] shrink-0"
									title={allergyAlert}
									data-testid="appointment-card-allergy-badge"
								>
									<AlertTriangle size={11} className="text-current shrink-0" />
									<span className="truncate max-w-[160px]">{allergyAlert}</span>
								</span>
							)}
							{somaticAlert && (
								<span
									className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-[var(--violet-50)] text-[var(--violet-700)] border border-[var(--violet-200)] shrink-0"
									title={somaticAlert}
									data-testid="appointment-somatic-badge"
								>
									<span className="truncate max-w-[160px]">{somaticAlert}</span>
								</span>
							)}
							{labReadinessAlert && (
								<span
									className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-semibold bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)] shrink-0"
									title={labReadinessAlert}
								>
									<AlertTriangle size={11} className="text-current shrink-0" />
									<span>ЗТЛ</span>
								</span>
							)}
							{appointmentHasOpenVisit && (
								<span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-semibold bg-[var(--primary-soft)] text-[var(--primary-text)] shrink-0">
									<Lock size={10} className="text-current shrink-0" />
									Приём открыт
								</span>
							)}
						</div>

						{(displayReasonText || compactTeethBadge) && (
							<div className="flex items-center gap-2 min-w-0 flex-wrap">
								{displayReasonText && (
									<span
										className="text-[13px] text-[var(--ink-soft,var(--muted))] truncate min-w-0"
										title={reasonText || displayReasonText}
									>
										{displayReasonText}
									</span>
								)}
								{compactTeethBadge && (
									<span
										className="px-1.5 py-0.2 rounded-md bg-[var(--primary-soft)] text-[var(--primary-text)] border border-[var(--primary)]/25 text-[11px] font-mono font-semibold shrink-0"
										title={fullTeethTitle}
										data-testid="appointment-teeth-badge"
									>
										{compactTeethBadge}
									</span>
								)}
							</div>
						)}
					</div>

					{/* Колонка 3: Ресурс (кресло + врач — фиксированная ось 200px) */}
					<div className="w-[200px] shrink-0 hidden md:flex flex-col justify-center gap-0.5 min-w-0">
						<div className="flex items-center gap-1.5 min-w-0">
							{chairNameClean ? (
								<>
									<span
										className="w-2 h-2 rounded-full shrink-0"
										style={{ backgroundColor: chairColor }}
										aria-hidden="true"
									/>
									<span className="text-[12px] font-medium text-[var(--ink)] truncate">
										{chairNameClean}
									</span>
								</>
							) : (
								<span className="text-[12px] font-medium text-[var(--muted)] truncate">
									—
								</span>
							)}
						</div>
						<div className="text-[12px] text-[var(--muted)] truncate pl-3.5">
							{doctorShortName}
						</div>
					</div>

					{/* Колонка 4: Правый блок действий (жёсткие слоты для выравнивания строк по линейке) */}
					<div
						className="shrink-0 flex items-center justify-end gap-1.5 w-auto md:w-[298px]"
						onClick={(e) => e.stopPropagation()}
					>
						<div
							className={`appointment-status-badge-selector inline-flex items-center gap-1 h-8 px-2 rounded-lg border text-xs font-semibold shrink-0 md:w-[138px] ${getTimelineStatusSelectClasses(
								displayStatus,
							)}`}
							data-testid={`appointment-status-badge-${appointment.id}`}
						>
							<span
								className={`w-1.5 h-1.5 rounded-full shrink-0 ${getTimelineStatusDotClass(displayStatus)}`}
								aria-hidden="true"
							/>
							<DenteSelect
								value={displayStatus}
								options={statusOptions}
								disabled={isQuickStatusUpdating || isLockedStatus}
								onChange={(val) => {
									const parsed = appointmentStatusSchema.safeParse(val);
									if (parsed.success) {
										void handleQuickStatusChange(parsed.data);
									}
								}}
								ariaLabel="Изменить статус приёма"
								className="flex-1 min-w-0 [&_button]:w-full [&_button]:justify-between [&_button]:border-0 [&_button]:bg-transparent [&_button]:shadow-none [&_button]:text-current [&_button]:font-semibold [&_button]:px-0.5 [&_button]:h-7 [&_button]:min-h-[28px] [&_button]:text-xs"
							/>
						</div>

						<div className="hidden sm:flex items-center justify-end shrink-0 md:w-[114px]">
							{quickAction.kind === "arrived" ? (
								<DenteButton
									variant="secondary"
									size="sm"
									loading={isQuickStatusUpdating}
									onClick={(e) => {
										e.stopPropagation();
										if (isQuickStatusUpdating) return;
										playIntercomChime("urgent");
										void handleQuickStatusChange("arrived");
									}}
									className="h-8 min-h-[32px] px-2.5 text-xs w-full justify-center"
									title={quickAction.title}
									data-testid="appointment-action-arrived-btn"
									leftIcon={<UserCheck size={13} />}
								>
									{quickAction.label}
								</DenteButton>
							) : quickAction.kind === "start_visit" ? (
								<DenteButton
									variant="secondary"
									size="sm"
									clinicalAutonomy
									loading={isQuickStatusUpdating}
									onClick={(e) => {
										e.stopPropagation();
										if (isQuickStatusUpdating) return;
										void handleStartTreatmentAndOpenVisit(
											appointment,
											appointmentPatient,
											handleQuickStatusChange,
											onOpenVisit,
										);
									}}
									className="h-8 min-h-[32px] px-2.5 text-xs w-full justify-center"
									title={quickAction.title}
									data-testid="appointment-action-in-treatment-btn"
									leftIcon={<Stethoscope size={13} />}
								>
									{quickAction.label}
								</DenteButton>
							) : quickAction.kind === "visit" ? (
								<DenteButton
									variant="secondary"
									size="sm"
									clinicalAutonomy
									onClick={handleOpenVisit}
									className="h-8 min-h-[32px] px-2.5 text-xs w-full justify-center"
									title={quickAction.title}
									data-testid={`appointment-action-open-visit-btn-${appointment.id}`}
									leftIcon={<Stethoscope size={13} />}
								>
									{quickAction.label}
								</DenteButton>
							) : quickAction.kind === "pay" ? (
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={handleOpenCheckout}
									className="h-8 min-h-[32px] px-2.5 text-xs w-full justify-center"
									title={quickAction.title}
									data-testid={`appointment-action-pay-btn-${appointment.id}`}
									leftIcon={<CreditCard size={13} />}
								>
									{quickAction.label}
								</DenteButton>
							) : null}
						</div>

						<AppointmentCardContextMenu
							appointment={appointment}
							dashboard={dashboard}
							appointmentSuggestions={appointmentSuggestions}
							appointmentPatient={appointmentPatient}
							appointmentPatientName={appointmentPatientName}
							appointmentDoctor={appointmentDoctor}
							isQuickStatusUpdating={isQuickStatusUpdating}
							openScheduleSuggestion={openScheduleSuggestion}
							handleShiftAppointmentTime={handleShiftAppointmentTime}
							handleQuickStatusChange={handleQuickStatusChange}
							repeatAppointment={repeatAppointment}
							copyAppointmentToBuffer={copyAppointmentToBuffer}
							openAppointmentEditor={openAppointmentEditor}
							onFreeSlotToWaitlist={handleFreeSlotToWaitlist}
						/>
					</div>
				</div>

				{appointmentHasOpenVisit && (
					<p
						className="appointment-handoff-note text-xs mt-1.5"
						id={`appointment-handoff-note-${appointment?.id ?? ""}`}
					>
						Пациент и закрывающий статус этой записи меняются только после закрытия приёма.
					</p>
				)}
				<AppointmentRefusalBanner
					appointment={appointment}
					isQuickStatusUpdating={isQuickStatusUpdating}
					appointmentHasOpenVisit={appointmentHasOpenVisit}
					onQuickStatusChange={handleQuickStatusChange}
				/>
				<AppointmentCardWaitlistRecovery
					appointment={appointment}
					onOpenSmartRecovery={() => setIsSmartRecoveryOpen(true)}
				/>
				{appointmentEditing && (
					<AppointmentCardEditor
						appointment={appointment}
						dashboard={dashboard}
						appointmentDraft={appointmentDraft}
						appointmentSaveState={appointmentSaveState}
						appointmentSaveError={appointmentSaveError}
						appointmentDirty={appointmentDirty}
						appointmentHasOpenVisit={appointmentHasOpenVisit}
						appointmentMissingSteps={appointmentMissingSteps}
						appointmentReadyToSave={appointmentReadyToSave}
						activeVisitLockedAppointmentStatuses={activeVisitLockedAppointmentStatuses}
						appointmentLabels={appointmentLabels}
						appointmentPatientName={appointmentPatientName}
						appointmentPatient={appointmentPatient}
						appointmentDoctor={appointmentDoctor}
						appointmentChair={appointmentChair}
						activePatients={activePatients}
						activeDoctors={activeDoctors}
						activeAssistants={activeAssistants}
						activeChairs={activeChairs}
						useManualSelects={useManualSelects}
						collision={collision}
						toDateTimeLocalValue={toDateTimeLocalValue}
						fromDateTimeLocalValue={fromDateTimeLocalValue}
						updateAppointmentScheduleDraft={updateAppointmentScheduleDraft}
						saveAppointmentSchedule={saveAppointmentSchedule}
						closeAppointmentEditor={closeAppointmentEditor}
						normalizedAppointmentStatus={normalizedAppointmentStatus}
					/>
				)}
			</article>
			<AppointmentCardBottomPopups
				appointment={appointment}
				dashboard={dashboard}
				appointmentPatientName={appointmentPatientName}
				appointmentDoctor={appointmentDoctor}
				appointmentChair={appointmentChair}
				isSmartRecoveryOpen={isSmartRecoveryOpen}
				setIsSmartRecoveryOpen={setIsSmartRecoveryOpen}
			/>
		</div>
	);
}
