import React, { useMemo } from "react";
import { HeartPulse, ShieldCheck } from "lucide-react";
import {
	DEFAULT_SOMATIC_HEALTHY_NORM,
	evaluatePatientSafetyFlags,
	type PatientClinicalSafetyProfile,
	type PatientSafetyEvaluationResult,
} from "../../safetyMath";
import { SomaticAnamnesisCard } from "../../../clinical/SomaticAnamnesisCard";
import { DenteButton, DenteTextarea } from "../../../ui";
import { SafetyStatusBadge } from "./SafetyStatusBadge";
import { AllergyChipsGrid } from "./AllergyChipsGrid";
import type { PatientSafetyBannerProps } from "./types";
import { PatientSafetyBannerCompact } from "./PatientSafetyBannerCompact";

export interface PatientSafetyBannerFullProps {
	currentProfile: PatientClinicalSafetyProfile;
	safetyEvaluation: PatientSafetyEvaluationResult;
	disabled?: boolean;
	patientId?: string | null | undefined;
	patientName?: string | null | undefined;
	handleApplyNormAction: () => void;
	onToggleAllergy: (field: "hasPenicillinAllergy" | "hasNsaidAllergy" | "hasLatexAllergy") => void;
	onApplySomaticNorm?: (() => void) | undefined;
	onUpdateSafetyProfile?: ((profile: PatientClinicalSafetyProfile) => void) | undefined;
}

export const PatientSafetyBannerFull: React.FC<PatientSafetyBannerFullProps> = ({
	currentProfile, safetyEvaluation, disabled = false, patientId, patientName,
	handleApplyNormAction, onToggleAllergy, onApplySomaticNorm, onUpdateSafetyProfile,
}) => {
	return (
		<div className="flex flex-col gap-5 p-4 sm:p-5 bg-[var(--paper)] rounded-2xl border border-[var(--glass-border)] shadow-xs">
			<div className="flex items-center justify-between pb-3 border-b border-[var(--glass-border)] flex-wrap gap-2">
				<div className="flex items-center gap-2.5">
					<div className="w-7 h-7 rounded-lg bg-rose-500/10 text-rose-600 flex items-center justify-center shrink-0">
						<HeartPulse className="w-4 h-4" />
					</div>
					<div>
						<h3 className="text-sm font-black m-0 text-[var(--ink)]">
							Медицинский статус, соматика и аллергологический анамнез
						</h3>
						<p className="text-[11px] text-[var(--muted)] m-0">
							Клинические стоп-факторы, аллергии на медикаменты и оценка анестезиологического риска
						</p>
					</div>
				</div>

				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					data-testid="btn-somatic-healthy-norm"
					onClick={handleApplyNormAction}
					disabled={disabled}
					className="max-sm:min-h-[44px] shadow-xs shrink-0 select-none"
					title="Зафиксировать физиологическую норму: соматически здоров"
					leftIcon={<ShieldCheck className="w-4 h-4 shrink-0" />}
				>
					<span>Норма</span>
				</DenteButton>
			</div>

			<div className="p-4 bg-[var(--paper-soft)] rounded-xl border border-[var(--glass-border)] flex flex-col gap-3">
				<div className="flex items-center justify-between gap-2 flex-wrap">
					<div className="flex items-center gap-2">
						<HeartPulse className="w-4 h-4 text-[var(--teal,var(--brand-primary))]" />
						<span className="font-bold text-xs text-[var(--ink)]">Аллергологический статус и стоп-факторы:</span>
					</div>
					<SafetyStatusBadge evaluation={safetyEvaluation} />
				</div>

				<AllergyChipsGrid currentProfile={currentProfile} disabled={disabled} onToggleAllergy={onToggleAllergy} variant="full" />

				<div className="mt-1">
					<DenteTextarea
						label="Соматический анамнез:"
						className="text-xs"
						rows={2}
						value={currentProfile.customChronicNotes ?? ""}
						onChange={(e) => onUpdateSafetyProfile?.({ ...currentProfile, customChronicNotes: e.target.value })}
						placeholder="Соматически здоров. Аллергический статус не отягощен..."
						disabled={disabled}
						data-testid="textarea-somatic-notes"
					/>
				</div>
			</div>

			<div className="pt-2">
				<SomaticAnamnesisCard
					initialProfile={currentProfile} patientId={patientId || undefined} patientName={patientName || undefined}
					onApplyNorm={(normProfile) => { onUpdateSafetyProfile?.(normProfile); onApplySomaticNorm?.(); }}
					onSave={(updatedProfile) => onUpdateSafetyProfile?.(updatedProfile)}
				/>
			</div>
		</div>
	);
};

export function applyPatientSomaticHealthyNorm({
	disabled = false,
	onApplySomaticNorm,
	onUpdateSafetyProfile,
}: {
	disabled?: boolean | undefined;
	onApplySomaticNorm?: (() => void) | undefined;
	onUpdateSafetyProfile?: ((profile: PatientClinicalSafetyProfile) => void) | undefined;
}): boolean {
	if (disabled) return false;
	if (onApplySomaticNorm) {
		onApplySomaticNorm();
		return true;
	}
	if (onUpdateSafetyProfile) {
		onUpdateSafetyProfile({
			...DEFAULT_SOMATIC_HEALTHY_NORM,
			customChronicNotes:
				"Соматически здоров. Аллергоанамнез не отягощен. Инфекционные заболевания отрицает. Физиологическая норма.",
		});
		return true;
	}
	return false;
}

export const PatientSafetyBanner: React.FC<PatientSafetyBannerProps> = React.memo(
	function PatientSafetyBanner({
		currentProfile,
		disabled = false,
		mode = "compact",
		patientId,
		patientName,
		onToggleAllergy,
		onApplySomaticNorm,
		onUpdateSafetyProfile,
	}) {
		const safetyEvaluation = useMemo(() => {
			return evaluatePatientSafetyFlags(currentProfile);
		}, [currentProfile]);

		// 1-Click physiological norm CTA: data-testid="btn-somatic-healthy-norm"
		const handleApplyNormAction = () => {
			applyPatientSomaticHealthyNorm({
				disabled,
				onApplySomaticNorm,
				onUpdateSafetyProfile,
			});
		};

		if (mode === "full") {
			return (
				<PatientSafetyBannerFull
					currentProfile={currentProfile}
					safetyEvaluation={safetyEvaluation}
					disabled={disabled}
					patientId={patientId}
					patientName={patientName}
					handleApplyNormAction={handleApplyNormAction}
					onToggleAllergy={onToggleAllergy}
					onApplySomaticNorm={onApplySomaticNorm}
					onUpdateSafetyProfile={onUpdateSafetyProfile}
				/>
			);
		}

		return (
			<PatientSafetyBannerCompact
				currentProfile={currentProfile}
				safetyEvaluation={safetyEvaluation}
				disabled={disabled}
				handleApplyNormAction={handleApplyNormAction}
				onToggleAllergy={onToggleAllergy}
			/>
		);
	},
);

export default PatientSafetyBanner;
