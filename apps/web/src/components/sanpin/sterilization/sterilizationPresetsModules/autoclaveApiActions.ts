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

		const res = await fetch("/api/sanpin/sterilization", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
				...denteClinicalMutationHeaders(),
			},
			body: JSON.stringify(payload),
		});

		if (!res.ok) {
			const errorMsg = await readApiErrorMessage(
				res,
				"Ошибка сохранения цикла автоклава",
			);
			return { ok: false, error: errorMsg };
		}

		const raw: unknown = await res.json();
		const unwrapped = unwrapApiEnvelope(raw);
		const id = isPlainRecord(unwrapped) && typeof unwrapped.id === "string"
			? unwrapped.id
			: undefined;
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
		const res = await fetch("/api/sanpin/sterilization", {
			headers: {
				"Content-Type": "application/json",
				...denteClinicalReadHeaders(),
			},
		});
		if (!res.ok) {
			const errMsg = await readApiErrorMessage(res, "Ошибка загрузки журнала стерилизации");
			throw new Error(errMsg);
		}
		const raw: unknown = await res.json();
		const unwrapped = unwrapApiEnvelope(raw);
		if (!Array.isArray(unwrapped)) return [];
		return unwrapped.filter((item): item is Record<string, unknown> => isPlainRecord(item));
	} catch (err) {
		clientLogger.warn("[autoclaveApiActions] Failed to fetch sterilization logs:", err);
		throw err;
	}
}
