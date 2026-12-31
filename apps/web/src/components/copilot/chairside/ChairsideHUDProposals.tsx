import React from "react";
import { AlertCircle, Check } from "lucide-react";
import { formatKopecksToRub, rublesToKopecks } from "@dental/shared";
import { DenteButton } from "../../ui/index.js";
import type {
  ChairsideToothProposal,
  ChairsideServiceProposal,
  ChairsideSoapProposal,
  ChairsideAnestheticProposal,
  ChairsideConsentProposal,
  ChairsideSafetyAlert,
} from "./chairsideTypes";

function formatCarpulesCount(count: number): string {
  const safe = Number.isFinite(count) && count > 0 ? count : 1;
  if (!Number.isInteger(safe)) {
    return `${safe} карпулы`;
  }
  const mod100 = safe % 100;
  const mod10 = safe % 10;
  if (mod100 >= 11 && mod100 <= 14) return `${safe} карпул`;
  if (mod10 === 1) return `${safe} карпула`;
  if (mod10 >= 2 && mod10 <= 4) return `${safe} карпулы`;
  return `${safe} карпул`;
}

function formatConsentLabel(proposal?: ChairsideConsentProposal | null): string {
  const proc = proposal?.procedureType?.trim();
  if (proc) {
    if (/кариес|терапевтич/i.test(proc)) return "На лечение кариеса";
    if (/эндодонт|канал/i.test(proc)) return "На лечение каналов";
    if (/гигиен/i.test(proc)) return "На профгигиену";
    return proc;
  }
  return "Перед лечением";
}

export interface ChairsideHUDProposalsProps {
  toothProposal: ChairsideToothProposal | null;
  servicesProposal: ChairsideServiceProposal[];
  servicesTotalPrice: number;
  servicesTotalKopecks?: number | undefined;
  soapProposal: ChairsideSoapProposal;
  anestheticProposal: ChairsideAnestheticProposal | null;
  consentProposal?: ChairsideConsentProposal | null | undefined;
  safetyAlert: ChairsideSafetyAlert | null;
  onApplyTooth: () => void;
  onApplyServices: () => void;
  onApplySoap: () => void;
  onEditSoap?: (() => void) | undefined;
  onApplyAll?: (() => void) | undefined;
  onDisposeCarpule?: ((drug: string, count: number) => void) | undefined;
  onPrintInformedConsent?: ((code: string) => void) | undefined;
  onDismissSafetyAlert: () => void;
}

