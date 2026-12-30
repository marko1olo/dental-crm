/**
 * DENTE Dental CRM — Doctor Chair Shift Selector (Layer 4)
 *
 * Shift preset buttons (Morning, Evening, Full, Two Shifts),
 * doctor assignments for single or two shifts, and inline doctor creation.
 */

import React, { useMemo } from "react";
import { Check, User, UserPlus } from "lucide-react";
import { dentalSpecialtySchema, type DentalSpecialty } from "@dental/shared";
import { DenteButton, DenteInput, DenteSelect } from "../../ui";
import {
	CHAIR_SHIFT_PRESETS,
	type ChairShiftPresetId,
	formatDoctorShortName,
} from "../chairRosterMath";
import { QUICK_DOCTOR_SPECIALTIES } from "../QuickAddDoctorModal";
import type { ChairModalDoctorItem } from "./types";

export interface DoctorChairShiftSelectorProps {
	selectedShiftPreset: ChairShiftPresetId;
	onSelectShiftPreset: (preset: ChairShiftPresetId) => void;
	doctors: readonly ChairModalDoctorItem[];
	selectedDoctorId: string;
	onSelectDoctorId: (id: string) => void;
	selectedEveningDoctorId: string;
	onSelectEveningDoctorId: (id: string) => void;
	isInlineDoctorFormOpen: boolean;
	onToggleInlineDoctorForm: () => void;
	newDocName: string;
	onChangeNewDocName: (name: string) => void;
	newDocSpecialty: DentalSpecialty;
	onChangeNewDocSpecialty: (specialty: DentalSpecialty) => void;
	onSubmitInlineDoctor: () => Promise<void>;
}

