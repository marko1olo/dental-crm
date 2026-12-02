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
import type { PsoQualityRecord } from "./types.js";

export async function saveQuickPsoRecordToApi(
	pso: PsoQualityRecord,
): Promise<{ ok: boolean; id?: string; error?: string }> {
	try {
		const payload = {
			instrumentName: pso.instrumentName,
			batchItemCount: pso.batchItemCount,
			testedSampleCount: pso.testedSampleCount,
			detergentBrand: pso.detergentBrand,
			azopyramPassed: pso.azopyramResult === "negative",
			phenolphthaleinPassed: pso.phenolphthaleinResult === "negative",
			notes: `${pso.notes || ""} • [Очистка: ${pso.operatorName}]`.trim(),
		};

		const res = await fetch("/api/registers/pso", {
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
				"Ошибка сохранения контроля очистки",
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
		clientLogger.warn("Сетевой сбой при сохранении контроля очистки", err, {
			module: "psoApi",
		});
		const msg =
			err instanceof Error
				? err.message
				: "Сетевой сбой при сохранении контроля очистки";
		return { ok: false, error: msg };
	}
}

export async function fetchPsoLogsFromApi(): Promise<
	Record<string, unknown>[]
> {
	try {
		const res = await fetch("/api/registers/pso", {
			headers: {
				"Content-Type": "application/json",
				...denteClinicalReadHeaders(),
			},
		});
		if (!res.ok) {
			const errMsg = await readApiErrorMessage(
				res,
				"Ошибка загрузки журнала контроля очистки",
			);
			throw new Error(errMsg);
		}
		const raw: unknown = await res.json();
		const unwrapped = unwrapApiEnvelope(raw);
		if (!Array.isArray(unwrapped)) return [];
		return unwrapped.filter((item): item is Record<string, unknown> => isPlainRecord(item));
	} catch (err) {
		clientLogger.warn("[psoApi] Failed to fetch PSO logs:", err);
		throw err;
	}
}
