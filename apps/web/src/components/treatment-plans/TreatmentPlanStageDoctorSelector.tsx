import React from "react";
import { UserCheck, X } from "lucide-react";
import type { TreatmentPlanDoctorOption, TreatmentPlanStage } from "./types";
import { DenteButton } from "../ui/DenteButton";
import { DenteSelect } from "../ui/DenteSelect";

export interface TreatmentPlanStageDoctorSelectorProps {
	readonly stage: TreatmentPlanStage;
	readonly doctors?: readonly TreatmentPlanDoctorOption[] | undefined;
	readonly onAssignStageDoctor?: ((stage: TreatmentPlanStage, doctorId: string | null, doctorName: string | null, doctorSpecialty: string | null) => void) | undefined;
}

export const TreatmentPlanStageDoctorSelector: React.FC<TreatmentPlanStageDoctorSelectorProps> = ({
	stage,
	doctors,
	onAssignStageDoctor,
}) => {
	return (
		<div className="relative inline-flex items-center" onClick={(e) => e.stopPropagation()}>
			{stage.doctorName ? (
				<span
					className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[var(--paper-soft)] text-[var(--ink)] border border-[var(--line)] whitespace-nowrap shadow-2xs"
					data-testid={`stage-${stage.stageNumber}-doctor-badge`}
					title={`Врач этапа: ${stage.doctorName}${stage.doctorSpecialty ? ` (${stage.doctorSpecialty})` : ""}`}
				>
					<UserCheck size={11} className="text-[var(--primary)] shrink-0" />
					<span>{stage.doctorName}</span>
					{stage.doctorSpecialty && <span className="text-[10px] opacity-75 hidden sm:inline">· {stage.doctorSpecialty}</span>}
					{onAssignStageDoctor && (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={(e) => { e.stopPropagation(); onAssignStageDoctor(stage, null, null, null); }}
							className="!h-5 !w-5 !px-0 !ml-0.5 hover:!text-[var(--danger)]"
							title="Снять назначение врача с этапа"
							aria-label="Снять назначение врача с этапа"
							data-testid={`clear-stage-doctor-btn-${stage.stageNumber}`}
							leftIcon={<X className="w-3 h-3" />}
						/>
					)}
				</span>
			) : onAssignStageDoctor && doctors && doctors.length > 0 ? (
				<DenteSelect
					testId={`assign-stage-doctor-select-${stage.stageNumber}`}
					ariaLabel="Назначить специалиста на все процедуры этапа"
					placeholder="+ Врач этапа"
					value=""
					options={doctors.map((doc) => ({
						value: doc.id,
						label: `${doc.fullName}${doc.specialty ? ` (${doc.specialty})` : ""}`,
					}))}
					onChange={(docId) => {
						if (!docId) return;
						const found = doctors.find((d) => d.id === docId);
						onAssignStageDoctor(stage, docId, found?.fullName || "Врач-стоматолог", found?.specialty || (found?.role === "doctor" ? "Стоматолог" : found?.role) || null);
					}}
					className="min-w-[140px]"
				/>
			) : null}
		</div>
	);
};
