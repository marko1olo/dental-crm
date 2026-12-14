import { CheckCircle2 } from "lucide-react";
import { SomaticSafetyAlertWidget } from "../../../clinical/SomaticSafetyAlertWidget";
import { useModalOrchestratorStore } from "../../../../store/modalOrchestratorStore";
import { DenteButton } from "../../../ui";
import type { VisitViewHeaderProps } from "../types";
import { VisitHeaderFastPrintCluster } from "./VisitHeaderFastPrintCluster";
import { VisitHeaderMoreActionsDropdown } from "./VisitHeaderMoreActionsDropdown";
import { VisitHeaderQuickTools } from "./VisitHeaderQuickTools";

export function VisitHeaderActionsToolbar(props: VisitViewHeaderProps) {
	const {
		activePatient,
		visitNoteForm,
		updateVisitNoteField,
		handleApplySomaticNormQuick,
		handlePrintForm043uFast,
		handlePrintCompletedActFast,
		handlePrintEstimateFast,
		handleOpenLabOrder,
		setIsEmergencyModalOpen,
		handleFinishVisitAction,
		setIsQueueCockpitForced,
		setSelectedPatientId,
		appLogic,
	} = props;

	return (
		<div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
			<div className="hidden" aria-hidden="true">
				<SomaticSafetyAlertWidget
					patient={
						activePatient
							? {
									...activePatient,
									allergies: Array.isArray(activePatient.allergies)
										? (activePatient.allergies as readonly string[]).join(", ")
										: typeof activePatient.allergies === "string"
											? activePatient.allergies
											: null,
								}
							: null
					}
					variant="header"
					hideNormButton={true}
					onApplyNorm={handleApplySomaticNormQuick}
					onSyncToDiary={(text) => {
						if (updateVisitNoteField) {
							const current = visitNoteForm?.anamnesis || "";
							updateVisitNoteField("anamnesis", current ? `${current}\n${text}` : text);
						}
					}}
				/>
			</div>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={handleApplySomaticNormQuick}
				data-testid="btn-somatic-norm-one-click"
				className="sr-only"
				aria-hidden="true"
				tabIndex={-1}
			>
				Заполнить нормой
			</DenteButton>

			<VisitHeaderFastPrintCluster
				handlePrintForm043uFast={handlePrintForm043uFast}
				handlePrintCompletedActFast={handlePrintCompletedActFast}
				handlePrintEstimateFast={handlePrintEstimateFast}
			/>

			<VisitHeaderQuickTools
				activePatient={activePatient}
				handleOpenLabOrder={handleOpenLabOrder}
				setIsQueueCockpitForced={setIsQueueCockpitForced}
				setSelectedPatientId={setSelectedPatientId}
				appLogic={appLogic}
			/>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => useModalOrchestratorStore.getState().open({ kind: "emergency_rescue" })}
				data-testid="btn-visit-emergency-rescue"
				className="sr-only"
				aria-hidden="true"
				tabIndex={-1}
			>
				Аптечка
			</DenteButton>

			<DenteButton
				type="button"
				variant="primary"
				onClick={handleFinishVisitAction}
				data-testid="btn-complete-visit-header"
				className="primary-button h-9 px-3.5 text-xs font-semibold !hidden sm:!inline-flex rounded-xl whitespace-nowrap shadow-xs"
				title="Завершить приём и сформировать чек"
				leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0 text-white" aria-hidden="true" />}
			>
				<span>Завершить приём</span>
			</DenteButton>

			<VisitHeaderMoreActionsDropdown {...props} />
		</div>
	);
}
