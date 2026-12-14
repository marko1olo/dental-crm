/**
 * emergencyApi.ts — Канонический HTTP-клиент модуля неотложной помощи (W12A SSOT).
 */

import { quickWriteoffEmergencyAntishockApi } from "./anesthesiaApi";
import type { ClinicalRequestOptions } from "./emrApi";

export interface WriteoffEmergencyAntishockKitParams {
	readonly scenarioId: string;
	readonly notes: string;
	readonly visitId?: string | null | undefined;
}

export async function writeoffEmergencyAntishockKitApi(
	params: WriteoffEmergencyAntishockKitParams,
	options?: ClinicalRequestOptions,
): Promise<void> {
	await quickWriteoffEmergencyAntishockApi(
		{
			scenarioId: params.scenarioId,
			notes: params.notes,
			...(params.visitId !== undefined ? { visitId: params.visitId } : {}),
		},
		options,
	);
}
