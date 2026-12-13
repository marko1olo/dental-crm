import type { AppointmentScheduleDraft } from "../../../AppHelpers";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	deleteLabOrderApi,
	patchLabOrderStatusApi,
} from "../../../services/patientsApi";
import { showToast } from "../../GlobalToast";
import { type Canonical5LabStatus, buildLabAppointmentDraft } from "../../lab/labMath";
import type { LabOrder } from "../LabOrdersPanel";

export async function transitionLabOrderStatus(orderId: string, targetStatus: Canonical5LabStatus | string, onDone: () => void) {
	try {
		await patchLabOrderStatusApi(orderId, { status: targetStatus });
		const labelMap: Record<string, string> = {
			new: "Новый",
			sent: "Отправлен в ЗТЛ",
			in_progress: "В работе",
			fitting: "На примерке",
			received: "Получен в клинике",
			ready: "Готов к сдаче",
			completed: "Сдан пациенту",
			installed: "Установлен",
			refitting: "На переделке",
			cancelled: "Отменен",
		};
		const statusLabel = labelMap[targetStatus] || targetStatus;
		showToast(`Статус наряда изменен: ${statusLabel}`, "success");
		onDone();
	} catch (err) {
		if (err instanceof HttpResponseError) {
			if (err.status === 409) {
				showToast(err.message || "Наряд уже зафиксирован (сдан) и заблокирован от изменений", "error");
			} else if (err.status === 403) {
				showToast(err.message || "Недостаточно прав для изменения статуса наряда ЗТЛ", "error");
			} else if (err.status === 404) {
				showToast(err.message || "Наряд ЗТЛ не найден", "error");
			} else {
				showToast(err.message || `Ошибка изменения статуса (${err.status})`, "error");
			}
			return;
		}
		clientLogger.warn("[labOrderActions] transitionLabOrderStatus network failure", {
			orderId,
			error: String(err),
		});
		showToast("Ошибка сети при смене статуса", "error");
	}
}

export interface LabAppointmentAppLogic {
	updateNewAppointmentDraft?: (<K extends keyof AppointmentScheduleDraft>(field: K, value: AppointmentScheduleDraft[K]) => void) | undefined;
	setShowCreateForm?: ((show: boolean) => void) | undefined;
}

export function scheduleLabAppointment(
	order: LabOrder,
	appLogic?: LabAppointmentAppLogic | null | undefined,
) {
	const draft = buildLabAppointmentDraft({
		patientId: order.patientId,
		doctorId: order.doctorId ?? null,
		doctorName: order.doctorName ?? null,
		toothFdi: order.toothFdi ?? null,
		material: order.material ?? null,
		dueDate: order.dueDate ?? null,
		...(order.patientName ? { patientName: order.patientName } : {}),
		...(order.status ? { status: order.status } : {}),
	});
	if (!draft) return;
	if (appLogic?.updateNewAppointmentDraft) {
		appLogic.updateNewAppointmentDraft("patientId", order.patientId);
		if (order.doctorId) appLogic.updateNewAppointmentDraft("doctorUserId", order.doctorId);
		appLogic.updateNewAppointmentDraft("startsAt", draft.targetDateIso);
		appLogic.updateNewAppointmentDraft("reason", draft.reason);
		if (appLogic.setShowCreateForm) appLogic.setShowCreateForm(true);
	}
	window.location.hash = "#schedule";
	showToast(`Визит запланирован на дату готовности: ${new Date(draft.targetDateIso).toLocaleDateString("ru-RU")}`, "success");
}

export function copyLabOrderPortalLink(token: string) {
	const url = `${window.location.origin}/#/portal/lab-order/${token}`;
	navigator.clipboard.writeText(url);
	showToast("Ссылка для зуботехника скопирована в буфер обмена", "success");
}

export async function deleteLabOrder(id: string, onDone: () => void) {
	try {
		await deleteLabOrderApi(id);
		showToast("Заказ ЗТЛ удален", "success");
		onDone();
	} catch (err) {
		if (err instanceof HttpResponseError) {
			if (err.status === 409) {
				showToast(err.message || "Невозможно удалить завершенный или заблокированный наряд", "error");
			} else if (err.status === 403) {
				showToast(err.message || "Недостаточно прав для удаления наряда", "error");
			} else {
				showToast(err.message || `Ошибка удаления (${err.status})`, "error");
			}
			return;
		}
		clientLogger.warn("[labOrderActions] deleteLabOrder network failure", {
			orderId: id,
			error: String(err),
		});
		showToast("Ошибка сети при удалении наряда", "error");
	}
}
