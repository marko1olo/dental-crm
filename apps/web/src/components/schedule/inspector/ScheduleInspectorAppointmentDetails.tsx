import React from "react";
import type { Appointment, Dashboard, Patient, StaffMember } from "@dental/shared";
import {
  isAppointmentCito,
  resolvePatientBalance,
  getPatientAllergyAlert,
  formatProcedureAndTeethDisplay,
  getNormalizedAppointmentStatusLabel,
  sanitizeScheduleCardText,
} from "../appointmentCardHelpers";
import { ScheduleInspectorHeaderAndChair } from "./ScheduleInspectorHeaderAndChair";
import { ScheduleInspectorPatientCard } from "./ScheduleInspectorPatientCard";
import { ScheduleInspectorProcedureCard } from "./ScheduleInspectorProcedureCard";
import { ScheduleInspectorActionsAndFooter } from "./ScheduleInspectorActionsAndFooter";
import { useScheduleInspectorState } from "./useScheduleInspectorState";
import { readOptionalStringProp } from "../../../utils/typeGuards";

export interface ScheduleInspectorAppointmentDetailsProps {
  appointment: Appointment;
  onDeselect: () => void;
  dashboard?: Dashboard | null | undefined;
  patientLookupMap: Map<string, Patient>;
  staffLookupMap: Map<string, StaffMember>;
  toDateTimeLocalValue: (iso: string, tz?: string | null) => string;
  timezone?: string | undefined;
  appointmentLabels?: Record<string, string> | undefined;
  onQuickStatusChange?: ((id: string, status: Appointment["status"]) => Promise<void> | void) | undefined;
  onOpenVisit?: ((appointment: Appointment) => void) | undefined;
  onEditAppointment?: ((appointment: Appointment) => void) | undefined;
}

interface ExtendedInspectorAppointment extends Appointment {
  serviceTitle?: string | null;
  createdAt?: string | null;
}

export const ScheduleInspectorAppointmentDetails: React.FC<ScheduleInspectorAppointmentDetailsProps> = ({
  appointment: a,
  onDeselect,
  dashboard,
  patientLookupMap,
  staffLookupMap,
  toDateTimeLocalValue,
  timezone = "Europe/Moscow",
  appointmentLabels,
  onQuickStatusChange,
  onOpenVisit,
  onEditAppointment,
}) => {
  const {
    patObj,
    pName,
    pPhone,
    aStart,
    aEnd,
    durationMin,
    docTheme,
    docName,
    chairName,
    patientAgeLabel,
    isCopiedPhone,
    handleOpenVisitClick,
    handleOpenPatientCard,
    handleCopyPhone,
    handleWhatsApp,
  } = useScheduleInspectorState(a, patientLookupMap, staffLookupMap, dashboard, timezone, toDateTimeLocalValue, onOpenVisit);

  const rawReason = a.reason || readOptionalStringProp(a, "serviceTitle") || "";
  const { procedureLabel, teethList } = formatProcedureAndTeethDisplay(
    rawReason === (a.reason || "") ? a : { ...a, reason: rawReason },
    { sanitizeFn: sanitizeScheduleCardText },
  );
  const cleanComment = sanitizeScheduleCardText(a.comment);

  return (
    <div className="schedule-inspector-appointment flex flex-col gap-3 text-xs select-none" data-testid="schedule-inspector-appointment" data-appointment-id={a.id}>
      <ScheduleInspectorHeaderAndChair aStart={aStart} aEnd={aEnd} durationMin={durationMin} isCito={isAppointmentCito(a)} chairName={chairName} docName={docName} docTheme={docTheme} onDeselect={onDeselect} />
      <ScheduleInspectorPatientCard
        pName={pName}
        patientAgeLabel={patientAgeLabel}
        patObj={patObj}
        pPhone={pPhone}
        isCopiedPhone={isCopiedPhone}
        pBalance={resolvePatientBalance(patObj)}
        pAllergyAlert={getPatientAllergyAlert(patObj, a?.reason)}
        onOpenPatientCard={handleOpenPatientCard}
        onCopyPhone={handleCopyPhone}
        onWhatsApp={handleWhatsApp}
      />
      <ScheduleInspectorProcedureCard procedureLabel={procedureLabel} cleanComment={cleanComment} teethList={teethList} />
      <ScheduleInspectorActionsAndFooter
        appointmentId={a.id}
        status={a.status}
        createdAt={readOptionalStringProp(a, "createdAt") || a.startsAt}
        normalizedStatus={getNormalizedAppointmentStatusLabel(a.status, appointmentLabels)}
        onQuickStatusChange={onQuickStatusChange}
        onOpenVisitClick={handleOpenVisitClick}
        onEditAppointment={onEditAppointment ? () => onEditAppointment(a) : undefined}
      />
    </div>
  );
};
