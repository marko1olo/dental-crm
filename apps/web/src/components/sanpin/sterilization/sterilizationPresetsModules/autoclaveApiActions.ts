import { generateUuidV7 } from "@dental/shared";
import {
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../../../lib/apiResponseHandler.js";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../../lib/denteRequestHeaders.js";
import {
	createSterilizationCycleApi,
	fetchSterilizationCyclesApi,
} from "../../../../services/sanpinApi.js";
import { clientLogger } from "../../../../services/logging/clientLogger.js";
import type { AutoclaveCycleRecord } from "./types.js";

export async function saveQuickAutoclaveCycleToApi(
	cycle: AutoclaveCycleRecord,
): Promise<{ ok: boolean; id?: string; error?: string }> {
	try {
		const payload = {
			deviceName: cycle.autoclaveModel,
			autoclaveId: cycle.autoclaveCode,
			cycleNumber: cycle.cycleNumber,
			temperatureCelsius: cycle.temperatureC,
			pressureBar: cycle.pressureBar,
			durationMin: cycle.exposureMinutes,
			itemsDescription: cycle.loadDescription,
			packagingType: cycle.kraftSize === "150x250" ? "kraft_heat_sealed" : "kraft_self_adhesive",
			indicatorType: cycle.indicatorClass === 5 ? "class5_integrating" : "class4_multivariable",
			passedIndicator: cycle.batchVerdict === "ГОДНА",
			operatorName: cycle.operatorName,
			notes: `${cycle.programName || ""} • ${cycle.indicatorPointsStatus || ""}`.trim(),
		};

		const created = await createSterilizationCycleApi(payload, {
			idempotencyKey: generateUuidV7(),
		});
		const id = typeof created.id === "string" ? created.id : undefined;
		return id !== undefined ? { ok: true, id } : { ok: true };
	} catch (err: unknown) {
		clientLogger.warn("Сетевой сбой при сохранении цикла автоклава", err, {
			module: "autoclaveApiActions",
		});
		const msg = err instanceof Error ? err.message : "Сетевой сбой при сохранении цикла";
		return { ok: false, error: msg };
	}
}

export async function fetchSterilizationLogsFromApi(): Promise<Record<string, unknown>[]> {
	try {
		return await fetchSterilizationCyclesApi();
	} catch (err) {
		clientLogger.warn("[autoclaveApiActions] Failed to fetch sterilization logs:", err);
		throw err;
	}
}
