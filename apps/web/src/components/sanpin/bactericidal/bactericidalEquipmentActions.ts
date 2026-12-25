import { generateUuidV7, type BactericidalEquipment } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import { provisionCanonicalBactericidalEquipment } from "./bactericidalPresets";

export async function replaceLampsAction(equipmentId: string, onRefresh: () => Promise<void>) {
	try {
		const res = await fetch(`/api/registers/bactericidal/equipments/${equipmentId}`, {
			method: "PUT",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({ action: "replace_lamps" }),
		});
		if (res.ok) {
			showToast("Замена ламп зафиксирована. Счетчик обнулен.", "success");
			await onRefresh();
		} else {
			showToast("Ошибка при сбросе счетчика ламп", "error");
		}
	} catch (err) {
		clientLogger.warn("replaceLampsAction failed", err);
		showToast("Ошибка при сбросе счетчика ламп", "error");
	}
}

export async function provisionEquipmentAction(
	showToastNotice = true,
	onRefresh: () => Promise<void>,
): Promise<BactericidalEquipment[]> {
	try {
		const created = await provisionCanonicalBactericidalEquipment();
		if (created) {
			if (showToastNotice) {
				showToast(
					"Типовой бактерицидный рециркулятор (Кабинет №1) подключён — уточните заводской номер по паспорту.",
					"success",
				);
			}
			await onRefresh();
			return [created];
		}
		showToast("Не удалось подключить рециркулятор — повторите попытку.", "error");
		return [];
	} catch (err: unknown) {
		clientLogger.warn("provisionEquipmentAction failed", err);
		showToast("Не удалось подключить рециркулятор — нет связи с сервером. Повторите попытку.", "error");
		return [];
	}
}
