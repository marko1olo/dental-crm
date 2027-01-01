/**
 * apps/web/src/components/visit/mobileChairside/types.ts
 * DENTE Dental CRM — Sovereign Mobile Chairside Visit Workspace (Layer 0: Types & Constants)
 */

import type React from "react";
import type { PlanStageItem, TreatmentPlanLike, TreatmentPlanStageLike } from "../visitPlanStageHandoff";
import type {
  VisitPatientEntity,
  VisitAppointmentEntity,
  VisitDoctorEntity,
  VisitLoadedTreatmentPlan,
  VisitNoteFormExtended,
} from "../view/VisitViewProps";

export type MobileChairsideStep =
  | "complaints"
  | "exam"
  | "diagnosis"
  | "treatment"
  | "checkout";

export interface MobileChairsideBillingItem {
  id: string;
  code804n: string;
  title: string;
  priceRub: number;
  quantity: number;
  toothCode?: string | undefined;
}

export interface ChairsidePatientEntity {
  id?: string | undefined;
  fullName?: string | undefined;
  name?: string | undefined;
  birthDate?: string | Date | undefined;
  phone?: string | null | undefined;
  cardNumber?: string | undefined;
  medicalCardNumber?: string | undefined;
  allergies?: string | readonly string[] | undefined;
  somaticNotes?: string | undefined;
  [key: string]: unknown;
}

export interface ChairsideDoctorEntity {
  id?: string | undefined;
  fullName?: string | undefined;
  name?: string | undefined;
  specialty?: string | undefined;
  [key: string]: unknown;
}

export interface ChairsideAppointmentEntity {
  id?: string | undefined;
  startsAt?: string | Date | undefined;
  date?: string | undefined;
  patientId?: string | undefined;
  doctorId?: string | undefined;
  treatmentPlanId?: string | undefined;
  stageNumber?: number | undefined;
  stageTitle?: string | undefined;
  stageId?: string | undefined;
  [key: string]: unknown;
}

export interface ChairsideVisitNoteForm {
  complaint?: string | null | undefined;
  anamnesis?: string | null | undefined;
  objectiveStatus?: string | null | undefined;
  diagnosis?: string | null | undefined;
  treatmentPlan?: string | null | undefined;
  recommendations?: string | null | undefined;
  [key: string]: unknown;
}

export type ChairsideTreatmentPlanStage = TreatmentPlanStageLike;
export type ChairsideTreatmentPlan = TreatmentPlanLike;

export interface MobileChairsideVisitWorkspaceProps {
  activePatient: ChairsidePatientEntity | VisitPatientEntity | null | undefined;
  activeAppointment?: ChairsideAppointmentEntity | VisitAppointmentEntity | null | undefined;
  activeVisitId?: string | undefined;
  activeDoctor?: ChairsideDoctorEntity | VisitDoctorEntity | null | undefined;
  visitNoteForm?: ChairsideVisitNoteForm | VisitNoteFormExtended | Record<string, unknown> | null | undefined;
  updateVisitNoteField: (field: string, value: unknown) => void;
  flushPendingVisitSaves?: (() => Promise<boolean | void> | boolean | void) | undefined;
  handleApplySomaticNormQuick?: (() => void) | undefined;
  handleFinishVisitAction?: (() => Promise<void> | void) | undefined;
  handlePrintMedicalCardFast?: (() => void) | undefined;
  /** @deprecated Канонический вызов: handlePrintMedicalCardFast («Медицинская карта приёма», Мандаты 8x/8ap) */
  handlePrintForm043uFast?: (() => void) | undefined;
  handleOpenPrescription?: (() => void) | undefined;
  handleOpenLabOrder?: (() => void) | undefined;
  onOpenWarrantyModal?: (() => void) | undefined;
  consolidatedAllergyChip?: string | null | undefined;
  patientAge?: string | number | null | undefined;
  toothStateByCode?: Record<string, string> | undefined;
  setToothState?: ((code: string, state: string) => void) | undefined;
  onClose?: (() => void) | undefined;
  testId?: string | undefined;
  loadedTreatmentPlan?: ChairsideTreatmentPlan | VisitLoadedTreatmentPlan | null | undefined;
  initialStep?: MobileChairsideStep | undefined;
}

export interface ChairsideStepItem {
  id: MobileChairsideStep;
  label: string;
  number: number;
}

