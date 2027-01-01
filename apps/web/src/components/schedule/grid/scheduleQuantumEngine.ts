import type { Appointment } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import type { ChairMaintenanceBlock } from "../../../utils/scheduleCollisionUtils";
import {
  QUANTUM_MINUTES,
  DAY_START_MINUTES,
  DAY_END_MINUTES,
  CLINIC_DAY_START_MINUTES,
  CLINIC_DAY_END_MINUTES,
  parseTimeToMinutes,
  formatMinutesToTime,
  snapMinutesTo15Min,
  snapSlotHourTo15Min,
  type SnapMinutesBounds,
} from "./quantumTimeUtils";
import {
  type QuantumCollisionResult,
  type QuantumSlotAlternative,
  type QuantumCollisionParams,
  isMaintenanceBlock,
} from "./quantumEngineTypes";
import { buildQuantumBuckets } from "./quantumIndexBuilder";
import { checkQuantumQuanta } from "./quantumCollisionChecker";
import { safeBuildSlotIso } from "./gridSlotMath";

export {
  QUANTUM_MINUTES,
  DAY_START_MINUTES,
  DAY_END_MINUTES,
  CLINIC_DAY_START_MINUTES,
  CLINIC_DAY_END_MINUTES,
  parseTimeToMinutes,
  formatMinutesToTime,
  snapMinutesTo15Min,
  snapSlotHourTo15Min,
  type SnapMinutesBounds,
  type QuantumCollisionResult,
  type QuantumSlotAlternative,
  type QuantumCollisionParams,
  isMaintenanceBlock,
};

export function findQuantumFreeWindow(
  dateKey: string,
  checkFn: (hour: string) => QuantumCollisionResult,
  startingHour: string,
  durationMinutes: number,
  timezone = DEFAULT_CLINIC_TIMEZONE,
  bounds?: SnapMinutesBounds | undefined,
): QuantumSlotAlternative | null {
  const startMin = snapMinutesTo15Min(parseTimeToMinutes(startingHour, timezone), bounds);
  const endLimit =
    bounds?.workdayEndMinutes !== undefined && Number.isFinite(bounds.workdayEndMinutes)
      ? Math.max(startMin, Math.min(DAY_END_MINUTES, bounds.workdayEndMinutes))
      : DAY_END_MINUTES;

  for (
    let candidateMin = startMin;
    candidateMin + durationMinutes <= endLimit;
    candidateMin += QUANTUM_MINUTES
  ) {
    const candHour = formatMinutesToTime(candidateMin);
    const res = checkFn(candHour);

    if (!res.hasCollision) {
      const endHour = formatMinutesToTime(candidateMin + durationMinutes);
      const { startIso, endIso } = safeBuildSlotIso(
        dateKey,
        candHour,
        durationMinutes,
        timezone,
      );
      return {
        timeDisplay: candHour,
        label: `${candHour} – ${endHour}`,
        startsAt: startIso,
        endsAt: endIso,
      };
    }
  }

  return null;
}

export class ScheduleQuantumCollisionIndex {
  private readonly chairOccupancy: Map<string, Map<number, Appointment | ChairMaintenanceBlock>>;
  private readonly doctorOccupancy: Map<string, Map<number, Appointment>>;
  private readonly patientOccupancy: Map<string, Map<number, Appointment>>;
  private readonly inactiveChairIds: Set<string>;

  public readonly dateKey: string;
  public readonly timezone: string;
  private readonly bounds: SnapMinutesBounds | undefined;

  constructor(options: {
    dateKey: string;
    appointments?: readonly Appointment[] | null | undefined;
    chairMaintenanceBlocks?: readonly ChairMaintenanceBlock[] | null | undefined;
    chairs?: ReadonlyArray<{ id: string; name?: string; active?: boolean }> | null | undefined;
    timezone?: string | undefined;
    toDateTimeLocalValue?: ((iso: string, tz?: string | null) => string) | undefined;
    workdayStartMinutes?: number | undefined;
    workdayEndMinutes?: number | undefined;
  }) {
    this.dateKey = options.dateKey;
    this.timezone = options.timezone ?? DEFAULT_CLINIC_TIMEZONE;
    this.bounds =
      options.workdayStartMinutes !== undefined || options.workdayEndMinutes !== undefined
        ? {
            workdayStartMinutes: options.workdayStartMinutes,
            workdayEndMinutes: options.workdayEndMinutes,
          }
        : undefined;

    const buckets = buildQuantumBuckets(this.dateKey, this.timezone, options);
    this.chairOccupancy = buckets.chairOccupancy;
    this.doctorOccupancy = buckets.doctorOccupancy;
    this.patientOccupancy = buckets.patientOccupancy;
    this.inactiveChairIds = buckets.inactiveChairIds;
  }

  public checkCollision(params: QuantumCollisionParams): QuantumCollisionResult {
    return checkQuantumQuanta(
      this.chairOccupancy,
      this.doctorOccupancy,
      this.patientOccupancy,
      this.inactiveChairIds,
      params,
      { timezone: this.timezone, bounds: this.bounds },
    );
  }

  public isChairFree(chairId: string, slotHour: string, durationMinutes = 30, excludeApptId?: string): boolean {
    return !this.checkCollision({ chairId, slotHour, durationMinutes, excludeAppointmentId: excludeApptId ?? null }).hasCollision;
  }

  public isDoctorFree(doctorUserId: string, slotHour: string, durationMinutes = 30, excludeApptId?: string): boolean {
    return !this.checkCollision({ doctorUserId, slotHour, durationMinutes, excludeAppointmentId: excludeApptId ?? null }).hasCollision;
  }

  public findNearestFreeWindow(params: {
    chairId?: string | null | undefined; doctorUserId?: string | null | undefined; patientId?: string | null | undefined;
    startingHour: string; durationMinutes: number; excludeAppointmentId?: string | null | undefined;
  }): QuantumSlotAlternative | null {
    return findQuantumFreeWindow(
      this.dateKey,
      (hour) => this.checkCollision({ ...params, slotHour: hour }),
      params.startingHour,
      params.durationMinutes,
      this.timezone,
      this.bounds,
    );
  }

  public findNextFreeSlot(params: {
    chairId?: string | null | undefined; doctorUserId?: string | null | undefined; patientId?: string | null | undefined;
    preferredStartHour?: string | undefined; durationMinutes?: number | undefined; excludeAppointmentId?: string | null | undefined;
  }): QuantumSlotAlternative | null {
    return this.findNearestFreeWindow({
      chairId: params.chairId, doctorUserId: params.doctorUserId, patientId: params.patientId,
      startingHour: params.preferredStartHour || "08:00", durationMinutes: params.durationMinutes || 30,
      excludeAppointmentId: params.excludeAppointmentId,
    });
  }
}
