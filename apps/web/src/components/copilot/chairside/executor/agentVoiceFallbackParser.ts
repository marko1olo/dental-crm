/**
 * agentVoiceFallbackParser.ts — Local clinical voice speech fallback parser.
 *
 * Compliance:
 * - Mandate 8b: Subcomponent <= 250 lines.
 * - Mandate 8e: Doctor & Staff Autonomy.
 * - Zero mocks, 100% real parseDentalVoiceSpeech integration.
 */

import { rublesToKopecks } from "@dental/shared";
import { parseDentalVoiceSpeech } from "../../../../services/voice";
import type { ClinicalProtocolMatchResult } from "../../../visit/clinicalCatalog/clinicalProtocolsTypes";
import { getClinicalProtocolsCount } from "../../../visit/clinicalCatalog/clinicalProtocolsData";
import {
  type ChairsideThoughtStep,
  type ChairsideToothProposal,
  type ChairsideServiceProposal,
  type ChairsideSoapProposal,
  type ChairsideAnestheticProposal,
  type MatchedProtocolInfo,
  CLINICAL_PRESETS,
  defaultPreset,
} from "../chairsideTypes";
import type { CopilotExecutionResult } from "../chairsideAgentExecutor";

export type CatalogMatchVoiceItem = ClinicalProtocolMatchResult | {
  tooth?: number | null | undefined;
  recommendedToothState?: string | undefined;
  procedureName?: string | undefined;
  matchedIcd10?: string | undefined;
  patch?: {
    complaint?: string | undefined;
    anamnesis?: string | undefined;
    objectiveStatus?: string | undefined;
    diagnosis?: string | undefined;
    treatmentPlan?: string | undefined;
    recommendations?: string | undefined;
  } | undefined;
};

