/**
 * useRosterBulkOperations.ts — Presets, copy, print, navigation, and save handlers for Doctor Shift Roster.
 */

import { shiftCalendarDay } from "@dental/shared";
import { getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { getEffectiveClinicTimezoneFromStore } from "../../../../lib/effectiveClinicTimezone";
import type { CabinetDefinition, StaffMember, DoctorChairRosterTemplateId } from "../doctorShiftRosterPresets";
import { DOCTOR_CHAIR_ROSTER_TEMPLATES } from "../doctorShiftRosterPresets";
import { generatePrintableRosterHtml, type DoctorShift } from "../doctorShiftRosterEngine";
import {
	generateWeeklyScheduleForStaffAndCabinets,
	applyDoctorChairWeeklyTemplate,
	copyWeekShiftsToTargetWeek,
	copyWeekShiftsToMonth,
	clearWeekShifts,
	rotateWeekShifts,
	addDaysToDateIso,
} from "../doctorWeeklyScheduleGenerator";
import { applyCellShiftPreset } from "../rosterDateUtils";
import { DentePrintEngine } from "../../../print/DentePrintEngine";
import { showToast } from "../../../GlobalToast";

const CELL_SHIFT_PRESET_LABELS: Readonly<Record<"morning" | "evening" | "full_day", string>> = {
	morning: "Утренняя смена",
	evening: "Вечерняя смена",
	full_day: "Полный день",
};

interface UseRosterBulkOperationsParams {
	weekStartDateIso: string;
	setWeekStartDateIso: (date: string) => void;
	weekEndDateIso: string;
	staffList: StaffMember[];
	cabinets: CabinetDefinition[];
	shifts: DoctorShift[];
	setShifts: React.Dispatch<React.SetStateAction<DoctorShift[]>>;
	clinicName: string;
	onSave?: ((shifts: DoctorShift[]) => Promise<void> | void) | undefined;
	onClose: () => void;
	setNotification?: ((notif: { type: "success" | "info" | "error"; message: string } | null) => void) | undefined;
}

export function useRosterBulkOperations({
	weekStartDateIso, setWeekStartDateIso, weekEndDateIso, staffList, cabinets,
	shifts, setShifts, clinicName, onSave, onClose, setNotification,
}: UseRosterBulkOperationsParams) {
	const notify = (type: "success" | "info" | "error", message: string) => {
		setNotification?.(null);
		showToast(message, type);
	};
	const handlePrevWeek = () => {
		const baseYmd = /^\d{4}-\d{2}-\d{2}$/.test(weekStartDateIso.trim())
			? weekStartDateIso.trim()
			: getClinicTodayYmd(getEffectiveClinicTimezoneFromStore());
		setWeekStartDateIso(shiftCalendarDay(baseYmd, -7));
	};
	const handleNextWeek = () => {
		const baseYmd = /^\d{4}-\d{2}-\d{2}$/.test(weekStartDateIso.trim())
			? weekStartDateIso.trim()
			: getClinicTodayYmd(getEffectiveClinicTimezoneFromStore());
		setWeekStartDateIso(shiftCalendarDay(baseYmd, 7));
	};

	const handlePrintSchedule = () => {
		const clinicTimezone = getEffectiveClinicTimezoneFromStore();
		const html = generatePrintableRosterHtml(
			shifts,
			weekStartDateIso,
			weekEndDateIso,
			clinicName,
			cabinets,
			clinicTimezone,
		);
		DentePrintEngine.printHtml(html, {
			title: "График смен врачей",
			printDelayMs: 120,
		});
	};

	const handleApplyPreset = (preset: "five_day" | "two_two" | "morning" | "evening" | "full_day", label: string) => {
		const filled = generateWeeklyScheduleForStaffAndCabinets(weekStartDateIso, staffList, cabinets, preset);
		setShifts((prev) => [...prev.filter((s) => s.dateIso < weekStartDateIso || s.dateIso > weekEndDateIso), ...filled]);
		notify("success", `Применён шаблон смен: ${label} (${filled.length} смен)`);
	};

	const handleApplyCellPreset = (dateIso: string, cabinetId: string, chairId: string, presetType: "morning" | "evening" | "full_day" | "clear", doctorId?: string) => {
		const next = applyCellShiftPreset(shifts, { dateIso, cabinetId, chairId, presetType, doctorId, staffList, cabinets });
		setShifts(next);
		if (presetType === "clear") {
			notify("info", "Смена очищена — выходной день");
		} else {
			notify("success", `Назначена смена: ${CELL_SHIFT_PRESET_LABELS[presetType]}`);
		}
	};

	const handleApplyDoctorChairWeeklyTemplate = (doctorId: string, chairId: string, cabinetId: string, templateId: DoctorChairRosterTemplateId) => {
		const next = applyDoctorChairWeeklyTemplate(shifts, { weekStartDateIso, templateId, doctorId, chairId, cabinetId, staffList, cabinets });
		setShifts(next);
		const t = DOCTOR_CHAIR_ROSTER_TEMPLATES.find((item) => item.id === templateId);
		notify("success", `Врач закреплён за креслом по шаблону «${t?.title || templateId}»`);
	};

	const handleSaveAll = async (closeAfter = false) => {
		if (onSave) await onSave(shifts);
		notify("success", shifts.length === 0 ? "Пустой график сохранён" : `Сохранили изменения графика (${shifts.length} смен)`);
		if (closeAfter) onClose();
	};

	return {
		handlePrevWeek, handleNextWeek, handlePrintSchedule,
		handleExportT13: () => {
			handlePrintSchedule();
			notify("success", "График сменности отправлен на печать");
		},
		handleApplyPreset, handleAutoFillDefault: () => handleApplyPreset("five_day", "Пятидневка (базовый)"),
		handleApplyCellPreset, handleApplyDoctorChairWeeklyTemplate,
		handleCopyWeekToNextWeek: () => {
			const nextMon = addDaysToDateIso(weekStartDateIso, 7);
			setShifts(copyWeekShiftsToTargetWeek(shifts, weekStartDateIso, nextMon));
			notify("success", `График скопирован на след. неделю (${nextMon})`);
		},
		handleCopyWeekToMonth: () => {
			setShifts(copyWeekShiftsToMonth(shifts, weekStartDateIso, 4));
			notify("success", "График скопирован на 4 недели вперёд (месяц)");
		},
		handleClearWeek: () => {
			setShifts(clearWeekShifts(shifts, weekStartDateIso));
			notify("info", "Все смены текущей недели очищены");
		},
		handleRotateShifts: () => {
			setShifts(rotateWeekShifts(shifts, weekStartDateIso));
			notify("success", "Ротация смен (Утро ⇄ Вечер) выполнена для всей клиники");
		},
		handleSaveAll,
	};
}
