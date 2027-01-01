import { useVisitStore, type VisitToothUiState } from '../../../store/visitStore';
import { clientLogger } from '../../../services/logging/clientLogger.js';

const EMK_DIARY_ACTIONS: ReadonlySet<string> = new Set([
  'save_diary',
  'save_visit_diary',
  'create_visit_diary',
  'update_visit_diary',
  'append_visit_note',
  'update_visit_note',
  'save_clinical_note',
  'record_visit_diary',
  'apply_visit_bundle',
  'record_treatment',
  'generate_clinical_protocol_entry',
  'generate_clinical_protocol',
  'emk_diary',
  'emk.save_diary',
  'emk.save_visit_diary',
  'emk.apply_visit_bundle',
  'emk.record_treatment',
  'specialties.save_visit_diary',
]);

const DRAFT_ONLY_EMK_ACTIONS: ReadonlySet<string> = new Set([
  'generate_clinical_protocol_entry',
  'generate_clinical_protocol',
  'save_diary',
  'save_visit_diary',
  'create_visit_diary',
  'update_visit_diary',
  'append_visit_note',
  'update_visit_note',
  'save_clinical_note',
  'record_visit_diary',
  'emk_diary',
  'emk.save_diary',
  'emk.save_visit_diary',
  'specialties.save_visit_diary',
]);

const TOOTH_MUTATION_ACTIONS: ReadonlySet<string> = new Set([
  'update_tooth_status',
  'set_tooth_status',
  'set_surfaces_batch',
  'extract_tooth',
  'clear_formula',
  'batch_update_teeth',
  'odontogram_update',
  'update_odontogram',
  'odontogram.update_tooth_status',
  'odontogram.set_surfaces_batch',
  'odontogram.extract_tooth',
  'odontogram.clear_formula',
]);

const PLAN_ESTIMATE_ACTIONS: ReadonlySet<string> = new Set([
  'create_treatment_plan',
  'update_treatment_plan',
  'add_plan_item',
  'create_estimate',
  'update_estimate',
  'add_estimate_item',
  'plans.create_plan',
  'plans.update_plan',
  'plans.add_item',
]);

function mapRawToothStateToVisitUiState(rawState: string): VisitToothUiState {
  const lower = rawState.trim().toLowerCase();
  switch (lower) {
    case 'idle':
    case 'healthy':
      return 'idle';
    case 'watch':
      return 'watch';
    case 'planned':
    case 'planned_implant':
      return 'planned';
    case 'done':
    case 'filling':
    case 'filled':
    case 'implant':
      return 'done';
    case 'missing':
    case 'extracted':
      return 'missing';
    case 'caries':
      return 'caries';
    case 'pulpitis':
    case 'periodontitis':
      return 'pulpitis';
    case 'root':
    case 'mobility':
    case 'mobility_1':
    case 'mobility_2':
    case 'mobility_3':
    case 'mobility_i':
    case 'mobility_ii':
    case 'mobility_iii':
    case 'mobility_iv':
      return 'treatment';
    case 'crown':
      return 'crown';
    case 'planned_crown':
      return 'planned_crown';
    default:
      return 'treatment';
  }
}

function mapRawToothStateToBadgeState(rawState: string): VisitToothUiState {
  const lower = rawState.trim().toLowerCase();
  switch (lower) {
    case 'idle':
    case 'healthy':
      return 'idle';
    case 'missing':
    case 'extracted':
      return 'missing';
    case 'pulpitis':
    case 'periodontitis':
      return 'pulpitis';
    case 'caries':
    case 'watch':
      return 'watch';
    case 'root':
    case 'mobility':
    case 'mobility_1':
    case 'mobility_2':
    case 'mobility_3':
    case 'mobility_i':
    case 'mobility_ii':
    case 'mobility_iii':
    case 'mobility_iv':
      return 'treatment';
    case 'filling':
    case 'filled':
    case 'done':
    case 'crown':
    case 'implant':
      return 'done';
    case 'planned':
    case 'planned_crown':
    case 'planned_implant':
      return 'planned';
    default:
      return 'treatment';
  }
}

