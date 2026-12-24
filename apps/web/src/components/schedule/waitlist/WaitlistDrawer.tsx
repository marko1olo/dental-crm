/**
 * WaitlistDrawer.tsx — Канонический интерфейс листа ожидания и умного заполнения окон DENTE
 * (Мандат 8b: Sweet Spot ~150-250 строк; Мандат 8am: 1 Primary CTA; Apple HIG: Bottom Sheet & Grouped Cards).
 */

import React from "react";
import { Inbox, X } from "lucide-react";
import type { Dashboard } from "@dental/shared";
import { useOptionalAppLogicContext, type AppLogicContextType } from "../../../contexts/AppLogicContext";
import { showToast } from "../../GlobalToast";
import { DenteButton, DenteDrawer, DenteSegmented } from "../../ui";
import type { TargetSlotInfo, WaitlistCandidateItem } from "./waitlistTypes";
export type { TargetSlotInfo, WaitlistCandidateItem } from "./waitlistTypes";
import { useWaitlistState } from "./useWaitlistState";
import type { AppointmentScheduleDraft } from "../view/scheduleViewTypes";
import { handleBookWaitlistSlot } from "../view/scheduleModalsModules/waitlistSlotBookingHandler";

// Decomposed Waitlist Modules (Mandate 8b Sweet Spot)
import { WaitlistSlotBanner } from "./modules/WaitlistSlotBanner";
import { WaitlistFilterBar } from "./modules/WaitlistFilterBar";
import { WaitlistCandidateCard } from "./modules/WaitlistCandidateCard";
import { WaitlistAddPatientForm } from "./modules/WaitlistAddPatientForm";

export interface WaitlistDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  targetSlot?: TargetSlotInfo | null | undefined;
  onBookSlot?: ((patient: WaitlistCandidateItem, slot: TargetSlotInfo) => Promise<void> | void) | undefined;
  updateNewAppointmentDraft?: (<K extends keyof AppointmentScheduleDraft>(key: K, value: AppointmentScheduleDraft[K]) => void) | undefined;
  focusNewAppointmentEditor?: (() => void) | undefined;
  onAppointmentCreated?: (() => void) | undefined;
  dashboard?: Dashboard | null | undefined;
  auth?: AppLogicContextType["auth"] | null | undefined;
}

