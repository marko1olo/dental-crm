/**
 * apps/web/src/components/visit/mobileChairside/ChairsideTeethQuickSelector.tsx
 * DENTE Dental CRM — Sovereign Mobile Chairside Visit Workspace (Layer 1: Quadrant Teeth Selector)
 */

import React, { useMemo, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { triggerHaptic } from "../../../native/mobileBridge";
import { showToast } from "../../GlobalToast";
import { ToothQuickStatusSheet } from "./ToothQuickStatusSheet";
import { DenteButton } from "../../ui";
import type { ChairsideTeethQuickSelectorProps } from "./types";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export const ChairsideTeethQuickSelector: React.FC<ChairsideTeethQuickSelectorProps> = ({
  activeQuadrant,
  onQuadrantChange,
  toothStateByCode = {},
  setToothState,
  patientAgeYears,
  testId = "mobile-chairside-workspace",
}) => {
  const [selectedToothModal, setSelectedToothModal] = useState<string | null>(null);

  const isPrimary = patientAgeYears !== undefined && patientAgeYears < 6;
  const isMixed = patientAgeYears !== undefined && patientAgeYears >= 6 && patientAgeYears < 12;
  const isChild = isPrimary || isMixed;

  // Quadrant tooth mapping (FDI notation)
  const quadrantTeeth = useMemo(() => {
    if (isPrimary) {
      switch (activeQuadrant) {
        case 1:
          return ["55", "54", "53", "52", "51"];
        case 2:
          return ["61", "62", "63", "64", "65"];
        case 3:
          return ["85", "84", "83", "82", "81"];
        case 4:
          return ["71", "72", "73", "74", "75"];
      }
    }
    if (isMixed) {
      switch (activeQuadrant) {
        case 1:
          return ["16", "55", "54", "53", "52", "51"];
        case 2:
          return ["61", "62", "63", "64", "65", "26"];
        case 3:
          return ["46", "85", "84", "83", "82", "81"];
        case 4:
          return ["71", "72", "73", "74", "75", "36"];
      }
    }
    switch (activeQuadrant) {
      case 1:
        return ["18", "17", "16", "15", "14", "13", "12", "11"];
      case 2:
        return ["21", "22", "23", "24", "25", "26", "27", "28"];
      case 3:
        return ["48", "47", "46", "45", "44", "43", "42", "41"];
      case 4:
        return ["31", "32", "33", "34", "35", "36", "37", "38"];
    }
  }, [activeQuadrant, isPrimary, isMixed]);

  const q1Label = isPrimary ? "Q5 (55–51)" : isMixed ? "Q5 (16+55–51)" : "Q1 (18–11)";
  const q2Label = isPrimary ? "Q6 (61–65)" : isMixed ? "Q6 (61–65+26)" : "Q2 (21–28)";
  const q3Label = isPrimary ? "Q8 (85–81)" : isMixed ? "Q8 (46+85–81)" : "Q3 (48–41)";
  const q4Label = isPrimary ? "Q7 (71–75)" : isMixed ? "Q7 (71–75+36)" : "Q4 (31–38)";

  const handleMarkAllTeethHealthy = () => {
    triggerHaptic("success");
    const allTeeth = isPrimary
      ? ["55", "54", "53", "52", "51", "61", "62", "63", "64", "65", "85", "84", "83", "82", "81", "71", "72", "73", "74", "75"]
      : [
          "18", "17", "16", "15", "14", "13", "12", "11",
          "21", "22", "23", "24", "25", "26", "27", "28",
          "48", "47", "46", "45", "44", "43", "42", "41",
          "31", "32", "33", "34", "35", "36", "37", "38",
        ];
    if (setToothState) {
      for (const t of allTeeth) {
        setToothState(t, "Healthy");
      }
    }
    if (typeof window !== "undefined") {
      emitClinicEvent("odontogram:batch-update-tooth", { state: "Healthy", teeth: allTeeth });
    }
    showToast("✓ Все зубы интактны (Физиологическая норма)", "success");
  };

  const gridClass = isPrimary
    ? "grid grid-cols-5 gap-1.5 mt-2"
    : isMixed
      ? "grid grid-cols-6 gap-1.5 mt-2"
      : "mobile-teeth-grid-8 mt-2";

  return (
    <>
      <div className="mobile-chairside-grouped-card">
        <div className="mobile-chairside-card-title">
          {isChild ? "Зубная формула детского приёма (51–85)" : "Зубная формула по квадрантам"}
        </div>
        <div className="p-3">
          <DenteButton
            type="button"
            variant="secondary"
            size="lg"
            onClick={handleMarkAllTeethHealthy}
            className="mobile-chairside-teeth-norm-action w-full justify-between"
            data-testid={`${testId}-teeth-norm-btn`}
          >
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-current shrink-0" />
              <span className="font-bold text-[14px]">Норма (интактный ряд)</span>
            </span>
            <span className="text-[12px] opacity-80 font-medium">{isPrimary ? "Все 20" : "Все 32"}</span>
          </DenteButton>

          <div className="mobile-quadrant-tabs">
            <DenteButton
              type="button"
              variant={activeQuadrant === 1 ? "primary" : "secondary"}
              size="sm"
              onClick={() => {
                triggerHaptic("selection");
                onQuadrantChange(1);
              }}
              className={`mobile-quadrant-tab ${activeQuadrant === 1 ? "is-active" : ""}`}
            >
              {q1Label}
            </DenteButton>
            <DenteButton
              type="button"
              variant={activeQuadrant === 2 ? "primary" : "secondary"}
              size="sm"
              onClick={() => {
                triggerHaptic("selection");
                onQuadrantChange(2);
              }}
              className={`mobile-quadrant-tab ${activeQuadrant === 2 ? "is-active" : ""}`}
            >
              {q2Label}
            </DenteButton>
            <DenteButton
              type="button"
              variant={activeQuadrant === 3 ? "primary" : "secondary"}
              size="sm"
              onClick={() => {
                triggerHaptic("selection");
                onQuadrantChange(3);
              }}
              className={`mobile-quadrant-tab ${activeQuadrant === 3 ? "is-active" : ""}`}
            >
              {q3Label}
            </DenteButton>
            <DenteButton
              type="button"
              variant={activeQuadrant === 4 ? "primary" : "secondary"}
              size="sm"
              onClick={() => {
                triggerHaptic("selection");
                onQuadrantChange(4);
              }}
              className={`mobile-quadrant-tab ${activeQuadrant === 4 ? "is-active" : ""}`}
            >
              {q4Label}
            </DenteButton>
          </div>

          <div className="mobile-teeth-scroller-wrap" data-testid={`${testId}-teeth-scroller`}>
            <div className={`mobile-teeth-horizontal-scroller ${gridClass}`}>
            {quadrantTeeth.map((tooth) => {
              const status = toothStateByCode[tooth] || "Healthy";
              const isHealthy = status === "Healthy" || status === "watch";
              return (
                <DenteButton
                  key={tooth}
                  type="button"
                  variant="secondary"
                  size="sm"
                  multiline
                  onClick={() => {
                    triggerHaptic("selection");
                    setSelectedToothModal(tooth);
                  }}
                  aria-label={`Зуб ${tooth}: ${status === "Healthy" ? "Норма" : status}`}
                  title={`Зуб ${tooth}: ${status === "Healthy" ? "Норма" : status}`}
                  className={`mobile-tooth-tile flex-col ${
                    selectedToothModal === tooth ? "is-selected" : ""
                  }`}
                  data-testid={`${testId}-tooth-tile-${tooth}`}
                >
                  <span className="flex flex-col items-center justify-center w-full text-center">
                    <span className="mobile-tooth-number">{tooth}</span>
                    {selectedToothModal === tooth ? (
                      <span className="inline-flex rounded bg-[var(--paper)] shrink-0">
                        <span
                          className={`mobile-tooth-status-tag border ${
                            isHealthy
                              ? "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"
                              : "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"
                          }`}
                        >
                          {status === "Healthy" ? "✓" : status}
                        </span>
                      </span>
                    ) : (
                      <span
                        className={`mobile-tooth-status-tag border ${
                          isHealthy
                            ? "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"
                            : "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"
                        }`}
                      >
                        {status === "Healthy" ? "✓" : status}
                      </span>
                    )}
                  </span>
                </DenteButton>
              );
            })}
            </div>
          </div>
          <p className="m-0 mt-2 text-xs text-[var(--ink-muted)] leading-snug">
            Нажмите на номер зуба, чтобы выбрать статус и поверхность.
          </p>
        </div>
      </div>

      {/* NATIVE iOS BOTTOM SHEET: ВЫБОР СТАТУСА ЗУБА (Apple HIG §2.2) */}
      <ToothQuickStatusSheet
        isOpen={Boolean(selectedToothModal)}
        toothNumber={selectedToothModal}
        currentStatus={selectedToothModal ? toothStateByCode[selectedToothModal] : undefined}
        onClose={() => setSelectedToothModal(null)}
        onSelectStatus={(statusId, item) => {
          if (selectedToothModal && setToothState) {
            setToothState(selectedToothModal, statusId);
            if (typeof window !== "undefined") {
              emitClinicEvent("odontogram:update-tooth", { toothNumber: selectedToothModal, state: statusId });
            }
            showToast(`Зуб ${selectedToothModal}: ${item.label}`, "info");
          }
          setSelectedToothModal(null);
        }}
        testId={`${testId}-tooth-sheet`}
      />
    </>
  );
};
