import type { SterilizerEquipment } from "@dental/shared";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { showToast } from "../GlobalToast.js";
import {
	deleteSterilizerEquipmentApi,
	updateSterilizerEquipmentApi,
} from "./sterilizerEquipment/sterilizerEquipmentFormApi.js";

export async function recommissionSterilizerItem(
	item: SterilizerEquipment,
	onSuccess: () => Promise<void>,
	_onLocalFallback?: () => void,
): Promise<void> {
	try {
		await updateSterilizerEquipmentApi(item.id, { action: "recommission" });
		showToast(`Аппарат «${item.name}» восстановлен в эксплуатации`, "success");
		await onSuccess();
	} catch (err: unknown) {
		clientLogger.warn("[sterilizerDecommissionActions] Recommission failed", { error: String(err) });
		showToast(err instanceof Error ? err.message : "Ошибка восстановления", "error");
	}
}

export async function decommissionSterilizerItem(
	item: SterilizerEquipment,
	reason: string,
	onSuccess: () => Promise<void>,
	_onLocalFallback?: (reason: string) => void,
): Promise<void> {
	try {
		await updateSterilizerEquipmentApi(item.id, {
			action: "decommission",
			decommissionReason: reason,
		});
		showToast(`Аппарат «${item.name}» списан и выведен из эксплуатации`, "success");
		await onSuccess();
	} catch (err: unknown) {
		clientLogger.warn("[sterilizerDecommissionActions] Decommission failed", { error: String(err) });
		showToast(err instanceof Error ? err.message : "Ошибка списания", "error");
	}
}

export async function deleteSterilizerItem(
	item: SterilizerEquipment,
	onSuccess: () => Promise<void>,
	_onLocalFallback?: () => void,
): Promise<void> {
	try {
		await deleteSterilizerEquipmentApi(item.id);
		showToast(`Аппарат «${item.name}» удален из реестра`, "success");
		await onSuccess();
	} catch (err: unknown) {
		clientLogger.warn("[sterilizerDecommissionActions] Delete failed", { error: String(err) });
		showToast(err instanceof Error ? err.message : "Ошибка удаления", "error");
	}
}
