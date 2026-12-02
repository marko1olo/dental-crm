import { Activity, Check } from "lucide-react";
import React from "react";
import type { PatientClinicalSafetyProfile } from "../../patients/safetyMath";
import { DenteButton, DenteSegmented } from "../../ui";

export interface SomaticConditionsSectionProps {
	readonly profile: PatientClinicalSafetyProfile;
	readonly setProfile: React.Dispatch<React.SetStateAction<PatientClinicalSafetyProfile>>;
	readonly onToggle: (key: keyof PatientClinicalSafetyProfile) => void;
}

export const SomaticConditionsSection: React.FC<SomaticConditionsSectionProps> = ({
	profile,
	setProfile,
	onToggle,
}) => {
	const isPregnancyActive = profile.pregnancyTrimester !== "none";

	return (
		<div className="space-y-2">
			<span className="text-xs font-semibold text-[var(--ink-muted)] flex items-center gap-1.5">
				<Activity className="w-3.5 h-3.5 text-[var(--primary-text,var(--accent-text))]" aria-hidden="true" />
				Диабет, астма, беременность
			</span>
			<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					data-testid="toggle-diabetes"
					onClick={() => onToggle("hasDiabetesMellitus")}
					className={`!w-full !justify-start min-w-0 gap-2 !px-2.5 text-xs font-medium text-left ${
						profile.hasDiabetesMellitus
							? "!bg-[var(--warning-soft)] !border-[var(--warning)] !text-[var(--ink)]"
							: "!bg-[var(--paper)] !border-[var(--line)] !text-[var(--ink)]"
					}`}
					title="Сахарный диабет (риск замедленной эпителизации и инфекций)"
				>
					<div
						className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
							profile.hasDiabetesMellitus
								? "bg-[var(--warning)] border-[var(--warning)] text-white"
								: "border-[var(--line-strong)]"
						}`}
					>
						{profile.hasDiabetesMellitus ? <Check className="w-3 h-3" /> : null}
					</div>
					<span className="truncate min-w-0">Сахарный диабет</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					data-testid="toggle-asthma"
					onClick={() => onToggle("hasBronchialAsthma")}
					className={`!w-full !justify-start min-w-0 gap-2 !px-2.5 text-xs font-medium text-left ${
						profile.hasBronchialAsthma
							? "!bg-[var(--warning-soft)] !border-[var(--warning)] !text-[var(--ink)]"
							: "!bg-[var(--paper)] !border-[var(--line)] !text-[var(--ink)]"
					}`}
					title="Бронхиальная астма (наличие ингалятора у пациента обязательно)"
				>
					<div
						className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
							profile.hasBronchialAsthma
								? "bg-[var(--warning)] border-[var(--warning)] text-white"
								: "border-[var(--line-strong)]"
						}`}
					>
						{profile.hasBronchialAsthma ? <Check className="w-3 h-3" /> : null}
					</div>
					<span className="truncate min-w-0">Бронхиальная астма</span>
				</DenteButton>

				<div
					data-testid="toggle-pregnancy"
					className="flex flex-col gap-1.5 p-2 rounded-xl border border-[var(--line)] bg-[var(--paper)] justify-between"
				>
					<div className="flex items-center justify-between gap-1">
						<span className="text-xs font-medium text-[var(--ink)] truncate">Беременность:</span>
						{isPregnancyActive ? (
							<span className="text-xs font-semibold text-[var(--primary-text,var(--accent-text))] px-1.5 py-0.5 rounded-md bg-[var(--paper-soft)] border border-[var(--line)]">
								{profile.pregnancyTrimester === "trimester_1" ? "1-й трим." : profile.pregnancyTrimester === "trimester_2" ? "2-й трим." : "3-й трим."}
							</span>
						) : (
							<span className="text-xs text-[var(--ink-muted)]">Нет</span>
						)}
					</div>
					<DenteSegmented
						size="sm"
						fullWidth
						value={profile.pregnancyTrimester}
						onChange={(nextVal) =>
							setProfile((prev) => ({
								...prev,
								pregnancyTrimester: nextVal,
							}))
						}
						ariaLabel="Триместр беременности"
						options={[
							{ value: "none", label: "Нет" },
							{ value: "trimester_1", label: "1-й" },
							{ value: "trimester_2", label: "2-й" },
							{ value: "trimester_3", label: "3-й" },
						]}
					/>
				</div>
			</div>
		</div>
	);
};
