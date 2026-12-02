/**
 * apps/web/src/components/visit/mobileChairside/ChairsideBottomStickyActions.tsx
 * DENTE Dental CRM — Sovereign Mobile Chairside Visit Workspace (Layer 2: Floating Bottom Bar)
 */

import React from "react";
import {
  ArrowRight,
  ChevronLeft,
  CreditCard,
  Layers,
} from "lucide-react";
import { DenteButton } from "../../ui";
import type { ChairsideBottomStickyActionsProps } from "./types";

export const ChairsideBottomStickyActions: React.FC<ChairsideBottomStickyActionsProps> = ({
  currentStep,
  loadedTreatmentPlan,
  isStageTaken,
  onPrevStep,
  onNextStep,
  onTakeActivePlanStage,
  testId = "mobile-chairside-workspace",
}) => {
  return (
    <footer className="mobile-chairside-floating-bar" data-testid={`${testId}-bottom-bar`}>
      {currentStep !== "complaints" && (
        <DenteButton
          type="button"
          variant="secondary"
          size="lg"
          onClick={onPrevStep}
          className="mobile-chairside-secondary-cta"
          aria-label="Назад к предыдущему этапу"
          title="Назад"
        >
          <ChevronLeft className="w-5 h-5 shrink-0" />
        </DenteButton>
      )}

      {currentStep === "treatment" && loadedTreatmentPlan && !isStageTaken ? (
        <>
          <DenteButton
            type="button"
            variant="primary"
            size="lg"
            onClick={onTakeActivePlanStage}
            className="mobile-chairside-primary-cta"
            data-testid={`${testId}-bottom-take-stage-btn`}
          >
            <Layers className="w-5 h-5 shrink-0" />
            <span>Взять этап в работу</span>
          </DenteButton>
          <DenteButton
            type="button"
            variant="secondary"
            size="lg"
            onClick={onNextStep}
            className="mobile-chairside-secondary-cta"
            aria-label="Далее: 5. Итог и Чек"
            title="Далее к чеку"
            data-testid={`${testId}-primary-cta-btn`}
          >
            <ArrowRight className="w-5 h-5 shrink-0" />
          </DenteButton>
        </>
      ) : (
        <DenteButton
          type="button"
          variant="primary"
          size="lg"
          onClick={onNextStep}
          className="mobile-chairside-primary-cta"
          data-testid={`${testId}-primary-cta-btn`}
        >
          {currentStep === "checkout" ? (
            <>
              <CreditCard className="w-5 h-5 shrink-0" />
              <span className="truncate">Завершить приём • В кассу</span>
            </>
          ) : (
            <>
              <span className="truncate">
                {currentStep === "complaints" && "Далее: 2. Осмотр"}
                {currentStep === "exam" && "Далее: 3. Диагноз"}
                {currentStep === "diagnosis" && "Далее: 4. Лечение"}
                {currentStep === "treatment" && "Далее: 5. Итог и Чек"}
              </span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </>
          )}
        </DenteButton>
      )}
    </footer>
  );
};
