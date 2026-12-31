import {
  extractWallTimePartsInTimeZone,
  resolveClinicTimeZone,
} from "@dental/shared";

export const QUANTUM_MINUTES = 15;
export const DAY_START_MINUTES = 0;
export const DAY_END_MINUTES = 24 * 60; // 1440
export const CLINIC_DAY_START_MINUTES = 8 * 60; // 08:00 = 480 (legacy default)
export const CLINIC_DAY_END_MINUTES = 21 * 60; // 21:00 = 1260 (legacy default)

export interface SnapMinutesBounds {
  readonly workdayStartMinutes?: number | undefined;
  readonly workdayEndMinutes?: number | undefined;
}

const ISO_WITH_TZ_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const ISO_TIME_PART_RE = /T(\d{1,2}):(\d{2})/;

/**
 * Parses time string (e.g. "09:30", "09:30:00", "9:15") or ISO timestamp into minutes from midnight (0..1440).
 * When `timeZone` is provided (or ISO ends with `Z`), converts via `@dental/shared` Intl SSOT.
 */
export function parseTimeToMinutes(
  timeStr: string | null | undefined,
  timeZone?: string | null | undefined,
): number {
  if (!timeStr) return CLINIC_DAY_START_MINUTES;
  const trimmed = timeStr.trim();
  if (!trimmed) return CLINIC_DAY_START_MINUTES;

  if (trimmed.includes("T")) {
    const hasExplicitTzArg = typeof timeZone === "string" && timeZone.trim().length > 0;
    if (hasExplicitTzArg && ISO_WITH_TZ_RE.test(trimmed)) {
      const parts = extractWallTimePartsInTimeZone(trimmed, resolveClinicTimeZone(timeZone));
      if (parts) return parts.hours * 60 + parts.minutes;
    }
    if (!hasExplicitTzArg && trimmed.endsWith("Z")) {
      const parts = extractWallTimePartsInTimeZone(trimmed, "UTC");
      if (parts) return parts.hours * 60 + parts.minutes;
    }
    const match = ISO_TIME_PART_RE.exec(trimmed);
    if (match) {
      const h = Number(match[1]);
      const m = Number(match[2]);
      if (Number.isFinite(h) && Number.isFinite(m)) {
        return h * 60 + m;
      }
    }
    return CLINIC_DAY_START_MINUTES;
  }

  const parts = trimmed.split(":").map(Number);
  const h = parts[0];
  const m = parts[1] ?? 0;
  if (h === undefined || !Number.isFinite(h) || !Number.isFinite(m)) {
    return CLINIC_DAY_START_MINUTES;
  }
  return h * 60 + m;
}

/**
 * Formats minutes from midnight (e.g. 570) to 24h slot string ("09:30").
 */
export function formatMinutesToTime(minutes: number): string {
  const safeMinutes = Math.max(0, Math.min(1439, Math.round(minutes)));
  const h = Math.floor(safeMinutes / 60);
  const m = safeMinutes % 60;
  const hh = h < 10 ? `0${h}` : `${h}`;
  const mm = m < 10 ? `0${m}` : `${m}`;
  return `${hh}:${mm}`;
}

/**
 * Quantizes arbitrary minutes to the nearest 15-minute slot boundary.
 * By default clamps only to full-day bounds [0, 1440] so late-evening/24h clinics
 * (e.g. 21:30 vs 22:00) never collapse into a false 20:45 collision.
 * Optional `bounds.workdayStartMinutes` / `bounds.workdayEndMinutes` clamp to clinic operating hours.
 */
export function snapMinutesTo15Min(
  minutes: number,
  bounds?: SnapMinutesBounds | undefined,
): number {
  const safeMinutes = Number.isFinite(minutes) ? minutes : CLINIC_DAY_START_MINUTES;
  const rounded = Math.round(safeMinutes / QUANTUM_MINUTES) * QUANTUM_MINUTES;
  const minBound =
    bounds?.workdayStartMinutes !== undefined && Number.isFinite(bounds.workdayStartMinutes)
      ? Math.max(DAY_START_MINUTES, Math.min(DAY_END_MINUTES, bounds.workdayStartMinutes))
      : DAY_START_MINUTES;
  const maxRaw =
    bounds?.workdayEndMinutes !== undefined && Number.isFinite(bounds.workdayEndMinutes)
      ? Math.max(DAY_START_MINUTES, Math.min(DAY_END_MINUTES, bounds.workdayEndMinutes - QUANTUM_MINUTES))
      : DAY_END_MINUTES;
  const maxBound = Math.max(minBound, maxRaw);
  return Math.max(minBound, Math.min(maxBound, rounded));
}

/**
 * Converts any arbitrary time string ("09:37", "11:22", "21:34") into quantized 15-min slot.
 */
export function snapSlotHourTo15Min(
  hourStr: string,
  bounds?: SnapMinutesBounds | undefined,
  timeZone?: string | null | undefined,
): string {
  const mins = parseTimeToMinutes(hourStr, timeZone);
  return formatMinutesToTime(snapMinutesTo15Min(mins, bounds));
}