export const ChairsideHUDProposals: React.FC<ChairsideHUDProposalsProps> = ({
  toothProposal,
  servicesProposal,
  servicesTotalPrice,
  servicesTotalKopecks,
  soapProposal,
  anestheticProposal,
  consentProposal,
  safetyAlert,
  onApplyTooth,
  onApplyServices,
  onApplySoap,
  onEditSoap,
  onApplyAll,
  onDisposeCarpule,
  onPrintInformedConsent,
  onDismissSafetyAlert,
}) => {
  const hasAnyProposal = Boolean(
    toothProposal ||
    servicesProposal.length > 0 ||
    soapProposal?.diagnosis ||
    soapProposal?.complaint ||
    soapProposal?.treatmentPlan ||
    anestheticProposal ||
    safetyAlert ||
    consentProposal
  );

  if (!hasAnyProposal) {
    return (
      <div
        className="chairside-hud-empty-proposals p-4 rounded-xl border border-dashed border-[var(--line)] text-center text-xs text-[var(--muted)]"
        data-testid="chairside-empty-proposals"
      >
        <p className="m-0 font-medium text-[var(--ink)]">Предложений пока нет</p>
        <p className="mt-1 mb-0 text-[11px]">Назовите зуб или жалобы в микрофон или выберите подсказку выше.</p>
      </div>
    );
  }

  const hasBatchActions = Boolean(
    toothProposal ||
    servicesProposal.length > 0 ||
    soapProposal?.diagnosis ||
    soapProposal?.treatmentPlan
  );

  const soapDiagnosisLabel = soapProposal?.diagnosis
    ? soapProposal.diagnosis.toLowerCase().includes("зуб") || !toothProposal?.toothNumber
      ? soapProposal.diagnosis
      : `${soapProposal.diagnosis} (зуб ${toothProposal.toothNumber})`
    : toothProposal?.toothNumber
      ? `Зуб ${toothProposal.toothNumber}: клинический статус`
      : "Клинический статус";

  return (
    <>
      {/* Compact Batch Summary Header (single Primary CTA lives in pinned footer) */}
      {hasBatchActions && onApplyAll && (
        <div
          className="chairside-hud-macro-batch chairside-proposals-macro-banner shrink-0 px-3 py-2 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex items-center justify-between gap-2"
          data-testid="chairside-macro-batch-banner"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <Check size={14} className="text-[var(--primary-text,var(--primary))] shrink-0" />
            <span className="text-xs font-medium text-[var(--ink)]">Пакетное оформление приёма</span>
          </div>
          <span className="text-xs dente-money font-sans tabular-nums text-[var(--muted)] shrink-0">
            {servicesProposal.length > 0
              ? formatKopecksToRub(servicesTotalKopecks ?? rublesToKopecks(servicesTotalPrice))
              : "Готово"}
          </span>
        </div>
      )}

      {/* Odontogram Proposal Card */}
      {toothProposal && (
        <div className="chairside-hud-card chairside-card-odontogram" data-testid="chairside-card-odontogram">
          <div className="flex items-center justify-between mb-1.5">
            <span className="font-semibold text-xs text-[var(--ink)]">{`Зуб ${toothProposal.toothNumber}`}</span>
            <span className="text-xs text-[var(--primary-text)] font-medium">{toothProposal.stateLabel}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-xs text-[var(--muted)]">Поверхности: {toothProposal.surfaces.join(", ")}</span>
            <DenteButton
              type="button"
              variant="secondary"
              size="sm"
              onClick={onApplyTooth}
              className="chairside-hud-btn-secondary btn-apply-tooth"
              data-testid="chairside-btn-apply-tooth"
            >
              Применить к зубу
            </DenteButton>
          </div>
        </div>
      )}

      {/* Services & Billing Proposal Card */}
      {servicesProposal.length > 0 && (
        <div className="chairside-hud-card chairside-card-services" data-testid="chairside-card-services">
          <div className="flex items-center justify-between mb-1.5">
            <span className="font-semibold text-xs text-[var(--ink)]">Смета услуг ({servicesProposal.length})</span>
            <span className="text-xs font-bold dente-money font-sans tabular-nums"><span className="text-[var(--primary-text)]">{formatKopecksToRub(servicesTotalKopecks ?? rublesToKopecks(servicesTotalPrice))}</span></span>
          </div>
          <ul className="text-xs space-y-1 text-[var(--muted)] mb-2">
            {servicesProposal.map((s) => (
              <li key={s.id} className="flex justify-between items-start py-0.5 gap-2">
                <span className="shrink-0 font-mono text-[11px] text-[var(--muted)]">{s.serviceCode || s.regulatoryCode || ""}</span>
                <span className="flex-1 text-xs text-[var(--ink)] break-words leading-tight">{s.title}</span>
                <span className="shrink-0 font-medium whitespace-nowrap dente-money font-sans tabular-nums">{formatKopecksToRub(s.priceKopecks ?? rublesToKopecks(s.priceRub ?? 0))}</span>
              </li>
            ))}
          </ul>
          <DenteButton
            type="button"
            variant="secondary"
            size="sm"
            fullWidth
            onClick={onApplyServices}
            className="chairside-hud-btn-secondary btn-apply-services"
            data-testid="chairside-btn-apply-services"
          >
            Добавить в смету
          </DenteButton>
        </div>
      )}

      {/* Clinical Diary Proposal Card */}
      {(soapProposal?.diagnosis || soapProposal?.complaint || soapProposal?.treatmentPlan) && (
        <div className="chairside-hud-card chairside-card-soap" data-testid="chairside-card-soap">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-1.5">
            <span className="font-semibold text-xs text-[var(--ink)] shrink-0">Дневник приёма</span>
            <div className="flex items-center justify-between sm:justify-end gap-2 min-w-0">
              <span className="text-xs text-[var(--info-fg)] font-medium truncate">{soapDiagnosisLabel}</span>
              <DenteButton
                type="button"
                variant="ghost"
                size="sm"
                onClick={onEditSoap}
                className="btn-edit-diary h-auto max-md:min-h-[44px] px-2 text-xs text-[var(--muted)] hover:underline shrink-0"
                data-testid="chairside-btn-edit-soap"
              >
                Редактировать
              </DenteButton>
            </div>
          </div>
          <div className="text-xs text-[var(--muted)] space-y-1 mb-2">
            {soapProposal.complaint && <p><strong>Жалобы:</strong> {soapProposal.complaint}</p>}
            {soapProposal.objectiveStatus && <p><strong>Объективно:</strong> {soapProposal.objectiveStatus}</p>}
            {soapProposal.diagnosis && <p><strong>Диагноз:</strong> {soapProposal.diagnosis}</p>}
            {soapProposal.treatmentPlan && <p><strong>План лечения:</strong> {soapProposal.treatmentPlan}</p>}
          </div>
          <DenteButton
            type="button"
            variant="secondary"
            size="sm"
            fullWidth
            onClick={onApplySoap}
            className="chairside-hud-btn-secondary btn-apply-soap"
            data-testid="chairside-btn-apply-soap"
          >
            Применить в визит
          </DenteButton>
        </div>
      )}

      {/* Anesthetic Record Card */}
      {anestheticProposal && (
        <div className="chairside-hud-card chairside-card-anesthetic" data-testid="chairside-card-anesthetic">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="font-semibold text-xs text-[var(--ink)] shrink-0">Местная анестезия</span>
            <span className="text-xs text-[var(--primary-text)] font-medium text-right break-words">{anestheticProposal.drugName}</span>
          </div>
          <p className="text-xs text-[var(--muted)] mb-2">
            {`Количество: ${formatCarpulesCount(anestheticProposal.carpulesCount)}${anestheticProposal.notes ? ` · ${anestheticProposal.notes}` : ""}`}
          </p>
          <div className="flex items-center gap-2">
            <DenteButton
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                if (onDisposeCarpule) onDisposeCarpule(anestheticProposal.drugName, anestheticProposal.carpulesCount);
              }}
              className="chairside-hud-btn-secondary btn-apply-carpule flex-1"
              data-testid="chairside-btn-apply-carpule"
            >
              Применить анестезию
            </DenteButton>
            {onEditSoap && (
              <DenteButton
                type="button"
                variant="ghost"
                size="sm"
                onClick={onEditSoap}
                className="btn-edit-anesthetic text-xs text-[var(--muted)]"
              >
                Изменить
              </DenteButton>
            )}
          </div>
        </div>
      )}

      {/* Informed Consent (IDS) Card */}
      {(consentProposal || toothProposal || servicesProposal.length > 0) && (
        <div className="chairside-hud-card chairside-card-consent" data-testid="chairside-card-consent">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="font-semibold text-xs text-[var(--ink)]">Информированное согласие (ИДС)</span>
            <span className="text-xs font-medium text-[var(--primary-text)] shrink-0">{formatConsentLabel(consentProposal)}</span>
          </div>
          <p className="text-xs text-[var(--muted)] mb-2">
            {consentProposal?.consentTitle || "Информированное добровольное согласие на стоматологическое вмешательство."}
          </p>
            <DenteButton
              type="button"
              variant="secondary"
              size="sm"
              fullWidth
              onClick={() => {
                if (onPrintInformedConsent && consentProposal?.consentCode) {
                  onPrintInformedConsent(consentProposal.consentCode);
                } else if (onPrintInformedConsent) {
                  onPrintInformedConsent("");
                }
              }}
              className="chairside-hud-btn-secondary btn-apply-consent"
              data-testid="chairside-btn-apply-consent"
            >
              Печать ИДС
            </DenteButton>
        </div>
      )}

      {/* Safety & DDI Alert Card */}
      {safetyAlert && (
        <div className="chairside-hud-alert chairside-card-safety-alert flex items-start gap-2 p-2.5 rounded-lg bg-[var(--teal-surface)] border border-[var(--primary)]/20" data-testid="chairside-card-safety">
          <AlertCircle size={15} className="text-[var(--primary-text)] shrink-0 mt-0.5" />
          <div className="flex-1 text-xs">
            <h5 className="font-semibold text-[var(--ink)]">{safetyAlert.title}</h5>
            <p className="text-[var(--muted)]">{safetyAlert.description}</p>
            <DenteButton
              type="button"
              variant="ghost"
              size="sm"
              onClick={onDismissSafetyAlert}
              className="mt-1 h-auto max-md:min-h-[44px] px-1 text-xs text-[var(--primary-text)] font-medium hover:underline btn-acknowledge-safety-alert"
            >
              Понятно
            </DenteButton>
          </div>
        </div>
      )}
    </>
  );
};
