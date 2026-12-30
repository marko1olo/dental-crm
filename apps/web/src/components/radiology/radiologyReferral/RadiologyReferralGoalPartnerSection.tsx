import React from "react";
import { Building2 } from "lucide-react";
import {
	CBCT_DIAGNOSTIC_GOALS, CBCT_REFERRAL_PARTNERS,
	type CbctDiagnosticGoal, type CbctDiagnosticGoalId, type CbctScanFovProtocol,
} from "../radiologyProtocols.js";
import { DenteButton, DenteCheckbox, DenteInput } from "../../ui";

export interface RadiologyReferralGoalPartnerSectionProps {
	selectedGoalId: CbctDiagnosticGoalId; selectedPartnerId: string; diagnosisIcd10: string;
	referralNumber: string; isPregnancyExcluded: boolean; hasMetallicArtifacts: boolean;
	isTmjOpenClosedProtocol: boolean; currentFov: CbctScanFovProtocol;
	onSelectGoal: (goal: CbctDiagnosticGoal) => void; onSelectPartnerId: (id: string) => void;
	onChangeDiagnosisIcd10: (val: string) => void; onChangeReferralNumber: (val: string) => void;
	onChangePregnancy: (val: boolean) => void; onChangeMetallic: (val: boolean) => void;
	onChangeTmjProtocol: (val: boolean) => void;
}

export function RadiologyReferralGoalPartnerSection({
	selectedGoalId, selectedPartnerId, diagnosisIcd10, referralNumber,
	isPregnancyExcluded, hasMetallicArtifacts, isTmjOpenClosedProtocol, currentFov,
	onSelectGoal, onSelectPartnerId, onChangeDiagnosisIcd10, onChangeReferralNumber,
	onChangePregnancy, onChangeMetallic, onChangeTmjProtocol,
}: RadiologyReferralGoalPartnerSectionProps) {
	return (
		<>
			{/* 2. Clinical Goal Selection */}
			<div>
				<span className="text-xs font-semibold text-[var(--muted)] mb-2 block">
					2. Клиническая цель исследования:
				</span>
				<div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
					{CBCT_DIAGNOSTIC_GOALS.map((goal) => {
						const isSelected = selectedGoalId === goal.id;
						return (
							<DenteButton
								key={goal.id}
								variant="secondary"
								onClick={() => onSelectGoal(goal)}
								className={`h-auto flex-col items-start justify-start p-2.5 rounded-xl text-left gap-0 ${
									isSelected ? "bg-[var(--teal-surface)] border-[var(--primary)] text-[var(--primary-text)] font-bold shadow-sm hover:bg-[var(--teal-surface)]" : "bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)]"
								}`}
								data-testid={`referral-goal-${goal.id}`}
							>
								<div className="text-xs font-bold line-clamp-1">{goal.titleRu}</div>
								<div className="text-xs text-[var(--muted)] line-clamp-1 font-medium">{goal.shortBadge}</div>
							</DenteButton>
						);
					})}
				</div>
			</div>

			{/* 3. Destination Diagnostic Center / Partner */}
			<div>
				<span className="text-xs font-semibold text-[var(--muted)] mb-2 block">
					3. Рентген-центр назначения:
				</span>
				<div className="grid grid-cols-2 gap-2">
					{CBCT_REFERRAL_PARTNERS.map((partner) => {
						const isSelected = selectedPartnerId === partner.id;
						return (
							<DenteButton
								key={partner.id}
								variant="secondary"
								onClick={() => onSelectPartnerId(partner.id)}
								className={`h-auto justify-start p-2.5 rounded-xl text-left gap-2 ${
									isSelected ? "bg-[var(--teal-surface)] border-[var(--primary)] text-[var(--ink)] font-bold shadow-sm hover:bg-[var(--teal-surface)]" : "bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)]"
								}`}
								data-testid={`referral-partner-${partner.id}`}
								leftIcon={<Building2 className={`w-4 h-4 shrink-0 ${isSelected ? "text-[var(--primary-text)]" : "text-[var(--muted)]"}`} />}
							>
								<div className="min-w-0">
									<div className="text-xs font-bold truncate">{partner.nameRu}</div>
									<div className="text-xs text-[var(--muted)] truncate font-medium">{partner.integrationNote}</div>
								</div>
							</DenteButton>
						);
					})}
				</div>
			</div>

			{/* 5. ICD-10 & Numbers */}
			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
				<DenteInput
					id="diagnosis-icd10-input"
					label="Диагноз (МКБ-10):"
					type="text"
					value={diagnosisIcd10}
					onChange={(e) => onChangeDiagnosisIcd10(e.target.value)}
					className="font-mono font-bold text-xs"
				/>
				<DenteInput
					id="referral-number-input"
					label="Номер направления:"
					type="text"
					value={referralNumber}
					onChange={(e) => onChangeReferralNumber(e.target.value)}
					className="font-mono text-xs"
				/>
			</div>

			{/* Safety Checkboxes */}
			<div className="flex flex-wrap items-center gap-4 text-xs text-[var(--ink)]">
				<DenteCheckbox
					label="Беременность исключена"
					checked={isPregnancyExcluded}
					onCheckedChange={onChangePregnancy}
				/>
				<DenteCheckbox
					label="Металлоконструкции в полости рта"
					checked={hasMetallicArtifacts}
					onCheckedChange={onChangeMetallic}
				/>
				{currentFov.isDualPhase && (
					<DenteCheckbox
						label={<span className="font-bold text-[var(--primary-text)]">Протокол: Закрытый + Открытый рот</span>}
						checked={isTmjOpenClosedProtocol}
						onCheckedChange={onChangeTmjProtocol}
					/>
				)}
			</div>
		</>
	);
}
