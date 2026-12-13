import { useMemo } from "react";
import type { Dashboard } from "@dental/shared";
import type { DayGroupingDay, DayGroupingAppointment } from "../scheduleDayGrouping";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";

function readRecordProp(obj: unknown, key: string): unknown {
  return isPlainRecord(obj) ? obj[key] : undefined;
}

export interface QueueAppointmentInvoice {
  id?: string | null | undefined;
  appointmentId?: string | null | undefined;
  visitId?: string | null | undefined;
  status?: string | null | undefined;
  [key: string]: unknown;
}

export interface QueueAppointmentPayment {
  id?: string | null | undefined;
  appointmentId?: string | null | undefined;
  visitId?: string | null | undefined;
  invoiceId?: string | null | undefined;
  status?: string | null | undefined;
  [key: string]: unknown;
}

export interface QueueAppointmentVisit {
  id?: string | null | undefined;
  invoice?: QueueAppointmentInvoice | null | undefined;
  [key: string]: unknown;
}

export type ExtendedQueueAppointment = DayGroupingAppointment & {
  visitId?: string | null | undefined;
  paymentStatus?: string | null | undefined;
  payment_status?: string | null | undefined;
  isPaid?: boolean | null | undefined;
};

export interface ShiftQueueCounts {
  all: number;
  arrived: number;
  inTreatment: number;
  awaitingPayment: number;
}

export interface UseScheduleDayQueueParams<T extends DayGroupingAppointment = DayGroupingAppointment> {
  scheduleDayGroups: DayGroupingDay<T>[];
  scheduleDateFilter: string;
  clinicToday: string;
  scheduleDoctorFilterId: string | null;
  scheduleChairFilterId: string | null;
  dashboard: Dashboard | null | undefined;
}

export function calculateShiftQueueCounts<T extends DayGroupingAppointment = DayGroupingAppointment>(
  visibleDayGroups: readonly DayGroupingDay<T>[],
  scheduleDoctorFilterId: string | null,
  scheduleChairFilterId: string | null,
  dashboard: Dashboard | null | undefined,
): ShiftQueueCounts {
  let all = 0;
  let arrived = 0;
  let inTreatment = 0;
  let awaitingPayment = 0;

  for (const g of visibleDayGroups) {
    for (const r of g.rows) {
      if (r.kind === "appointment") {
        const appt = r.appointment;
        if (
          scheduleDoctorFilterId &&
          appt.doctorUserId !== scheduleDoctorFilterId
        ) {
          continue;
        }
        if (scheduleChairFilterId && appt.chairId !== scheduleChairFilterId) {
          continue;
        }
        all++;
        if (appt.status === "arrived") arrived++;
        else if (appt.status === "in_treatment") inTreatment++;
        else if (appt.status === "completed") {
          const visitObj = readRecordProp(appt, "visit");
          const visitId =
            readOptionalStringProp(appt, "visitId") ||
            readOptionalStringProp(visitObj, "id");
          const rawInvoice =
            readRecordProp(appt, "invoice") ??
            readRecordProp(visitObj, "invoice");
          const invoice: unknown = isPlainRecord(rawInvoice)
            ? rawInvoice
            : Array.isArray(dashboard?.invoices)
              ? dashboard.invoices.find(
                  (inv) =>
                    inv?.appointmentId === appt.id ||
                    (Boolean(inv?.visitId) && inv.visitId === visitId),
                )
              : undefined;

          const invoiceStatus = String(readOptionalStringProp(invoice, "status") || "")
            .toLowerCase()
            .trim();
          const isInvoicePaid =
            invoiceStatus === "paid" || invoiceStatus === "fully_paid";

          const directPaymentStatus = String(
            readOptionalStringProp(appt, "paymentStatus") ||
              readOptionalStringProp(appt, "payment_status") ||
              "",
          )
            .toLowerCase()
            .trim();
          const isDirectPaid =
            directPaymentStatus === "paid" ||
            directPaymentStatus === "fully_paid";

          const invoiceId = readOptionalStringProp(invoice, "id");
          const matchingPayments = Array.isArray(dashboard?.payments)
            ? dashboard.payments.filter((p) => {
                const paymentApptId = readOptionalStringProp(p, "appointmentId");
                const paymentInvoiceId = readOptionalStringProp(p, "invoiceId");
                return (
                  (Boolean(paymentApptId) && paymentApptId === appt.id) ||
                  (Boolean(visitId) && p.visitId === visitId) ||
                  (Boolean(invoiceId) && paymentInvoiceId === invoiceId)
                );
              })
            : [];
          const hasPaidPayment = matchingPayments.some((p) => {
            const st = String(p?.status || "")
              .toLowerCase()
              .trim();
            return st === "paid" || st === "completed" || st === "success";
          });

          const isPaid =
            isInvoicePaid ||
            isDirectPaid ||
            hasPaidPayment ||
            readRecordProp(appt, "isPaid") === true;

          if (!isPaid) {
            awaitingPayment++;
          }
        }
      }
    }
  }
  return { all, arrived, inTreatment, awaitingPayment };
}

export function useScheduleDayQueue<T extends DayGroupingAppointment = DayGroupingAppointment>({
  scheduleDayGroups,
  scheduleDateFilter,
  clinicToday,
  scheduleDoctorFilterId,
  scheduleChairFilterId,
  dashboard,
}: UseScheduleDayQueueParams<T>) {
  const normalizedDateFilter = scheduleDateFilter.trim();
  const isWholeWeekMode = normalizedDateFilter === "week" || normalizedDateFilter === "all";
  const effectiveSelectedDay = isWholeWeekMode ? "" : normalizedDateFilter || clinicToday;
  const selectedDayKey = effectiveSelectedDay;
  const visibleDayGroups = selectedDayKey
    ? scheduleDayGroups.filter((group) => group.dateKey === selectedDayKey)
    : scheduleDayGroups;

  const visibleAppointmentCount = visibleDayGroups.reduce(
    (sum, group) => sum + group.appointmentCount,
    0,
  );

  const scheduleOverlapCount = visibleDayGroups.reduce(
    (sum, group) => sum + group.overlapCount,
    0,
  );

  const shiftQueueCounts = useMemo(
    () =>
      calculateShiftQueueCounts(
        visibleDayGroups,
        scheduleDoctorFilterId,
        scheduleChairFilterId,
        dashboard,
      ),
    [visibleDayGroups, scheduleDoctorFilterId, scheduleChairFilterId, dashboard],
  );

  return {
    effectiveSelectedDay,
    selectedDayKey,
    visibleDayGroups,
    visibleAppointmentCount,
    scheduleOverlapCount,
    shiftQueueCounts,
  };
}
