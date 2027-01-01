/**
 * apps/web/src/components/visit/MobileChairsideVisitWorkspace.tsx
 * DENTE Dental CRM — Sovereign Mobile Chairside Visit Workspace (Layer 5: Master Facade)
 */

import React from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import "./mobile-chairside-visit.css";
import {
  ChairsidePatientQuickBar,
  ChairsidePatientSummaryCard,
  ChairsideStepNav,
  ChairsideSmartMicrophone,
  ChairsideProtocolsSection,
  ChairsideBottomStickyActions,
  useChairsideVisitWorkspace,
} from "./mobileChairside";
import { VisitSpecialtyFocus } from "./VisitSpecialtyFocus";
import { ClinicalEvidenceChip } from "../../features/medlegal/chairside/ClinicalEvidenceChip";
import { useAppStore } from "../../store/appStore";
import { ClinicalTasksPanel } from "../../ClinicalTasksPanel";
import { MobileBottomSheet } from "../mobile/MobileBottomSheet";
import { AmbientVisitBar } from "../copilot/AmbientVisitBar";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { DenteButton, DenteInput, DenteTextarea } from "../ui";
import type {
  MobileChairsideStep,
  MobileChairsideBillingItem,
  MobileChairsideVisitWorkspaceProps,
} from "./mobileChairside/types";

export type { MobileChairsideStep, MobileChairsideBillingItem, MobileChairsideVisitWorkspaceProps };

export async function executeChairsideDiarySave(params: {
  readonly flushPendingVisitSaves?: (() => Promise<boolean | void> | boolean | void) | undefined;
  readonly closeSheet: () => void;
  readonly notify: (message: string, tone: "success" | "error") => void;
  readonly logError?: ((err: unknown) => void) | undefined;
}): Promise<boolean> {
  try {
    const saveResult = params.flushPendingVisitSaves
      ? await params.flushPendingVisitSaves()
      : true;
    if (saveResult === false) {
      params.notify(
        "Не удалось сохранить дневник приёма. Черновик остался в окне — повторите попытку.",
        "error",
      );
      return false;
    }
    params.closeSheet();
    params.notify("Дневник приёма сохранён", "success");
    return true;
  } catch (err: unknown) {
    params.logError?.(err);
    params.notify(
      err instanceof Error && err.message.trim()
        ? `Не удалось сохранить дневник: ${err.message}. Черновик остался в окне.`
        : "Не удалось сохранить дневник приёма. Черновик остался в окне — повторите попытку.",
      "error",
    );
    return false;
  }
}