export function WaitlistDrawer(props: WaitlistDrawerProps) {
  const {
    isOpen,
    onClose,
    targetSlot,
    onBookSlot,
    updateNewAppointmentDraft,
    focusNewAppointmentEditor,
    onAppointmentCreated,
    dashboard: propDashboard,
    auth: propAuth,
  } = props;

  const ctx = useOptionalAppLogicContext();
  const dashboard = propDashboard || ctx?.dashboard;
  const auth = propAuth || ctx?.auth;

  // [SCH-02]: Канонический обработчик бронирования слота из листа ожидания (SSOT: handleBookWaitlistSlot)
  const handleSlotBooking = async (candidate: WaitlistCandidateItem, slot: TargetSlotInfo) => {
    if (onBookSlot) {
      await onBookSlot(candidate, slot);
    } else {
      await handleBookWaitlistSlot({
        candidate,
        slot,
        dashboard,
        auth,
        loadDashboard: ctx?.loadDashboard,
        showToast,
        onSuccess: () => {
          if (updateNewAppointmentDraft) {
            updateNewAppointmentDraft("patientId", candidate.patientId);
            if (candidate.treatmentCategory) {
              updateNewAppointmentDraft("reason", candidate.treatmentCategory);
            }
            if (slot.doctorUserId) {
              updateNewAppointmentDraft("doctorUserId", slot.doctorUserId);
            }
            if (slot.startsAt) {
              updateNewAppointmentDraft("startsAt", slot.startsAt);
            }
            if (slot.endsAt) {
              updateNewAppointmentDraft("endsAt", slot.endsAt);
            }
            if (focusNewAppointmentEditor) {
              focusNewAppointmentEditor();
            }
          }
          onClose();
        },
      });
    }

    if (onAppointmentCreated) {
      onAppointmentCreated();
    }
  };

  const state = useWaitlistState({
    isOpen,
    targetSlot,
    onBookSlot: handleSlotBooking,
    onClose,
    dashboard,
    auth,
  });

  if (!isOpen) return null;

  const clinicName = dashboard?.clinicSettings?.profile?.clinicName || "Стоматология DENTE";
  const staffDoctors = (dashboard?.clinicSettings?.staff || []).filter(
    (s: { role?: string }) =>
      s.role === "doctor" ||
      s.role === "dentist" ||
      s.role === "owner" ||
      s.role === "head_doctor" ||
      s.role === "chief_doctor",
  );
  const clinicPatients = dashboard?.patients || [];

  const handleAssignDraft = (candidate: WaitlistCandidateItem) => {
    if (updateNewAppointmentDraft) {
      updateNewAppointmentDraft("patientId", candidate.patientId);
      if (focusNewAppointmentEditor) focusNewAppointmentEditor();
      onClose();
    }
  };

  const tabOptions: Array<{ value: "smart_match" | "all_patients"; label: string; shortLabel: string; count: number }> = [];
  if (targetSlot) {
    tabOptions.push({
      value: "smart_match",
      label: "Подбор на окно",
      shortLabel: "Подбор",
      count: state.rankedCandidates.length,
    });
  }
  tabOptions.push({
    value: "all_patients",
    label: "Все в очереди",
    shortLabel: "Все",
    count: state.items.length,
  });

  return (
    <DenteDrawer
      open={isOpen}
      onClose={onClose}
      title="Лист ожидания и быстрая запись"
      subtitle={
        targetSlot
          ? `Подбор пациентов под освободившееся окно (${state.rankedCandidates.length})`
          : `Пациенты в очереди клиники (${state.items.length})`
      }
      widthPx={540}
      testId="waitlist-drawer"
    >
      <div className="space-y-3">
        {targetSlot && (
          <WaitlistSlotBanner
            targetSlot={targetSlot}
            matchedCount={state.matchedCount}
          />
        )}

        <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
          <DenteSegmented<"smart_match" | "all_patients">
            size="sm"
            value={state.activeTab === "smart_match" ? "smart_match" : "all_patients"}
            onChange={(val) => state.setActiveTab(val)}
            ariaLabel="Разделы листа ожидания"
            options={tabOptions}
          />

          <DenteButton
            variant={state.activeTab === "add_new" ? "primary" : "secondary"}
            size="sm"
            onClick={() => state.setActiveTab("add_new")}
          >
            <span className="max-sm:hidden">+ Добавить пациента</span>
            <span className="sm:hidden">+ Добавить</span>
          </DenteButton>
        </div>

        {state.error && (
          <div className="p-3 rounded-xl bg-[var(--danger-soft)] text-[var(--danger)] text-xs flex justify-between items-center border border-[var(--danger-line)]">
            <span>{state.error}</span>
            <DenteButton
              variant="destructive-ghost"
              size="sm"
              onClick={() => state.setError(null)}
              aria-label="Скрыть ошибку"
              leftIcon={<X />}
            />
          </div>
        )}

        {state.activeTab !== "add_new" ? (
          <>
            <WaitlistFilterBar
              searchQuery={state.searchQuery}
              onSearchChange={state.setSearchQuery}
              targetSlot={targetSlot}
              isSmartMatch={state.activeTab === "smart_match"}
              sameDoctorOnly={state.sameDoctorOnly}
              onSameDoctorOnlyChange={state.setSameDoctorOnly}
              urgencyFilter={state.urgencyFilter}
              onUrgencyFilterChange={state.setUrgencyFilter}
            />

            {state.rankedCandidates.length === 0 ? (
              <div className="text-center py-12 text-[var(--ink-muted)]">
                <div className="flex justify-center mb-2">
                  <Inbox className="w-9 h-9 text-[var(--ink-muted)] stroke-[1.5]" />
                </div>
                <p className="text-sm font-medium">Кандидаты не найдены</p>
                <p className="text-xs mt-1">Добавьте пациента в лист ожидания через кнопку «+ Добавить»</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {state.rankedCandidates.map(({ candidate, scoring }) => (
                  <WaitlistCandidateCard
                    key={candidate.id}
                    candidate={candidate}
                    scoring={scoring}
                    targetSlot={targetSlot}
                    clinicName={clinicName}
                    copiedId={state.copiedId}
                    isDeleting={state.deletingId === candidate.id}
                    onCopyOfferMessage={state.handleCopyOfferMessage}
                    onBookCandidate={state.handleBookCandidate}
                    onAssignCandidate={handleAssignDraft}
                    onDeleteCandidate={state.handleDeleteEntry}
                  />
                ))}
              </div>
            )}
          </>
        ) : (
          <WaitlistAddPatientForm
            onSubmit={state.handleCreateEntry}
            isSubmitting={state.isSubmitting}
            clinicPatients={clinicPatients}
            staffDoctors={staffDoctors}
            newPatientId={state.newPatientId}
            onSelectPatientId={(pId) => {
              state.setNewPatientId(pId);
              const pat = clinicPatients.find((p: Dashboard["patients"][number]) => p.id === pId);
              if (pat) {
                state.setNewPatientName(pat.fullName);
                state.setNewPatientPhone(pat.phone || "");
              }
            }}
            newPatientName={state.newPatientName}
            onPatientNameChange={state.setNewPatientName}
            newPatientPhone={state.newPatientPhone}
            onPatientPhoneChange={state.setNewPatientPhone}
            newDoctorId={state.newDoctorId}
            onDoctorIdChange={state.setNewDoctorId}
            newUrgency={state.newUrgency}
            onUrgencyChange={state.setNewUrgency}
            newCategory={state.newCategory}
            onCategoryChange={state.setNewCategory}
            newTimeOfDay={state.newTimeOfDay}
            onTimeOfDayChange={state.setNewTimeOfDay}
            newNotes={state.newNotes}
            onNotesChange={state.setNewNotes}
            onCancel={() => state.setActiveTab(targetSlot ? "smart_match" : "all_patients")}
          />
        )}
      </div>
    </DenteDrawer>
  );
}

export default WaitlistDrawer;
