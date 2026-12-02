import { CABINET_READINESS_PRESETS, type DentalAppointmentType } from "@dental/shared";
import React from "react";
import { DenteButton, DenteCard, DenteSelect } from "../../ui/index.js";

interface CabinetProfileSelectorsProps {
	selectedCabinet: string;
	setSelectedCabinet: (cab: string) => void;
	selectedProfile: DentalAppointmentType;
	setSelectedProfile: (prof: DentalAppointmentType) => void;
	setExposureMinutes: (min: number) => void;
}

export function CabinetProfileSelectors({
	selectedCabinet,
	setSelectedCabinet,
	selectedProfile,
	setSelectedProfile,
	setExposureMinutes,
}: CabinetProfileSelectorsProps) {
	return (
		<DenteCard padding="sm" className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-[var(--paper-soft)] mb-4">
			<DenteSelect
				label="Стоматологический кабинет"
				value={selectedCabinet}
				onChange={setSelectedCabinet}
				options={[
					{ value: "Кабинет № 1", label: "Кабинет № 1 (Терапия и эндодонтия)" },
					{ value: "Кабинет № 2", label: "Кабинет № 2 (Терапия и ортопедия)" },
					{ value: "Хирургический кабинет", label: "Хирургический кабинет (Операционная)" },
					{ value: "Детский кабинет", label: "Детский кабинет" },
					{ value: "Ортодонтический кабинет", label: "Ортодонтический кабинет" },
				]}
			/>

			<div>
				<label className="text-xs font-semibold text-[var(--ink)] block mb-1.5">
					Профиль приёма и специализация
				</label>
				<div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
					{CABINET_READINESS_PRESETS.map((p) => {
						const isSelected = selectedProfile === p.type;
						return (
							<DenteButton
								key={p.type}
								type="button"
								variant="secondary"
								size="md"
								onClick={() => {
									setSelectedProfile(p.type);
									setExposureMinutes(p.minExposureMinutes);
								}}
								className={
									isSelected
										? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)] font-semibold"
										: ""
								}
							>
								{p.shortLabelRu}
							</DenteButton>
						);
					})}
				</div>
			</div>
		</DenteCard>
	);
}
