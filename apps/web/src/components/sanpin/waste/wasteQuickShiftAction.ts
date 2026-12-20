import { generateUuidV7 } from "@dental/shared";
import {
	extractErrorMessageFromPayload,
	isPlainRecord,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";

export async function executeQuickShiftWaste(onSuccess: () => Promise<void>) {
	try {
		const res = await fetch("/api/registers/medical-waste/quick-shift-bundle", {
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({}),
		});

		if (res.ok) {
			showToast(
				"Отходы смены зафиксированы (Белый пакет Класса А 3.2 кг + Желтый пакет Класса Б 2.5 кг + Контейнер игл 0.8 кг)",
				"success",
			);
			await onSuccess();
		} else {
			let errorMessage = "Ошибка при фиксации смены отходов";
			try {
				const rawErr: unknown = await res.json();
				const errObj = unwrapApiEnvelope(rawErr);
				const fallbackMsg =
					isPlainRecord(errObj) && typeof errObj.message === "string" && errObj.message.trim()
						? errObj.message.trim()
						: errorMessage;
				errorMessage = extractErrorMessageFromPayload(rawErr, fallbackMsg, res.status);
			} catch (parseErr) {
				clientLogger.debug("executeQuickShiftWaste error parse failed", parseErr);
			}
			clientLogger.warn("executeQuickShiftWaste rejected", { status: res.status });
			showToast(errorMessage, "error");
		}
	} catch (err) {
		clientLogger.warn("executeQuickShiftWaste failed", err);
		showToast("Сетевая ошибка при фиксации отходов смены", "error");
	}
}
