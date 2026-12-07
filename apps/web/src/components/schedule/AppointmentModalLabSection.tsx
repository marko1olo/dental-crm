import type { Appointment, MinimalLabOrderForSchedule } from "@dental/shared";
import { evaluateAppointmentLabStatus, generateUuidV7, getVitaShadeHex } from "@dental/shared";
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  FlaskConical,
} from "lucide-react";
import React from "react";
import { useAppStore } from "../../store/appStore";
import { showToast } from "../GlobalToast";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { useWorkspaceProfile } from "../../hooks/useWorkspaceProfile";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { clientLogger } from "../../services/logging/clientLogger";
import {
  extractTeethList,
  resolveAppointmentLabStatus,
} from "./appointmentCardHelpers";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { readOptionalStringProp } from "../../utils/typeGuards";

export interface ActiveLabOrderInput extends MinimalLabOrderForSchedule {
  readonly title?: string | null | undefined;
  readonly constructionType?: string | null | undefined;
  readonly toothNumber?: string | number | null | undefined;
  readonly vitaShade?: string | null | undefined;
  readonly shade?: string | null | undefined;
  readonly expectedDeliveryDate?: string | Date | null | undefined;
}

export interface AppointmentWithLabMeta extends Appointment {
  readonly labOrderId?: string | undefined;
  readonly labOrderNumber?: string | undefined;
  readonly labWorkTitle?: string | undefined;
  readonly labWorkType?: string | undefined;
  readonly material?: string | undefined;
  readonly colorVita?: string | undefined;
  readonly labDueDate?: string | undefined;
}

export interface NormalizedLabItem {
  id: string;
  orderNumber: string;
  statusInfo: NonNullable<ReturnType<typeof evaluateAppointmentLabStatus>>;
  construction: string;
  toothFdi: string | null;
  colorVita: string | null;
  dueDateIso: string | null;
}

export function normalizeAppointmentLabItems(
  appointment: Appointment,
  activeLabOrders: readonly ActiveLabOrderInput[] = [],
  referenceDate: Date,
): NormalizedLabItem[] {
  const items: NormalizedLabItem[] = [];

  if (Array.isArray(activeLabOrders) && activeLabOrders.length > 0) {
    for (const lo of activeLabOrders) {
      const statusInfo = evaluateAppointmentLabStatus(lo, referenceDate);
      if (!statusInfo) continue;
      const rawTooth = lo.toothFdi ?? lo.toothNumber;
      const toothFdi = rawTooth !== undefined && rawTooth !== null ? String(rawTooth) : null;
      const colorVita = lo.colorVita ?? lo.vitaShade ?? lo.shade ?? null;
      const rawDue = lo.dueDate ?? lo.expectedDeliveryDate ?? lo.expectedDate ?? null;
      const dueDateIso = rawDue ? (typeof rawDue === "string" ? rawDue : rawDue.toISOString()) : null;

      items.push({
        id: String(lo.id || Math.random()),
        orderNumber: lo.orderNumber || (lo.id ? String(lo.id).slice(0, 8) : "ЗТЛ"),
        statusInfo,
        construction:
          lo.workTypeRu ||
          lo.workType ||
          lo.material ||
          lo.title ||
          lo.constructionType ||
          "Ортопедическая конструкция",
        toothFdi,
        colorVita,
        dueDateIso,
      });
    }
  }

  if (items.length === 0) {
    const apptLabInfo = resolveAppointmentLabStatus(
      appointment,
      undefined,
      referenceDate,
    );
    if (apptLabInfo) {
      const realOrderId = readOptionalStringProp(appointment, "labOrderId") || appointment.labOrder?.id || "";
      items.push({
        id: realOrderId || `appt-lab-${appointment.id}`,
        orderNumber:
          apptLabInfo.orderNumber ||
          readOptionalStringProp(appointment, "labOrderNumber") ||
          appointment.labOrder?.orderNumber ||
          "Наряд ЗТЛ",
        statusInfo: apptLabInfo,
        construction:
          apptLabInfo.workTypeRu ||
          readOptionalStringProp(appointment, "labWorkTitle") ||
          readOptionalStringProp(appointment, "labWorkType") ||
          readOptionalStringProp(appointment, "material") ||
          appointment.labOrder?.workType ||
          appointment.reason ||
          "Ортопедическая конструкция",
        toothFdi:
          apptLabInfo.toothFdi ||
          (appointment.labOrder?.toothFdi !== undefined && appointment.labOrder?.toothFdi !== null
            ? String(appointment.labOrder.toothFdi)
            : null) ||
          extractTeethList(appointment)[0] ||
          null,
        colorVita:
          apptLabInfo.colorVita || readOptionalStringProp(appointment, "colorVita") || appointment.labOrder?.colorVita || null,
        dueDateIso:
          apptLabInfo.dueDateIso || readOptionalStringProp(appointment, "labDueDate") || appointment.labOrder?.dueDate || null,
      });
    }
  }

  return items;
}

