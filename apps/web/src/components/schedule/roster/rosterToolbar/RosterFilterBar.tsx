/**
 * DENTE Dental CRM — Doctor Shift Roster Filter Bar
 * Layer 4: Presentation Subcomponent (RosterFilterBar)
 * Filters: Chairs, Doctors, Specialties (Therapist, Orthopedist, Surgeon)
 */

import React, { useMemo } from "react";
import { DenteSelect } from "../../../ui";
import type { RosterFilterBarProps } from "./types";

const SPECIALTY_OPTIONS = [
	{ value: "all", label: "Все специальности" },
	{ value: "therapist", label: "Терапевт" },
	{ value: "orthopedist", label: "Ортопед" },
	{ value: "surgeon", label: "Хирург" },
	{ value: "orthodontist", label: "Ортодонт" },
	{ value: "hygienist", label: "Гигиенист" },
];

export const RosterFilterBar: React.FC<RosterFilterBarProps> = React.memo(
	function RosterFilterBar({
		doctors,
		allChairs,
		selectedDoctorId,
		onSelectDoctorId,
		selectedChairKey,
		onSelectChairKey,
		hasTemplateHandler,
		specialtyFilter,
		onSelectSpecialty,
	}) {
		const doctorOptions = useMemo(
			() => doctors.map((d) => ({ value: d.id, label: d.shortName || d.fullName })),
			[doctors],
		);

		const chairOptions = useMemo(
			() =>
				allChairs.map((ch) => ({
					value: `${ch.cabinetId}:::${ch.chairId}`,
					label: `${ch.cabinetName} — ${ch.chairName}`,
				})),
			[allChairs],
		);

		if (!hasTemplateHandler) {
			return null;
		}

		return (
			<div className="inline-flex flex-wrap items-center gap-2 border-l border-[var(--line)] pl-3 ml-1">
				{specialtyFilter !== undefined && onSelectSpecialty && (
					<>
						<span className="text-xs font-semibold text-[var(--ink-muted)]">
							Специальность:
						</span>
						<DenteSelect
							value={specialtyFilter}
							onChange={onSelectSpecialty}
							options={SPECIALTY_OPTIONS}
							ariaLabel="Фильтр врачей по специальности"
							className="w-40"
						/>
					</>
				)}

				<span className="text-xs font-semibold text-[var(--ink-muted)]">Врач:</span>
				<DenteSelect
					testId="toolbar-doctor-select"
					value={selectedDoctorId}
					onChange={onSelectDoctorId}
					options={doctorOptions}
					ariaLabel="Выбрать врача для шаблона закрепления"
					className="w-40"
				/>

				<span className="text-xs font-semibold text-[var(--ink-muted)] ml-1">
					Кресло:
				</span>
				<DenteSelect
					testId="toolbar-chair-select"
					value={selectedChairKey}
					onChange={onSelectChairKey}
					options={chairOptions}
					ariaLabel="Выбрать кресло и кабинет"
					className="w-48"
				/>
			</div>
		);
	},
);
