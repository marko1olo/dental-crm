/**
 * apps/web/src/components/visit/mobileChairside/ChairsideProtocolsSection.tsx
 * DENTE Dental CRM — Sovereign Mobile Chairside Visit Workspace (Layer 2: Clinical Protocols & Steps)
 */

import React, { useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  CreditCard,
  Stethoscope,
  Trash2,
  Zap,
} from "lucide-react";
import { showToast } from "../../GlobalToast";
import { triggerHaptic } from "../../../native/mobileBridge";
import { MobileBottomSheet } from "../../mobile/MobileBottomSheet";
import { DenteButton, DenteInput, DenteTextarea } from "../../ui";
import { VisitPlanStageHandoffBanner } from "../VisitPlanStageHandoffBanner";
import { ChairsideTeethQuickSelector } from "./ChairsideTeethQuickSelector";
import { EmkEndoSection } from "../emk/EmkEndoSection";
import { computePatientAgeYears } from "../specialtyFocusModules/specialtyFocusHelpers";
import { useAppStore } from "../../../store/appStore";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import {
  COMMON_DENTAL_DIAGNOSES,
  PAYMENT_METHOD_OPTIONS,
  QUICK_CHAIRSIDE_SERVICES,
  type ChairsideProtocolsSectionProps,
} from "./types";

