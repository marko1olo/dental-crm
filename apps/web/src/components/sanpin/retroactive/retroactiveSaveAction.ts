import { generateUuidV7 } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import {
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import type { RetroactiveDayRecord } from "../retroactiveSanpinEngine";

function extractStringArray(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

export async function saveRetroactiveBatchAction({
	generatedDays,
	periodLabelRu,
	nurseFullName,
	workingDaysCount: _workingDaysCount,
	onSuccess,
	onDaysUpdated,
}: {
	generatedDays: RetroactiveDayRecord[];
	periodLabelRu: string;
	nurseFullName: string;
	workingDaysCount: number;
	onSuccess?: (() => void) | undefined;
	onDaysUpdated: (updater: (prev: RetroactiveDayRecord[]) => RetroactiveDayRecord[]) => void;
}) {
	if (generatedDays.length === 0) {
		showToast("Нет сгенерированных записей для сохранения", "warning");
		return;
	}
	try {
		const headers = {
			...denteClinicalMutationHeaders({ "Content-Type": "application/json" }),
			"Idempotency-Key": generateUuidV7(),
		};
		const res = await fetch("/api/registers/autofill-shift", {
			method: "POST",
			headers,
			body: JSON.stringify({
				batchDays: generatedDays,
				periodLabel: periodLabelRu,
				nurseFullName,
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
			onDaysUpdated((prev) =>
				prev.map((d) => (confirmedSet.has(d.date) ? { ...d, isSavedToDb: true } : d)),
			);
		}

		if (confirmedSet.size > 0 && skippedDates.length > 0) {
			showToast(
				`Сохранено смен: ${confirmedSet.size}. Пропущено дубликатов: ${skippedDates.length}.`,
				"info",
			);
			if (onSuccess) onSuccess();
			return;
		}
		if (confirmedSet.size > 0) {
			showToast(`Журналы стерилизации сохранены (${confirmedSet.size} рабочих смен)`, "success");
			if (onSuccess) onSuccess();
			return;
		}
		if (skippedDates.length > 0) {
			showToast(
				`Все выбранные смены уже записаны в журнале (пропущено: ${skippedDates.length})`,
				"warning",
			);
			return;
		}
		showToast("Сервер не подтвердил сохранение новых дат — проверьте журнал", "warning");
	} catch (err) {
		showToast(err instanceof Error ? err.message : "Не удалось сохранить журналы стерилизации", "error");
	}
}
