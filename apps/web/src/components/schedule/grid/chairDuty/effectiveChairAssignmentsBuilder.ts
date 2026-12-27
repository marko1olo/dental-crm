import { dentalSpecialtySchema, type Appointment, type Chair, type StaffMember } from "@dental/shared";
import { specialtyLabels } from "../../../../workspaceUiLabels";
import type { ChairDoctorShiftAssignment } from "../gridTypes";
import { isPlainRecord, readOptionalStringProp } from "../../../../utils/typeGuards";
import { resolveSuggestedDoctorForChair } from "./chairDutyDoctorResolution";

export function computeEffectiveChairAssignments(
	effectiveChairs: Chair[],
	doctors: StaffMember[],
	isSoloDoctor: boolean,
	chairDoctorAssignments?: Record<string, ChairDoctorShiftAssignment> | undefined,
	localChairAssignments?: Record<string, ChairDoctorShiftAssignment> | undefined,
	appointments?: readonly Appointment[] | undefined,
): Record<string, ChairDoctorShiftAssignment> {
	const assignments: Record<string, ChairDoctorShiftAssignment> = {
		...(chairDoctorAssignments || {}),
		...(localChairAssignments || {}),
	};

	const activeApptDoctorByChair = new Map<string, string>();
	if (appointments && appointments.length > 0) {
		for (const appt of appointments) {
			if (
				appt.status === "in_treatment" &&
				typeof appt.chairId === "string" &&
				appt.chairId.length > 0 &&
				typeof appt.doctorUserId === "string" &&
				appt.doctorUserId.length > 0 &&
				!activeApptDoctorByChair.has(appt.chairId)
			) {
				activeApptDoctorByChair.set(appt.chairId, appt.doctorUserId);
			}
		}
	}

	for (const chair of effectiveChairs) {
		const currentAssignment = assignments[chair.id];
		if (
			currentAssignment?.doctorId === "" ||
			(isPlainRecord(currentAssignment) && currentAssignment.unassigned === true)
		) {
			continue;
		}
		if (!assignments[chair.id]) {
			const chairDefaultDocId = readOptionalStringProp(chair, "defaultDoctorId");
			const activeChairDocId = activeApptDoctorByChair.get(chair.id);
			const activeDoc = activeChairDocId
				? doctors.find((d) => d.id === activeChairDocId) ?? null
				: null;
			const defaultDoc =
				activeDoc ??
				(chairDefaultDocId
					? doctors.find((d) => d.id === chairDefaultDocId)
					: isSoloDoctor && doctors.length >= 1
						? resolveSuggestedDoctorForChair(chair.id, effectiveChairs, doctors)
						: null);

			if (defaultDoc) {
				const parsedSpec =
					defaultDoc.specialties && defaultDoc.specialties.length > 0
						? dentalSpecialtySchema.safeParse(defaultDoc.specialties[0])
						: null;
				const specialty =
					defaultDoc.specialties && defaultDoc.specialties.length > 0
						? (parsedSpec?.success ? specialtyLabels[parsedSpec.data] : undefined) ||
							defaultDoc.specialties[0]
						: defaultDoc.role === "doctor"
							? "Стоматолог"
							: "";
				assignments[chair.id] = {
					chairId: chair.id,
					doctorId: defaultDoc.id,
					doctorName: defaultDoc.fullName,
					doctorSpecialty: specialty,
					shiftPreset: "full",
					shiftLabel: activeDoc
						? "Ведёт приём"
						: chairDefaultDocId
							? "Основной врач"
							: "Полный день",
					shiftHours: "08:00–20:00",
					startHour: 8,
					endHour: 20,
				};
			}
		}
	}

	return assignments;
}
