import { type CreateMedicalWasteLogDto } from "@dental/shared";
import { createMedicalWasteEntryApi } from "../../../services/sanpinApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";

export async function submitMedicalWasteEntry(payload: CreateMedicalWasteLogDto): Promise<boolean> {
	try {
		await createMedicalWasteEntryApi({ ...payload });
		showToast("Запись движения отходов внесена в журнал", "success");
		return true;
	} catch (err) {
		clientLogger.warn("submitMedicalWasteEntry failed", err);
		showToast(
			err instanceof Error && err.message
				? err.message
				: "Сетевая ошибка при сохранении",
			"error",
		);
		return false;
	}
}