export interface ChairsidePatientQuickBarProps {
  activePatient: ChairsidePatientEntity | VisitPatientEntity | null | undefined;
  activeAppointment?: ChairsideAppointmentEntity | VisitAppointmentEntity | null | undefined;
  patientAge?: string | number | null | undefined;
  consolidatedAllergyChip?: string | null | undefined;
  handlePrintMedicalCardFast?: (() => void) | undefined;
  /** @deprecated Канонический вызов: handlePrintMedicalCardFast («Медицинская карта приёма», Мандаты 8x/8ap) */
  handlePrintForm043uFast?: (() => void) | undefined;
  handleOpenPrescription?: (() => void) | undefined;
  handleOpenLabOrder?: (() => void) | undefined;
  onOpenWarrantyModal?: (() => void) | undefined;
  onOpenDiarySheet?: (() => void) | undefined;
  onClose?: (() => void) | undefined;
  onPrevStep: () => void;
  testId?: string | undefined;
}

export interface ChairsideStepNavProps {
  currentStep: MobileChairsideStep;
  onStepSelect: (step: MobileChairsideStep) => void;
  visitNoteForm?: ChairsideVisitNoteForm | null | undefined;
  billingItemsCount: number;
  testId?: string | undefined;
}

export interface ChairsideTeethQuickSelectorProps {
  activeQuadrant: 1 | 2 | 3 | 4;
  onQuadrantChange: (quadrant: 1 | 2 | 3 | 4) => void;
  toothStateByCode?: Record<string, string> | undefined;
  setToothState?: ((code: string, state: string) => void) | undefined;
  patientAgeYears?: number | undefined;
  testId?: string | undefined;
}

export interface ChairsideSmartMicrophoneProps {
  currentStep?: MobileChairsideStep | undefined;
  isRecording: boolean;
  onToggleRecording: () => void;
  onAppendPhrase: (phrase: string) => void;
  recognizedSnippet?: string | undefined;
  testId?: string | undefined;
}

export interface ChairsideProtocolsSectionProps {
  currentStep: MobileChairsideStep;
  visitNoteForm?: ChairsideVisitNoteForm | null | undefined;
  updateVisitNoteField: (field: string, value: unknown) => void;
  activePatient: ChairsidePatientEntity | VisitPatientEntity | null | undefined;
  activeAppointment?: ChairsideAppointmentEntity | VisitAppointmentEntity | null | undefined;
  loadedTreatmentPlan?: ChairsideTreatmentPlan | VisitLoadedTreatmentPlan | null | undefined;
  isStageTaken: boolean;
  onTakeStage: (
    stage: { title: string; stageNumber: number; items: readonly PlanStageItem[] | PlanStageItem[] },
    items: readonly PlanStageItem[] | PlanStageItem[],
  ) => void;
  // Tooth selector props for exam step
  activeQuadrant: 1 | 2 | 3 | 4;
  onQuadrantChange: (quadrant: 1 | 2 | 3 | 4) => void;
  toothStateByCode?: Record<string, string> | undefined;
  setToothState?: ((code: string, state: string) => void) | undefined;
  // Billing props for checkout step
  billingItems: MobileChairsideBillingItem[];
  totalBillingAmountRub: number;
  onAddBillingItem: (item: { code804n: string; title: string; priceRub: number }) => void;
  onRemoveBillingItem: (id: string) => void;
  isCheckoutSheetOpen: boolean;
  onCloseCheckoutSheet: () => void;
  onConfirmCheckout: (paymentMethod?: "sbp" | "card" | "cash") => void;
  voiceDictationSlot?: React.ReactNode | undefined;
  testId?: string | undefined;
}

export interface ChairsideBottomStickyActionsProps {
  currentStep: MobileChairsideStep;
  loadedTreatmentPlan?: ChairsideTreatmentPlan | VisitLoadedTreatmentPlan | null | undefined;
  isStageTaken: boolean;
  onPrevStep: () => void;
  onNextStep: () => void;
  onTakeActivePlanStage: () => void;
  testId?: string;
}

