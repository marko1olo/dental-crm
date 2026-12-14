import React from "react";
import { QuickServiceTopSelectors } from "./QuickServiceTopSelectors";
import { QuickAppointmentTypeSelector } from "./QuickAppointmentTypeSelector";
import { QuickDurationAndSlotsSection } from "./SelectedServicesSummaryCard";
import { QuickResourceAllocationSection } from "./QuickResourceAllocationSection";
import { QuickNotesAndConflictSection } from "./QuickNotesAndConflictSection";
import { useQuickBookingSlotFinder } from "./useQuickBookingSlotFinder";
import type { QuickBookingServiceSectionProps } from "./types";

export * from "./QuickPresetChipsBar";
export * from "./quickServicePresets";
export * from "./SelectedServicesSummaryCard";
export * from "./QuickResourceAllocationSection";
export * from "./QuickNotesAndConflictSection";
export * from "./types";

export function QuickBookingServiceSection(props: QuickBookingServiceSectionProps) {
  const {
    appointmentType, handleSelectAppointmentType, startsAtLocal, setStartsAtLocal,
    durationMinutes, handleSelectDuration, doctorUserId, setDoctorUserId,
    assistantUserId, setAssistantUserId, chairId, setChairId, status, setStatus,
    reason, setReason, teethInput, setTeethInput, comment, setComment, submitError, slotConflict, setSlotConflict,
    handleSubmitBooking, doctors, assistants, chairs, currentChair, dutyDoc,
    dutyDoctorHours, isSoloClinic, selectedPatientName, chairDoctorAssignments,
    dashboard, initialSlot, sectionGroup = "all",
  } = props;

  const { isSearchingSlots, setIsSearchingSlots, freeSlotsList, handleFindFreeSlots } =
    useQuickBookingSlotFinder({
      dashboard,
      startsAtLocal,
      doctorUserId,
      durationMinutes,
      chairs,
    });

  const showPrimary = sectionGroup === "all" || sectionGroup === "primary";
  const showDetails = sectionGroup === "all" || sectionGroup === "details";

  return (
    <>
      {showPrimary && (
        <QuickServiceTopSelectors
          appointmentType={appointmentType}
          handleSelectAppointmentType={handleSelectAppointmentType}
          status={status}
          setStatus={setStatus}
          reason={reason}
          setReason={setReason}
          initialSlot={initialSlot}
          hideSegmentedHeader={true}
          hideTypeSelector={true}
        />
      )}

      {/* Зона 2: Время, длительность и кабинет/врач */}
      {(showPrimary || showDetails) && (
        <section
          className="px-3 py-2 sm:px-3.5 sm:py-2.5 rounded-xl bg-[var(--paper-soft)]/50 border border-[var(--line)] space-y-1.5 sm:space-y-2"
          aria-label="Время, длительность и кабинет"
        >
          {showPrimary && (
            <QuickDurationAndSlotsSection
              startsAtLocal={startsAtLocal}
              setStartsAtLocal={setStartsAtLocal}
              durationMinutes={durationMinutes}
              handleSelectDuration={handleSelectDuration}
              chairId={chairId}
              setChairId={setChairId}
              doctorUserId={doctorUserId}
              setDoctorUserId={setDoctorUserId}
              chairDoctorAssignments={chairDoctorAssignments}
              isSearchingSlots={isSearchingSlots}
              setIsSearchingSlots={setIsSearchingSlots}
              freeSlotsList={freeSlotsList}
              handleFindFreeSlots={handleFindFreeSlots}
            />
          )}

          {showDetails && (
            <QuickResourceAllocationSection
              chairId={chairId}
              setChairId={setChairId}
              chairs={chairs}
              startsAtLocal={startsAtLocal}
              chairDoctorAssignments={chairDoctorAssignments}
              isSoloClinic={isSoloClinic}
              doctors={doctors}
              doctorUserId={doctorUserId}
              setDoctorUserId={setDoctorUserId}
              dutyDoc={dutyDoc}
              dutyDoctorHours={dutyDoctorHours}
              currentChair={currentChair}
              assistantUserId={assistantUserId}
              setAssistantUserId={setAssistantUserId}
              assistants={assistants}
            />
          )}
        </section>
      )}

      {/* Зона 3: Тип приёма, повод и статус */}
      {showDetails && (
        <section
          className="px-3 py-2 sm:px-3.5 sm:py-2.5 rounded-xl bg-[var(--paper-soft)]/50 border border-[var(--line)] space-y-1.5 sm:space-y-2"
          aria-label="Детали приёма"
        >
          <QuickAppointmentTypeSelector
            appointmentType={appointmentType}
            handleSelectAppointmentType={handleSelectAppointmentType}
          />

          <QuickNotesAndConflictSection
            status={status}
            setStatus={setStatus}
            reason={reason}
            setReason={setReason}
            teethInput={teethInput}
            setTeethInput={setTeethInput}
            comment={comment}
            setComment={setComment}
            submitError={submitError}
            slotConflict={slotConflict}
            setSlotConflict={setSlotConflict}
            handleSubmitBooking={handleSubmitBooking}
            selectedPatientName={selectedPatientName}
            doctors={doctors}
            doctorUserId={doctorUserId}
            chairs={chairs}
            chairId={chairId}
            setChairId={setChairId}
            startsAtLocal={startsAtLocal}
            setStartsAtLocal={setStartsAtLocal}
          />
        </section>
      )}
    </>
  );
}
