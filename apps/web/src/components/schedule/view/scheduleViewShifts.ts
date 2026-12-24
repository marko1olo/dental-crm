import type { DoctorShift } from "../roster/DoctorShiftRosterModal";
import type { ChairDoctorShiftAssignment } from "../grid/gridTypes";
import { normalizeDualChairSubShifts } from "../grid/chairDuty/chairDutySubShiftNormalizer";
import { formatDoctorShortName } from "../AppointmentGridCard";

export function buildChairDoctorAssignmentsFromShifts(
  shifts: DoctorShift[],
  targetDateKey: string,
): Record<string, ChairDoctorShiftAssignment> {
  const assignments: Record<string, ChairDoctorShiftAssignment> = {};
  const shiftsByChair: Record<string, DoctorShift[]> = {};

  for (const shift of shifts) {
    if (
      shift.dateIso === targetDateKey &&
      shift.chairId &&
      shift.doctorId &&
      shift.status !== "cancelled"
    ) {
      let list = shiftsByChair[shift.chairId];
      if (!list) {
        list = [];
        shiftsByChair[shift.chairId] = list;
      }
      list.push(shift);
    }
  }

  for (const [chairId, chairShifts] of Object.entries(shiftsByChair)) {
    if (!chairShifts || chairShifts.length === 0) continue;
    if (chairShifts.length === 1) {
      const s = chairShifts[0];
      if (!s) continue;
      const preset: "morning" | "evening" | "full" | "custom" =
        s.archetypeId === "morning_shift"
          ? "morning"
          : s.archetypeId === "evening_shift"
            ? "evening"
            : s.startTime === "08:00" && s.endTime === "20:00"
              ? "full"
              : "custom";
      const hours = `${s.startTime}–${s.endTime}`;
      const sH = Number.parseInt(s.startTime.slice(0, 2), 10) || 8;
      const eH = Number.parseInt(s.endTime.slice(0, 2), 10) || 20;
      assignments[chairId] = {
        chairId,
        doctorId: s.doctorId,
        doctorName: s.doctorName,
        doctorSpecialty: s.doctorRole,
        shiftPreset: preset,
        shiftLabel: s.customNotes || hours,
        shiftHours: hours,
        startHour: sH,
        endHour: eH,
        subShifts: [
          {
            doctorId: s.doctorId,
            doctorName: s.doctorName,
            doctorSpecialty: s.doctorRole,
            startHour: sH,
            endHour: eH,
            shiftHours: hours,
          },
        ],
      };
    } else {
      const sorted = [...chairShifts].sort((a, b) =>
        a.startTime.localeCompare(b.startTime),
      );
      const primary = sorted[0];
      if (!primary) continue;
      const rawSubShifts = sorted.map((s) => ({
        doctorId: s.doctorId,
        doctorName: s.doctorName,
        doctorSpecialty: s.doctorRole,
        startHour: Number.parseInt(s.startTime.slice(0, 2), 10) || 8,
        endHour: Number.parseInt(s.endTime.slice(0, 2), 10) || 20,
        shiftHours: `${s.startTime}–${s.endTime}`,
      }));
      const subShifts = normalizeDualChairSubShifts(rawSubShifts);
      const shortNamesComposite = subShifts
        .map(
          (s) =>
            `${String(s.startHour).padStart(2, "0")}–${String(s.endHour).padStart(2, "0")}: ${formatDoctorShortName(s.doctorName)}`,
        )
        .join(" / ");
      const hoursComposite = subShifts
        .map((s) => s.shiftHours)
        .join(" & ");

      const firstSub = subShifts[0];
      const lastSub = subShifts[subShifts.length - 1];

      assignments[chairId] = {
        chairId,
        doctorId: primary.doctorId,
        doctorName: sorted.map((s) => s.doctorName).join(" / "),
        doctorSpecialty: primary.doctorRole,
        shiftPreset: "custom",
        shiftLabel: shortNamesComposite,
        shiftHours: hoursComposite,
        startHour: firstSub?.startHour ?? 8,
        endHour: lastSub?.endHour ?? 20,
        subShifts,
      };
    }
  }

  return assignments;
}

export function buildChairDoctorAssignmentsByDate(
  shifts: DoctorShift[],
): Record<string, Record<string, ChairDoctorShiftAssignment>> {
  const dates = new Set<string>();
  for (const s of shifts) {
    if (s.dateIso && s.chairId && s.doctorId && s.status !== "cancelled") {
      dates.add(s.dateIso);
    }
  }
  const result: Record<string, Record<string, ChairDoctorShiftAssignment>> = {};
  for (const dateIso of dates) {
    result[dateIso] = buildChairDoctorAssignmentsFromShifts(shifts, dateIso);
  }
  return result;
}
