/**
 * DoctorShiftDrawer.tsx
 *
 * DENTE Dental CRM — Quick Shift Edit & Creation Drawer HUD
 * Ergonomics: 44x44px touch targets, 1-click select, non-blocking shift saves (Mandate 8e)
 */

import React, { useMemo } from "react";
import { Check, Trash2 } from "lucide-react";
import {
	DenteButton,
	DenteDateInput,
	DenteDrawer,
	DenteInput,
	DenteSelect,
} from "../../ui";
import {
	type CabinetDefinition,
	CLINIC_CABINETS_CATALOG,
	DEFAULT_CLINIC_STAFF,
	MEDICAL_STAFF_ROLES,
	SHIFT_ARCHETYPES,
	type ShiftArchetypeId,
	type StaffMember,
} from "./doctorShiftRosterPresets";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import {
	calculateShiftDurationHours,
	type DoctorShift,
} from "./doctorShiftRosterEngine";
import { showToast } from "../../GlobalToast";

function toShiftArchetypeId(value: string): ShiftArchetypeId {
	switch (value) {
		case "morning_shift":
		case "evening_shift":
		case "saturday_shift":
		case "sunday_duty":
		case "night_duty":
		case "day_off":
		case "sick_leave":
		case "vacation":
			return value;
		default:
			return "morning_shift";
	}
}

const BASE_BREAK_MINUTE_OPTIONS = [
	{ value: "0", label: "Без перерыва" },
	{ value: "15", label: "15 мин" },
	{ value: "30", label: "30 мин" },
	{ value: "45", label: "45 мин" },
	{ value: "60", label: "60 мин" },
] as const;

export function buildBreakMinuteOptions(
	currentBreakMinutes: number | undefined,
): Array<{ value: string; label: string }> {
	const options: Array<{ value: string; label: string }> = BASE_BREAK_MINUTE_OPTIONS.map((opt) => ({
		value: opt.value,
		label: opt.label,
	}));
	if (
		typeof currentBreakMinutes === "number" &&
		Number.isFinite(currentBreakMinutes) &&
		currentBreakMinutes > 0 &&
		!options.some((opt) => opt.value === String(currentBreakMinutes))
	) {
		options.push({
			value: String(currentBreakMinutes),
			label: `${currentBreakMinutes} мин`,
		});
		options.sort((a, b) => Number(a.value) - Number(b.value));
	}
	return options;
}

export interface DoctorShiftDrawerProps {
	editingShift: Partial<DoctorShift> | null;
	isNewShift: boolean;
	staffList?: StaffMember[];
	cabinets?: CabinetDefinition[];
	weekStartDateIso: string;
	onClose: () => void;
	onChangeEditingShift: React.Dispatch<
		React.SetStateAction<Partial<DoctorShift> | null>
	>;
	onSaveShift: (shift: DoctorShift, isNew: boolean) => void;
	onDeleteShift: (shiftId: string) => void;
}

