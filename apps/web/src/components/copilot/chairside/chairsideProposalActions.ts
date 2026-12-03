import { kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { useCopilotStore } from "../../../store/copilotStore";
import { mapToCanonicalToothState } from "./canonicalToothStateMapper";
import type {
  ChairsideServiceProposal,
  ChairsideSoapProposal,
  ChairsideToothProposal,
} from "./chairsideTypes";

export function applyChairsideToothProposal(params: {
  readonly toothProposal: ChairsideToothProposal | null;
  readonly patientId?: string | null | undefined;
  readonly onApplyToothState?: ((tooth: number, state: string, surfaces?: string[]) => void) | undefined;
  readonly onUpdateToothStatus?: ((tooth: number, state: string, surfaces?: string[]) => void) | undefined;
}): boolean {
  const { toothProposal, patientId, onApplyToothState, onUpdateToothStatus } = params;
  if (!toothProposal) return false;
  const canonicalState = mapToCanonicalToothState(toothProposal.state);
  if (onApplyToothState) {
    onApplyToothState(toothProposal.toothNumber, canonicalState, toothProposal.surfaces);
  }
  if (onUpdateToothStatus) {
    onUpdateToothStatus(toothProposal.toothNumber, canonicalState, toothProposal.surfaces);
  }
  if (typeof window !== "undefined") {
    emitClinicEvent("odontogram:update", {
      toothNumber: toothProposal.toothNumber,
      status: canonicalState,
      surfaces: toothProposal.surfaces,
    });
  }
  useCopilotStore.getState().savePendingDictationDraft({
    ...(patientId ? { patientId } : {}),
    toothUpdates: [
      {
        toothNumber: toothProposal.toothNumber,
        status: canonicalState,
        surfaces: toothProposal.surfaces,
      },
    ],
  });
  return true;
}

export function applyChairsideServicesProposal(params: {
  readonly servicesProposal: ChairsideServiceProposal[];
  readonly servicesTotalKopecks: number;
  readonly servicesTotalPrice: number;
  readonly patientId?: string | null | undefined;
  readonly onApplyServices?: ((services: ChairsideServiceProposal[]) => void) | undefined;
  readonly onAddBillingItem?: ((services: ChairsideServiceProposal[]) => void) | undefined;
}): void {
  const {
    servicesProposal,
    servicesTotalKopecks,
    servicesTotalPrice,
    patientId,
    onApplyServices,
    onAddBillingItem,
  } = params;
  if (onApplyServices) onApplyServices(servicesProposal);
  if (onAddBillingItem) onAddBillingItem(servicesProposal);
  if (typeof window !== "undefined") {
    emitClinicEvent("billing:add-item", {
      items: servicesProposal,
      totalKopecks: servicesTotalKopecks,
      totalRub: servicesTotalPrice,
    });
  }
  useCopilotStore.getState().savePendingDictationDraft({
    ...(patientId ? { patientId } : {}),
    billingServices: servicesProposal.map((s) => ({
      code: s.serviceCode || s.code804n || "A16.07.002",
      name: s.title,
      title: s.title,
      price: s.priceRub ?? kopecksToRubles(s.priceKopecks ?? 0),
      priceRub: s.priceRub ?? kopecksToRubles(s.priceKopecks ?? 0),
      priceKopecks:
        typeof s.priceKopecks === "number" ? s.priceKopecks : rublesToKopecks(s.priceRub ?? 0),
      toothNumber: s.toothNumber,
    })),
  });
}

export function applyChairsideSoapProposal(params: {
  readonly soapProposal: ChairsideSoapProposal;
  readonly patientId?: string | null | undefined;
  readonly onApplySoapNotes?: ((patch: Record<string, string>) => void) | undefined;
  readonly onApplySoapDiary?: ((patch: Record<string, string>) => void) | undefined;
}): Record<string, string> {
  const { soapProposal, patientId, onApplySoapNotes, onApplySoapDiary } = params;
  const patch: Record<string, string> = {
    complaint: soapProposal.complaint,
    anamnesis: soapProposal.anamnesis,
    objectiveStatus: soapProposal.objectiveStatus,
    diagnosis: soapProposal.diagnosis,
    treatmentPlan: soapProposal.treatmentPlan,
    recommendations: soapProposal.recommendations || "",
  };
  if (onApplySoapNotes) onApplySoapNotes(patch);
  if (onApplySoapDiary) onApplySoapDiary(patch);
  if (typeof window !== "undefined") {
    emitClinicEvent("soap:apply-protocol", patch);
  }
  useCopilotStore.getState().savePendingDictationDraft({
    ...(patientId ? { patientId } : {}),
    soapPatch: patch,
  });
  return patch;
}
