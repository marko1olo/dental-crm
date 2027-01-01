import { generateUuidV7 } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import {
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import type { RetroactiveDayRecord } from "../retroactiveSanpinEngine";
import {
	applyConfirmedDatesToDays,
	type RetroactiveConfirmBatchResult,
} from "./retroactiveBatchConfirm";

function extractStringArray(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

export async function saveRetroactiveBatchAction({
	generatedDays,
	periodLabelRu: _periodLabelRu,
	nurseFullName: _nurseFullName,
	workingDaysCount: _workingDaysCount,
	markConfirmed = false,
	onSuccess,
	onDaysUpdated,
}: {
	generatedDays: readonly RetroactiveDayRecord[];
	periodLabelRu: string;
	nurseFullName: string;
	workingDaysCount: number;
	markConfirmed?: boolean | undefined;
	onSuccess?: (() => void) | undefined;
	onDaysUpdated: (updater: (prev: RetroactiveDayRecord[]) => RetroactiveDayRecord[]) => void;
}): Promise<RetroactiveConfirmBatchResult> {
	if (generatedDays.length === 0) {
		const msg = "Нет сгенерированных записей для сохранения";
		showToast(msg, "warning");
		return { ok: false, insertedDates: [], skippedDates: [], errorMessage: msg };
	}
	try {
		const headers = {
			...denteClinicalMutationHeaders({ "Content-Type": "application/json" }),
			"Idempotency-Key": generateUuidV7(),
		};
		const res = await fetch("/api/registers/autofill-shift", {
			method: "POST",
			headers,
			// autofillShiftSchema is .strict(): send only schema-declared fields (nurseFullName lives on each day item)
			body: JSON.stringify({
				batchDays: generatedDays,
			}),
		});

		if (!res.ok) {
			throw new Error(await readApiErrorMessage(res, "Не удалось сохранить журналы стерилизации"));
		}

		const rawJson: unknown = await res.json();
		const unwrapped = unwrapApiEnvelope(rawJson);
		const payload = isPlainRecord(unwrapped) ? unwrapped : null;
		const insertedDates = payload ? extractStringArray(payload.insertedDates) : [];
		const skippedDates = payload ? extractStringArray(payload.skippedDates) : [];
		const confirmedSet = new Set(insertedDates);

		if (confirmedSet.size > 0) {
			onDaysUpdated((prev) => applyConfirmedDatesToDays(prev, insertedDates, markConfirmed));
		}

		if (confirmedSet.size > 0 && skippedDates.length > 0) {
			showToast(
				markConfirmed
					? `Подтверждено смен: ${confirmedSet.size}. Уже были в журнале: ${skippedDates.length}.`
					: `Сохранено смен: ${confirmedSet.size}. Пропущено дубликатов: ${skippedDates.length}.`,
				"info",
			);
			if (onSuccess) onSuccess();
			return { ok: true, insertedDates, skippedDates };
		}
		if (confirmedSet.size > 0) {
			showToast(
				markConfirmed
					? `Параметры циклов подтверждены (${confirmedSet.size} смен)`
					: `Журналы стерилизации сохранены (${confirmedSet.size} рабочих смен)`,
				"success",
			);
			if (onSuccess) onSuccess();
			return { ok: true, insertedDates, skippedDates };
		}
		if (skippedDates.length > 0) {
			showToast(
				`Все выбранные смены уже записаны в журнале (пропущено: ${skippedDates.length})`,
				"warning",
			);
			return { ok: true, insertedDates, skippedDates };
		}
		const unconfirmedMsg = "Сервер не подтвердил сохранение новых дат — проверьте журнал";
		showToast(unconfirmedMsg, "warning");
		return { ok: false, insertedDates, skippedDates, errorMessage: unconfirmedMsg };
	} catch (err) {
		const msg = err instanceof Error ? err.message : "Не удалось сохранить журналы стерилизации";
		showToast(msg, "error");
		return { ok: false, insertedDates: [], skippedDates: [], errorMessage: msg };
	}
}
