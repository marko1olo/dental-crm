import React, { useMemo } from "react";
import type { Appointment, Dashboard, Patient } from "@dental/shared";
import {
  buildLabOrderLookupMaps,
  findLabOrderO1,
  findLabSlaAlertO1,
  type LabOrderLookupMaps,
  type LabSlaAlertLookupMaps,
} from "../appointmentCard/labOrderLookup";
import type { TimelineItem } from "./scheduleMobileAgendaTypes";
import type { QuickBookingSlotInfo } from "../QuickBookingDrawer";
import { ScheduleMobileEmptyDay } from "./ScheduleMobileEmptyDay";
import { ScheduleMobileTimelineRow } from "./ScheduleMobileTimelineRow";

export interface ScheduleMobileTimelineProps {
  timelineItems: TimelineItem[];
  effectiveDateKey: string;
  selectedDoctorId: string | null;
  selectedChairId: string | null;
  dashboard: Dashboard;
  patientName: (patients: Patient[], id: string | null) => string;
  appointmentLabels: Record<Appointment["status"], string>;
  onSlotClick?: ((slot: QuickBookingSlotInfo) => void) | undefined;
  onSelectMobileAppt: (appt: Appointment) => void;
  onAddAppointment: () => void;
  onQuickStatusChange?: ((appointmentId: string, status: Appointment["status"]) => Promise<boolean> | boolean | void) | undefined;
  onOpenVisit?: ((appointment?: Appointment) => void) | undefined;
  labOrderLookup?: LabOrderLookupMaps | undefined;
  slaAlertLookup?: LabSlaAlertLookupMaps | undefined;
  showLabBadges?: boolean | undefined;
  isSoloDoctor?: boolean | undefined;
  timezone?: string | null | undefined;
}

export const ScheduleMobileTimeline: React.FC<ScheduleMobileTimelineProps> = ({
  timelineItems,
  effectiveDateKey,
  selectedDoctorId,
  selectedChairId,
  dashboard,
  patientName,
  appointmentLabels,
  onSlotClick,
  onSelectMobileAppt,
  onAddAppointment,
  onQuickStatusChange,
  onOpenVisit,
  labOrderLookup,
  slaAlertLookup,
  showLabBadges = true,
  isSoloDoctor = false,
  timezone,
}) => {
  const labOrdersRaw =
    showLabBadges && "labOrders" in dashboard && Array.isArray(dashboard.labOrders)
      ? dashboard.labOrders
      : undefined;
  const resolvedLabOrderLookup = useMemo(
    () => labOrderLookup ?? buildLabOrderLookupMaps(labOrdersRaw),
    [labOrderLookup, labOrdersRaw],
  );

  return (
    <div className="schedule-mobile-timeline">
      {timelineItems.length === 0 ? (
        <ScheduleMobileEmptyDay onAddAppointment={onAddAppointment} />
      ) : (
        timelineItems.map((item, index) => {
          const matchedSlaAlert =
            showLabBadges && item.type === "appointment" && slaAlertLookup
              ? findLabSlaAlertO1(
                  slaAlertLookup,
                  item.appointment.id,
                  findLabOrderO1(
                    resolvedLabOrderLookup,
                    item.appointment.id,
                    undefined,
                    item.appointment.patientId,
                  )?.id,
                )
              : null;

          return (
            <ScheduleMobileTimelineRow
              key={item.type === "gap" ? `gap-${item.startsAt}-${index}` : item.appointment.id}
              item={item}
              effectiveDateKey={effectiveDateKey}
              selectedDoctorId={selectedDoctorId}
              selectedChairId={selectedChairId}
              dashboard={dashboard}
              patientName={patientName}
              appointmentLabels={appointmentLabels}
              onSlotClick={onSlotClick}
              onSelectMobileAppt={onSelectMobileAppt}
              onQuickStatusChange={onQuickStatusChange}
              onOpenVisit={onOpenVisit}
              labOrderLookup={resolvedLabOrderLookup}
              matchedSlaAlert={matchedSlaAlert}
              showLabBadges={showLabBadges}
              isSoloDoctor={isSoloDoctor}
              timezone={timezone}
            />
          );
        })
      )}
    </div>
  );
};
