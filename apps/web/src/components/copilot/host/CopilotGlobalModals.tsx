import React, { Suspense } from 'react';
import { lazyWithRetry } from '../../../lib/lazyWithRetry';
import { useVisitStore } from '../../../store/visitStore';
import type { VisitNoteFieldsPatch, SpecialtyCategoryKey } from '../../visit/clinicalCatalog/clinicalProtocolsTypes';

const ChairsideCopilotHUD = lazyWithRetry(() =>
  import('../ChairsideCopilotHUD').then((m) => ({
    default: m.ChairsideCopilotHUD,
  })),
);

const CopilotVoiceStenographer = lazyWithRetry(() =>
  import('../CopilotVoiceStenographer').then((m) => ({
    default: m.CopilotVoiceStenographer,
  })),
);

const ClinicalProtocolsCatalogModal = lazyWithRetry(() =>
  import('../../visit/clinicalCatalog/ClinicalProtocolsCatalogModal').then((m) => ({
    default: m.ClinicalProtocolsCatalogModal,
  })),
);

export interface CopilotGlobalModalsProps {
  isHudOpen: boolean;
  closeHud: () => void;
  isCatalogModalOpen: boolean;
  closeCatalogModal: () => void;
  catalogTooth: number | null;
  catalogSpecialty: SpecialtyCategoryKey;
  onApplyCatalogPatch: (patch: VisitNoteFieldsPatch, successMessage: string) => void;
  isVoiceModalOpen: boolean;
  closeVoiceModal: () => void;
  patientId?: string | undefined;
  patientName?: string | undefined;
  patientAllergies?: string[] | undefined;
  activeTooth: number | null;
}

export const CopilotGlobalModals: React.FC<CopilotGlobalModalsProps> = ({
  isHudOpen,
  closeHud,
  isCatalogModalOpen,
  closeCatalogModal,
  catalogTooth,
  catalogSpecialty,
  onApplyCatalogPatch,
  isVoiceModalOpen,
  closeVoiceModal,
  patientId,
  patientName,
  patientAllergies,
  activeTooth,
}) => {
  if (!isHudOpen && !isCatalogModalOpen && !isVoiceModalOpen) {
    return null;
  }

  return (
    <Suspense fallback={null}>
      {isHudOpen && (
        <ChairsideCopilotHUD
          key={`hud-${patientId ?? "none"}`}
          initialOpen={true}
          patientId={patientId}
          patientName={patientName}
          patientAllergies={patientAllergies}
          activeTooth={activeTooth}
          onClose={closeHud}
        />
      )}

      {isCatalogModalOpen && (
        <ClinicalProtocolsCatalogModal
          isOpen={isCatalogModalOpen}
          onClose={closeCatalogModal}
          activeTooth={catalogTooth ?? activeTooth ?? null}
          currentNoteForm={useVisitStore.getState().visitNoteForm}
          onApplyPatch={onApplyCatalogPatch}
          initialSpecialty={catalogSpecialty}
        />
      )}

      {isVoiceModalOpen && (
        <CopilotVoiceStenographer
          key={`steno-${patientId ?? "none"}`}
          isOpen={isVoiceModalOpen}
          onClose={closeVoiceModal}
          patientId={patientId}
          activeTooth={activeTooth}
          patientName={patientName}
        />
      )}
    </Suspense>
  );
};
