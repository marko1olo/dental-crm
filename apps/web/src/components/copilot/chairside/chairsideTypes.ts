export interface ChairsideThoughtStep {
  id: string;
  stepNumber: number;
  title: string;
  status: "pending" | "running" | "done" | "warning";
  detail?: string | undefined;
  durationMs?: number | undefined;
}

export interface ChairsideToothProposal {
  toothNumber: number;
  state: string;
  stateLabel: string;
  surfaces: string[];
  applied?: boolean | undefined;
}

export interface ChairsideServiceProposal {
  id: string;
  serviceCode: string;
  regulatoryCode?: string | undefined;
  code804n?: string | undefined;
  title: string;
  toothNumber?: number | undefined;
  quantity: number;
  priceKopecks: number;
  priceRub?: number | undefined;
  discountPercent?: number | undefined;
  applied?: boolean | undefined;
}

export interface ChairsideSoapProposal {
  complaint: string;
  anamnesis: string;
  objectiveStatus: string;
  diagnosis: string;
  treatmentPlan: string;
  recommendations?: string | undefined;
  applied?: boolean | undefined;
}

export interface ChairsideAnestheticProposal {
  drugName: string;
  carpulesCount: number;
  patientWeightKg: number;
  maxCarpules: number;
  epinephrineMcg: number;
  isCardiovascularRisk: boolean;
  notes?: string | undefined;
  applied?: boolean | undefined;
}

export interface ChairsideConsentProposal {
  consentCode: string;
  consentTitle: string;
  regulatoryBasis: string;
  procedureType: string;
  toothOrArea: string;
  applied?: boolean | undefined;
}

export interface ChairsideSafetyAlert {
  id: string;
  severity: "critical" | "warning" | "info";
  title: string;
  description: string;
  recommendedAction?: string | undefined;
  acknowledged?: boolean | undefined;
}

export interface ChairsideCopilotHUDProps {
  readonly initialOpen?: boolean | undefined;
  readonly initialDocked?: boolean | undefined;
  readonly initialCompact?: boolean | undefined;
  readonly initialMinimized?: boolean | undefined;
  readonly initialDrawerOpen?: boolean | undefined;
  readonly activeTooth?: number | null | undefined;
  readonly patientId?: string | undefined;
  readonly visitId?: string | undefined;
  readonly chairId?: string | undefined;
  readonly cabinetNumber?: string | undefined;
  readonly patientName?: string | undefined;
  readonly patientAllergies?: readonly string[] | undefined;
  readonly patientSomaticHistory?: readonly string[] | undefined;
  readonly initialThoughts?: readonly ChairsideThoughtStep[] | undefined;
  readonly initialToothProposal?: ChairsideToothProposal | null | undefined;
  readonly initialServicesProposal?: readonly ChairsideServiceProposal[] | undefined;
  readonly initialSoapProposal?: ChairsideSoapProposal | undefined;
  readonly initialAnestheticProposal?: ChairsideAnestheticProposal | null | undefined;
  readonly initialSafetyAlert?: ChairsideSafetyAlert | null | undefined;
  readonly initialPresetIndex?: number | undefined;
  readonly onApplyToothState?: ((toothNumber: number, state: string, surfaces?: string[]) => void) | undefined;
  readonly onUpdateToothStatus?: ((toothNumber: number, status: string, surfaces?: string[]) => void) | undefined;
  readonly onApplyServices?: ((services: ChairsideServiceProposal[]) => void) | undefined;
  readonly onAddBillingItem?: ((item: ChairsideServiceProposal | ChairsideServiceProposal[] | Record<string, unknown>) => void) | undefined;
  readonly onApplySoapNotes?: ((notes: Record<string, string>) => void) | undefined;
  readonly onApplySoapDiary?: ((diary: Record<string, string> | ChairsideSoapProposal) => void) | undefined;
  readonly onDisposeCarpule?: ((drugName: string, carpulesCount: number) => void) | undefined;
  readonly onPrintInformedConsent?: ((consentCode: string) => void) | undefined;
  readonly onApplyAll?: (() => void) | undefined;
  readonly onClose?: (() => void) | undefined;
  readonly className?: string | undefined;
}

export interface MatchedProtocolInfo {
  procedureName: string;
  matchedIcd10?: string | undefined;
  categoryKey: string;
  tooth?: number | null | undefined;
}

export { mapToCanonicalToothState } from "./canonicalToothStateMapper";
export { CLINICAL_PRESETS, defaultPreset, type ClinicalPreset } from "./chairsidePresets";
