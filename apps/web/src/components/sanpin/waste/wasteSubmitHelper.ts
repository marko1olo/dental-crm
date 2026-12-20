import { generateUuidV7, type CreateMedicalWasteLogDto } from "@dental/shared";
import {
	extractErrorMessageFromPayload,
	isPlainRecord,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";

export async function submitMedicalWasteEntry(payload: CreateMedicalWasteLogDto): Promise<boolean> {
	try {
		const res = await fetch("/api/registers/medical-waste", {
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(payload),
		});
		if (res.ok) {
			showToast("Запись движения отходов внесена в журнал", "success");
			return true;
		}
		let errorMessage = "Ошибка при сохранении";
		try {
			const rawErr: unknown = await res.json();
			const errObj = unwrapApiEnvelope(rawErr);
			const fallbackMsg =
				isPlainRecord(errObj) && typeof errObj.message === "string" && errObj.message.trim()
					? errObj.message.trim()
					: errorMessage;
			errorMessage = extractErrorMessageFromPayload(rawErr, fallbackMsg, res.status);
		} catch (parseErr) {
			clientLogger.debug("submitMedicalWasteEntry error parse failed", parseErr);
		}
		clientLogger.warn("submitMedicalWasteEntry rejected", { status: res.status });
		showToast(errorMessage, "error");
		return false;
	} catch (err) {
		clientLogger.warn("submitMedicalWasteEntry failed", err);
		showToast("Сетевая ошибка при сохранении", "error");
		return false;
	}
}