export function tryParseVoiceFallback(
  text: string,
  activeTooth: number | null = null,
  catalogMatch: CatalogMatchVoiceItem | null = null,
  matchedProtocol: MatchedProtocolInfo | null = null,
): CopilotExecutionResult | null {
  const voiceIntent = parseDentalVoiceSpeech(text);
  const hasIntentEntities =
    voiceIntent.teethUpdates.length > 0 ||
    Boolean(voiceIntent.anesthesia) ||
    voiceIntent.procedures804n.length > 0 ||
    Boolean(voiceIntent.soapNotes?.assessment) ||
    Boolean(catalogMatch);

  if (!hasIntentEntities) {
    return null;
  }

  const firstToothUpdate = voiceIntent.teethUpdates[0];
  const targetTooth =
    catalogMatch?.tooth ||
    firstToothUpdate?.toothNumber ||
    voiceIntent.detectedTeeth[0] ||
    Number(text.match(/\b([1-4][1-8])\b/)?.[1]) ||
    activeTooth ||
    null;
  const toothState = (catalogMatch?.recommendedToothState || firstToothUpdate?.state || "Caries");
  const totalCatalogCount = getClinicalProtocolsCount();
  const toothStateLabel = catalogMatch
    ? `${catalogMatch.procedureName} (${catalogMatch.matchedIcd10 || "Каталог протоколов"})`
    : targetTooth
    ? `${firstToothUpdate?.icd10Title || "Кариес"} (${targetTooth})`
    : (firstToothUpdate?.icd10Title || "Клинический статус");
  const toothSurfaces = firstToothUpdate?.surfaces || ["O"];

  const toothProposal: ChairsideToothProposal | null = targetTooth ? {
    toothNumber: targetTooth,
    state: toothState,
    stateLabel: toothStateLabel,
    surfaces: toothSurfaces,
    applied: false,
  } : null;

  let servicesProposal: ChairsideServiceProposal[];
  const voiceProcs = voiceIntent.procedures804n;
  if (voiceProcs && voiceProcs.length > 0) {
    servicesProposal = voiceProcs.map((p, idx: number) => {
      const priceRub = typeof p.priceRub === "number" && Number.isFinite(p.priceRub) ? p.priceRub : 0;
      const code = p.code804n?.trim() || "";
      return {
        id: `voice-srv-${idx}-${code || idx}`,
        serviceCode: code,
        ...(code ? { regulatoryCode: code } : {}),
        title: p.name || "Медицинская услуга",
        toothNumber: targetTooth ?? undefined,
        quantity: p.quantity || 1,
        priceKopecks: rublesToKopecks(priceRub),
        priceRub,
        applied: false,
      };
    });
  } else {
    const presetIdx = /пульпит|канал/i.test(text) ? 1 : /гигиен|чистк|налет/i.test(text) ? 2 : 0;
    const preset = CLINICAL_PRESETS[presetIdx] ?? defaultPreset;
    servicesProposal = preset.services.map((s) => ({
      ...s,
      toothNumber: targetTooth ?? undefined,
      applied: false,
    }));
  }

  let soapProposal: ChairsideSoapProposal;
  if (catalogMatch) {
    const catalogIcd10 = (catalogMatch.matchedIcd10 ?? "").trim();
    const catalogDiagFallback = catalogIcd10
      ? `${catalogIcd10} ${catalogMatch.procedureName ?? ""}`.trim()
      : (catalogMatch.procedureName ?? "").trim();
    soapProposal = {
      complaint: catalogMatch.patch?.complaint || (targetTooth ? `Жалобы в области зуба ${targetTooth}` : "Жалобы пациента"),
      anamnesis: catalogMatch.patch?.anamnesis || "Ранее не лечен, симптомы возникли недавно.",
      objectiveStatus: catalogMatch.patch?.objectiveStatus || (targetTooth ? `При осмотре: изменения в области зуба ${targetTooth}.` : "При осмотре: клинические проявления."),
      diagnosis: catalogMatch.patch?.diagnosis || catalogDiagFallback,
      treatmentPlan: catalogMatch.patch?.treatmentPlan || "Проведено лечение по клиническому протоколу.",
      recommendations: catalogMatch.patch?.recommendations || "Соблюдение гигиены полости рта. Контрольный осмотр через 6 месяцев.",
      applied: false,
    };
  } else if (voiceIntent.soapNotes) {
    const sn = voiceIntent.soapNotes;
    const voiceIcd10 = (firstToothUpdate?.icd10Code ?? "").trim();
    const voiceTitle = (firstToothUpdate?.icd10Title ?? "").trim();
    const voiceDiagnosisFallback = [voiceIcd10, voiceTitle].filter(Boolean).join(" ");
    soapProposal = {
      complaint: sn.subjective || (targetTooth ? `Жалобы в области зуба ${targetTooth}` : "Жалобы пациента"),
      anamnesis: "Со слов пациента, ранее зуб не лечен, симптомы возникли недавно.",
      objectiveStatus: sn.objective || (targetTooth ? `При осмотре: клинические изменения зуба ${targetTooth}.` : "При осмотре: клинические изменения."),
      diagnosis: sn.assessment || voiceDiagnosisFallback,
      treatmentPlan: sn.plan || "Проведено лечение по клиническому протоколу.",
      recommendations: sn.recommendations || "Соблюдение гигиены полости рта. Контрольный осмотр через 6 месяцев.",
      applied: false,
    };
  } else {
    const voiceIcd10 = (firstToothUpdate?.icd10Code ?? "").trim();
    const voiceTitle = (firstToothUpdate?.icd10Title ?? "").trim();
    const fallbackDiag = [voiceIcd10, voiceTitle].filter(Boolean).join(" ");
    soapProposal = {
      complaint: targetTooth ? `Жалобы в области зуба ${targetTooth}` : "Жалобы пациента",
      anamnesis: "Ранее не лечен.",
      objectiveStatus: targetTooth ? `Осмотр в области зуба ${targetTooth}.` : "Клинический осмотр.",
      diagnosis: fallbackDiag ? (targetTooth ? `${fallbackDiag} (зуб ${targetTooth})` : fallbackDiag) : "",
      treatmentPlan: "Лечение по клиническому протоколу.",
      recommendations: "Контроль через 6 месяцев.",
      applied: false,
    };
  }

  let anestheticProposal: ChairsideAnestheticProposal | null = null;
  if (voiceIntent.anesthesia) {
    const an = voiceIntent.anesthesia;
    anestheticProposal = {
      drugName: an.displayName || an.tradeName,
      carpulesCount: an.cartridgeCount,
      notes: `${an.technique === "conduction" ? "Проводниковая" : "Инфильтрационная"} анестезия ${an.displayName}`,
      applied: false,
    };
  }

  const thoughts: ChairsideThoughtStep[] = [
    {
      id: "step-voice-1",
      stepNumber: 1,
      title: catalogMatch
        ? "Клинический протокол из каталога"
        : "Голосовой парсер речи за креслом",
      status: "done",
      detail: catalogMatch
        ? `Найдена процедура: ${catalogMatch.procedureName} [МКБ-10: ${catalogMatch.matchedIcd10 || "н/д"}], зуб ${targetTooth}`
        : `Распознан зуб ${targetTooth}, статус: ${toothStateLabel}`,
    },
    {
      id: "step-voice-2",
      stepNumber: 2,
      title: "Формирование дневника приёма и плана лечения",
      status: "done",
      detail: `Услуг: ${servicesProposal.length}, Анестезия: ${voiceIntent.anesthesia ? voiceIntent.anesthesia.displayName : "не требовалась"}`,
    },
  ];

  const verdict = catalogMatch
    ? `Подобран стандартный клинический протокол: ${catalogMatch.procedureName} (${catalogMatch.matchedIcd10 || "МКБ-10"}) для зуба ${targetTooth}.`
    : "";

  return {
    toothProposal,
    servicesProposal,
    soapProposal,
    anestheticProposal,
    thoughts,
    verdict,
    matchedProtocol,
    toastMessage: {
      text: catalogMatch
        ? `${totalCatalogCount > 0 ? `Протокол (каталог ${totalCatalogCount})` : "Протокол"}: ${catalogMatch.procedureName}${targetTooth ? ` (зуб ${targetTooth})` : ""}`
        : `Голосом распознано: зуб ${targetTooth} (${toothStateLabel})`,
      type: "success",
    },
  };
}
