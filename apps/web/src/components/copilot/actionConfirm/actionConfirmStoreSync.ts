import { useVisitStore, type VisitToothUiState } from '../../../store/visitStore';
import { clientLogger } from '../../../services/logging/clientLogger.js';

function mapRawToothStateToVisitUiState(rawState: string): VisitToothUiState {
  const lower = rawState.trim().toLowerCase();
  switch (lower) {
    case 'idle':
    case 'healthy':
      return 'idle';
    case 'watch':
      return 'watch';
    case 'planned':
      return 'planned';
    case 'done':
    case 'filling':
    case 'filled':
      return 'done';
    case 'missing':
    case 'extracted':
      return 'missing';
    case 'caries':
      return 'caries';
    case 'pulpitis':
    case 'periodontitis':
      return 'pulpitis';
    case 'crown':
      return 'crown';
    case 'planned_crown':
      return 'planned_crown';
    default:
      return 'treatment';
  }
}

export function syncVisitStoreWithAction(rawName: string, finalArgs: Record<string, unknown>): void {
  try {
    const store = useVisitStore.getState();
    const explicitTooth = finalArgs.tooth
      ? String(finalArgs.tooth)
      : (Array.isArray(finalArgs.teeth) && finalArgs.teeth.length > 0 && finalArgs.teeth[0]
        ? String(finalArgs.teeth[0])
        : null);

    if (
      rawName.includes('043') ||
      rawName.includes('diary') ||
      rawName.includes('note') ||
      rawName.includes('emk') ||
      rawName.includes('protocol') ||
      rawName.includes('record_treatment') ||
      rawName.includes('generate_clinical_protocol')
    ) {
      const diagStr = finalArgs.diagnosis
        ? String(finalArgs.diagnosis)
        : (finalArgs.diagnosisMkb
          ? String(finalArgs.diagnosisMkb)
          : (finalArgs.icd10 ? String(finalArgs.icd10) : undefined));

      if (explicitTooth) {
        store.applyAiToothCodes([explicitTooth], 'done', { [explicitTooth]: 'treatment' }, diagStr ? { [explicitTooth]: diagStr } : undefined);
      }
      store.setVisitNoteForm((prev) => ({
        ...prev,
        complaint: finalArgs.complaint || finalArgs.complaints ? String(finalArgs.complaint || finalArgs.complaints) : prev.complaint,
        anamnesis: finalArgs.anamnesis ? String(finalArgs.anamnesis) : prev.anamnesis,
        objectiveStatus: finalArgs.objectiveStatus || finalArgs.objective || finalArgs.statusLocalis
          ? String(finalArgs.objectiveStatus || finalArgs.objective || finalArgs.statusLocalis)
          : prev.objectiveStatus,
        diagnosis: diagStr ?? prev.diagnosis,
        treatmentPlan: finalArgs.treatmentPlan || finalArgs.treatment || finalArgs.treatmentProtocol
          ? String(finalArgs.treatmentPlan || finalArgs.treatment || finalArgs.treatmentProtocol)
          : prev.treatmentPlan,
      }));
    } else if (
      rawName.includes('update_tooth_status') ||
      rawName.includes('tooth') ||
      rawName.includes('odontogram')
    ) {
      const teethList = Array.isArray(finalArgs.targetTeeth) && finalArgs.targetTeeth.length > 0
        ? finalArgs.targetTeeth.map(String)
        : Array.isArray(finalArgs.teeth) && finalArgs.teeth.length > 0
          ? finalArgs.teeth.map(String)
          : explicitTooth
            ? [explicitTooth]
            : (finalArgs.toothNumber !== undefined ? [String(finalArgs.toothNumber)] : []);
      if (teethList.length > 0) {
        const diagStr = finalArgs.diagnosis ? String(finalArgs.diagnosis) : undefined;
        const rawState = String(finalArgs.newState ?? finalArgs.state ?? finalArgs.status ?? 'treatment').toLowerCase();
        const badgeState: 'done' | 'planned' | 'watch' =
          rawState.includes('fill') || rawState.includes('crown') || rawState.includes('done')
            ? 'done'
            : rawState.includes('caries') || rawState.includes('watch')
              ? 'watch'
              : 'planned';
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
    } else if (rawName.includes('estimate') || rawName.includes('plan')) {
      const teethList = Array.isArray(finalArgs.teeth) && finalArgs.teeth.length > 0
        ? finalArgs.teeth.map(String)
        : (finalArgs.tooth ? [String(finalArgs.tooth)] : []);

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
