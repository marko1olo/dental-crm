import { createMedicalWasteQuickShiftBundleApi } from "../../../services/sanpinApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";

export async function executeQuickShiftWaste(onSuccess: () => Promise<void>) {
	try {
		await createMedicalWasteQuickShiftBundleApi({});
		showToast(
			"Отходы смены зафиксированы (Белый пакет Класса А 3.2 кг + Желтый пакет Класса Б 2.5 кг + Контейнер игл 0.8 кг)",
			"success",
		);
		await onSuccess();
	} catch (err) {
		clientLogger.warn("executeQuickShiftWaste failed", err);
		showToast(
			err instanceof Error && err.message
				? err.message
				: "Ошибка при фиксации смены отходов",
			"error",
		);
	}
}
