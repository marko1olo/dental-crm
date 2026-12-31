import { useEffect, useMemo, useState } from "react";
import {
  type Dashboard,
  formatDateKeyInTimeZone,
  formatShortEntityCode,
  getPatientActiveLabStatus,
  type MinimalLabOrderForSchedule,
} from "@dental/shared";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { useAppStore } from "../../store/appStore";
import type { QuickBookingAppointmentType } from "./patientReliabilityScore";
import { checkAppointmentResourceCollision } from "../../utils/scheduleCollisionUtils";
import { fetchPatientLabOrdersForSchedule } from "../../services/scheduleApi";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { clientLogger } from "../../services/logging/clientLogger";
import { SEED_LAB_ORDERS } from "../lab/dentalLabCatalogData";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type QuickBookingDashboard = Dashboard & {
  readonly labOrders?: readonly MinimalLabOrderForSchedule[] | undefined;
};

export interface QuickBookingLabCollisionInfo {
  hasCollision: boolean;
  message: string;
  orderNumber: string;
  dueDate: string;
  dueDateLocal: string;
  orderId?: string | undefined;
  workType?: string | undefined;
}

export interface UseQuickBookingCollisionParams {
  startsAtLocal: string;
  durationMinutes: number;
  doctorUserId: string;
  chairId: string;
  assistantUserId: string | null;
  patientId: string | null;
  appointmentType: QuickBookingAppointmentType;
  reason: string;
  editingAppointmentId: string | null;
  dashboard?: QuickBookingDashboard | null | undefined;
  fromLocal: (local: string) => string;
  toLocal: (iso: string) => string;
}

