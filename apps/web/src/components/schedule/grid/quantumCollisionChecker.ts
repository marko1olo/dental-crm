import type { Appointment } from "@dental/shared";
import type { ChairMaintenanceBlock } from "../../../utils/scheduleCollisionUtils";
import {
  QUANTUM_MINUTES,
  parseTimeToMinutes,
  formatMinutesToTime,
  snapMinutesTo15Min,
  type SnapMinutesBounds,
} from "./quantumTimeUtils";
import { type QuantumCollisionResult, type QuantumCollisionParams, isMaintenanceBlock } from "./quantumEngineTypes";

export function checkQuantumQuanta(
  chairOccupancy: Map<string, Map<number, Appointment | ChairMaintenanceBlock>>,
  doctorOccupancy: Map<string, Map<number, Appointment>>,
  patientOccupancy: Map<string, Map<number, Appointment>>,
  inactiveChairIds: Set<string>,
  params: QuantumCollisionParams,
  options?: {
    readonly timezone?: string | null | undefined;
    readonly bounds?: SnapMinutesBounds | undefined;
  },
): QuantumCollisionResult {
  const {
    chairId, doctorUserId, patientId, slotHour, startsAt, endsAt, durationMinutes,
    excludeAppointmentId, isCito = false, allowCitoOverbooking = false,
    doctorName = "", chairName = "Кресло", patientName = "",
  } = params;

  if (chairId && inactiveChairIds.has(chairId)) {
    return { hasCollision: true, conflictType: "chair", conflictingEntity: null, message: `Кресло «${chairName}» заблокировано (отключено в настройках).` };
  }

  const startMin = snapMinutesTo15Min(
    slotHour
      ? parseTimeToMinutes(slotHour, options?.timezone)
      : startsAt
        ? parseTimeToMinutes(startsAt, options?.timezone)
        : parseTimeToMinutes("08:00"),
    options?.bounds,
  );
  let effectiveDuration = durationMinutes;
  if (!effectiveDuration && startsAt && endsAt) {
    const diffMs = Date.parse(endsAt) - Date.parse(startsAt);
    if (Number.isFinite(diffMs) && diffMs > 0) effectiveDuration = Math.round(diffMs / 60000);
  }
  const finalDuration = Math.max(15, Math.round((effectiveDuration || 30) / QUANTUM_MINUTES) * QUANTUM_MINUTES);
  const endMin = startMin + finalDuration;

  for (let q = startMin; q < endMin; q += QUANTUM_MINUTES) {
    if (chairId) {
      const chairEntity = chairOccupancy.get(chairId)?.get(q);
      if (chairEntity && (!excludeAppointmentId || chairEntity.id !== excludeAppointmentId)) {
        if (isMaintenanceBlock(chairEntity)) {
          // Mandate 8e & Core Law: sanitation, disinfection, tech_break and maintenance never block clinical booking or slot moves
          // Purely passive informational presence; slots remain 100% available in 1 click
          continue;
        }
        if (isCito || allowCitoOverbooking) {
          return { hasCollision: true, isCitoOverbooking: true, conflictType: "chair", conflictingEntity: chairEntity, message: `Острая боль (CITO): наложение на кресле «${chairName}» допустимо` };
        }
        const chairTitle = chairName && chairName !== "Кресло" ? `Кресло «${chairName}»` : "Кресло";
        return { hasCollision: true, conflictType: "chair", conflictingEntity: chairEntity, message: `${chairTitle} уже занято в ${formatMinutesToTime(q)}.` };
      }
    }

    if (doctorUserId) {
      const docAppt = doctorOccupancy.get(doctorUserId)?.get(q);
      if (docAppt && (!excludeAppointmentId || docAppt.id !== excludeAppointmentId)) {
        if (isCito || allowCitoOverbooking) {
          return { hasCollision: true, isCitoOverbooking: true, conflictType: "doctor", conflictingEntity: docAppt, message: `Острая боль (CITO): наложение приёма врача ${doctorName} допустимо` };
        }
        const trimmedDocName = doctorName.trim();
        const docTitle = trimmedDocName && trimmedDocName !== "Врач" ? `Врач ${trimmedDocName}` : "Врач";
        return { hasCollision: true, conflictType: "doctor", conflictingEntity: docAppt, message: `${docTitle} уже ведёт приём в ${formatMinutesToTime(q)}.` };
      }
    }

    if (patientId) {
      const patAppt = patientOccupancy.get(patientId)?.get(q);
      if (patAppt && (!excludeAppointmentId || patAppt.id !== excludeAppointmentId)) {
        const trimmedPatientName = patientName.trim();
        const message = trimmedPatientName
          ? `Пациент ${trimmedPatientName} — уже есть запись на приём в ${formatMinutesToTime(q)}.`
          : `Пациент уже записан на приём в ${formatMinutesToTime(q)}.`;
        return { hasCollision: true, conflictType: "patient", conflictingEntity: patAppt, message };
      }
    }
  }

  return { hasCollision: false, conflictType: null, conflictingEntity: null, message: null };
}
