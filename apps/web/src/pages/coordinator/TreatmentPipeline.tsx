import * as React from "react";
import { useMemo, useState } from "react";
import { AlertCircle } from "lucide-react";
import {
	type PipelineCard,
	type PipelineResponse,
	type PipelineStage,
	type PipelineStageFilter,
	type PipelineViewMode,
	PIPELINE_STAGES,
} from "./pipeline/types";
import { useTreatmentPipelineState } from "./pipeline/useTreatmentPipelineState";
import { TreatmentPipelineHeader } from "./pipeline/TreatmentPipelineHeader";
import { TreatmentPipelineToolbar } from "./pipeline/TreatmentPipelineToolbar";
import { PipelineKpiSummary } from "./pipeline/PipelineKpiSummary";
import { TreatmentPipelineMobileStages } from "./pipeline/TreatmentPipelineMobileStages";
import { TreatmentPipelineMobileFloatingBar } from "./pipeline/TreatmentPipelineMobileFloatingBar";
import { PipelineBoard } from "./pipeline/PipelineBoard";
import { TreatmentPlanStudioModal } from "../../components/treatment-plans/TreatmentPlanStudioModal";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { useDocumentBrandingStore } from "../../store/documentBrandingStore";
import { useAppStore } from "../../store/appStore";
import { useSettingsStore } from "../../store/settingsStore";
import { resolveClinicMode } from "../../lib/clinicCapabilities";
import { getFilteredAppViews } from "../../utils/routeUtils";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { useShallow } from "zustand/react/shallow";

const hasDoctorSpecialty = (doc: unknown): doc is { specialty?: unknown } =>
	typeof doc === "object" && doc !== null && "specialty" in doc;

const EMPTY_PIPELINE_FALLBACK: PipelineResponse = {
	pipeline: {
		requires_budget: [],
		awaiting_decision: [],
		no_appointment: [],
		in_progress_abandoned: [],
		completed: [],
	},
	summary: {
		counts: {
			total: 0,
			requires_budget: 0,
			awaiting_decision: 0,
			no_appointment: 0,
			in_progress_abandoned: 0,
			completed: 0,
		},
		totalsRub: {
			total: 0,
			requires_budget: 0,
			awaiting_decision: 0,
			no_appointment: 0,
			in_progress_abandoned: 0,
			completed: 0,
		},
	},
};

export type { PipelineStage, PipelineCard, PipelineResponse, PipelineStageFilter, PipelineViewMode };