export function DoctorShiftDrawer({
	editingShift,
	isNewShift,
	staffList: propStaffList,
	cabinets: propCabinets,
	weekStartDateIso,
	onClose,
	onChangeEditingShift,
	onSaveShift,
	onDeleteShift,
}: DoctorShiftDrawerProps) {
	const staffList =
		propStaffList && propStaffList.length > 0
			? propStaffList
			: isDemoShowcaseMode()
				? DEFAULT_CLINIC_STAFF
				: [];
	const cabinets =
		propCabinets && propCabinets.length > 0
			? propCabinets
			: isDemoShowcaseMode()
				? CLINIC_CABINETS_CATALOG
				: [];

	const doctorOptions = useMemo(
		() =>
			staffList
				.filter((s) => s.isDoctor)
				.map((doc) => {
					const roleLabel = MEDICAL_STAFF_ROLES[doc.role]?.nameRu;
					return {
						value: doc.id,
						label: roleLabel ? `${doc.fullName} (${roleLabel})` : doc.fullName,
					};
				}),
		[staffList],
	);

	const assistantOptions = useMemo(
		() => [
			{ value: "", label: "Без ассистента (соло-приём)" },
			...staffList
				.filter((s) => s.isAssistant)
				.map((asst) => ({ value: asst.id, label: asst.fullName })),
		],
		[staffList],
	);

	const cabinetOptions = useMemo(
		() => cabinets.map((cab) => ({ value: cab.id, label: cab.name })),
		[cabinets],
	);

	const activeCabinetId = editingShift?.cabinetId || cabinets[0]?.id || "";
	const chairOptions = useMemo(
		() =>
			(cabinets.find((c) => c.id === activeCabinetId)?.chairs ?? []).map((chair) => ({
				value: chair.id,
				label: chair.name,
			})),
		[cabinets, activeCabinetId],
	);

	const archetypeOptions = useMemo(
		() => Object.values(SHIFT_ARCHETYPES).map((arch) => ({ value: arch.id, label: arch.name })),
		[],
	);

	const currentBreakMinutes =
		typeof editingShift?.breakMinutes === "number" &&
		Number.isFinite(editingShift.breakMinutes) &&
		editingShift.breakMinutes >= 0
			? editingShift.breakMinutes
			: 0;
	const breakMinuteOptions = useMemo(
		() => buildBreakMinuteOptions(currentBreakMinutes),
		[currentBreakMinutes],
	);

	if (!editingShift) return null;

	const handleSave = () => {
		const effectiveDoc =
			staffList.find((s) => s.id === editingShift.doctorId) ||
			staffList.find((s) => s.isDoctor) ||
			staffList[0] ||
			(isDemoShowcaseMode() ? DEFAULT_CLINIC_STAFF[0] : undefined);

		if (!effectiveDoc) {
			showToast("Не выбран врач для сохранения смены", "warning");
			return;
		}

		const effectiveCab =
			cabinets.find((c) => c.id === editingShift.cabinetId) ||
			cabinets[0] ||
			(isDemoShowcaseMode() ? CLINIC_CABINETS_CATALOG[0] : undefined);

		if (!effectiveCab) {
			showToast("Не выбран кабинет для смены", "warning");
			return;
		}

		const effectiveChair =
			effectiveCab.chairs.find((ch) => ch.id === editingShift.chairId) ||
			effectiveCab.chairs[0] ||
			(isDemoShowcaseMode()
				? {
						id: "chair-1a",
						name: "Кресло 1А",
						equipment: "",
					}
				: undefined);

		if (!effectiveChair) {
			showToast("Не выбрано кресло для смены", "warning");
			return;
		}

		const effectiveDate = editingShift.dateIso || weekStartDateIso;

		const { durationHours, nightHours } = calculateShiftDurationHours(
			editingShift.startTime || "08:30",
			editingShift.endTime || "14:30",
			currentBreakMinutes,
		);

		const asst = editingShift.assistantId
			? staffList.find((s) => s.id === editingShift.assistantId)
			: null;

		const finalizedShift: DoctorShift = {
			id: editingShift.id || `shift-${Date.now()}`,
			doctorId: effectiveDoc.id,
			doctorName:
				effectiveDoc.shortName ||
				editingShift.doctorName ||
				effectiveDoc.fullName,
			doctorRole: effectiveDoc.role || editingShift.doctorRole || "therapist",
			assistantId: asst ? asst.id : null,
			assistantName: asst ? asst.shortName || asst.fullName : null,
			cabinetId: effectiveCab.id,
			chairId: effectiveChair.id,
			dateIso: effectiveDate,
			archetypeId: editingShift.archetypeId || "morning_shift",
			startTime: editingShift.startTime || "08:30",
			endTime: editingShift.endTime || "14:30",
			durationHours,
			breakMinutes: currentBreakMinutes,
			isNight: editingShift.isNight || false,
			nightHours,
			...(editingShift.customNotes
				? { customNotes: editingShift.customNotes }
				: {}),
			status: editingShift.status || "scheduled",
			...(editingShift.absenceReason
				? { absenceReason: editingShift.absenceReason }
				: {}),
		};

		onSaveShift(finalizedShift, isNewShift);
	};

	return (
		<DenteDrawer
			open={Boolean(editingShift)}
			onClose={onClose}
			title={isNewShift ? "Назначение новой смены" : "Редактирование смены"}
			widthPx={440}
			testId="doctor-shift-drawer-overlay"
			footer={
				<div className="flex items-center justify-between gap-2 w-full">
					{!isNewShift && editingShift.id ? (
						<DenteButton
							variant="destructive"
							size="md"
							onClick={() => {
								if (editingShift.id) {
									onDeleteShift(editingShift.id);
								}
							}}
							leftIcon={<Trash2 />}
						>
							Удалить
						</DenteButton>
					) : (
						<div />
					)}
					<div className="flex items-center gap-2 ml-auto">
						<DenteButton variant="secondary" size="md" onClick={onClose}>
							Отмена
						</DenteButton>
						<DenteButton
							variant="primary"
							size="md"
							clinicalAutonomy
							onClick={handleSave}
							leftIcon={<Check />}
						>
							Сохранить смену
						</DenteButton>
					</div>
				</div>
			}
		>
			<div className="space-y-4">
				{staffList.filter((s) => s.isDoctor).length === 0 && (
					<div
						data-testid="doctor-shift-drawer-empty-staff"
						className="p-3 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-sm text-[var(--muted)]"
					>
						В клинике пока нет врачей. Добавьте сотрудника в разделе «Настройки → Сотрудники», чтобы назначать смены.
					</div>
				)}
				{cabinets.length === 0 && (
					<div
						data-testid="doctor-shift-drawer-empty-cabinets"
						className="p-3 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-sm text-[var(--muted)]"
					>
						В клинике пока нет кабинетов и кресел. Добавьте их в разделе «Настройки → Кабинеты».
					</div>
				)}
				<DenteSelect
					label="Врач"
					value={editingShift.doctorId || ""}
					onChange={(val) => {
						const doc = staffList.find((s) => s.id === val);
						onChangeEditingShift((prev) => {
							if (!prev) return null;
							return {
								...prev,
								doctorId: val,
								doctorName: doc?.shortName || "",
								doctorRole: doc?.role || "therapist",
								assistantId: doc?.defaultAssistantId ?? prev.assistantId ?? null,
							};
						});
					}}
					options={doctorOptions}
					searchable={doctorOptions.length > 6}
				/>

				<DenteSelect
					label="Ассистент / Медсестра"
					value={editingShift.assistantId || ""}
					onChange={(val) => {
						const asst = staffList.find((s) => s.id === val);
						onChangeEditingShift((prev) => ({
							...prev,
							assistantId: val || null,
							assistantName: asst ? asst.shortName : null,
						}));
					}}
					options={assistantOptions}
				/>

				<div className="grid grid-cols-2 gap-3">
					<DenteSelect
						label="Кабинет"
						value={activeCabinetId}
						onChange={(val) => {
							const cab = cabinets.find((c) => c.id === val);
							onChangeEditingShift((prev) => ({
								...prev,
								cabinetId: val,
								chairId: cab?.chairs[0]?.id || "",
							}));
						}}
						options={cabinetOptions}
					/>
					<DenteSelect
						label="Кресло"
						value={editingShift.chairId || ""}
						onChange={(val) =>
							onChangeEditingShift((prev) => ({
								...prev,
								chairId: val,
							}))
						}
						options={chairOptions}
					/>
				</div>

				<div className="grid grid-cols-2 gap-3">
					<DenteDateInput
						mode="date"
						label="Дата"
						value={editingShift.dateIso || ""}
						onChange={(val) =>
							onChangeEditingShift((prev) => ({
								...prev,
								dateIso: val,
							}))
						}
					/>
					<DenteSelect
						label="Шаблон"
						value={editingShift.archetypeId || "morning_shift"}
						onChange={(val) => {
							const archId = toShiftArchetypeId(val);
							const arch = SHIFT_ARCHETYPES[archId];
							onChangeEditingShift((prev) => ({
								...prev,
								archetypeId: archId,
								startTime: arch.startTime || prev?.startTime || "08:30",
								endTime: arch.endTime || prev?.endTime || "14:30",
								durationHours: arch.durationHours,
								isNight: arch.isNight,
								breakMinutes: arch.breakMinutes,
							}));
						}}
						options={archetypeOptions}
					/>
				</div>

				<div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
					<DenteDateInput
						mode="time"
						label="Начало смены"
						value={editingShift.startTime || "08:30"}
						onChange={(val) =>
							onChangeEditingShift((prev) => ({
								...prev,
								startTime: val,
							}))
						}
					/>
					<DenteDateInput
						mode="time"
						label="Окончание"
						value={editingShift.endTime || "14:30"}
						onChange={(val) =>
							onChangeEditingShift((prev) => ({
								...prev,
								endTime: val,
							}))
						}
					/>
					<div className="col-span-2 sm:col-span-1">
						<DenteSelect
							label="Перерыв"
							value={String(currentBreakMinutes)}
							onChange={(val) => {
								const parsed = Number.parseInt(val, 10);
								const nextBreak =
									Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
								onChangeEditingShift((prev) => {
									if (!prev) return null;
									const { durationHours, nightHours } =
										calculateShiftDurationHours(
											prev.startTime || "08:30",
											prev.endTime || "14:30",
											nextBreak,
										);
									return {
										...prev,
										breakMinutes: nextBreak,
										durationHours,
										nightHours,
									};
								});
							}}
							options={breakMinuteOptions}
							testId="shift-break-minutes-select"
						/>
					</div>
				</div>

				<DenteInput
					label="Примечание"
					placeholder="например, только консультации или сложная хирургия"
					value={editingShift.customNotes || ""}
					onChange={(e) =>
						onChangeEditingShift((prev) => ({
							...prev,
							customNotes: e.target.value,
						}))
					}
				/>
			</div>
		</DenteDrawer>
	);
}
