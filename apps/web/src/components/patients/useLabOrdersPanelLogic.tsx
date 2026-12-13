import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useUiSurfaceStore } from "../../store/uiSurfaceStore";
import { isPlainRecord } from "../../lib/apiResponseHandler";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	fetchLabOrdersRawApi,
	patchLabOrderStatusApi,
} from "../../services/patientsApi";
import { showToast } from "../GlobalToast";
import type { DentalLabOrderData, Canonical5LabStatus } from "../lab/labMath";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import type { LabOrder, LabOrderFilterKey } from "./labOrdersTypes";
import {
	copyLabOrderPortalLink,
	deleteLabOrder,
	scheduleLabAppointment,
	transitionLabOrderStatus,
} from "./labOrders/labOrderActions";

function resolveTargetOrderId(
	orderOrId: DentalLabOrderData | LabOrder | string | undefined,
	fallbackOrderId: string | null,
): string | null {
	if (typeof orderOrId === "string") return orderOrId;
	if (orderOrId && typeof orderOrId === "object" && "id" in orderOrId && typeof orderOrId.id === "string") {
		return orderOrId.id;
	}
	return fallbackOrderId;
}

export interface LabOrderPromptState {
	title: string;
	description?: string;
	placeholder?: string;
	defaultValue?: string;
	confirmLabel?: string;
	onConfirm: (value: string) => void | Promise<void>;
	onCancel: () => void;
}

export function labOrderToDentalLabOrderData(order: LabOrder): DentalLabOrderData {
	const orderNum = order.orderNumber ?? order.gostOrderNumber;
	return {
		id: order.id,
		patientId: order.patientId,
		doctorId: order.doctorId ?? null,
		doctorName: order.doctorName ?? null,
		secureToken: order.secureToken,
		toothFdi: order.toothFdi ?? null,
		material: order.material ?? null,
		colorVita: order.colorVita ?? null,
		status: order.status,
		dueDate: order.dueDate ?? null,
		clinicalNotes: order.clinicalNotes ?? null,
		labComments: order.labComments ?? null,
		attachedImageUrl: order.attachedImageUrl ?? null,
		...(order.patientName != null ? { patientName: order.patientName } : {}),
		...(orderNum != null ? { orderNumber: orderNum } : {}),
		...(order.constructionType != null ? { constructionType: order.constructionType } : {}),
		...(order.stage != null ? { stage: order.stage } : {}),
	};
}