export const COMMON_DENTAL_DIAGNOSES = [
  { code: "K02.1", title: "Кариес дентина", full: "K02.1 Кариес дентина (средний/глубокий)" },
  { code: "K04.0", title: "Острый пульпит", full: "K04.0 Острый очаговый пульпит" },
  { code: "K04.4", title: "Периодонтит", full: "K04.4 Острый апикальный периодонтит" },
  { code: "K05.1", title: "Хронический гингивит", full: "K05.1 Хронический катаральный гингивит" },
  { code: "Z01.2", title: "Здоров (осмотр)", full: "Z01.2 Стоматологическое обследование (Здоров)" },
];

export const QUICK_CHAIRSIDE_SERVICES = [
  { code804n: "A16.07.002", title: "Пломбирование светоотверждаемым композитом", shortTitle: "Световая пломба", priceRub: 3500 },
  { code804n: "B01.003.004", title: "Анестезия инфильтрационная (Артикаин)", shortTitle: "Анестезия Артикаин", priceRub: 800 },
  { code804n: "B01.065.001", title: "Первичный осмотр и консультация", shortTitle: "Осмотр и консультация", priceRub: 1000 },
  { code804n: "A16.07.051", title: "Профессиональная воздушно-абразивная гигиена", shortTitle: "Профгигиена", priceRub: 4000 },
];

export interface ToothStatusOptionItem {
  id: string;
  label: string;
  desc: string;
  category: "therapy" | "endo" | "orthopedics" | "surgery";
}

export const TOOTH_STATUS_OPTIONS: readonly ToothStatusOptionItem[] = [
  // 1. Терапия и гигиена
  { id: "Healthy", label: "Здоров (Интактен)", desc: "Физиологическая норма без патологий", category: "therapy" },
  { id: "Caries", label: "Кариес (C)", desc: "Поражение твердых тканей эмали и дентина", category: "therapy" },
  { id: "Defective_Restoration", label: "Дефект пломбы (Дп)", desc: "Краевая проницаемость, вторичный кариес / скол", category: "therapy" },
  { id: "Filled", label: "Пломба (П)", desc: "Анатомическая реставрация твердых тканей", category: "therapy" },
  { id: "Calculus", label: "Зубной камень (Зк)", desc: "Минерализованные над/поддесневые отложения", category: "therapy" },

  // 2. Эндодонтия и корни
  { id: "Pulpitis", label: "Пульпит (P)", desc: "Воспаление сосудисто-нервного пучка зуба", category: "endo" },
  { id: "Periodontitis", label: "Периодонтит (Pt)", desc: "Периапикальный очаг деструкции костной ткани", category: "endo" },
  { id: "Root_Canal_Treated", label: "Каналы лечены (Кл)", desc: "Эндодонтическая обтурация корневых каналов", category: "endo" },
  { id: "Root", label: "Корень (R)", desc: "Разрушение коронковой части зуба >80%", category: "endo" },

  // 3. Ортопедия и микропротезирование
  { id: "Crown", label: "Коронка (К)", desc: "Искусственная ортопедическая коронка", category: "orthopedics" },
  { id: "Bridge", label: "Мост / Понтик (И)", desc: "Промежуточная искусственная часть мостовидного протеза", category: "orthopedics" },
  { id: "Veneer", label: "Винир (В)", desc: "Керамическая эстетическая накладка", category: "orthopedics" },
  { id: "Inlay", label: "Вкладка (ВК)", desc: "Микропротезирование керамической вкладкой inlay/onlay", category: "orthopedics" },

  // 4. Хирургия и дентальная имплантация
  { id: "Implant", label: "Имплантат (Им)", desc: "Установленный дентальный имплантат с абатментом", category: "surgery" },
  { id: "Planned_Implant", label: "Имплант в плане", desc: "Запланированная дентальная имплантация", category: "surgery" },
  { id: "Missing", label: "Удален (0)", desc: "Отсутствующий зуб, дефект зубного ряда", category: "surgery" },
  { id: "Retained", label: "Ретинированный (Р)", desc: "Непрорезавшийся зуб в костной ткани челюсти", category: "surgery" },
] as const;

export const PAYMENT_METHOD_OPTIONS = [
  { id: "sbp", label: "СБП (QR-код)", desc: "Оплата по QR-коду, мгновенный чек" },
  { id: "card", label: "Банковская карта (POS)", desc: "Эквайринг у кресла" },
  { id: "cash", label: "Наличные в кассу", desc: "Без сдачи" },
] as const;