export function useQuickBookingCollision({
  startsAtLocal,
  durationMinutes,
  doctorUserId,
  chairId,
  assistantUserId,
  patientId,
  appointmentType,
  reason,
  editingAppointmentId,
  dashboard,
  fromLocal,
  toLocal,
}: UseQuickBookingCollisionParams) {
  const [fetchedPatientLabOrders, setFetchedPatientLabOrders] = useState<readonly MinimalLabOrderForSchedule[]>([]);
  const activeClinicId = useAppStore((s) => s.activeClinicId);
  const clinicTimezone = useEffectiveClinicTimezone(
    activeClinicId && activeClinicId !== "all"
      ? undefined
      : dashboard?.clinicSettings?.profile?.timezone,
  );

  useEffect(() => {
    if (!patientId || !UUID_REGEX.test(patientId) || isDemoShowcaseMode()) {
      setFetchedPatientLabOrders([]);
      return;
    }
    let active = true;
    const controller = new AbortController();
    void fetchPatientLabOrdersForSchedule(patientId, { signal: controller.signal })
      .then((orders) => {
        if (!active) return;
        setFetchedPatientLabOrders(orders);
      })
      .catch((err) => {
        if (!active || controller.signal.aborted) return;
        clientLogger.warn("[useQuickBookingCollision] Network error loading patient lab orders", err, { module: "Schedule" });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [patientId]);

  const collision = useMemo(() => {
    const emptyLabCollision: QuickBookingLabCollisionInfo | null = null;
    if (!startsAtLocal) {
      return {
        hasCollision: false,
        conflictType: null,
        conflictingAppointment: null,
        message: null,
        suggestedSlot: null,
        labCollision: emptyLabCollision,
      };
    }
    const startsAtIso = fromLocal(startsAtLocal);
    const startMs = Date.parse(startsAtIso);
    const endsAtIso = new Date(startMs + durationMinutes * 60_000).toISOString();

    const resourceCollision = checkAppointmentResourceCollision(
      {
        startsAt: startsAtIso,
        endsAt: endsAtIso,
        doctorUserId: doctorUserId || null,
        chairId: chairId || null,
        assistantUserId: assistantUserId || null,
        patientId: patientId || null,
        isCito: appointmentType === "emergency",
        reason,
      },
      dashboard?.appointments,
      {
        excludeAppointmentId: editingAppointmentId,
        staff: dashboard?.clinicSettings?.staff,
        chairs: dashboard?.clinicSettings?.chairs,
        patients: dashboard?.patients,
        formatTimeFn: (iso) => toLocal(iso).slice(11, 16),
        isCito: appointmentType === "emergency",
        allowCitoOverbooking: appointmentType === "emergency",
      },
    );

    // Проверка коллизии готовности работы ЗТЛ со временем визита (Мандат 8e / 8bd)
    let labCollision: QuickBookingLabCollisionInfo | null = null;
    const rawDashLab = dashboard?.labOrders;
    const apptLabOrders: MinimalLabOrderForSchedule[] = [];
    for (const appt of dashboard?.appointments ?? []) {
      if (typeof appt !== "object" || appt === null || !("labOrder" in appt)) continue;
      const rawLabOrder = appt.labOrder;
      if (
        rawLabOrder &&
        typeof rawLabOrder === "object" &&
        "id" in rawLabOrder &&
        typeof rawLabOrder.id === "string"
      ) {
        apptLabOrders.push({
          ...rawLabOrder,
          toothFdi: rawLabOrder.toothFdi != null ? String(rawLabOrder.toothFdi) : null,
          patientId: rawLabOrder.patientId ?? appt.patientId ?? null,
        });
      }
    }
    const combinedOrdersById = new Map<string, MinimalLabOrderForSchedule>();
    for (const o of Array.isArray(rawDashLab) ? rawDashLab : []) {
      if (typeof o.id === "string" && o.id) {
        combinedOrdersById.set(o.id, o);
      }
    }
    for (const o of apptLabOrders) {
      if (o.id && !combinedOrdersById.has(o.id)) {
        combinedOrdersById.set(o.id, o);
      }
    }
    for (const o of fetchedPatientLabOrders) {
      if (o.id) {
        combinedOrdersById.set(o.id, o);
      }
    }
    const mergedLabOrders = Array.from(combinedOrdersById.values());
    const labOrders: readonly MinimalLabOrderForSchedule[] | undefined =
      mergedLabOrders.length > 0
        ? mergedLabOrders
        : (isDemoShowcaseMode()
            ? SEED_LAB_ORDERS.map((o) => ({
                id: o.id,
                orderNumber: typeof o.orderNumber === "string" ? o.orderNumber : `ЗТЛ-${o.orderNumber || 100}`,
                patientId: o.patientId || null,
                dueDate: o.dueDate,
                status: o.stage === "in_production" ? "in_progress" : o.stage === "in_clinic" ? "ready_in_clinic" : o.stage === "seated" ? "completed" : "sent",
                stage: o.stage,
                material: o.materialId,
                workTypeRu: o.notes ?? null,
              }))
            : undefined);
    if (patientId && startsAtLocal) {
      const activeLabStatus = getPatientActiveLabStatus(
        labOrders,
        patientId,
        startsAtIso,
        clinicTimezone,
      );
      if (
        activeLabStatus &&
        activeLabStatus.state !== "ready_in_clinic" &&
        activeLabStatus.dueDateIso
      ) {
        const dueMs = Date.parse(activeLabStatus.dueDateIso);
        if (Number.isFinite(dueMs) && startMs < dueMs) {
          const dueYmd = /^\d{4}-\d{2}-\d{2}$/.test(activeLabStatus.dueDateIso.trim())
            ? activeLabStatus.dueDateIso.trim()
            : formatDateKeyInTimeZone(dueMs, clinicTimezone);
          const [dueY = "", dueM = "", dueD = ""] = dueYmd.split("-");
          const dueDayMonthRu =
            dueY && dueM && dueD ? `${dueD}.${dueM}.${dueY}` : dueYmd;
          const shortLabOrderCode = formatShortEntityCode(activeLabStatus.orderId, 6);
          const orderNum = activeLabStatus.orderNumber || (shortLabOrderCode ? `ЗТЛ-${shortLabOrderCode}` : "ЗТЛ");
          const workTypeStr = activeLabStatus.workTypeRu ? ` (${activeLabStatus.workTypeRu})` : "";
          labCollision = {
            hasCollision: true,
            message: `Работа по наряду ${orderNum}${workTypeStr} будет готова только ${dueDayMonthRu}. Визит назначен раньше срока готовности из ЗТЛ.`,
            orderNumber: orderNum,
            dueDate: activeLabStatus.dueDateIso,
            dueDateLocal: toLocal(activeLabStatus.dueDateIso),
            orderId: activeLabStatus.orderId,
            workType: activeLabStatus.workTypeRu || undefined,
          };
        }
      }
    }

    return {
      ...resourceCollision,
      labCollision,
    };
  }, [
    startsAtLocal,
    durationMinutes,
    doctorUserId,
    chairId,
    assistantUserId,
    patientId,
    appointmentType,
    editingAppointmentId,
    reason,
    fromLocal,
    toLocal,
    dashboard?.appointments,
    dashboard?.clinicSettings?.staff,
    dashboard?.clinicSettings?.chairs,
    dashboard?.patients,
    dashboard?.labOrders,
    clinicTimezone,
    fetchedPatientLabOrders,
  ]);

  return collision;
}
