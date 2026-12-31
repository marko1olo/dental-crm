import { Check, Clock } from "lucide-react";
import React from "react";
import { showToast } from "../../GlobalToast";
import { DURATION_PRESETS, useDoctorPreferencesStore } from "../../../store/doctorPreferencesStore";
import { DenteButton } from "../../ui";

export function DoctorVisitDurationCard() {
	const defaultVisitDuration = useDoctorPreferencesStore((s) => s.preferences.defaultVisitDuration);
	const updatePreferences = useDoctorPreferencesStore((s) => s.updatePreferences);

	const handleDurationSelect = (mins: 15 | 30 | 45 | 60 | 90 | 120) => {
		updatePreferences({ defaultVisitDuration: mins });
		showToast(`Длительность приёма по умолчанию: ${mins} мин`, "success");
	};

	return (
		<div className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2">
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
				<label className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
					<Clock size={15} className="text-[var(--teal-text)] shrink-0" />
					<span>Длительность приёма по умолчанию</span>
				</label>
				<span className="text-[11px] font-medium text-[var(--muted)]">
					Подставляется в расписание и бронирование
				</span>
			</div>
			<div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
				{DURATION_PRESETS.map((mins) => {
					const isSelected = defaultVisitDuration === mins;
					return (
						<DenteButton
							key={mins}
							type="button"
							size="sm"
							variant="secondary"
							aria-pressed={isSelected}
							onClick={() => handleDurationSelect(mins)}
							className={`h-11 min-h-[44px] md:h-9 md:min-h-[36px] max-md:px-2.5 max-md:text-xs whitespace-nowrap ${
								isSelected
									? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-bold"
									: "bg-[var(--paper-card)] text-[var(--ink)] font-medium"
							}`}
							rightIcon={isSelected ? <Check size={13} className="stroke-[3] text-[var(--primary-text)]" /> : undefined}
						>
							<span>{mins} мин</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
}
