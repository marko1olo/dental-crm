import type { AppointmentScheduleDraft } from "../../../AppHelpers";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import { getEffectiveClinicTimezoneFromStore } from "../../../lib/effectiveClinicTimezone";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	deleteLabOrderApi,
	patchLabOrderStatusApi,
} from "../../../services/patientsApi";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard } from "../../ui/CopyableValue";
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
			cancelled: "Отменён",
		};
		const statusLabel = labelMap[targetStatus] || targetStatus;
		showToast(`Статус наряда изменён: ${statusLabel}`, "success");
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
	navigateClinicHash({ view: "schedule", patientId: order.patientId, preserveParams: true });
	const clinicTimezone = getEffectiveClinicTimezoneFromStore();
	const targetDate = new Date(draft.targetDateIso);
	const formattedDate = Number.isNaN(targetDate.getTime())
		? "—"
		: targetDate.toLocaleDateString("ru-RU", { timeZone: clinicTimezone });
	showToast(`Визит запланирован на дату готовности: ${formattedDate}`, "success");
}

export async function copyLabOrderPortalLink(token: string): Promise<boolean> {
	const url = `${window.location.origin}/#/portal/lab-order/${token}`;
	const ok = await copyToClinicClipboard(url);
	showToast(
		ok
			? "Ссылка для зуботехника скопирована в буфер обмена"
			: "Не удалось скопировать ссылку — выделите и скопируйте вручную",
		ok ? "success" : "warning",
	);
	return ok;
}

export async function deleteLabOrder(id: string, onDone: () => void) {
	try {
		await deleteLabOrderApi(id);
		showToast("Заказ ЗТЛ удалён", "success");
		onDone();
	} catch (err) {
		if (err instanceof HttpResponseError) {
			if (err.status === 409) {
				const hasServerMessage = err.message.trim().length > 0 && !/^Ошибка удаления \(\d+\)/.test(err.message);
				showToast(
					hasServerMessage
						? err.message
						: "Невозможно удалить завершённый или заблокированный наряд",
					"error",
				);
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
