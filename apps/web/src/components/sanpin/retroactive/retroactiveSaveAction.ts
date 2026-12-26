import { generateUuidV7 } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { readApiErrorMessage } from "../../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import type { RetroactiveDayRecord } from "../retroactiveSanpinEngine";

export async function saveRetroactiveBatchAction({
	generatedDays,
	periodLabelRu,
	nurseFullName,
	workingDaysCount,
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

		onDaysUpdated((prev) => prev.map((d) => ({ ...d, isSavedToDb: true })));
		showToast(`Журналы стерилизации за период сохранены (${workingDaysCount} рабочих смен)`, "success");
		if (onSuccess) onSuccess();
	} catch (err) {
		showToast(err instanceof Error ? err.message : "Не удалось сохранить журналы стерилизации", "error");
	}
}