export interface AppointmentModalLabSectionProps {
  appointment: Appointment;
  activeLabOrders?: readonly ActiveLabOrderInput[];
  startsAtLocal?: string;
  setStartsAtLocal?: (val: string) => void;
  setEndsAtLocal?: (val: string) => void;
  onClose?: () => void;
}

export function AppointmentModalLabSection({
  appointment,
  activeLabOrders = [],
  startsAtLocal,
  setStartsAtLocal,
  setEndsAtLocal,
  onClose,
}: AppointmentModalLabSectionProps) {
  const { hasDentalLab } = useWorkspaceProfile();
  if (hasDentalLab === false && !isDemoShowcaseMode()) {
    return null;
  }
  const referenceDate = startsAtLocal ? new Date(startsAtLocal) : new Date();
  const items = normalizeAppointmentLabItems(appointment, activeLabOrders, referenceDate);

  const handleNavigateToLab = (orderNumber?: string) => {
    onClose?.();
    useAppStore.getState().setCurrentView("lab");
    if (typeof window !== "undefined") {
      window.location.hash = "#lab";
    }
    showToast(
      orderNumber ? `ЗТЛ: открыт наряд ${orderNumber}` : "Открыт журнал лаборатории (#lab)",
      "info",
    );
  };

  const handleConfirmFitting = async (item: NormalizedLabItem) => {
    if (typeof window !== "undefined") {
      const detail = {
        orderId: item.id,
        orderNumber: item.orderNumber,
        toothFdi: item.toothFdi,
        construction: item.construction,
        timestamp: new Date().toISOString(),
      };
      emitClinicEvent("lab:order-fitting-confirmed", detail);
      emitClinicEvent("lab:order-fitting-confirmed", detail);
    }
    if (item.id && !item.id.startsWith("appt-lab-")) {
      try {
        const res = await fetch(`/api/lab/orders/${item.id}/status`, {
          method: "PATCH",
          headers: denteClinicalMutationHeaders({
            "Content-Type": "application/json",
            "Idempotency-Key": generateUuidV7(),
          }),
          body: JSON.stringify({
            status: "fitted",
            stage: "fitting_scheduled",
            notes: "Примерка успешно подтверждена у кресла",
          }),
        });
        if (!res.ok) {
          clientLogger.warn("Failed to confirm fitting on server", { status: res.status, orderId: item.id }, { module: "AppointmentModalLabSection" });
          showToast(`Не удалось подтвердить примерку наряда ${item.orderNumber} на сервере`, "warning", 4000);
          return;
        }
      } catch (err) {
        clientLogger.warn("Failed to confirm fitting on server", err, { module: "AppointmentModalLabSection" });
        showToast(`Сетевая ошибка при подтверждении примерки наряда ${item.orderNumber}`, "warning", 4000);
        return;
      }
    }
    showToast(`Примерка наряда ${item.orderNumber} успешно подтверждена!`, "success", 3000);
  };

  if (items.length === 0) {
    return (
      <div
        className="sm:col-span-2 py-2 px-3 rounded-xl border border-dashed border-[var(--line-strong)] bg-[var(--paper-soft)]/40 flex items-center justify-between gap-2 text-xs text-[var(--muted)] shadow-2xs"
        data-testid="appointment-modal-lab-empty"
      >
        <div className="flex items-center gap-2 min-w-0">
          <FlaskConical size={13} className="text-[var(--muted)] shrink-0" />
          <span className="truncate">Лаборатория (ЗТЛ): наряд не прикреплен</span>
        </div>
        <button
          type="button"
          onClick={() => handleNavigateToLab()}
          className="h-7 min-h-[28px] px-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-xs font-semibold text-[var(--ink)] hover:bg-[var(--paper-soft)] inline-flex items-center gap-1 transition-all cursor-pointer shrink-0 shadow-2xs active:scale-95"
          data-testid="appointment-modal-create-lab-order-btn"
          title="Перейти в реестр лаборатории для оформления наряда"
        >
          <FlaskConical size={12} className="text-[var(--primary)]" />
          <span>+ Оформить наряд в ЗТЛ</span>
        </button>
      </div>
    );
  }

  return (
    <div className="sm:col-span-2 space-y-2" data-testid="appointment-modal-lab-section">
      <div className="flex items-center justify-between text-xs font-medium text-[var(--ink-muted)]">
        <span className="flex items-center gap-1.5 text-[var(--primary)]">
          <FlaskConical size={13} />
          <span>Заказ в лабораторию (ЗТЛ)</span>
        </span>
        <span className="text-[10px] lowercase font-normal opacity-70">
          {items.length === 1 ? "1 наряд" : `${items.length} наряда`}
        </span>
      </div>

      {items.map((item) => {
        const dueDateIso = item.dueDateIso;
        const hasDue = Boolean(dueDateIso);
        const dueDateObj = dueDateIso ? new Date(dueDateIso) : null;
        const isBeforeLab =
          dueDateObj &&
          startsAtLocal &&
          new Date(startsAtLocal).getTime() < dueDateObj.getTime();
        const dueDayMonthRu = dueDateObj
          ? `${String(dueDateObj.getDate()).padStart(2, "0")}.${String(dueDateObj.getMonth() + 1).padStart(2, "0")}`
          : "";
        const hexColor = item.colorVita ? getVitaShadeHex(item.colorVita) : null;

        const handleSyncDate = () => {
          if (dueDateObj && setStartsAtLocal && setEndsAtLocal) {
            const year = dueDateObj.getFullYear();
            const month = String(dueDateObj.getMonth() + 1).padStart(2, "0");
            const day = String(dueDateObj.getDate()).padStart(2, "0");
            const timePart = startsAtLocal ? startsAtLocal.slice(11, 16) : "10:00";
            setStartsAtLocal(`${year}-${month}-${day}T${timePart}`);
            const [hh, mm] = timePart.split(":").map(Number);
            const endHh = String(Math.min(23, (hh || 10) + 1)).padStart(2, "0");
            setEndsAtLocal(
              `${year}-${month}-${day}T${endHh}:${String(mm || 0).padStart(2, "0")}`,
            );
          }
        };

        return (
          <div
            key={item.id}
            className={`p-3 rounded-xl border text-xs shadow-2xs space-y-2 transition-all ${
              item.statusInfo.isOverdue
                ? "bg-[var(--danger-soft)] border-[var(--danger-line)]"
                : item.statusInfo.state === "ready_in_clinic"
                  ? "bg-[var(--success-soft)] border-[var(--success-line)]"
                  : "bg-[var(--paper-soft)] border-[var(--line)]"
            }`}
            data-testid={`appointment-modal-lab-card-${item.id}`}
          >
            <div className="flex items-center justify-between gap-2 flex-wrap font-bold">
              <div className="flex items-center gap-1.5 min-w-0">
                {item.statusInfo.isOverdue ? (
                  <AlertTriangle size={13} className="text-[var(--danger)] shrink-0" />
                ) : item.statusInfo.state === "ready_in_clinic" ? (
                  <CheckCircle2 size={13} className="text-[var(--success)] shrink-0" />
                ) : (
                  <Clock size={13} className="text-[var(--warning)] shrink-0" />
                )}
                <span className="text-[var(--ink)] font-bold">Наряд ЗТЛ:</span>
                <span className="font-mono text-[var(--muted)]">
                  {item.orderNumber}
                </span>
              </div>
              <span
                className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${item.statusInfo.badgeClass}`}
                data-testid="appointment-modal-lab-status"
              >
                {item.statusInfo.isOverdue
                  ? `⚠️ ЗТЛ задерживает: +${item.statusInfo.daysOverdue} дн`
                  : item.statusInfo.state === "ready_in_clinic"
                    ? `✓ ${item.statusInfo.labelRu || "Поступил в клинику"}`
                    : item.statusInfo.labelRu}
              </span>
            </div>

            {item.statusInfo.state === "ready_in_clinic" && (
              <div
                className="w-full p-2 rounded-lg bg-[var(--success-soft)] border border-[var(--success-line)] text-[var(--success-ink)] font-bold flex items-center justify-between gap-2 flex-wrap"
                data-testid="appointment-modal-lab-readiness-indicator"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <CheckCircle2
                    size={13}
                    className="text-[var(--success)] shrink-0"
                  />
                  <span className="truncate">
                    {item.statusInfo.readinessText ||
                      `Работа из ЗТЛ доставлена: ${item.construction}${item.toothFdi ? ` зуб ${item.toothFdi}` : ""}`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleConfirmFitting(item)}
                  className="secondary-button h-7 px-2.5 rounded-md bg-[var(--paper)] hover:bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)] font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer shrink-0 shadow-2xs transition-all active:scale-95"
                  data-testid="appointment-confirm-fitting-btn"
                  title="Подтвердить успешную примерку конструкции"
                >
                  <CheckCircle2 size={11} className="text-[var(--primary)]" />
                  <span>Подтвердить примерку</span>
                </button>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
              <div
                className="flex items-center gap-1.5 font-semibold text-[var(--ink)]"
                data-testid="appointment-modal-lab-construction"
              >
                <span>{item.construction}</span>
                {item.toothFdi && (
                  <span className="px-1.5 py-0.2 rounded bg-[var(--primary-soft)] text-[var(--primary)] font-bold font-mono text-[11px] border border-[var(--line)]">
                    Зуб {item.toothFdi}
                  </span>
                )}
              </div>
              {item.colorVita && (
                <div
                  className="flex items-center gap-1.5 font-bold text-[var(--ink)] bg-[var(--paper)] px-2 py-0.5 rounded-md border border-[var(--line)]"
                  data-testid="appointment-modal-lab-vita"
                  title={`Расцветка VITA: ${item.colorVita}`}
                >
                  <span
                    className="inline-block w-3.5 h-3.5 rounded-full border border-black/20 shadow-2xs shrink-0"
                    style={{ backgroundColor: hexColor || "#EBD7BB" }}
                  />
                  <span className="font-mono text-[11px]">VITA {item.colorVita}</span>
                </div>
              )}
            </div>

            {isBeforeLab && (
              <div
                className="w-full p-2.5 rounded-lg border border-[var(--warning-line)] bg-[var(--warning-soft)] text-[var(--warning-ink)] flex items-center justify-between gap-2 text-xs flex-wrap"
                data-testid="appointment-modal-lab-collision-alert"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle
                    size={14}
                    className="text-[var(--warning)] shrink-0"
                  />
                  <span
                    className="font-semibold"
                    data-testid="appointment-lab-collision-warning-text"
                  >
                    {`Внимание: плановая готовность работы ЗТЛ ${dueDayMonthRu}, выбранная дата раньше`}
                  </span>
                </div>
                {setStartsAtLocal && setEndsAtLocal && (
                  <button
                    type="button"
                    onClick={handleSyncDate}
                    className="secondary-button h-6 sm:h-6 pointer-coarse:min-h-[44px] px-2 rounded-md bg-[var(--paper)] hover:bg-[var(--paper-soft)] border border-[var(--line-strong)] text-[var(--ink)] font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer shrink-0 shadow-2xs transition-all active:scale-95"
                    data-testid="appointment-modal-sync-lab-date-banner-btn"
                    title="Синхронизировать дату приёма с готовностью ЗТЛ"
                  >
                    <Calendar size={11} className="text-[var(--primary)] shrink-0" />
                    <span>Синхронизировать дату</span>
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 border-t border-[var(--line)]/50 text-[11px]">
              <div className="space-y-0.5">
                {hasDue ? (
                  <div className="text-[var(--muted)] flex items-center gap-1">
                    <Clock size={12} className="shrink-0" />
                    <span>
                      Срок готовности:{" "}
                      <strong className="text-[var(--ink)]">
                        {dueDateObj?.toLocaleDateString("ru-RU")}
                      </strong>
                    </span>
                    {isBeforeLab && (
                      <span className="text-[var(--warning-ink)] font-bold ml-1 inline-flex items-center gap-1">
                        <AlertTriangle size={11} className="shrink-0" />
                        <span>(прием раньше готовности ЗТЛ)</span>
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="text-[var(--muted)]">
                    Срок готовности: по согласованию
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {hasDue && setStartsAtLocal && setEndsAtLocal && (
                  <button
                    type="button"
                    onClick={handleSyncDate}
                    className="h-7 px-2 rounded-md bg-[var(--paper)] hover:bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)] font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors"
                    title="Перенести приём на дату готовности наряда ЗТЛ"
                    data-testid="appointment-modal-sync-lab-date-btn"
                  >
                    <Calendar size={12} className="text-[var(--primary)]" />
                    <span>На дату ЗТЛ</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleNavigateToLab(item.orderNumber)}
                  className="secondary-button h-7 px-2.5 rounded-md bg-[var(--paper)] hover:bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)] font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer shadow-2xs transition-all"
                  title="Открыть реестр лаборатории и наряд ЗТЛ (#lab)"
                  data-testid="appointment-modal-open-lab-order-btn"
                >
                  <span>Открыть в ЗТЛ</span>
                  <ExternalLink size={11} className="text-[var(--primary)]" />
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
