import React from "react";
import { AlertTriangle, CheckCircle2, Clock, Loader2 } from "lucide-react";
import type { ReactStepItem } from "../copilotTypes";

export const DEFAULT_DENTE_REACT_STEPS: ReactStepItem[] = [
  {
    id: "step_patient_anamnesis",
    stepNumber: 1,
    title: "Поиск карты пациента и открытого визита...",
    status: "pending",
    detail: "Идентификация пациента и данных приёма",
    icon: "search",
  },
  {
    id: "step_odontogram_status",
    stepNumber: 2,
    title: "Клинический осмотр и статус зубной формулы...",
    status: "pending",
    detail: "Анализ одонтограммы и диагностических находок",
    icon: "xray",
  },
  {
    id: "step_clinic_context",
    stepNumber: 3,
    title: "Проверка контекста и ограничений клиники",
    status: "pending",
    detail: "Сверка настроек клиники и активного визита",
    icon: "shield",
  },
  {
    id: "step_treatment_tiers",
    stepNumber: 4,
    title: "Формирование клинического протокола и сметы...",
    status: "pending",
    detail: "Формирование дневника приёма и позиций прейскуранта",
    icon: "plan",
  },
];

export function getReactStepIcon(step: ReactStepItem): React.ReactNode {
  if (step.status === "running") {
    return <Loader2 size={16} className="copilot-rt-step-icon running copilot-agent-step-spinner text-[var(--primary-text,var(--primary))]" />;
  }
  if (step.status === "done") {
    return <CheckCircle2 size={16} className="copilot-rt-step-icon done text-[var(--success)]" />;
  }
  if (step.status === "failed") {
    return <AlertTriangle size={16} className="copilot-rt-step-icon failed text-[var(--danger)]" />;
  }
  return <Clock size={16} className="copilot-rt-step-icon pending text-[var(--ink-muted)]" />;
}
