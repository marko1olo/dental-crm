import React from "react";
import { PulsingHaloAnchor, SpotlightOverlay } from "../../tutorial";
import { ResponsiveModalSurface } from "../../ui/ResponsiveModalSurface";
import { DenteButton } from "../../ui/DenteButton";
import { DenteSelect } from "../../ui/DenteSelect";
import { CLINICAL_QUEST_TRACKS } from "../trainingTourModules/questCatalogTracks";
import { TrainingTourTargetBeacon } from "../trainingTourModules/TrainingTourTargetBeacon";
import { TrainingTourStepTooltip } from "../trainingTourModules/TrainingTourStepTooltip";
import { useDoctorTourState, type UseDoctorTourStateParams } from "./useDoctorTourState";

export type DoctorClinicalTrainingTourProps = UseDoctorTourStateParams;

export const DoctorClinicalTrainingTour: React.FC<DoctorClinicalTrainingTourProps> = React.memo(
	(props) => {
		const state = useDoctorTourState(props);

		if (!state.isOpen) {
			return null;
		}

		if (state.isMobileViewport) {
			const isLastStep = state.currentStepIndex >= state.activeTrack.steps.length - 1;
			const mobileFooter = (
				<div className="flex items-center justify-between gap-2 w-full">
					{state.currentStepIndex > 0 ? (
						<DenteButton
							variant="secondary"
							size="md"
							onClick={state.handlePrev}
							className="min-h-[44px]"
							data-testid="tour-mobile-prev-btn"
						>
							Назад
						</DenteButton>
					) : (
						<DenteButton
							variant="ghost"
							size="md"
							onClick={state.handleSkip}
							className="min-h-[44px]"
							data-testid="tour-mobile-skip-btn"
						>
							Пропустить
						</DenteButton>
					)}
					<DenteButton
						variant="primary"
						size="md"
						onClick={state.handleStepAccomplished}
						className="min-h-[44px] flex-1"
						data-testid="tour-mobile-next-btn"
					>
						{isLastStep ? "Завершить тур" : "Далее"}
					</DenteButton>
				</div>
			);

			return (
				<ResponsiveModalSurface
					open={state.isOpen}
					onClose={state.handleClose}
					title={state.currentStep.title}
					subtitle={`${state.activeTrack.shortTitle} · Шаг ${state.currentStep.stepNumber} из ${state.activeTrack.steps.length}`}
					mobilePresentation="bottom-sheet"
					size="sm"
					testId="training-tour-mobile-bottom-sheet"
					footer={mobileFooter}
				>
					<div className="space-y-3 text-sm text-[var(--ink)]">
						<DenteSelect
							options={CLINICAL_QUEST_TRACKS.map((track) => {
								const isDone = state.progress.tracksProgress[track.id]?.completed;
								return {
									value: track.id,
									label: isDone ? `✓ ${track.title}` : track.title,
								};
							})}
							value={state.progress.activeTrackId}
							onChange={(value) => {
								const matched = CLINICAL_QUEST_TRACKS.find((track) => track.id === value);
								if (matched) {
									state.handleTrackChange(matched.id);
								}
							}}
							ariaLabel="Выбор ролевого сценария обучения"
							testId="training-tour-track-select"
						/>
						<div className="w-full bg-[var(--line)] h-1.5 rounded-full overflow-hidden">
							<div
								className="bg-[var(--primary)] h-full transition-all duration-300"
								style={{ width: `${state.progressPercentage}%` }}
							/>
						</div>
						<p className="m-0 leading-relaxed text-[var(--ink-2)]">
							{state.currentStep.description}
						</p>
						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 text-xs text-[var(--ink-muted)]">
							{state.currentStep.clinicalTip}
						</div>
						<div className="flex items-center justify-between gap-2 pt-1">
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={state.handleFocusTarget}
								className="min-h-[44px]"
							>
								{state.currentStep.actionLabel}
							</DenteButton>
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={state.handleNeverShowAgain}
								className="min-h-[44px]"
							>
								Больше не показывать
							</DenteButton>
						</div>
					</div>
				</ResponsiveModalSurface>
			);
		}

		// Invariants: canonical z-index scale (spotlight 160 < halo 170 < beacon 180 < card 190 < toast 200), pointerEvents: "none"
		return (
			<>
				<SpotlightOverlay
					isOpen={state.isOpen}
					targetRect={state.targetRect}
					padding={8}
					borderRadius={12}
					onBackdropClick={state.handleBackdropNudge}
				/>
				<PulsingHaloAnchor
					isOpen={state.isOpen}
					targetRect={state.targetRect}
					colorTheme={state.isActionSuccessFlash ? "emerald" : "cyan"}
					badgeText="Кликните сюда"
					showPointerBadge={true}
				/>
				<TrainingTourTargetBeacon
					targetRect={state.targetRect}
					arrowDirection={state.currentStep.arrowDirection}
					isActionSuccessFlash={state.isActionSuccessFlash}
					isActionNudge={state.isActionNudge}
				/>
				<TrainingTourStepTooltip
					cardRef={state.cardRef}
					cardPositionStyle={state.cardPositionStyle}
					activeTrack={state.activeTrack}
					currentStep={state.currentStep}
					currentStepIndex={state.currentStepIndex}
					progress={state.progress}
					progressPercentage={state.progressPercentage}
					isTrackCompleted={state.isTrackCompleted}
					nextTrack={state.nextTrack ?? null}
					onClose={state.handleClose}
					onTrackChange={state.handleTrackChange}
					onResetTrack={state.handleResetTrack}
					onFocusTarget={state.handleFocusTarget}
					onNeverShowAgain={state.handleNeverShowAgain}
					onPrev={state.handlePrev}
					onSkip={state.handleSkip}
					onStepAccomplished={state.handleStepAccomplished}
				/>
			</>
		);
	},
);

DoctorClinicalTrainingTour.displayName = "DoctorClinicalTrainingTour";
