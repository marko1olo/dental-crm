import type { Dashboard, DentalSpecialty } from "@dental/shared";
import { useMemo } from "react";

export function useQuickBookingStaff(dashboard?: Dashboard | null) {
  const staff = dashboard?.clinicSettings?.staff ?? [];
  const doctors: Array<{ id: string; fullName: string; role?: string; specialties?: DentalSpecialty[] }> = useMemo(
    () =>
      staff
        .filter(
          (m) =>
            m.active &&
            (m.role === "doctor" ||
              m.role === "head_doctor" ||
              m.role === "owner" ||
              String(m.role) === "chief_doctor"),
        )
        .map((m) => ({
          id: m.id,
          fullName: m.fullName,
          role: m.role,
          specialties: m.specialties,
        })),
    [staff],
  );
  const assistants = useMemo(() => staff.filter((m) => m.active && m.role === "assistant"), [staff]);
  const chairs = useMemo(() => (dashboard?.clinicSettings?.chairs ?? []).filter((c) => c.active), [dashboard?.clinicSettings?.chairs]);
  const isSoloClinic = dashboard?.clinicSettings?.profile?.mode === "solo_doctor" || dashboard?.clinicSettings?.profile?.mode === "one_chair" || (doctors.length <= 1 && chairs.length <= 1);

  return { staff, doctors, assistants, chairs, isSoloClinic };
}
