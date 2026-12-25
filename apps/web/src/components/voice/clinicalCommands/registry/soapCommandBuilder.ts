/**
 * soapCommandBuilder.ts — Формирование команд для секций дневника приёма (SOAP).
 */

import type { ParsedClinicalVoiceCommand, SoapAggregatedNote, SoapSectionType } from "../types";

const SOAP_SECTION_TITLES: ReadonlyArray<readonly [SoapSectionType, string]> = [
	["subjective", "Жалобы пациента"],
	["objective", "Объективный осмотр"],
	["assessment", "Диагноз"],
	["plan", "Лечебные манипуляции"],
	["recommendations", "Рекомендации пациенту"],
];

export function buildSoapCommands(
	soapNote: SoapAggregatedNote,
	nextSeq: () => number,
): ParsedClinicalVoiceCommand[] {
	const commands: ParsedClinicalVoiceCommand[] = [];

	for (const [secType, titleRu] of SOAP_SECTION_TITLES) {
		const secText = soapNote[secType];
		if (!secText) continue;

		commands.push({
			id: `soap_${secType}_${Date.now()}_${nextSeq()}`,
			rawSpeech: secText,
			category: "soap",
			confidence: 0.92,
			confidenceLevel: "high",
			summary: `${titleRu}: ${secText.slice(0, 60)}${secText.length > 60 ? "…" : ""}`,
			soapSection: secType,
			soapText: secText,
		});
	}

	return commands;
}
