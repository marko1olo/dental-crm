/**
 * SelfCheckinSomaticSection.tsx
 * (DOMAIN: PORTAL & SELF-CHECKIN KIOSK)
 *
 * Compact 2-field health notes step for self-checkin (Mandates 8e, 8y):
 * - Optional allergies input
 * - Optional chronic conditions / pregnancy input
 * - Instant physiological norm shortcut without 50-field questionnaire theatre
 */

import React, { memo } from "react";
import { ArrowRight, Check, CheckCircle2 } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { DenteTextarea } from "../../ui/DenteTextarea";

export interface SelfCheckinSomaticSubmission {
	readonly allergies: {
		readonly hasAllergies: boolean;
		readonly details: string;
	};
	readonly chronicConditions: string;
	readonly isNorm: boolean;
}

export interface SelfCheckinSomaticSectionProps {
	readonly isNormApplied: boolean;
	readonly allergyDetails: string;
	readonly setAllergyDetails: (val: string) => void;
	readonly chronicConditions: string;
	readonly setChronicConditions: (val: string) => void;
	readonly onApplyPhysiologicalNorm: () => void;
	readonly onApplyPhysiologicalNormAndFinish: () => void;
	readonly onCompleteCheckin: () => void;
	readonly isSubmitting: boolean;
}

export const SelfCheckinSomaticSection: React.FC<SelfCheckinSomaticSectionProps> = memo(({
	isNormApplied,
	allergyDetails,
	setAllergyDetails,
	chronicConditions,
	setChronicConditions,
	onApplyPhysiologicalNorm,
	onApplyPhysiologicalNormAndFinish,
	onCompleteCheckin,
	isSubmitting,
}) => {
	return (
		<div className="selfcheckin-step-box space-y-4">
			<div
				className="selfcheckin-norm-quick-banner"
				data-testid="somatic-norm-banner"
			>
				<DenteButton
					type="button"
					variant="secondary"
					size="lg"
					fullWidth
					multiline
					clinicalAutonomy
					className="selfcheckin-btn-norm-dominant h-auto py-3 px-4 justify-start text-left"
					onClick={onApplyPhysiologicalNorm}
					data-testid="somatic-norm-dominant-btn"
					title="Отметить, что аллергий и хронических заболеваний нет"
					leftIcon={<CheckCircle2 size={22} className="selfcheckin-dominant-check-icon shrink-0" />}
				>
					<div className="selfcheckin-dominant-text-col text-left">
						<span className="selfcheckin-dominant-title block font-semibold text-base">
							Жалоб и аллергий нет
						</span>
						<span className="selfcheckin-dominant-sub block text-xs font-normal opacity-90">
							Отметить физиологическую норму и перейти к завершению
						</span>
					</div>
				</DenteButton>

				<div className="selfcheckin-norm-actions-row flex items-center gap-2 flex-wrap pt-1">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="selfcheckin-btn-norm-finish"
						onClick={onApplyPhysiologicalNormAndFinish}
						data-testid="somatic-norm-instant-finish-btn"
						title="Отметить норму и сразу получить талон"
						leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
						rightIcon={<ArrowRight className="w-3.5 h-3.5 shrink-0" />}
					>
						Всё в норме, получить талон
					</DenteButton>
					{isNormApplied && (
						<span
							className="selfcheckin-norm-applied-badge ml-auto flex items-center gap-1"
							data-testid="norm-active-pill"
						>
							<Check size={12} />
							<span>Норма отмечена</span>
						</span>
					)}
				</div>
			</div>

			<div className="space-y-3" data-testid="selfcheckin-somatic-fields">
				<DenteTextarea
					label="Аллергии на лекарства"
					rows={2}
					value={allergyDetails}
					onChange={(e) => setAllergyDetails(e.target.value)}
					placeholder="Например: пенициллин, лидокаин или оставьте пустым, если аллергий нет"
					data-testid="allergy-details-input"
				/>
				<DenteTextarea
					label="Хронические состояния"
					rows={2}
					value={chronicConditions}
					onChange={(e) => setChronicConditions(e.target.value)}
					placeholder="Например: повышенное давление, диабет, беременность, приём антикоагулянтов"
					data-testid="chronic-conditions-input"
				/>
			</div>

			<DenteButton
				type="button"
				variant="primary"
				size="lg"
				fullWidth
				clinicalAutonomy
				className={`selfcheckin-btn-submit ${isNormApplied ? "selfcheckin-btn-accent" : ""}`}
				onClick={onCompleteCheckin}
				rightIcon={!isSubmitting ? <ArrowRight className="w-4 h-4 shrink-0" /> : undefined}
				title="Завершить регистрацию и передать данные врачу"
				data-testid="somatic-complete-checkin-btn"
			>
				{isSubmitting ? "Сохраняем…" : "Завершить регистрацию"}
			</DenteButton>
		</div>
	);
});

SelfCheckinSomaticSection.displayName = "SelfCheckinSomaticSection";