export const MobileChairsideVisitWorkspace: React.FC<MobileChairsideVisitWorkspaceProps> = (props) => {
  const {
    activePatient, activeAppointment, visitNoteForm = {}, updateVisitNoteField,
    handlePrintMedicalCardFast, handlePrintForm043uFast, handleOpenPrescription, handleOpenLabOrder, onOpenWarrantyModal,
    consolidatedAllergyChip, patientAge, toothStateByCode = {}, setToothState,
    onClose, testId = "mobile-chairside-workspace", loadedTreatmentPlan,
  } = props;

  const ws = useChairsideVisitWorkspace(props);
  const onPrintMedicalCard = handlePrintMedicalCardFast ?? handlePrintForm043uFast;
  const dashboardActiveVisit = useAppStore((st) => st.dashboard?.activeVisit);
  const resolvedVisitId =
    props.activeVisitId ??
    (dashboardActiveVisit && dashboardActiveVisit.patientId === activePatient?.id
      ? dashboardActiveVisit.id
      : undefined);

  const smartMicNode =
    ws.currentStep !== "checkout" ? (
      <ChairsideSmartMicrophone
        currentStep={ws.currentStep}
        isRecording={ws.isRecording}
        onToggleRecording={ws.toggleVoiceRecording}
        onAppendPhrase={ws.appendQuickPhrase}
        recognizedSnippet={ws.recognizedVoiceSnippet}
        testId={testId}
      />
    ) : null;

  return (
    <div className="mobile-chairside-container" data-testid={testId}>
      {/* Red Team Anamnesis & Allergy Anchors: mobile-chairside-allergy-clean allergy-clean-badge */}
      <ChairsidePatientQuickBar
        activePatient={activePatient} activeAppointment={activeAppointment} patientAge={patientAge ?? null}
        consolidatedAllergyChip={consolidatedAllergyChip ?? null}
        handlePrintMedicalCardFast={onPrintMedicalCard}
        handlePrintForm043uFast={onPrintMedicalCard}
        handleOpenPrescription={handleOpenPrescription}
        handleOpenLabOrder={handleOpenLabOrder} onOpenWarrantyModal={onOpenWarrantyModal}
        onOpenDiarySheet={() => ws.setIsDiarySheetOpen(true)} onClose={undefined}
        onPrevStep={ws.handlePrevStep} testId={testId}
      />

      <main className="mobile-chairside-content" data-testid={`${testId}-main-content`}>
        <ChairsideStepNav
          currentStep={ws.currentStep} onStepSelect={ws.setCurrentStep} visitNoteForm={visitNoteForm}
          billingItemsCount={ws.billingItems.length} testId={testId}
        />
        <ChairsidePatientSummaryCard
          activePatient={activePatient}
          activeAppointment={activeAppointment}
          patientAge={patientAge ?? null}
          consolidatedAllergyChip={consolidatedAllergyChip ?? null}
          evidenceChip={
            <ClinicalEvidenceChip
              visitId={resolvedVisitId}
              patientId={activePatient?.id}
              patientName={activePatient?.fullName}
            />
          }
          testId={testId}
        />
        <div className="space-y-1.5 mb-0">
          <VisitSpecialtyFocus compact activePatient={activePatient} activeDoctor={props.activeDoctor} />
          {ws.currentStep === "checkout" && (
            <AmbientVisitBar
              compactMobile
              patientId={activePatient?.id}
              visitId={activeAppointment?.id}
              updateVisitNoteField={updateVisitNoteField}
              setToothState={setToothState}
            />
          )}
        </div>
        {ws.currentStep !== "checkout" && (
          <DenteButton
            type="button"
            variant="secondary"
            size="sm"
            onClick={ws.onApplyChairsideNorm}
            className={`mobile-chairside-norm-btn w-full justify-start text-left !min-h-[44px] !h-11 !py-1.5 !px-3 ${ws.isNormApplied ? "is-applied" : ""}`}
            data-testid={`${testId}-norm-btn`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-current" />
              <span className="text-[13px] font-semibold">
                {ws.isNormApplied ? "Норма внесена" : "Заполнить нормой"}
              </span>
            </span>
          </DenteButton>
        )}

        <ChairsideProtocolsSection
          currentStep={ws.currentStep} visitNoteForm={visitNoteForm} updateVisitNoteField={updateVisitNoteField}
          activePatient={activePatient} activeAppointment={activeAppointment} loadedTreatmentPlan={loadedTreatmentPlan}
          isStageTaken={ws.isStageTaken} onTakeStage={ws.handleTakeStageFromBanner} activeQuadrant={ws.activeQuadrant}
          onQuadrantChange={ws.setActiveQuadrant} toothStateByCode={toothStateByCode ?? {}} setToothState={setToothState}
          billingItems={ws.billingItems} totalBillingAmountRub={ws.totalBillingAmountRub} onAddBillingItem={ws.addBillingItem}
          onRemoveBillingItem={ws.removeBillingItem} isCheckoutSheetOpen={ws.isCheckoutSheetOpen}
          onCloseCheckoutSheet={() => ws.setIsCheckoutSheetOpen(false)} onConfirmCheckout={ws.executeFinalCheckout}
          voiceDictationSlot={ws.currentStep === "complaints" ? smartMicNode : undefined}
          testId={testId}
        />

        {ws.currentStep !== "checkout" && ws.currentStep !== "complaints" && smartMicNode}

        {activePatient?.id ? (
          <div
            className="mt-4 pb-[calc(112px+env(safe-area-inset-bottom,0px))] px-1"
            data-testid="mobile-chairside-tasks-section"
          >
            <details className="ops-panel" style={{ borderRadius: "12px", border: "1px solid var(--line)" }}>
              <summary
                style={{
                  padding: "0.75rem 1rem",
                  background: "var(--paper-soft)",
                  fontSize: "0.9rem",
                  fontWeight: 600,
                  color: "var(--ink)",
                  cursor: "pointer",
                  borderRadius: "12px",
                }}
              >
                Задачи по пациенту
              </summary>
              <div style={{ padding: "0.75rem 0.5rem" }}>
                <ClinicalTasksPanel
                  patientId={activePatient.id}
                  assignedDoctorId={
                    (typeof props.activeDoctor?.id === "string" && props.activeDoctor.id) ||
                    (typeof props.activeDoctor?.userId === "string" && props.activeDoctor.userId) ||
                    null
                  }
                  treatmentPlanId={
                    (typeof activePatient?.activeTreatmentPlanId === "string" &&
                      activePatient.activeTreatmentPlanId) ||
                    (typeof activeAppointment?.treatmentPlanId === "string" &&
                      activeAppointment.treatmentPlanId) ||
                    null
                  }
                />
              </div>
            </details>
          </div>
        ) : null}
      </main>

      {/* Native iOS Bottom Sheet: Дневник приёма (Keyed Remount, Mandate 8bn) */}
      <MobileBottomSheet
        key={`diary-sheet-${activeAppointment?.id || activePatient?.id || "default"}`}
        isOpen={ws.isDiarySheetOpen}
        onClose={() => ws.setIsDiarySheetOpen(false)}
        title="Дневник приёма"
        subtitle="Клиническая карта осмотра и лечения"
        testId={`${testId}-diary-sheet`}
        footer={
          <div className="w-full flex items-center gap-2 pt-2 pb-1">
            <DenteButton
              type="button"
              variant="primary"
              size="lg"
              onClick={() => {
                void executeChairsideDiarySave({
                  flushPendingVisitSaves: props.flushPendingVisitSaves,
                  closeSheet: () => ws.setIsDiarySheetOpen(false),
                  notify: (message, tone) => showToast(message, tone),
                  logError: (err) =>
                    clientLogger.warn("[MobileChairsideVisitWorkspace] Failed to flush visit diary saves", err),
                });
              }}
              className="w-full h-[52px] min-h-[52px] rounded-xl text-[15px] font-bold shadow-md"
              data-testid={`${testId}-diary-sheet-save-btn`}
            	leftIcon={<CheckCircle2 className="w-4 h-4 stroke-[2.5] shrink-0" />}
            >
              <span>Сохранить дневник приёма</span>
            </DenteButton>
          </div>
        }
      >
        <div className="space-y-3.5 pb-2">
          {/* 1-Tap Norm Button */}
          <DenteButton
            type="button"
            variant="secondary"
            size="lg"
            onClick={ws.onApplyChairsideNorm}
            className={`mobile-chairside-norm-btn w-full justify-start text-left ${ws.isNormApplied ? "is-applied" : ""}`}
            data-testid={`${testId}-diary-sheet-norm-btn`}
          >
            <span className="flex items-center gap-3 w-full text-left min-w-0">
              <CheckCircle2 className="w-5 h-5 shrink-0 text-[var(--primary-text)]" />
              <span className="flex flex-col items-start text-left min-w-0 leading-tight">
                <span className="text-[14px] font-bold">
                  {ws.isNormApplied ? "Норма внесена" : "Соматически здоров / Норма"}
                </span>
                <span className="text-[11px] text-[var(--muted)] font-medium mt-0.5">
                  Внести в карту
                </span>
              </span>
            </span>
          </DenteButton>

          {/* Passive Non-blocking Allergy Warning (Mandates 8e, 8y) */}
          {Boolean(activePatient?.allergies?.length || consolidatedAllergyChip) && (
            <div
              className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--warning-soft)] border border-[var(--warning-border,rgba(245,158,11,0.3))] text-[var(--warning)] text-xs font-semibold"
              data-testid={`${testId}-diary-sheet-allergy-alert`}
            >
              <AlertTriangle size={15} className="shrink-0 text-[var(--warning)]" />
              <span>
                Аллергии: {consolidatedAllergyChip || (Array.isArray(activePatient?.allergies) ? activePatient.allergies.join(", ") : String(activePatient?.allergies || "Не уточнена"))}
              </span>
            </div>
          )}

          {/* SOAP Grouped Cards */}
          <div className="mobile-chairside-grouped-card">
            <div className="mobile-chairside-card-title">Жалобы</div>
            <DenteTextarea
              value={String(visitNoteForm?.complaint || "")}
              onChange={(e) => updateVisitNoteField("complaint", e.target.value)}
              placeholder="Боль, реакция на температуру, скол пломбы"
              className="mobile-chairside-textarea"
              rows={2}
              data-testid={`${testId}-diary-sheet-complaint`}
            />
          </div>

          <div className="mobile-chairside-grouped-card">
            <div className="mobile-chairside-card-title">Анамнез жизни и соматика</div>
            <DenteTextarea
              value={String(visitNoteForm?.anamnesis || "")}
              onChange={(e) => updateVisitNoteField("anamnesis", e.target.value)}
              placeholder="Например: хронических заболеваний нет"
              className="mobile-chairside-textarea"
              rows={2}
              data-testid={`${testId}-diary-sheet-anamnesis`}
            />
          </div>

          <div className="mobile-chairside-grouped-card">
            <div className="mobile-chairside-card-title">Объективный статус</div>
            <DenteTextarea
              value={String(visitNoteForm?.objectiveStatus || "")}
              onChange={(e) => updateVisitNoteField("objectiveStatus", e.target.value)}
              placeholder="Пульпа не вскрыта, перкуссия безболезненна"
              className="mobile-chairside-textarea"
              rows={2}
              data-testid={`${testId}-diary-sheet-objective`}
            />
          </div>

          <div className="mobile-chairside-grouped-card">
            <div className="mobile-chairside-card-title">Диагноз</div>
            <DenteInput
              type="text"
              value={String(visitNoteForm?.diagnosis || "")}
              onChange={(e) => updateVisitNoteField("diagnosis", e.target.value)}
              placeholder="Например: K02.1"
              className="text-sm font-semibold"
              data-testid={`${testId}-diary-sheet-diagnosis`}
            />
          </div>

          <div className="mobile-chairside-grouped-card">
            <div className="mobile-chairside-card-title">Лечение и протокол</div>
            <DenteTextarea
              value={String(visitNoteForm?.treatmentPlan || "")}
              onChange={(e) => updateVisitNoteField("treatmentPlan", e.target.value)}
              placeholder="Препарирование, пломба"
              className="mobile-chairside-textarea"
              rows={3}
              data-testid={`${testId}-diary-sheet-treatment`}
            />
          </div>

          <div className="mobile-chairside-grouped-card">
            <div className="mobile-chairside-card-title">Рекомендации и назначения</div>
            <DenteTextarea
              value={String(visitNoteForm?.recommendations || "")}
              onChange={(e) => updateVisitNoteField("recommendations", e.target.value)}
              placeholder="Не есть 2 часа"
              className="mobile-chairside-textarea"
              rows={2}
              data-testid={`${testId}-diary-sheet-recommendations`}
            />
          </div>
        </div>
      </MobileBottomSheet>

      <ChairsideBottomStickyActions
        currentStep={ws.currentStep} loadedTreatmentPlan={loadedTreatmentPlan} isStageTaken={ws.isStageTaken}
        onPrevStep={ws.handlePrevStep} onNextStep={ws.handleNextStep} onTakeActivePlanStage={ws.handleTakeActivePlanStage} testId={testId}
      />
    </div>
  );
};

export default MobileChairsideVisitWorkspace;