function resolveCanonicalActionKey(rawName: string, finalArgs: Record<string, unknown>): {
  readonly key: string;
  readonly nestedArgs: Record<string, unknown>;
} {
  const normalized = rawName.trim().toLowerCase();
  if (normalized === 'crm_call' && typeof finalArgs.domain === 'string' && typeof finalArgs.action === 'string') {
    const domain = finalArgs.domain.trim().toLowerCase();
    const action = finalArgs.action.trim().toLowerCase();
    const rawNested = finalArgs.args;
    const nestedArgs =
      rawNested && typeof rawNested === 'object' && !Array.isArray(rawNested)
        ? Object.fromEntries(Object.entries(rawNested))
        : finalArgs;
    return { key: `${domain}.${action}`, nestedArgs };
  }
  return { key: normalized, nestedArgs: finalArgs };
}

export function syncVisitStoreWithAction(rawName: string, finalArgs: Record<string, unknown>): void {
  try {
    const store = useVisitStore.getState();
    const { key: actionKey, nestedArgs: args } = resolveCanonicalActionKey(rawName, finalArgs);
    const explicitTooth = args.tooth
      ? String(args.tooth)
      : (Array.isArray(args.teeth) && args.teeth.length > 0 && args.teeth[0]
        ? String(args.teeth[0])
        : null);

    if (EMK_DIARY_ACTIONS.has(actionKey)) {
      const diagStr = args.diagnosis
        ? String(args.diagnosis)
        : (args.diagnosisMkb
          ? String(args.diagnosisMkb)
          : (args.icd10 ? String(args.icd10) : undefined));

      if (explicitTooth) {
        const isDraftOnly = DRAFT_ONLY_EMK_ACTIONS.has(actionKey) && args.status !== 'completed';
        const toothBadge: VisitToothUiState = isDraftOnly ? 'treatment' : 'done';
        store.applyAiToothCodes(
          [explicitTooth],
          toothBadge,
          { [explicitTooth]: toothBadge },
          diagStr ? { [explicitTooth]: diagStr } : undefined,
        );
      }
      store.setVisitNoteForm((prev) => ({
        ...prev,
        complaint: args.complaint || args.complaints ? String(args.complaint || args.complaints) : prev.complaint,
        anamnesis: args.anamnesis ? String(args.anamnesis) : prev.anamnesis,
        objectiveStatus: args.objectiveStatus || args.objective || args.statusLocalis
          ? String(args.objectiveStatus || args.objective || args.statusLocalis)
          : prev.objectiveStatus,
        diagnosis: diagStr ?? prev.diagnosis,
        treatmentPlan: args.treatmentPlan || args.treatment || args.treatmentProtocol
          ? String(args.treatmentPlan || args.treatment || args.treatmentProtocol)
          : prev.treatmentPlan,
      }));
    } else if (TOOTH_MUTATION_ACTIONS.has(actionKey)) {
      const teethList = Array.isArray(args.targetTeeth) && args.targetTeeth.length > 0
        ? args.targetTeeth.map(String)
        : Array.isArray(args.teeth) && args.teeth.length > 0
          ? args.teeth.map(String)
          : explicitTooth
            ? [explicitTooth]
            : (args.toothNumber !== undefined ? [String(args.toothNumber)] : []);
      if (teethList.length > 0) {
        const diagStr = args.diagnosis ? String(args.diagnosis) : undefined;
        const rawState = String(
          actionKey === 'extract_tooth' || actionKey === 'odontogram.extract_tooth'
            ? 'extracted'
            : (args.newState ?? args.state ?? args.status ?? 'treatment'),
        ).toLowerCase();
        const badgeState = mapRawToothStateToBadgeState(rawState);
        const mappedUiState = mapRawToothStateToVisitUiState(rawState);
        const stateMap: Record<string, VisitToothUiState> = {};
        const diagMap: Record<string, string> = {};
        for (const t of teethList) {
          stateMap[t] = mappedUiState;
          if (diagStr) diagMap[t] = diagStr;
        }
        store.applyAiToothCodes(
          teethList,
          badgeState,
          stateMap,
          Object.keys(diagMap).length > 0 ? diagMap : undefined,
        );
      }
    } else if (PLAN_ESTIMATE_ACTIONS.has(actionKey)) {
      const teethList = Array.isArray(args.teeth) && args.teeth.length > 0
        ? args.teeth.map(String)
        : (args.tooth ? [String(args.tooth)] : []);

      if (teethList.length > 0) {
        const plannedMap: Record<string, 'planned'> = {};
        teethList.forEach((t) => { plannedMap[t] = 'planned'; });
        store.applyAiToothCodes(teethList, 'planned', plannedMap);
      }
    }
  } catch (err) {
    clientLogger.warn('Ошибка синхронизации действия Copilot с состоянием визита', err, {
      module: 'actionConfirmStoreSync',
      actionName: rawName,
    });
  }
}
