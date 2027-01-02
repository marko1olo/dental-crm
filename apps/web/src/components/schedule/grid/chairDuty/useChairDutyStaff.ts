import { useMemo } from "react";
import type { Chair, Dashboard, StaffMember } from "@dental/shared";
import { DEFAULT_SOLO_CHAIR } from "../gridConstants";

export interface ChairDutyStaffState {
	staff: StaffMember[];
	doctors: StaffMember[];
	chairs: Chair[];
	rawChairs: Chair[] | undefined;
	isSoloMode: boolean;
	isZeroChairs: boolean;
	effectiveChairs: Chair[];
	isSoloDoctor: boolean;
}

export function useChairDutyStaff(
	dashboard: Dashboard,
	selectedChairId?: string | null | undefined,
): ChairDutyStaffState {
	const staff = dashboard?.clinicSettings?.staff ?? [];

	const doctors = useMemo(() => {
		return staff.filter(
			(m) =>
				m.active !== false &&
				(m.role === "doctor" || m.role === "owner" || !m.role),
		);
	}, [staff]);

	const chairs = useMemo(() => {
		const all = (dashboard?.clinicSettings?.chairs ?? []).filter((c) => c.active);
		if (selectedChairId) {
			const filtered = all.filter((c) => c.id === selectedChairId);
			if (filtered.length > 0) return filtered;
		}
		return all;
	}, [dashboard?.clinicSettings?.chairs, selectedChairId]);

	const rawChairs = dashboard?.clinicSettings?.chairs;
	const profileMode = dashboard?.clinicSettings?.profile?.mode;
	const isSoloMode =
		profileMode === "solo_doctor" ||
		String(profileMode) === "solo_practice";

	const isZeroChairs = Array.isArray(rawChairs) && chairs.length === 0;

	const effectiveChairs = useMemo(() => {
		if (chairs && chairs.length > 0) return chairs;
		if (Array.isArray(rawChairs)) return [];
		return isSoloMode ? [DEFAULT_SOLO_CHAIR] : [];
	}, [chairs, rawChairs, isSoloMode]);

	const isSoloDoctor =
		(isSoloMode && doctors.length <= 1) ||
		(!profileMode && doctors.length <= 1 && effectiveChairs.length === 1);

	return {
		staff,
		doctors,
		chairs,
		rawChairs,
		isSoloMode,
		isZeroChairs,
		effectiveChairs,
		isSoloDoctor,
	};
}
