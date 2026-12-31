/**
 * DoctorPopoverExtendedShifts.tsx — Multi-day and rotation template shift buttons inside chair popover.
 */

import React from "react";
import { Calendar, CalendarRange, Clock, UserCheck, Zap } from "lucide-react";
import { DenteButton } from "../../../ui";
import { getMondayOfWeekIso, applyDoctorChairWeeklyTemplate, type DoctorShift } from "../../roster/DoctorShiftRosterModal";
import { buildOrgScopedStorageKey } from "../../../../lib/orgScope";
import { safeLocalStorageGetJson, safeLocalStorageSetJson } from "../../../../lib/safeLocalStorage";
import type { ScheduleChairDoctorPopoverProps, ShiftPresetType } from "./chairDoctorPopoverTypes";

interface DoctorPopoverExtendedShiftsProps {
	chair: ScheduleChairDoctorPopoverProps["chair"];
	targetDocId: string;
	doctors: ScheduleChairDoctorPopoverProps["doctors"];
	currentDocId?: string | undefined;
	dateKey: string;
	dashboard: ScheduleChairDoctorPopoverProps["dashboard"];
	handleAssignDoctorWeek: ScheduleChairDoctorPopoverProps["handleAssignDoctorWeek"];
	handleAssignDoctorMonth: ScheduleChairDoctorPopoverProps["handleAssignDoctorMonth"];
	handleConfirmAssignDoctor: ScheduleChairDoctorPopoverProps["handleConfirmAssignDoctor"];
	handleQuickSubstituteDoctor: ScheduleChairDoctorPopoverProps["handleQuickSubstituteDoctor"];
	onClose: () => void;
}

export function DoctorPopoverExtendedShifts({
	chair, targetDocId, doctors, currentDocId, dateKey, dashboard,
	handleAssignDoctorWeek, handleAssignDoctorMonth, handleConfirmAssignDoctor,
	handleQuickSubstituteDoctor, onClose,
}: DoctorPopoverExtendedShiftsProps) {
	const applyTemplate = (templateId: "two_two_full" | "even_odd_month", fallbackPreset: ShiftPresetType) => {
		if (!targetDocId) return;
		if (typeof window !== "undefined") {
			const mondayIso = getMondayOfWeekIso(dateKey);
			const shiftsKey = buildOrgScopedStorageKey("dente_doctor_shifts");
			const currentShifts = safeLocalStorageGetJson<DoctorShift[]>(shiftsKey, []);
			const updatedShifts = applyDoctorChairWeeklyTemplate(currentShifts, {
				weekStartDateIso: mondayIso, templateId, doctorId: targetDocId, chairId: chair.id,
				staffList: dashboard?.clinicSettings?.staff || doctors,
			});
			safeLocalStorageSetJson(shiftsKey, updatedShifts);
		}
		handleConfirmAssignDoctor(chair.id, targetDocId, fallbackPreset);
		onClose();
	};

	return (
		<>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => { if (targetDocId) handleAssignDoctorWeek(chair.id, targetDocId); onClose(); }}
				className="justify-start"
				data-testid={`chair-popover-shift-week-${chair.id}`}
				leftIcon={<Calendar />}
			>
				На всю неделю (Пн–Пт)
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => { if (targetDocId) handleAssignDoctorWeek(chair.id, targetDocId, true); onClose(); }}
				className="justify-start"
				data-testid={`chair-popover-shift-week-full-${chair.id}`}
				leftIcon={<Calendar />}
			>
				На всю неделю (Пн–Вс)
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => applyTemplate("two_two_full", "two_shifts")}
				className="justify-start"
				data-testid={`chair-popover-shift-two-two-${chair.id}`}
				leftIcon={<Clock />}
			>
				2 через 2 (08–20)
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => {
					const day = Number.parseInt(dateKey ? dateKey.slice(8, 10) : "1", 10) || 1;
					applyTemplate("even_odd_month", day % 2 === 0 ? "morning" : "evening");
				}}
				className="justify-start"
				data-testid={`chair-popover-shift-even-odd-${chair.id}`}
				leftIcon={<Zap />}
			>
				Чет / Нечет
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => { if (targetDocId) handleAssignDoctorMonth(chair.id, targetDocId); onClose(); }}
				className="justify-start"
				data-testid={`chair-popover-shift-month-${chair.id}`}
				leftIcon={<CalendarRange />}
			>
				На весь месяц
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => {
					const sub = doctors.find((d) => d.id !== currentDocId) || doctors[0];
					if (sub) handleQuickSubstituteDoctor(chair.id, sub.id);
					onClose();
				}}
				className="justify-start border-[var(--warn-fg)]/70 bg-[var(--warn-bg)] text-[var(--warn-fg)] max-md:min-h-[44px]"
				data-testid={`chair-popover-substitute-${chair.id}`}
				leftIcon={<UserCheck />}
			>
				Подменить врача на сегодня
			</DenteButton>
		</>
	);
}
