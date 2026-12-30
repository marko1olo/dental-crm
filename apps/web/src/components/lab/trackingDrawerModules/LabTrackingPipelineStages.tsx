import React from "react";
import { Check } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import { type LabOrderStageKey, LAB_ORDER_STAGES, CANONICAL_5_CLINICAL_LAB_STATUSES, mapTo5StageLabStatus } from "../labMath";

export interface LabTrackingPipelineStagesProps {
	activeStage: LabOrderStageKey;
	currentStageIndex: number;
	handleAdvanceStage: (targetStage?: LabOrderStageKey) => Promise<void> | void;
}

export function LabTrackingPipelineStages({
	activeStage, currentStageIndex, handleAdvanceStage,
}: LabTrackingPipelineStagesProps): React.JSX.Element {
	return (
		<div className="space-y-3">
			<div className="flex items-center justify-between">
				<label className="text-sm font-bold text-[var(--ink)]">Клинические статусы наряда ЗТЛ</label>
				<span className="text-xs text-[var(--ink-muted)]">
					{currentStageIndex >= 0 ? `Этап ${currentStageIndex + 1} из ${LAB_ORDER_STAGES.length}` : "Выберите статус"}
				</span>
			</div>

			<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2" data-testid="lab-drawer-5stage-stepper">
				<div className="text-[11px] font-bold text-[var(--ink-muted)] flex justify-between">
					<span>5 этапов клинического трекинга</span>
					<span className="text-[10px] text-[var(--ink-muted)] font-medium">Стандарт лаборатории</span>
				</div>
				<div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 text-center">
					{CANONICAL_5_CLINICAL_LAB_STATUSES.map((item) => {
						const mappedCurrent = mapTo5StageLabStatus(activeStage);
						const isCurrent = mappedCurrent === item.id;
						const currentStep = CANONICAL_5_CLINICAL_LAB_STATUSES.find((s) => s.id === mappedCurrent)?.step ?? 1;
						const isPassed = currentStep >= item.step;

						return (
							<DenteButton
								key={item.id}
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => {
									handleAdvanceStage(item.id);
								}}
								className={`p-2 sm:p-1.5 min-h-[44px] sm:min-h-[38px] h-auto flex-col justify-center ${
									item.step === 5 ? "col-span-2 sm:col-span-1" : ""
								} ${isCurrent ? "bg-[var(--primary)] text-[var(--primary-fg)] border-[var(--primary)] font-bold ring-1 ring-[var(--primary)]" : isPassed ? "bg-[var(--teal-soft)] border-[var(--primary)]/30 text-[var(--primary-text)] font-semibold" : ""}`}
								data-testid={`drawer-5stage-step-${item.id}`}
								title={item.descRu}
							>
								<div className="text-[9px] font-bold">Эт. {item.step}</div>
								<div className="text-[11px] font-bold truncate">{item.shortLabelRu}</div>
							</DenteButton>
						);
					})}
				</div>
			</div>

			<div className="space-y-2">
				{LAB_ORDER_STAGES.map((stage, idx) => {
					const isCurrent = activeStage === stage.id;
					const isPassed = currentStageIndex > idx;

					return (
						<DenteButton
							key={stage.id}
							type="button"
							variant="secondary"
							size="lg"
							fullWidth
							onClick={() => handleAdvanceStage(stage.id)}
							className={`min-h-[48px] h-auto p-3 text-left justify-between gap-3 ${
								isCurrent ? `${stage.color} ring-2 ring-[var(--primary)]/30 shadow-md font-bold` : isPassed ? "bg-[var(--paper-soft)]" : "opacity-60 hover:opacity-100"
							}`}
						>
							<div className="flex items-center gap-3 min-w-0 flex-1">
								<div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${isPassed || isCurrent ? "bg-[var(--primary)] text-[var(--primary-fg)]" : "bg-[var(--line)] text-[var(--ink-muted)]"}`}>
									{isPassed ? <Check className="w-4 h-4" /> : stage.step}
								</div>
								<div className="min-w-0 flex-1 whitespace-normal">
									<div className="text-xs sm:text-sm font-bold text-[var(--ink)]">{stage.name}</div>
									<div className="text-xs text-[var(--ink-muted)] whitespace-normal break-words">{stage.desc}</div>
								</div>
							</div>
							{isCurrent && <span className="px-2.5 py-1 text-xs font-bold rounded-lg bg-[var(--primary)] text-[var(--primary-fg)] shadow-sm flex-shrink-0">Текущий</span>}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
}