export const ChairsideProtocolsSection: React.FC<ChairsideProtocolsSectionProps> = ({
  currentStep,
  visitNoteForm = {},
  updateVisitNoteField,
  activePatient,
  activeAppointment,
  loadedTreatmentPlan,
  isStageTaken,
  onTakeStage,
  activeQuadrant,
  onQuadrantChange,
  toothStateByCode,
  setToothState,
  billingItems,
  totalBillingAmountRub,
  onAddBillingItem,
  onRemoveBillingItem,
  isCheckoutSheetOpen,
  onCloseCheckoutSheet,
  onConfirmCheckout,
  voiceDictationSlot,
  testId = "mobile-chairside-workspace",
}) => {
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<"sbp" | "card" | "cash">("sbp");
  const clinicTimezone = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.timezone);

  const patientAgeYears = React.useMemo(
    () => computePatientAgeYears(activePatient, clinicTimezone),
    [activePatient, clinicTimezone],
  );

  return (
    <>
      {/* ═══ STEP 1: ЖАЛОБЫ И АНАМНЕЗ ═══ */}
      {currentStep === "complaints" && (
        <div className="space-y-3" data-testid={`${testId}-step1-content`}>
          <div className="mobile-chairside-grouped-card">
            <div className="mobile-chairside-card-title">Жалобы пациента</div>
            <DenteTextarea
              value={visitNoteForm?.complaint || ""}
              onChange={(e) => updateVisitNoteField("complaint", e.target.value)}
              placeholder="Боль, реакция на холодное или горячее, скол зуба, выпала пломба"
              className="mobile-chairside-textarea"
              data-testid={`${testId}-complaint-input`}
            />

            <div
              className="mobile-chairside-row-item"
              onClick={() =>
                updateVisitNoteField(
                  "complaint",
                  "Жалобы на кратковременные ноющие боли от холодного и сладкого в зубе верхней челюсти.",
                )
              }
            >
              <div className="flex items-center gap-3">
                <Stethoscope size={18} className="text-current shrink-0" aria-hidden="true" />
                <div>
                  <div className="text-[14px] font-semibold text-[var(--ink)]">
                    Острая боль от температурных раздражителей
                  </div>
                  <div className="text-[12px] text-[var(--muted)]">Шаблон жалоб</div>
                </div>
              </div>
              <ArrowRight size={16} className="text-[var(--muted)]" />
            </div>
          </div>

          {voiceDictationSlot}

          <div className="mobile-chairside-grouped-card">
            <div className="mobile-chairside-card-title">Анамнез заболевания и жизни</div>
            <DenteTextarea
              rows={4}
              value={visitNoteForm?.anamnesis || ""}
              onChange={(e) => updateVisitNoteField("anamnesis", e.target.value)}
              placeholder="Анамнез (со слов пациента, сопутствующие заболевания, перенесённые операции)"
              className="mobile-chairside-textarea min-h-[120px]"
              data-testid={`${testId}-anamnesis-input`}
            />
          </div>
        </div>
      )}

      {/* ═══ STEP 2: ОБЪЕКТИВНЫЙ ОСМОТР И КВАДРАНТЫ ЗУБОВ ═══ */}
      {currentStep === "exam" && (
        <div className="space-y-3" data-testid={`${testId}-step2-content`}>
          <ChairsideTeethQuickSelector
            activeQuadrant={activeQuadrant}
            onQuadrantChange={onQuadrantChange}
            toothStateByCode={toothStateByCode ?? {}}
            setToothState={setToothState}
            patientAgeYears={patientAgeYears}
            testId={testId}
          />

          <div className="mobile-chairside-grouped-card">
            <div className="mobile-chairside-card-title">Объективный клинический статус</div>
            <DenteTextarea
              value={visitNoteForm?.objectiveStatus || ""}
              onChange={(e) => updateVisitNoteField("objectiveStatus", e.target.value)}
              placeholder="Слизистая, зубные ряды, зондирование, перкуссия"
              className="mobile-chairside-textarea"
              data-testid={`${testId}-objective-input`}
            />
          </div>
        </div>
      )}

      {/* ═══ STEP 3: ДИАГНОЗ ═══ */}
      {currentStep === "diagnosis" && (
        <div className="space-y-3" data-testid={`${testId}-step3-content`}>
          <div className="mobile-chairside-grouped-card">
            <div className="mobile-chairside-card-title">Клинический диагноз</div>
            <div className="p-3">
              <DenteInput
                type="text"
                value={visitNoteForm?.diagnosis || ""}
                onChange={(e) => updateVisitNoteField("diagnosis", e.target.value)}
                placeholder="Диагноз и клиническое описание"
                className="min-h-[48px] text-[15px] font-semibold"
                data-testid={`${testId}-diagnosis-input`}
              />
            </div>

            {COMMON_DENTAL_DIAGNOSES.map((diag) => (
              <div
                key={diag.code}
                className="mobile-chairside-row-item"
                onClick={() => {
                  triggerHaptic("selection");
                  updateVisitNoteField("diagnosis", diag.full);
                }}
                data-testid={`${testId}-diag-${diag.code}`}
              >
                <div className="flex items-center gap-3">
                  <span className="w-9 h-9 rounded-lg bg-[var(--teal-surface)] text-[var(--primary-text)] font-bold text-xs flex items-center justify-center shrink-0">
                    {diag.code}
                  </span>
                  <div>
                    <div className="text-[14px] font-semibold text-[var(--ink)]">
                      {diag.title}
                    </div>
                    <div className="text-[12px] text-[var(--muted)]">{diag.full}</div>
                  </div>
                </div>
                <ArrowRight size={16} className="text-[var(--muted)]" />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ═══ STEP 4: ЛЕЧЕНИЕ И ПРОТОКОЛ ═══ */}
      {currentStep === "treatment" && (
        <div className="space-y-3" data-testid={`${testId}-step4-content`}>
          <VisitPlanStageHandoffBanner
            loadedTreatmentPlan={loadedTreatmentPlan}
            activeAppointment={activeAppointment}
            activePatient={activePatient}
            onTakeStage={onTakeStage}
          />

          <EmkEndoSection
            visitNoteForm={visitNoteForm}
            updateVisitNoteField={updateVisitNoteField}
            isLocked={false}
            activeTooth={16}
          />

          <div className="mobile-chairside-grouped-card">
            <div className="mobile-chairside-card-title">
              Протокол лечения и выполненные манипуляции
            </div>
            <DenteTextarea
              value={visitNoteForm?.treatmentPlan || ""}
              onChange={(e) => updateVisitNoteField("treatmentPlan", e.target.value)}
              placeholder="Что сделали на приёме и рекомендации"
              className="mobile-chairside-textarea min-h-[140px]"
              data-testid={`${testId}-treatment-input`}
            />
            <div
              className="mobile-chairside-row-item"
              onClick={() => {
                const preset =
                  "Проведено препарирование кариозной полости. Медикаментозная обработка 2% р-ром хлоргексидина. Изоляция коффердамом. Протравливание эмали 37% ортофосфорной кислотой 15 сек. Адгезивная подготовка универсальным бондингом. Пломбирование светоотверждаемым композитом оттенка A3. Шлифовка и полировка реставрации.";
                updateVisitNoteField("treatmentPlan", preset);
              }}
            >
              <div className="flex items-center gap-3">
                <Zap size={18} className="text-current shrink-0" aria-hidden="true" />
                <div>
                  <div className="text-[14px] font-semibold text-[var(--ink)]">
                    Стандартный протокол световой реставрации
                  </div>
                  <div className="text-[12px] text-[var(--muted)]">
                    Изоляция + бондинг + шлифовка
                  </div>
                </div>
              </div>
              <ArrowRight size={16} className="text-[var(--muted)]" />
            </div>
          </div>
        </div>
      )}

      {/* ═══ STEP 5: ИТОГ И ЧЕК ═══ */}
      {currentStep === "checkout" && (
        <div className="space-y-3" data-testid={`${testId}-step5-content`}>
          {/* Total Due Hero Card */}
          <div className="mobile-billing-hero-card">
            <div className="text-[12px] font-bold text-[var(--muted)] tracking-wider">
              К оплате по приёму
            </div>
            <div
              className="mobile-billing-total-amount"
              data-testid={`${testId}-billing-total`}
            >
              {totalBillingAmountRub.toLocaleString("ru-RU")} ₽
            </div>
            <div className="text-[12px] text-[var(--muted)] mt-1">
              {billingItems.length} позиций в чеке
            </div>
          </div>

          {/* In-Session Billing Items List */}
          <div className="mobile-chairside-grouped-card">
            <div className="mobile-chairside-card-title flex flex-wrap items-center justify-between gap-2">
              <span>Оказанные услуги и манипуляции</span>
              <DenteButton
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  triggerHaptic("selection");
                  emitClinicEvent("clinical:open-pricelist", {});
                }}
                className="min-h-[44px] h-11 shrink-0"
                data-testid={`${testId}-open-pricelist-btn`}
              >
                Прейскурант
              </DenteButton>
            </div>

            {billingItems.map((item) => (
              <div key={item.id} className="mobile-chairside-row-item">
                <div className="min-w-0 flex-1 pr-2">
                  <div className="text-[13px] font-semibold text-[var(--ink)] leading-snug">
                    {item.title}
                  </div>
                  {item.toothCode ? (
                    <div className="text-[12px] text-[var(--muted)] flex items-center gap-2 mt-0.5">
                      <span>Зуб {item.toothCode}</span>
                    </div>
                  ) : null}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="dente-money text-[14px] font-bold font-sans tabular-nums text-[var(--ink)]">
                    {(item.priceRub * item.quantity).toLocaleString("ru-RU")} ₽
                  </span>
                  <DenteButton
                    type="button"
                    variant="destructive-ghost"
                    size="sm"
                    onClick={() => onRemoveBillingItem(item.id)}
                    className="w-11 h-11 min-w-[44px] min-h-[44px] sm:w-8 sm:h-8 sm:min-w-[32px] sm:min-h-[32px] px-0 rounded-xl sm:rounded-lg"
                    aria-label={`Удалить услугу «${item.title}»`}
                    leftIcon={<Trash2 className="w-4 h-4 shrink-0 text-current" />}
                  />
                </div>
              </div>
            ))}
          </div>

          {/* Quick 1-Tap Services Adding */}
          <div className="mobile-chairside-grouped-card p-3">
            <div className="text-[13px] font-bold text-[var(--muted)] mb-2">
              Быстрое добавление услуг
            </div>
            <div className="mobile-quick-services-grid">
              {QUICK_CHAIRSIDE_SERVICES.map((srv) => (
                <DenteButton
                  key={srv.code804n}
                  type="button"
                  variant="secondary"
                  multiline
                  onClick={() => onAddBillingItem(srv)}
                  className="mobile-quick-service-btn"
                >
                  <span className="mobile-quick-service-title block w-full">{srv.shortTitle || srv.title}</span>
                  <span className="mobile-quick-service-price block w-full">
                    + {srv.priceRub.toLocaleString("ru-RU")} ₽
                  </span>
                </DenteButton>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* NATIVE BOTTOM SHEET: ОПЛАТА И СЧЁТ (Keyed Remount, Mandate 8bn) */}
      <MobileBottomSheet
        key={`checkout-sheet-${activeAppointment?.id || activePatient?.id || "default"}`}
        isOpen={isCheckoutSheetOpen}
        onClose={onCloseCheckoutSheet}
        title="Оплата и формирование счёта"
        subtitle={activePatient?.fullName?.trim() ? `Пациент: ${activePatient.fullName.trim()}` : undefined}
        testId={`${testId}-final-checkout-sheet`}
        footer={
          <DenteButton
            type="button"
            variant="primary"
            size="lg"
            className="mobile-chairside-primary-cta w-full"
            onClick={() => onConfirmCheckout(selectedPaymentMethod)}
            data-testid={`${testId}-confirm-checkout-btn`}
          	leftIcon={<CheckCircle2 className="w-5 h-5 shrink-0" />}
          >
            <span>Оплатить {totalBillingAmountRub.toLocaleString("ru-RU")} ₽ и закрыть</span>
          </DenteButton>
        }
      >
        <div className="space-y-3 py-2">
          <div className="text-center py-4 bg-[var(--paper-soft)] rounded-2xl border border-[var(--line)]">
            <div className="text-[12px] font-bold text-[var(--muted)]">
              Сумма к оплате
            </div>
            <div className="dente-money text-[32px] font-extrabold font-sans tabular-nums text-[var(--ink)] mt-1">
              {totalBillingAmountRub.toLocaleString("ru-RU")} ₽
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-[13px] font-bold text-[var(--muted)] px-1">
              Способ оплаты
            </div>
            {PAYMENT_METHOD_OPTIONS.map((method) => (
              <div
                key={method.id}
                className={`mobile-chairside-row-item rounded-xl border ${
                  selectedPaymentMethod === method.id
                    ? "border-[var(--teal-border)] bg-[var(--teal-surface)]"
                    : "border-[var(--line)]"
                }`}
                onClick={() => {
                  triggerHaptic("selection");
                  setSelectedPaymentMethod(method.id);
                }}
              >
                <div>
                  <div className="text-[15px] font-bold text-[var(--ink)]">{method.label}</div>
                  <div className="text-[12px] text-[var(--muted)]">{method.desc}</div>
                </div>
                {selectedPaymentMethod === method.id ? (
                  <CheckCircle2 size={20} className="text-[var(--primary-text)]" />
                ) : (
                  <div className="w-5 h-5 rounded-full border border-[var(--line)]" />
                )}
              </div>
            ))}
          </div>
        </div>
      </MobileBottomSheet>
    </>
  );
};