export function useLabOrdersPanelLogic(patientId?: string) {
	const appLogic = useOptionalAppLogicContext();
	const [orders, setOrders] = useState<LabOrder[]>([]);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [filter, setFilter] = useState<LabOrderFilterKey>("all");

	const [isOrderModalOpen, setIsOrderModalOpen] = useState(false);
	const [isLabHubOpen, setIsLabHubOpen] = useState(false);
	const [isTrackerModalOpen, setIsTrackerModalOpen] = useState(false);
	const [isTrackingDrawerOpen, setIsTrackingDrawerOpen] = useState(false);
	const [selectedOrderForEdit, setSelectedOrderForEdit] = useState<DentalLabOrderData | null>(null);
	const [selectedOrderForTracking, setSelectedOrderForTracking] = useState<DentalLabOrderData | null>(null);
	const [openMenuOrderId, setOpenMenuOrderId] = useState<string | null>(null);
	const [modalInitialTab, setModalInitialTab] = useState<"main" | "shades" | "stages" | "print">("main");
	const cardMenuRef = useRef<HTMLDivElement | null>(null);
	const presetsMenuRef = useRef<HTMLDivElement | null>(null);
	const [promptState, setPromptState] = useState<LabOrderPromptState | null>(null);
	const [isPresetsMenuOpen, setIsPresetsMenuOpen] = useState(false);
	const [showQuickForm, setShowQuickForm] = useState(false);
	const fetchAbortRef = useRef<AbortController | null>(null);

	const fetchOrders = useCallback(async () => {
		fetchAbortRef.current?.abort();
		const controller = new AbortController();
		fetchAbortRef.current = controller;
		setLoading(true);
		setError(null);
		try {
			const data = await fetchLabOrdersRawApi(patientId, {
				signal: controller.signal,
			});
			const list = Array.isArray(data)
				? data
				: (isPlainRecord(data) && Array.isArray(data.data)
					? data.data
					: (isPlainRecord(data) && Array.isArray(data.orders) ? data.orders : []));
			if (!controller.signal.aborted) {
				setOrders(list);
			}
		} catch (err: unknown) {
			if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
				return;
			}
			const msg = err instanceof Error ? err.message : "Ошибка загрузки заказов ЗТЛ";
			setError(msg);
		} finally {
			if (!controller.signal.aborted) {
				setLoading(false);
			}
		}
	}, [patientId]);

	useEffect(() => {
		void fetchOrders();
		return () => {
			fetchAbortRef.current?.abort();
		};
	}, [fetchOrders]);

	const filteredOrders = useMemo(() => {
		if (filter === "all") return orders;
		if (filter === "active") {
			return orders.filter((o) =>
				["sent", "sent_to_lab", "in_progress", "processing", "draft"].includes(o.status.toLowerCase()),
			);
		}
		if (filter === "fitting") {
			return orders.filter((o) =>
				["fitting", "shipped", "refitting", "ready_for_fitting"].includes(o.status.toLowerCase()),
			);
		}
		if (filter === "ready") {
			return orders.filter((o) =>
				["received", "ready_in_clinic", "in_clinic"].includes(o.status.toLowerCase()),
			);
		}
		if (filter === "completed") {
			return orders.filter((o) =>
				["completed", "installed"].includes(o.status.toLowerCase()),
			);
		}
		return orders;
	}, [orders, filter]);

	const filterCounts = useMemo(() => {
		const counts: Record<LabOrderFilterKey, number> = {
			all: orders.length,
			active: 0,
			fitting: 0,
			ready: 0,
			completed: 0,
		};
		for (const o of orders) {
			const s = o.status.toLowerCase();
			if (["sent", "sent_to_lab", "in_progress", "processing", "draft"].includes(s)) counts.active++;
			if (["fitting", "shipped", "refitting", "ready_for_fitting"].includes(s)) counts.fitting++;
			if (["received", "ready_in_clinic", "in_clinic"].includes(s)) counts.ready++;
			if (["completed", "installed"].includes(s)) counts.completed++;
		}
		return counts;
	}, [orders]);

	const handleStatusTransition = (orderId: string, targetStatus: string) => {
		const normalized: Canonical5LabStatus | string = targetStatus;
		void transitionLabOrderStatus(orderId, normalized, () => void fetchOrders());
	};

	const handleScheduleAppointment = (order: LabOrder) => {
		scheduleLabAppointment(order, appLogic);
	};

	const handleDeleteOrder = (id: string) => {
		void deleteLabOrder(id, () => void fetchOrders());
	};

	const handleOpenCreateOrder = () => {
		setSelectedOrderForEdit(null);
		setModalInitialTab("main");
		useUiSurfaceStore.getState().openPrimaryModal("lab_order", {
			patientId,
			initialTab: "new_order",
			onOrderSaved: () => void fetchOrders(),
		});
	};

	const handleOpenEditOrder = (order: LabOrder) => {
		const labData = labOrderToDentalLabOrderData(order);
		setSelectedOrderForEdit(labData);
		setModalInitialTab("main");
		useUiSurfaceStore.getState().openPrimaryModal("lab_order", {
			orderId: order.id,
			patientId: order.patientId,
			initialOrder: labData,
			editingOrder: labData,
			initialTab: "new_order",
			onOrderSaved: () => void fetchOrders(),
		});
	};

	const handleOpenPrintOrder = (order: LabOrder) => {
		const labData = labOrderToDentalLabOrderData(order);
		setSelectedOrderForEdit(labData);
		setModalInitialTab("print");
		useUiSurfaceStore.getState().openPrimaryModal("lab_order", {
			orderId: order.id,
			patientId: order.patientId,
			initialOrder: labData,
			editingOrder: labData,
			initialTab: "print_blank",
			onOrderSaved: () => void fetchOrders(),
		});
	};

	const handleOpenTrackingDrawer = (order: LabOrder) => {
		setSelectedOrderForTracking(labOrderToDentalLabOrderData(order));
		setIsTrackingDrawerOpen(true);
	};

	return {
		appLogic,
		orders,
		filteredOrders,
		filter,
		setFilter,
		filterCounts,
		loading,
		error,
		isOrderModalOpen,
		setIsOrderModalOpen,
		isLabHubOpen,
		setIsLabHubOpen,
		isTrackerModalOpen,
		setIsTrackerModalOpen,
		selectedOrderForEdit,
		setSelectedOrderForEdit,
		isTrackingDrawerOpen,
		setIsTrackingDrawerOpen,
		selectedOrderForTracking,
		setSelectedOrderForTracking,
		openMenuOrderId,
		setOpenMenuOrderId,
		modalInitialTab,
		setModalInitialTab,
		cardMenuRef,
		promptState,
		setPromptState,
		isPresetsMenuOpen,
		setIsPresetsMenuOpen,
		presetsMenuRef,
		showQuickForm,
		setShowQuickForm,
		handleFittingDateUpdate: async (
			orderId: string,
			dates: { frameworkTrialDate?: string | undefined; ceramicTrialDate?: string | undefined; deliveryDate?: string | undefined },
		) => {
			if (!orderId) return;
			try {
				const parts: string[] = [];
				if (dates.frameworkTrialDate) parts.push(`Примерка каркаса: ${dates.frameworkTrialDate}`);
				if (dates.ceramicTrialDate) parts.push(`Примерка керамики: ${dates.ceramicTrialDate}`);
				if (dates.deliveryDate) parts.push(`Сдача: ${dates.deliveryDate}`);

				const body: Record<string, unknown> = {
					...(dates.deliveryDate ? { dueDate: dates.deliveryDate } : {}),
					...(parts.length > 0 ? { notes: `Даты примерок: ${parts.join("; ")}` } : {}),
				};

				await patchLabOrderStatusApi(orderId, body);
				void fetchOrders();
			} catch (err: unknown) {
				clientLogger.warn("[useLabOrdersPanelLogic] Сбой сохранения дат примерок", err, { module: "Lab" });
				const msg = err instanceof Error ? err.message : "Сбой сети при сохранении дат примерок";
				showToast(msg, "error");
				throw err;
			}
		},
		fetchOrders,
		handleStatusTransition,
		handleScheduleAppointment,
		copyPortalLink: copyLabOrderPortalLink,
		handleDeleteOrder,
		handleOpenCreateOrder,
		handleOpenEditOrder,
		handleOpenPrintOrder,
		handleOpenTrackingDrawer,
		handleAttachBitePhoto: async (orderOrId?: DentalLabOrderData | LabOrder | string, photoUrl?: string) => {
			const targetId = resolveTargetOrderId(orderOrId, openMenuOrderId);
			setOpenMenuOrderId(null);
			if (!targetId) {
				showToast("Выберите наряд ЗТЛ для прикрепления фото", "warning");
				return;
			}
			if (photoUrl?.trim()) {
				try {
					await patchLabOrderStatusApi(targetId, { notes: `Фото прикуса: ${photoUrl.trim()}` });
					showToast("Фото прикуса сохранено в аудит-логе наряда", "success");
					void fetchOrders();
				} catch (err: unknown) {
					clientLogger.warn("[useLabOrdersPanelLogic] Сбой прикрепления фото прикуса", err, { module: "Lab" });
					showToast(err instanceof Error ? err.message : "Сбой сети при сохранении фото прикуса", "error");
				}
			} else {
				showToast("Фото прикуса зафиксировано", "info");
			}
		},
		handleTechnicianComment: async (orderOrId?: DentalLabOrderData | LabOrder | string, comment?: string) => {
			const targetId = resolveTargetOrderId(orderOrId, openMenuOrderId);
			setOpenMenuOrderId(null);
			if (!targetId) {
				showToast("Выберите наряд ЗТЛ для отправки комментария", "warning");
				return;
			}
			const noteText = comment?.trim() || "Комментарий клиники передан технику ЗТЛ";
			try {
				await patchLabOrderStatusApi(targetId, { notes: noteText, labComments: noteText });
				showToast("Комментарий технику сохранен в наряде и журнале аудита", "success");
				void fetchOrders();
			} catch (err: unknown) {
				clientLogger.warn("[useLabOrdersPanelLogic] Сбой отправки комментария технику", err, { module: "Lab" });
				const msg = err instanceof Error ? err.message : "Сбой сети при сохранении комментария";
				showToast(msg, "error");
			}
		},
		handleRepeatFitting: async (orderOrId?: DentalLabOrderData | LabOrder | string, reason?: string) => {
			const targetId = resolveTargetOrderId(orderOrId, openMenuOrderId);
			setOpenMenuOrderId(null);
			if (!targetId) {
				showToast("Выберите наряд ЗТЛ для повторной примерки", "warning");
				return;
			}
			try {
				await patchLabOrderStatusApi(targetId, {
					status: "fitting",
					stage: "correction_required",
					notes: reason?.trim() ? `Повторная примерка: ${reason.trim()}` : "Назначена повторная примерка (требуется коррекция конструкции)",
				});
				showToast("Наряд переведен на повторную примерку (статус: fitting)", "info");
				void fetchOrders();
			} catch (err: unknown) {
				clientLogger.warn("[useLabOrdersPanelLogic] Сбой назначения повторной примерки", err, { module: "Lab" });
				const msg = err instanceof Error ? err.message : "Сбой сети при назначении повторной примерки";
				showToast(msg, "error");
			}
		},
		handleReclamation: async (orderOrId?: DentalLabOrderData | LabOrder | string, reason?: string) => {
			const targetId = resolveTargetOrderId(orderOrId, openMenuOrderId);
			setOpenMenuOrderId(null);
			if (!targetId) {
				showToast("Выберите наряд ЗТЛ для рекламации", "warning");
				return;
			}
			try {
				await patchLabOrderStatusApi(targetId, {
					status: "refitting",
					stage: "correction_remake",
					notes: reason?.trim() ? `Рекламация в ЗТЛ (0 ₽): ${reason.trim()}` : "Рекламация: гарантийная переделка конструкции в ЗТЛ (0 ₽)",
				});
				showToast("Рекламация успешно направлена в ЗТЛ (статус: переделка / refitting)", "warning");
				void fetchOrders();
			} catch (err: unknown) {
				clientLogger.warn("[useLabOrdersPanelLogic] Сбой отправки рекламации в ЗТЛ", err, { module: "Lab" });
				const msg = err instanceof Error ? err.message : "Сбой сети при отправке рекламации";
				showToast(msg, "error");
			}
		},
	};
}
