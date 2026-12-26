import { Stethoscope } from "lucide-react";
import React from "react";
import { DenteCheckbox, DenteSelect } from "../../ui";
import type { PublicBookingWidgetConfig } from "./bookingConfigTypes";

interface Props {
	config: PublicBookingWidgetConfig;
	onChange: (updated: PublicBookingWidgetConfig) => void;
}

export const BookingDoctorsAndServicesCard: React.FC<Props> = ({ config, onChange }) => {
	const update = (partial: Partial<PublicBookingWidgetConfig>) => onChange({ ...config, ...partial });

	return (
		<div className="p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-card)] space-y-4">
			<div className="flex items-center gap-2">
				<Stethoscope size={18} className="text-[var(--teal)]" />
				<h4 className="m-0 text-sm font-semibold text-[var(--ink)]">Врачи и услуги для записи</h4>
			</div>

			<div className="space-y-3">
				<DenteCheckbox
					checked={config.onlyDoctorsWithActiveShifts}
					onCheckedChange={(checked) => update({ onlyDoctorsWithActiveShifts: checked })}
					label="Показывать только врачей с открытыми сменами в расписании"
				/>

				<DenteCheckbox
					checked={config.showDoctorExperience}
					onCheckedChange={(checked) => update({ showDoctorExperience: checked })}
					label="Отображать стаж и специализацию врача"
				/>

				<DenteCheckbox
					checked={config.showDoctorPhoto}
					onCheckedChange={(checked) => update({ showDoctorPhoto: checked })}
					label="Показывать фотографию врача в списке"
				/>

				<div className="grid grid-cols-1 xl:grid-cols-2 gap-3 pt-2 border-t border-[var(--line-subtle)]">
					<DenteSelect
						label="Доступные услуги для записи"
						value={config.allowedServicesMode}
						onChange={(val) => {
							if (val === "consultations_only" || val === "basic_treatments" || val === "all_services") {
								update({ allowedServicesMode: val });
							}
						}}
						options={[
							{ value: "consultations_only", label: "Консультации" },
							{ value: "basic_treatments", label: "Гигиена и терапия" },
							{ value: "all_services", label: "Все услуги прейскуранта" },
						]}
					/>

					<DenteSelect
						label="Длительность слота визита"
						value={String(config.slotDurationMinutes)}
						onChange={(val) => update({ slotDurationMinutes: Number(val) })}
						options={[
							{ value: "30", label: "30 минут" },
							{ value: "45", label: "45 минут" },
							{ value: "60", label: "60 минут (1 час)" },
						]}
					/>
				</div>
			</div>
		</div>
	);
};