export const DoctorChairShiftSelector: React.FC<DoctorChairShiftSelectorProps> = ({
	selectedShiftPreset,
	onSelectShiftPreset,
	doctors,
	selectedDoctorId,
	onSelectDoctorId,
	selectedEveningDoctorId,
	onSelectEveningDoctorId,
	isInlineDoctorFormOpen,
	onToggleInlineDoctorForm,
	newDocName,
	onChangeNewDocName,
	newDocSpecialty,
	onChangeNewDocSpecialty,
	onSubmitInlineDoctor,
}) => {
	const doctorOptions = useMemo(
		() => [
			{ value: "", label: "Не назначен" },
			...doctors.map((d) => ({
				value: d.id,
				label: `${d.fullName}${d.role ? ` (${d.role})` : ""}`,
			})),
		],
		[doctors],
	);

	const specialtyOptions = useMemo(
		() => QUICK_DOCTOR_SPECIALTIES.map((sp) => ({ value: sp.id, label: sp.label })),
		[],
	);

	return (
		<div className="space-y-4">
			<div>
				<label className="block text-xs font-semibold text-[var(--ink-muted)] mb-1.5">
					Режим смены:
				</label>
				<div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
					{CHAIR_SHIFT_PRESETS.map((preset) => {
						const isSelected = selectedShiftPreset === preset.id;
						return (
							<DenteButton
								key={preset.id}
								variant={isSelected ? "primary" : "secondary"}
								size="sm"
								multiline
								onClick={() => onSelectShiftPreset(preset.id)}
								className="flex-col text-center py-2"
								data-testid={`shift-preset-${preset.id}`}
							>
								<span className="text-xs font-bold">{preset.label}</span>
								<span
									className={`text-[10px] ${
										isSelected ? "text-white/85" : "text-[var(--ink-muted)]"
									}`}
								>
									{preset.hours}
								</span>
							</DenteButton>
						);
					})}
				</div>
			</div>

			{selectedShiftPreset === "two_shifts" ? (
				<div className="space-y-3">
					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-2">
						<DenteSelect
							label="Врач на утренней смене (08:00–14:00)"
							value={selectedDoctorId}
							onChange={onSelectDoctorId}
							options={doctorOptions}
							placeholder="Выберите врача на утро"
							searchable={doctors.length > 6}
							testId="select-chair-doctor"
						/>
						{doctors.length > 1 && (
							<div className="flex flex-wrap gap-1.5" data-testid="doctor-quick-switch-pills">
								{doctors.map((d) => {
									const isSel = selectedDoctorId === d.id;
									const sName = formatDoctorShortName(d.fullName || d.name || "Врач");
									return (
										<DenteButton
											key={d.id}
											variant={isSel ? "primary" : "secondary"}
											size="sm"
											onClick={() => onSelectDoctorId(d.id)}
											data-testid={`btn-quick-select-doctor-${d.id}`}
											title={d.fullName}
											leftIcon={<User />}
										>
											{sName}
										</DenteButton>
									);
								})}
							</div>
						)}
					</div>

					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-2">
						<DenteSelect
							label="Врач на вечерней смене (14:00–20:00)"
							value={selectedEveningDoctorId}
							onChange={onSelectEveningDoctorId}
							options={doctorOptions}
							placeholder="Выберите врача на вечер"
							searchable={doctors.length > 6}
							testId="select-chair-evening-doctor"
						/>
						{doctors.length > 1 && (
							<div className="flex flex-wrap gap-1.5" data-testid="evening-doctor-quick-switch-pills">
								{doctors.map((d) => {
									const isSel = selectedEveningDoctorId === d.id;
									const sName = formatDoctorShortName(d.fullName || d.name || "Врач");
									return (
										<DenteButton
											key={d.id}
											variant={isSel ? "primary" : "secondary"}
											size="sm"
											onClick={() => onSelectEveningDoctorId(d.id)}
											data-testid={`btn-quick-select-evening-doctor-${d.id}`}
											title={d.fullName}
											leftIcon={<User />}
										>
											{sName}
										</DenteButton>
									);
								})}
							</div>
						)}
					</div>
				</div>
			) : (
				<div className="space-y-2">
					<div className="flex items-center justify-between gap-2">
						<label className="text-xs font-semibold text-[var(--ink-muted)]">
							Врач на смене:
						</label>
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={onToggleInlineDoctorForm}
							leftIcon={<UserPlus />}
							className="text-[var(--primary-text)]"
						>
							{isInlineDoctorFormOpen ? "Скрыть форму" : "+ Новый врач"}
						</DenteButton>
					</div>

					{isInlineDoctorFormOpen && (
						<div
							className="p-3 mb-2 rounded-2xl bg-[var(--paper-soft)] border border-[var(--primary)]/40 space-y-2.5 animate-in fade-in"
							data-testid="inline-quick-add-doctor-form"
						>
							<span className="text-xs font-bold text-[var(--ink)] block">
								Быстрое добавление врача:
							</span>
							<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
								<DenteInput
									placeholder="ФИО врача (например: Смирнов В.А.)"
									value={newDocName}
									onChange={(e) => onChangeNewDocName(e.target.value)}
									data-testid="inline-doctor-fullname-input"
								/>
								<DenteSelect
									value={newDocSpecialty}
									onChange={(val) => {
										const parsed = dentalSpecialtySchema.safeParse(val);
										if (parsed.success) {
											onChangeNewDocSpecialty(parsed.data);
										}
									}}
									options={specialtyOptions}
									ariaLabel="Специализация врача"
								/>
							</div>
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={onSubmitInlineDoctor}
								data-testid="inline-doctor-submit-btn"
								leftIcon={<Check />}
								className="border-[var(--primary)]/40 text-[var(--primary-text)]"
							>
								Сохранить и выбрать
							</DenteButton>
						</div>
					)}

					<DenteSelect
						value={selectedDoctorId}
						onChange={onSelectDoctorId}
						options={doctorOptions}
						placeholder="Выберите врача"
						searchable={doctors.length > 6}
						testId="select-chair-doctor"
						ariaLabel="Врач на смене"
					/>

					{doctors.length > 1 && (
						<div className="pt-1 space-y-1.5">
							<span className="text-[11px] font-semibold text-[var(--ink-muted)] block">
								Быстрый выбор врача:
							</span>
							<div className="flex flex-wrap gap-1.5" data-testid="doctor-quick-switch-pills">
								{doctors.map((d) => {
									const isSel = selectedDoctorId === d.id;
									const sName = formatDoctorShortName(d.fullName || d.name || "Врач");
									return (
										<DenteButton
											key={d.id}
											variant={isSel ? "primary" : "secondary"}
											size="sm"
											onClick={() => onSelectDoctorId(d.id)}
											data-testid={`btn-quick-select-doctor-${d.id}`}
											title={d.fullName}
											leftIcon={<User />}
										>
											{sName}
										</DenteButton>
									);
								})}
							</div>
						</div>
					)}
				</div>
			)}
		</div>
	);
};
