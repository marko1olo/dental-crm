import React from "react";
import type { DoctorSpecialtyKey } from "../../../store/doctorPreferencesStore";
import { DenteButton } from "../../ui/DenteButton";
import type { ClinicalRolePreset } from "../workspaceRolePresetTypes";

export interface ClinicalRoleSelectorBarProps {
	readonly presets: readonly ClinicalRolePreset[];
	readonly selectedRoleKey: DoctorSpecialtyKey;
	readonly currentDoctorSpecialty?: DoctorSpecialtyKey | null | undefined;
	readonly onSelectRole: (roleKey: DoctorSpecialtyKey) => void;
}

export function ClinicalRoleSelectorBar({
	presets,
	selectedRoleKey,
	currentDoctorSpecialty,
	onSelectRole,
}: ClinicalRoleSelectorBarProps) {
	return (
		<div
			className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-1.5 p-1.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]"
			data-testid="clinical-role-selector-bar"
			role="tablist"
			aria-label="Выбор клинической специализации врача"
		>
			{presets.map((preset) => {
				const isSelected = selectedRoleKey === preset.key;
				const isCurrentDoctorRole = currentDoctorSpecialty === preset.key;
				return (
					<DenteButton
						key={preset.key}
						type="button"
						variant={isSelected ? "secondary" : "ghost"}
						size="sm"
						multiline
						role="tab"
						aria-selected={isSelected}
						data-testid={`clinical-role-btn-${preset.key}`}
						onClick={() => onSelectRole(preset.key)}
						className="flex-col sm:flex-row tracking-tight select-none"
						style={{ minHeight: "44px" }}
					>
						<span className="inline-flex flex-col sm:flex-row items-center justify-center gap-1">
							<span
								className="w-2 h-2 rounded-full shrink-0"
								style={{
									background: preset.color,
									boxShadow: isSelected ? `0 0 8px 1px ${preset.color}` : "none",
								}}
								aria-hidden="true"
							/>
							<span
								className="whitespace-nowrap"
								style={{ fontWeight: isSelected ? 700 : 600 }}
							>
								{preset.shortTitle}
							</span>
							{isCurrentDoctorRole && (
								<span
									className="text-[10px] px-1 rounded bg-[var(--teal-soft)] text-[var(--primary-text)] font-bold shrink-0"
									title="Текущая роль в профиле врача"
								>
									✓
								</span>
							)}
						</span>
					</DenteButton>
				);
			})}
		</div>
	);
}