export const TreatmentPipeline: React.FC = () => {
	const branding = useDocumentBrandingStore(useShallow((s) => s));
	const appLogic = useOptionalAppLogicContext();
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const state = useTreatmentPipelineState();

	const [presenterDoctorOverride, setPresenterDoctorOverride] = useState<string>("");

	const clinicSettingsProfile = appLogic?.dashboard?.clinicSettings?.profile;
	const effectiveClinicMode = resolveClinicMode(clinicSettingsProfile?.mode) ?? storeClinicMode;
	const canEditClinicSettings = getFilteredAppViews(selectedWorkspaceRole, {
		clinicMode: effectiveClinicMode,
	}).includes("settings");
	const clinicName = branding.clinicName || clinicSettingsProfile?.clinicName || "";
	const clinicLegalName = branding.clinicLegalName || clinicSettingsProfile?.legalName || clinicName;
	const clinicInn = branding.clinicInn || clinicSettingsProfile?.inn || "";
	const clinicOgrn = branding.clinicOgrn || clinicSettingsProfile?.ogrn || "";
	const clinicAddress = branding.clinicAddress || clinicSettingsProfile?.address || "";
	const areRequisitesMissing = !clinicInn || !clinicOgrn || !clinicAddress;

	const effectiveDoctorName = useMemo(() => {
		if (presenterDoctorOverride) return presenterDoctorOverride;
		if (state.selectedCardForPresenter?.doctorName) return state.selectedCardForPresenter.doctorName;
		if (appLogic?.activeDoctor?.fullName) return appLogic.activeDoctor.fullName;
		return "Врач не назначен";
	}, [presenterDoctorOverride, state.selectedCardForPresenter?.doctorName, appLogic?.activeDoctor?.fullName]);

	const dropoutRiskCount = state.data?.summary.analytics?.dropoutRiskCount ?? 0;

	return (
		<div className="w-full min-h-screen flex flex-col p-2.5 sm:p-4 space-y-4 overflow-x-hidden bg-[var(--bg)] text-[var(--text)] pb-4 md:pb-6">
			{/* Top Header: 1 Row, Mandate 8am Single Primary CTA */}
			<TreatmentPipelineHeader
				dropoutRiskCount={dropoutRiskCount}
				isRunningDropout={state.isRunningDropout}
				isLoading={state.isLoading}
				viewMode={state.viewMode}
				onViewModeChange={state.setViewMode}
				onRunDropoutPrevention={state.handleRunDropoutPrevention}
				onRefresh={state.fetchPipeline}
			/>

			{areRequisitesMissing && canEditClinicSettings && (
				<div
					className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--warning-soft,rgba(245,158,11,0.1))] border border-[var(--warning-line,rgba(245,158,11,0.35))] text-xs text-[var(--ink)]"
					data-testid="pipeline-requisites-inline-notice"
				>
					<AlertCircle className="w-4 h-4 shrink-0 text-[var(--warning,#f59e0b)]" />
					<span>Реквизиты клиники не заполнены в профиле организации (Настройки → Клиника)</span>
				</div>
			)}

			{/* KPI Summary & Interactive Stage Selector (или Skeleton при загрузке — VAP-R1-0061) */}
			{state.data ? (
				<PipelineKpiSummary
					data={state.data}
					selectedStage={state.selectedStage}
					onSelectStage={state.setSelectedStage}
				/>
			) : state.isLoading ? (
				<div
					className="hidden sm:grid sm:grid-cols-3 lg:grid-cols-6 gap-2.5"
					aria-label="Загрузка сводки воронки"
					data-testid="pipeline-kpi-skeleton"
				>
					{["total", ...PIPELINE_STAGES].map((key) => (
						<div
							key={key}
							className="h-[88px] rounded-[14px] border border-[var(--line)] bg-[var(--paper)] p-3.5 animate-pulse flex flex-col justify-between"
						>
							<div className="h-3 w-20 rounded bg-[var(--paper-soft)]" />
							<div className="h-5 w-14 rounded bg-[var(--paper-soft)]" />
							<div className="h-3 w-16 rounded bg-[var(--paper-soft)]" />
						</div>
					))}
				</div>
			) : null}

			{/* Filter & Search Toolbar */}
			<TreatmentPipelineToolbar
				searchQuery={state.searchQuery}
				onSearchQueryChange={state.setSearchQuery}
				selectedStage={state.selectedStage}
				onResetStageFilter={() => state.setSelectedStage("all")}
				selectedDoctorId={state.selectedDoctorId}
				onDoctorIdChange={state.setSelectedDoctorId}
				accumulatedDoctors={state.accumulatedDoctors}
				dropoutMessage={state.dropoutMessage}
				onDismissDropoutMessage={() => state.setDropoutMessage(null)}
			/>

			{/* Apple HIG Mobile Stage Selector */}
			<TreatmentPipelineMobileStages
				data={state.data}
				activeMobileStage={state.activeMobileStage}
				onSelectMobileStage={(stg) => {
					state.setActiveMobileStage(stg);
					state.setSelectedStage(stg);
				}}
			/>

			{/* Board Content */}
			{state.error ? (
				<div className="p-6 bg-[var(--danger-soft)] border border-[var(--danger-line)] rounded-2xl text-center space-y-2">
					<AlertCircle className="w-8 h-8 text-[var(--danger)] mx-auto" />
					<h3 className="text-sm font-semibold text-[var(--danger)]">Ошибка загрузки воронки</h3>
					<p className="text-xs text-[var(--muted)]">{state.error}</p>
				</div>
			) : state.isLoading && !state.data ? (
				<div
					className="space-y-2.5 pb-28 md:pb-6"
					aria-label="Загрузка воронки планов лечения"
					data-testid="pipeline-board-skeleton"
				>
					{PIPELINE_STAGES.slice(0, 3).map((stg) => (
						<div
							key={stg}
							className="h-20 rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4 animate-pulse flex items-center justify-between"
						>
							<div className="space-y-2">
								<div className="h-3.5 w-36 rounded bg-[var(--paper-soft)]" />
								<div className="h-3 w-52 rounded bg-[var(--paper-soft)]" />
							</div>
							<div className="h-8 w-24 rounded-lg bg-[var(--paper-soft)]" />
						</div>
					))}
				</div>
			) : (
				<div className="pb-28 md:pb-0">
					<PipelineBoard
						data={state.data ?? EMPTY_PIPELINE_FALLBACK}
						selectedStage={state.selectedStage}
						onSelectStage={state.setSelectedStage}
						viewMode={state.viewMode}
						activeMobileStage={state.activeMobileStage}
						copiedToken={state.copiedToken}
						isGeneratingLink={state.isGeneratingLink}
						onCopyOrGenerateLink={state.handleCopyOrGenerateLink}
						onOpenPlan={(card) => state.setSelectedCardForPresenter(card)}
						onTransitionStage={state.handleTransitionStage}
						onCreateRecallTask={state.handleCreatePlanRecall}
						onCreateNewPlan={() => {
							useAppStore.getState().setCurrentView("patients");
						}}
					/>
				</div>
			)}

			{/* Floating Bottom Bar in Natural Thumb Zone for Mobile */}
			<TreatmentPipelineMobileFloatingBar
				data={state.data}
				activeMobileStage={state.activeMobileStage}
				dropoutRiskCount={dropoutRiskCount}
				isRunningDropout={state.isRunningDropout}
				isLoading={state.isLoading}
				isHidden={Boolean(state.selectedCardForPresenter)}
				onRunDropoutPrevention={state.handleRunDropoutPrevention}
				onRefresh={state.fetchPipeline}
			/>

			{/* Presenter Modal */}
			{state.selectedCardForPresenter && (
				<TreatmentPlanStudioModal
					key={state.selectedCardForPresenter.patientId || "draft"}
					isOpen={Boolean(state.selectedCardForPresenter)}
					onClose={() => {
						state.setSelectedCardForPresenter(null);
						setPresenterDoctorOverride("");
					}}
					patientName={state.selectedCardForPresenter.patientName}
					patientId={state.selectedCardForPresenter.patientId}
					patientPhone={state.selectedCardForPresenter.patientPhone || ""}
					doctorFullName={effectiveDoctorName}
					doctorSpecialty={hasDoctorSpecialty(appLogic?.activeDoctor) ? String(appLogic.activeDoctor.specialty ?? "") : ""}
					clinicName={clinicName}
					clinicAddress={clinicAddress}
					planId={state.selectedCardForPresenter.id}
					onConfirmSelection={async () => {
						await state.fetchPipeline();
					}}
					onApproveAndSign={async () => {
						await state.fetchPipeline();
					}}
					isDemoMode={isDemoShowcaseMode()}
				/>
			)}
		</div>
	);
};

export default TreatmentPipeline;
