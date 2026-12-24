import React from "react";
import { DenteButton, ResponsiveModalSurface } from "../ui";
import { PediatricParentMemoModal } from "../pediatric";
import { PediatricResorptionTab } from "./PediatricResorptionTab";
import {
	type PediatricAgePreset,
	type PediatricMixedDentitionModalProps,
	PEDIATRIC_AGE_PRESETS,
	usePediatricModalLogic,
	PediatricModalHeader,
	PediatricQuickProtocols,
	PediatricResorptionTimeline,
	PediatricFranklSection,
} from "./pediatricModal";
import { PediatricCariogramTab } from "./PediatricCariogramTab";
import "./odontogram.css";

export type { PediatricAgePreset, PediatricMixedDentitionModalProps };
export { PEDIATRIC_AGE_PRESETS };

export const PediatricMixedDentitionModal: React.FC<PediatricMixedDentitionModalProps> = (props) => {
	const { isOpen, onClose, onApplyAgeArch, onUpdateToothResorption, onBatchUpdateResorption } = props;
	const logic = usePediatricModalLogic(props);

	if (!isOpen) return null;

	// Anti-Matryoshka (Sin 6, Mandate 8d): Render child modal sequentially (depth strictly 1).
	if (logic.isParentMemoModalOpen) {
		return (
			<PediatricParentMemoModal
				key={`memo-${props.patientId ?? "local"}-${logic.selectedAge}-${logic.franklRating}`}
				isOpen={true}
				onClose={() => logic.setIsParentMemoModalOpen(false)}
				onBack={() => logic.setIsParentMemoModalOpen(false)}
				initialFrankl={logic.franklRating}
				patientAgeYears={logic.selectedAge}
				patientId={props.patientId}
				patientName={props.patientName}
				patientPhone={props.patientPhone}
				doctorName={props.doctorName}
				clinicName={props.clinicName}
			/>
		);
	}

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Детский и сменный прикус: сроки смены и Cariogram"
			subtitle="Физиологическая резорбция корней (0–100%), эксфолиация и оценка кариесогенного риска по Douglas Bratthall (ВОЗ)"
			size="studio"
			testId="pediatric-studio-modal"
			footer={
				<div className="flex w-full items-center justify-between gap-3 text-xs sm:text-sm">
					<div className="text-xs sm:text-sm font-medium text-[var(--odontogram-ink-muted,var(--ink-muted))]">
						DENTE Dental CRM • Детский и сменный прикус
					</div>
					<div className="flex items-center gap-3">
						<DenteButton
							type="button"
							variant="secondary"
							onClick={onClose}
							className="px-5"
						>
							Отмена
						</DenteButton>
						<DenteButton
							type="button"
							variant="primary"
							onClick={onClose}
							className="px-7 shadow-md shadow-[var(--primary)]/20"
						>
							Готово
						</DenteButton>
					</div>
				</div>
			}
		>
			<div className="space-y-6">
				<PediatricModalHeader
					activeTab={logic.activeTab}
					onTabChange={logic.setActiveTab}
				/>
				<div className="space-y-6">
					<PediatricQuickProtocols
						onApplyPrimaryNorm={logic.handleApplyPrimaryNorm}
						onApplyFirstMolarNorm={logic.handleApplyFirstMolarNorm}
						onApplyEarlyMixedNorm={logic.handleApplyEarlyMixedNorm}
						onApplyPermanentNorm={logic.handleApplyPermanentNorm}
						onApplyProcedurePreset={logic.handleApplyProcedurePreset}
						onInsertCariogramToClinicalNote={logic.handleInsertCariogramToClinicalNote}
					/>

					{logic.activeTab === "timeline" && (
						<PediatricResorptionTimeline
							selectedAge={logic.selectedAge}
							onSelectAge={logic.setSelectedAge}
							timelineAnalysis={logic.timelineAnalysis}
							hasFirstPermanentMolars={logic.hasFirstPermanentMolars}
							upperRow={logic.upperRow}
							lowerRow={logic.lowerRow}
							onApplyAgeArch={onApplyAgeArch}
						/>
					)}

					{logic.activeTab === "cariogram" && (
						<PediatricCariogramTab
							cariogramInput={logic.cariogramInput}
							onCariogramInputChange={logic.setCariogramInput}
							cariogramResult={logic.cariogramResult}
							pediatricIndices={logic.pediatricIndices}
							pediatricIndicesError={logic.pediatricIndicesError}
							onRetryPediatricIndices={logic.retryPediatricIndices}
							onInsertCariogramToMedicalCard={logic.handleInsertCariogramToMedicalCard}
						/>
					)}

					{logic.activeTab === "resorption" && (
						<PediatricResorptionTab
							selectedPrimaryTooth={logic.selectedPrimaryTooth}
							onSelectPrimaryTooth={logic.setSelectedPrimaryTooth}
							selectedResorptionStage={logic.selectedResorptionStage}
							onSelectResorptionStage={logic.setSelectedResorptionStage}
							onUpdateToothResorption={onUpdateToothResorption}
							onBatchUpdateResorption={onBatchUpdateResorption}
							patientAgeYears={logic.selectedAge}
							onAgeChange={logic.setSelectedAge}
						/>
					)}

					{logic.activeTab === "frankl" && (
						<PediatricFranklSection
							rating={logic.franklRating}
							onChangeRating={logic.setFranklRating}
							onOpenParentMemo={() => logic.setIsParentMemoModalOpen(true)}
						/>
					)}
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};
