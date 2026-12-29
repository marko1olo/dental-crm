/**
 * DENTE Dental CRM — Smart Sequential Visits & Multi-Stage Clinical Protocols Engine
 *
 * Клинический инвариант:
 * 1. Быстрое копирование визитов для многоэтапного стоматологического лечения:
 *    - Эндодонтия этап 1 -> этап 2 (обтурация) через 7-14 дней
 *    - Хирургия / Имплантация -> снятие швов через 10-14 дней
 *    - Ортодонтия -> активация аппаратуры / замена дуги через 21-28 дней
 *    - Имплантация -> ортопедический этап (коронка/слепки) через 3 мес (90 дней)
 *    - Контрольный осмотр / пришлифовка через 7 дней
 * 2. Наследование контекста приёма:
 *    - ID пациента, номер зуба (FDI 11..48), диагноз МКБ-10, лечащий врач, кабинет/кресло.
 * 3. O(1) квантовый подбор времени через ScheduleQuantumCollisionIndex:
 *    - Поиск свободного 15-мин квантованного слота без коллизий врача, кресла и пациента.
 * 4. Автономия врача (Мандат 8e):
 *    - 0 блокирующих модалок, мгновенное создание с 5-секундным Rollback Toast (Gmail Undo Stack).
 */

import {
  extractWallTimePartsInTimeZone,
  formatDateKeyInTimeZone,
  resolveValidIanaTimeZone,
  shiftCalendarDay,
  wallClockToUtcInTimeZone,
  type Appointment,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { resolveActiveOfflineOrgScope } from "../../lib/orgScope";
import { toDateTimeLocalValue } from "../../utils/dateTimeUtils";
import {
  createNextStageScheduleAppointment,
  ScheduleSlotConflictError,
  updateScheduleAppointmentStatus,
} from "../../services/scheduleApi";
import { clientLogger } from "../../services/logging/clientLogger";
import {
  CLINIC_DAY_END_MINUTES,
  CLINIC_DAY_START_MINUTES,
  formatMinutesToTime,
  parseTimeToMinutes,
  ScheduleQuantumCollisionIndex,
  snapMinutesTo15Min,
} from "./grid/scheduleQuantumEngine";
import { showRollbackToast, showToast } from "../GlobalToast";

import {
  type SmartClinicalProtocolKey,
  type SmartClinicalProtocol,
  type RepeatIntervalPreset,
  REPEAT_INTERVAL_PRESETS,
  SMART_CLINICAL_PROTOCOLS,
  detectRecommendedProtocol,
} from "./smartSequentialProtocols";

export {
  type SmartClinicalProtocolKey,
  type SmartClinicalProtocol,
  type RepeatIntervalPreset,
  REPEAT_INTERVAL_PRESETS,
  SMART_CLINICAL_PROTOCOLS,
  detectRecommendedProtocol,
};

/**
 * Форматирует дату YYYY-MM-DD (в clinicTimezone или локальном поясе без raw UTC-сдвига)
 */
export function formatDateIso(d: Date, timeZone?: string | null): string {
  return formatDateKeyInTimeZone(
    d,
    timeZone ? resolveValidIanaTimeZone(timeZone, "Europe/Moscow") : undefined,
  );
}

/**
 * Форматирует дату для отображения врачу: "15 мар (Ср)"
 */
export function formatRuDate(dateStr: string): string {
  try {
    const parts = dateStr.split("-").map(Number);
    const y = parts[0];
    const m = parts[1];
    const day = parts[2];
    if (y === undefined || m === undefined || day === undefined || Number.isNaN(y) || Number.isNaN(m) || Number.isNaN(day)) {
      return dateStr;
    }
    const d = new Date(y, m - 1, day);
    const months = [
      "янв", "фев", "мар", "апр", "май", "июн",
      "июл", "авг", "сен", "окт", "ноя", "дек",
    ];
    const weekdays = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
    return `${d.getDate()} ${months[d.getMonth()]} (${weekdays[d.getDay()]})`;
  } catch (err) {
    clientLogger.warn("[smartSequentialVisitsEngine] formatRuDate fallback", err);
    return dateStr;
  }
}

export interface SmartNextStageSlotResult {
  targetDate: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  startsAtIso: string;
  endsAtIso: string;
  isAlternativeTime: boolean;
  intervalDaysUsed: number;
}

function buildSlotUtcIsoPair(
  dateKey: string,
  startMinutes: number,
  durationMinutes: number,
  timeZone: string,
): { startsAtIso: string; endsAtIso: string } {
  const startHours = Math.floor(startMinutes / 60);
  const startMins = startMinutes % 60;
  const startUtc =
    wallClockToUtcInTimeZone(dateKey, startHours, startMins, timeZone) ??
    new Date(`${dateKey}T${formatMinutesToTime(startMinutes)}:00.000Z`);
  const endUtc = new Date(startUtc.getTime() + durationMinutes * 60_000);
  return {
    startsAtIso: startUtc.toISOString(),
    endsAtIso: endUtc.toISOString(),
  };
}

/**
 * O(1) поиск идеального свободного квантованного слота для следующего этапа.
 * Учитывает занятость кресла, врача и пациента, сдвигает время при коллизии.
 */
export function findSmartNextStageSlot(options: {
  baseDate: Date | string;
  preferredTime?: string | null | undefined;
  protocol: SmartClinicalProtocol;
  existingAppointments?: readonly Appointment[] | undefined;
  chairId?: string | null | undefined;
  doctorUserId?: string | null | undefined;
  patientId?: string | null | undefined;
  customIntervalDays?: number | undefined;
  timezone?: string | null | undefined;
}): SmartNextStageSlotResult {
  const {
    baseDate,
    preferredTime,
    protocol,
    existingAppointments = [],
    chairId,
    doctorUserId,
    patientId,
    customIntervalDays,
    timezone,
  } = options;

  const effectiveTz = resolveValidIanaTimeZone(timezone, DEFAULT_CLINIC_TIMEZONE);
  const originDate = typeof baseDate === "string" ? new Date(baseDate) : new Date(baseDate.getTime());
  const originParts = extractWallTimePartsInTimeZone(originDate, effectiveTz);
  const originDateKey =
    originParts?.dateKey ??
    formatDateKeyInTimeZone(originDate, effectiveTz);
  const intervalDays = customIntervalDays ?? protocol.defaultIntervalDays;

  // Исходное предпочтительное время (например время текущего приёма в поясе клиники)
  let initialTime = preferredTime;
  if (!initialTime) {
    if (originParts) {
      initialTime = originParts.hm;
    } else {
      initialTime = "10:00";
    }
  }

  // Квантование времени к ближайшему 15-мин интервалу
  const initialMinutes = parseTimeToMinutes(initialTime);
  const quantizedInitialMinutes = snapMinutesTo15Min(initialMinutes);
  const preferredSlotTime = formatMinutesToTime(quantizedInitialMinutes);
  const duration = protocol.durationMinutes;

  // Кандидаты дат для поиска: целевая дата, затем +1, -1, +2 дня в пределах диапазона
  const dateDeltas = [0, 1, -1, 2, -2];
  
  for (const delta of dateDeltas) {
    const candidateDays = intervalDays + delta;
    if (
      candidateDays < protocol.allowedIntervalDaysRange[0] ||
      candidateDays > protocol.allowedIntervalDaysRange[1]
    ) {
      // Выход за пределы медицинского клинического протокола
      continue;
    }

    const dateKey = shiftCalendarDay(originDateKey, candidateDays);
    // Пропускаем воскресенье (день недели 0)
    const dayOfWeek = new Date(`${dateKey}T12:00:00.000Z`).getUTCDay();
    if (dayOfWeek === 0) {
      continue;
    }

    // Фильтруем записи на целевую дату в часовом поясе клиники (без UTC-среза!)
    const dayAppointments = existingAppointments.filter((a) => {
      if (!a.startsAt) return false;
      return formatDateKeyInTimeZone(a.startsAt, effectiveTz) === dateKey;
    });

    const index = new ScheduleQuantumCollisionIndex({
      dateKey,
      appointments: dayAppointments,
      timezone: effectiveTz,
      toDateTimeLocalValue: (iso, tz) => toDateTimeLocalValue(iso, tz ?? effectiveTz),
    });

    // 1. Проверяем предпочтительное время
    const collisionAtPreferred = index.checkCollision({
      chairId: chairId ?? null,
      doctorUserId: doctorUserId ?? null,
      patientId: patientId ?? null,
      slotHour: preferredSlotTime,
      durationMinutes: duration,
    });

    if (!collisionAtPreferred.hasCollision) {
      const startMin = quantizedInitialMinutes;
      const endMin = startMin + duration;
      const startStr = formatMinutesToTime(startMin);
      const endStr = formatMinutesToTime(endMin);
      const { startsAtIso, endsAtIso } = buildSlotUtcIsoPair(
        dateKey,
        startMin,
        duration,
        effectiveTz,
      );
      return {
        targetDate: dateKey,
        startTime: startStr,
        endTime: endStr,
        startsAtIso,
        endsAtIso,
        isAlternativeTime: delta !== 0,
        intervalDaysUsed: candidateDays,
      };
    }

    // 2. Если предпочтительное занято - ищем ближайшее свободное окно в этот же день
    const nearest = index.findNearestFreeWindow({
      chairId: chairId ?? null,
      doctorUserId: doctorUserId ?? null,
      patientId: patientId ?? null,
      startingHour: preferredSlotTime,
      durationMinutes: duration,
    });

    if (nearest) {
      const sHour = nearest.timeDisplay;
      const sMin = parseTimeToMinutes(sHour);
      const eHour = formatMinutesToTime(sMin + duration);
      const { startsAtIso, endsAtIso } = buildSlotUtcIsoPair(
        dateKey,
        sMin,
        duration,
        effectiveTz,
      );
      return {
        targetDate: dateKey,
        startTime: sHour,
        endTime: eHour,
        startsAtIso,
        endsAtIso,
        isAlternativeTime: true,
        intervalDaysUsed: candidateDays,
      };
    }
  }

  // Fallback: если всё плотно забито, возвращаем точную целевую дату с предпочтительным временем
  const fallbackDateKey = shiftCalendarDay(originDateKey, intervalDays);
  const startMin = quantizedInitialMinutes;
  const endMin = startMin + duration;
  const startStr = formatMinutesToTime(startMin);
  const endStr = formatMinutesToTime(endMin);
  const { startsAtIso, endsAtIso } = buildSlotUtcIsoPair(
    fallbackDateKey,
    startMin,
    duration,
    effectiveTz,
  );

  return {
    targetDate: fallbackDateKey,
    startTime: startStr,
    endTime: endStr,
    startsAtIso,
    endsAtIso,
    isAlternativeTime: false,
    intervalDaysUsed: intervalDays,
  };
}

export interface CreateSmartSequentialAppointmentParams {
  parentAppointment: {
    id: string;
    patientId: string | null;
    doctorUserId?: string | null | undefined;
    chairId?: string | null | undefined;
    startsAt?: string | null | undefined;
    toothNumber?: number | null | undefined;
    diagnosisMkb10?: string | null | undefined;
    reason?: string | null | undefined;
    clinicalStage?: string | null | undefined;
    stageIndex?: number | null | undefined;
  };
  protocolKey: SmartClinicalProtocolKey;
  existingAppointments?: readonly Appointment[];
  customIntervalDays?: number;
  timezone?: string | null | undefined;
  onSuccess?: ((createdAppointment: Appointment) => void) | undefined;
  onRollback?: (cancelledAppointmentId: string) => void;
  apiUrlPrefix?: string;
}

/**
 * Создание следующего этапа визита с мгновенным Rollback Toast на 5 секунд.
 * Не блокирует экран, не открывает модалки.
 */
export async function createSmartSequentialAppointment(
  params: CreateSmartSequentialAppointmentParams,
): Promise<{ success: boolean; appointment?: Appointment | undefined; error?: string | undefined }> {
  const {
    parentAppointment,
    protocolKey,
    existingAppointments = [],
    customIntervalDays,
    timezone,
    onSuccess,
    onRollback,
    apiUrlPrefix = "",
  } = params;

  const protocol = SMART_CLINICAL_PROTOCOLS[protocolKey];
  if (!protocol) {
    showToast("Неизвестный клинический протокол", "error");
    return { success: false, error: "Unknown protocol" };
  }

  if (!parentAppointment.patientId) {
    showToast("Невозможно создать следующий этап: пациент не привязан к визиту", "warning");
    return { success: false, error: "Patient ID missing" };
  }

  // Вычисляем оптимальный квантованный слот
  const baseDate = parentAppointment.startsAt || new Date().toISOString();
  const effectiveTz = resolveValidIanaTimeZone(timezone, DEFAULT_CLINIC_TIMEZONE);
  const slot = findSmartNextStageSlot({
    baseDate,
    protocol,
    existingAppointments,
    chairId: parentAppointment.chairId ?? null,
    doctorUserId: parentAppointment.doctorUserId ?? null,
    patientId: parentAppointment.patientId,
    timezone: effectiveTz,
    ...(customIntervalDays !== undefined ? { customIntervalDays } : {}),
  });

  const nextStageIndex = (parentAppointment.stageIndex ?? 1) + 1;
  const toothBadge = parentAppointment.toothNumber
    ? `Зуб ${parentAppointment.toothNumber}`
    : null;

  const reasonTitle = [
    protocol.shortLabel,
    toothBadge,
    parentAppointment.diagnosisMkb10 ? `[${parentAppointment.diagnosisMkb10}]` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const payload = {
    patientId: parentAppointment.patientId,
    doctorUserId: parentAppointment.doctorUserId,
    chairId: parentAppointment.chairId,
    startsAt: slot.startsAtIso,
    endsAt: slot.endsAtIso,
    stageIndex: nextStageIndex,
    clinicalStage: protocol.nextStageName,
    intervalDays: slot.intervalDaysUsed,
    durationMinutes: protocol.durationMinutes,
    toothNumber: parentAppointment.toothNumber ?? null,
    diagnosisMkb10: parentAppointment.diagnosisMkb10 ?? null,
    reason: reasonTitle,
    comment: `Создано по протоколу «${protocol.title}» из визита ${parentAppointment.id}`,
  };

  const isDemoOrOffline =
    typeof window !== "undefined" &&
    (window.location.search.includes("demo=true") ||
      window.localStorage?.getItem("dente_demo_showcase") === "true" ||
      window.localStorage?.getItem("dente_offline_autonomy_mode") === "true");

  try {
    let created: Appointment;
    try {
      const data = await createNextStageScheduleAppointment(parentAppointment.id, payload, {
        apiUrlPrefix,
      });
      const unwrapped = unwrapApiEnvelope(data);
      const apptCandidate =
        isPlainRecord(unwrapped) && isPlainRecord(unwrapped.appointment)
          ? unwrapped.appointment
          : isPlainRecord(data) && isPlainRecord(data.appointment)
            ? data.appointment
            : unwrapped;
      if (
        !isPlainRecord(apptCandidate) ||
        typeof apptCandidate.id !== "string" ||
        typeof apptCandidate.startsAt !== "string" ||
        typeof apptCandidate.endsAt !== "string"
      ) {
        const msg = "Сервер вернул некорректные данные созданного визита";
        showToast(msg, "error");
        return { success: false, error: msg };
      }
      const activeOrgScope = resolveActiveOfflineOrgScope();
      created = {
        id: apptCandidate.id,
        organizationId:
          typeof apptCandidate.organizationId === "string" && apptCandidate.organizationId.trim().length > 0
            ? apptCandidate.organizationId
            : activeOrgScope,
        patientId: typeof apptCandidate.patientId === "string" || apptCandidate.patientId === null ? apptCandidate.patientId : payload.patientId,
        doctorUserId: typeof apptCandidate.doctorUserId === "string" || apptCandidate.doctorUserId === null ? apptCandidate.doctorUserId : payload.doctorUserId ?? null,
        chairId: typeof apptCandidate.chairId === "string" || apptCandidate.chairId === null ? apptCandidate.chairId : payload.chairId ?? null,
        status:
          apptCandidate.status === "planned" ||
          apptCandidate.status === "confirmed" ||
          apptCandidate.status === "arrived" ||
          apptCandidate.status === "in_treatment" ||
          apptCandidate.status === "completed" ||
          apptCandidate.status === "cancelled" ||
          apptCandidate.status === "no_show"
            ? apptCandidate.status
            : "planned",
        startsAt: apptCandidate.startsAt,
        endsAt: apptCandidate.endsAt,
        reason: typeof apptCandidate.reason === "string" || apptCandidate.reason === null ? apptCandidate.reason : payload.reason,
        comment: typeof apptCandidate.comment === "string" || apptCandidate.comment === null ? apptCandidate.comment : payload.comment,
      };
    } catch (apiErr) {
      if (isDemoOrOffline) {
        created = {
          id: `stage-${Date.now()}`,
          organizationId: resolveActiveOfflineOrgScope(),
          status: "planned",
          patientId: payload.patientId,
          doctorUserId: payload.doctorUserId || null,
          chairId: payload.chairId || null,
          startsAt: payload.startsAt,
          endsAt: payload.endsAt,
          reason: payload.reason,
          comment: payload.comment,
          toothNumber: payload.toothNumber,
          diagnosisMkb10: payload.diagnosisMkb10,
          createdAt: new Date().toISOString(),
        };
      } else {
        let message = apiErr instanceof Error ? apiErr.message : "Не удалось запланировать следующий этап";
        if (apiErr instanceof ScheduleSlotConflictError && apiErr.suggestedSlots.length > 0) {
          message += ` (свободно: ${apiErr.suggestedSlots.slice(0, 3).join(", ")})`;
        }
        showToast(message, "error");
        return { success: false, error: message };
      }
    }

    onSuccess?.(created);
    const dateFormatted = formatRuDate(slot.targetDate);
    const toastText = `Записано («${protocol.shortLabel}») на ${dateFormatted} в ${slot.startTime}`;

    showRollbackToast(
      toastText,
      async () => {
        try {
          await updateScheduleAppointmentStatus(
            created.id,
            { status: "cancelled", reason: "Отмена врачом (Undo)" },
            { apiUrlPrefix },
          );
          showToast("Визит отменен", "info");
          onRollback?.(created.id);
        } catch (undoErr) {
          clientLogger.warn("[smartSequentialVisitsEngine] Undo next-stage failed", undoErr);
          if (isDemoOrOffline) {
            showToast("Визит отменен", "info");
            onRollback?.(created.id);
          } else {
            showToast(
              undoErr instanceof Error ? undoErr.message : "Не удалось отменить запись",
              "warning",
            );
          }
        }
      },
      5000,
      "Отменить",
    );

    return { success: true, appointment: created };
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Ошибка создания визита";
    showToast(msg, "error");
    return { success: false, error: msg };
  }
}

export function createRepeatVisitByDays(
  parentAppointment: CreateSmartSequentialAppointmentParams["parentAppointment"],
  days: 3 | 7 | 14 | 180,
  options?: Partial<CreateSmartSequentialAppointmentParams>
) {
  const map: Record<number, SmartClinicalProtocolKey> = {
    3: "interval_3d",
    7: "interval_7d",
    14: "interval_14d",
    180: "interval_6m",
  };
  const key = map[days] || "interval_7d";
  return createSmartSequentialAppointment({
    parentAppointment,
    protocolKey: key,
    customIntervalDays: days,
    ...options,
  });
}

