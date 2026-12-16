import { CHAIR_SPECIALTY_PRESETS } from "./chairPresets";
import { DenteButton } from "../../ui";

interface QuickAddChairSpecialtyPickerProps {
	selectedSpecialty: string;
	setSelectedSpecialty: (id: string) => void;
}

export function QuickAddChairSpecialtyPicker({
	selectedSpecialty,
	setSelectedSpecialty,
}: QuickAddChairSpecialtyPickerProps) {
	return (
		<div className="space-y-1.5">
			<label
				htmlFor="chair-specialty-presets"
				className="block text-xs font-semibold text-[var(--ink,#0f172a)] mb-1"
			>
				Специализация установки
			</label>
			<div id="chair-specialty-presets" className="grid grid-cols-2 sm:grid-cols-3 gap-2">
				{CHAIR_SPECIALTY_PRESETS.map((spec) => (
					<DenteButton
						key={spec.id}
						type="button"
						variant="secondary"
						size="sm"
						multiline
						data-testid={`quick-add-chair-spec-${spec.id}`}
						onClick={() => setSelectedSpecialty(spec.id)}
						style={{ minHeight: "44px" }}
						className={`min-h-[44px] justify-start rounded-xl text-left ${
							selectedSpecialty === spec.id
								? "border-[var(--teal,#0d9488)] bg-[var(--teal-soft,#f0fdfa)] shadow-xs"
								: "hover:bg-[var(--paper-soft,#f8fafc)]"
						}`}
					>
						<span className="text-xs font-semibold text-[var(--ink,#0f172a)]">{spec.label}</span>
					</DenteButton>
				))}
			</div>
		</div>
	);
}
