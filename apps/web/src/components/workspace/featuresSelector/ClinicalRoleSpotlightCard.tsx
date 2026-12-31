import React from "react";
import { CheckCircle2, XCircle, Zap } from "lucide-react";
import type { DoctorSpecialtyKey } from "../../../store/doctorPreferencesStore";
import { DenteButton } from "../../ui/DenteButton";
import type { ClinicalRolePreset } from "../workspaceRolePresetTypes";

export interface ClinicalRoleSpotlightCardProps {
	readonly activePreset: ClinicalRolePreset;
	readonly currentDoctorSpecialty?: DoctorSpecialtyKey | null | undefined;
	readonly applyingPreset: boolean;
	readonly presetFeedback: string | null;
	readonly failureText?: string | null | undefined;
	readonly onApplyPreset: (preset: ClinicalRolePreset) => void;
}

export function ClinicalRoleSpotlightCard({
	activePreset,
	currentDoctorSpecialty,
	applyingPreset,
	presetFeedback,
	failureText,
	onApplyPreset,
}: ClinicalRoleSpotlightCardProps) {
	return (
		<div
			className="p-4 rounded-xl border transition-all bg-[var(--paper)] shadow-xs"
			style={{ borderColor: `${activePreset.color}66` }}
			data-testid="clinical-role-spotlight-card"
		>
			<div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-3">
				<div>
					<div className="flex items-center gap-2 mb-1 flex-wrap">
						<span
							className="text-xs font-bold px-2 py-0.5 rounded-full"
							style={{
								background: `${activePreset.color}20`,
								color: activePreset.color,
							}}
						>
							{activePreset.badge}
						</span>
						<h4 className="text-base font-bold text-[var(--ink)] m-0">
							{activePreset.title}
						</h4>
						{currentDoctorSpecialty === activePreset.key && (
							<span className="text-xs text-[var(--ok-fg)] font-semibold flex items-center gap-1">
								<CheckCircle2 size={13} className="shrink-0 text-current" /> Активна
							</span>
						)}
					</div>
					<p className="m-0 text-xs text-[var(--ink-2)] leading-relaxed max-w-2xl">
						{activePreset.description}
					</p>
					<p className="m-0 mt-1.5 text-xs text-[var(--muted)] italic">
						Фокус: {activePreset.clinicalFocus}
					</p>
				</div>

				<DenteButton
					type="button"
					variant="primary"
					size="lg"
					loading={applyingPreset}
					leftIcon={<Zap size={16} className="shrink-0 text-current" />}
					data-testid="apply-clinical-role-preset-btn"
					onClick={() => onApplyPreset(activePreset)}
					className="shrink-0 self-start sm:self-center"
					style={{ minHeight: "44px" }}
				>
					<span className="text-xs font-bold">Применить профиль: {activePreset.shortTitle}</span>
				</DenteButton>
			</div>

			{presetFeedback && (
				<div
					data-testid="role-preset-feedback"
					className="p-2 px-3 rounded-lg bg-[var(--ok-bg)] border border-[var(--ok-border)] text-xs text-[var(--ok-fg)] flex items-center gap-2 font-medium"
				>
					<CheckCircle2 size={14} className="shrink-0 text-current" />
					<span>{presetFeedback}</span>
				</div>
			)}

			{failureText && (
				<div
					role="alert"
					className="p-2 px-3 rounded-lg bg-[var(--bad-bg)] border border-[var(--bad-line)] text-xs text-[var(--bad-fg)] flex items-center gap-2 font-medium"
				>
					<XCircle size={14} className="shrink-0 text-current" />
					<span>{failureText}</span>
				</div>
			)}
		</div>
	);
}
