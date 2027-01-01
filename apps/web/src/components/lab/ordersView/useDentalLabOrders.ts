import { useMemo } from "react";
import { useUiSurfaceStore } from "../../../store/uiSurfaceStore";
import type { DentalLabOrderData } from "../labMath";
import type { LabPriceMatrixItem } from "../DentalLabPriceMatrixModal";
import { useLabOrdersData } from "./hooks/useLabOrdersData";
import { useLabOrdersFiltering } from "./hooks/useLabOrdersFiltering";
import { useLabOrdersModals } from "./hooks/useLabOrdersModals";
import { useLabOrderActions } from "./hooks/useLabOrderActions";
import { formatCompactMinorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import {
	createTechnicianCommentPrompt,
	createRepeatFittingPrompt,
	createReclamationPrompt,
} from "./hooks/useLabOrderDialogs";

export interface UseDentalLabOrdersOptions {
	readonly initialOrders?: readonly DentalLabOrderData[];
	readonly onOrdersChanged?: (orders: readonly DentalLabOrderData[]) => void;
}

export function useDentalLabOrders({ initialOrders, onOrdersChanged }: UseDentalLabOrdersOptions = {}) {
	const modals = useLabOrdersModals();
	const data = useLabOrdersData({
		initialOrders,
		onOrdersChanged,
		onOpenOrderFromEvent: (draft) => {
			modals.setSelectedOrderForEdit(draft);
			modals.setModalInitialTab("main");
			useUiSurfaceStore.getState().openPrimaryModal("lab_order", {
				orderId: draft.id,
				initialOrder: draft,
				editingOrder: draft,
				initialTab: "new_order",
				onOrderSaved: () => void data.fetchOrders(),
			});
		},
	});
	const filtering = useLabOrdersFiltering(data.orders);
	const actions = useLabOrderActions(data.fetchOrders, modals.handleOpenReadyInClinicPrompt);

	const selectedTimelineOrder = useMemo(() => {
		if (!modals.selectedTimelineOrderId) return null;
		return data.orders.find((o) => o.id === modals.selectedTimelineOrderId) || null;
	}, [data.orders, modals.selectedTimelineOrderId]);

	return {
		orders: data.orders, isLoading: data.isLoading, error: data.error, fetchOrders: data.fetchOrders,
		searchQuery: filtering.searchQuery, setSearchQuery: filtering.setSearchQuery,
		statusFilter: filtering.statusFilter, setStatusFilter: filtering.setStatusFilter,
		doctorFilter: filtering.doctorFilter, setDoctorFilter: filtering.setDoctorFilter,
		viewMode: filtering.viewMode, setViewMode: filtering.setViewMode,
		stageCounts: filtering.stageCounts, filteredOrders: filtering.filteredOrders,
		metrics: filtering.metrics, doctorsList: filtering.doctorsList, kanbanOrdersByStage: filtering.kanbanOrdersByStage,
		isCourierBarOpen: modals.isCourierBarOpen, setIsCourierBarOpen: modals.setIsCourierBarOpen,
		selectedTimelineOrderId: modals.selectedTimelineOrderId, setSelectedTimelineOrderId: modals.setSelectedTimelineOrderId,
		selectedTimelineOrder, kanbanStageLimits: modals.kanbanStageLimits, setKanbanStageLimits: modals.setKanbanStageLimits,
		kanbanActiveMenuId: modals.kanbanActiveMenuId, setKanbanActiveMenuId: modals.setKanbanActiveMenuId,
		openMenuOrderId: modals.openMenuOrderId, setOpenMenuOrderId: modals.setOpenMenuOrderId,
		promptState: modals.promptState, setPromptState: modals.setPromptState,
		isScanModalOpen: modals.isScanModalOpen, setIsScanModalOpen: modals.setIsScanModalOpen,
		scanAttachOrder: modals.scanAttachOrder, scanAttachType: modals.scanAttachType,
		isWorkOrderModalOpen: modals.isWorkOrderModalOpen, setIsWorkOrderModalOpen: modals.setIsWorkOrderModalOpen,
		isOrderDrawerOpen: modals.isOrderDrawerOpen, setIsOrderDrawerOpen: modals.setIsOrderDrawerOpen,
		selectedOrderForEdit: modals.selectedOrderForEdit, setSelectedOrderForEdit: modals.setSelectedOrderForEdit,
		modalInitialTab: modals.modalInitialTab, setModalInitialTab: modals.setModalInitialTab,
		isPriceMatrixModalOpen: modals.isPriceMatrixModalOpen, setIsPriceMatrixModalOpen: modals.setIsPriceMatrixModalOpen,
		isTrackerModalOpen: modals.isTrackerModalOpen, setIsTrackerModalOpen: modals.setIsTrackerModalOpen,
		isTrackingDrawerOpen: modals.isTrackingDrawerOpen, setIsTrackingDrawerOpen: modals.setIsTrackingDrawerOpen,
		selectedOrderForTracking: modals.selectedOrderForTracking,
		isReadyInClinicModalOpen: modals.isReadyInClinicModalOpen, setIsReadyInClinicModalOpen: modals.setIsReadyInClinicModalOpen,
		readyInClinicOrder: modals.readyInClinicOrder, view3DScanOrder: modals.view3DScanOrder, setView3DScanOrder: modals.setView3DScanOrder,
		isHubModalOpen: modals.isHubModalOpen, setIsHubModalOpen: modals.setIsHubModalOpen,
		handleView3DScan: (order: DentalLabOrderData) => modals.setView3DScanOrder(order),
		handleStatusChange: actions.handleStatusChange,
		handleBatchStatusChange: actions.handleBatchStatusChange,
		handleOpenReadyInClinicPrompt: modals.handleOpenReadyInClinicPrompt,
		copyPortalLink: actions.copyPortalLink,
		handleOpenNewOrder: () => {
			modals.setSelectedOrderForEdit(null);
			modals.setModalInitialTab("main");
			useUiSurfaceStore.getState().openPrimaryModal("lab_order", {
				initialTab: "new_order",
				onOrderSaved: () => void data.fetchOrders(),
			});
		},
		handleOpenOrderDrawer: () => {
			modals.setSelectedOrderForEdit(null);
			useUiSurfaceStore.getState().openPrimaryModal("lab_order", {
				initialTab: "new_order",
				onOrderSaved: () => void data.fetchOrders(),
			});
		},
		handleOpenEditOrder: (o: DentalLabOrderData) => {
			modals.setSelectedOrderForEdit(o);
			modals.setModalInitialTab("main");
			useUiSurfaceStore.getState().openPrimaryModal("lab_order", {
				orderId: o.id,
				initialOrder: o,
				editingOrder: o,
				initialTab: "new_order",
				onOrderSaved: () => void data.fetchOrders(),
			});
		},
		handleOpenPrintOrder: (o: DentalLabOrderData) => {
			modals.setSelectedOrderForEdit(o);
			modals.setModalInitialTab("print");
			useUiSurfaceStore.getState().openPrimaryModal("lab_order", {
				orderId: o.id,
				initialOrder: o,
				editingOrder: o,
				initialTab: "print_blank",
				onOrderSaved: () => void data.fetchOrders(),
			});
		},
		handleOpenTracking: (o: DentalLabOrderData) => { modals.setSelectedOrderForTracking(o); modals.setIsTrackingDrawerOpen(true); },
		handlePayFromCashbox: actions.handlePayFromCashbox,
		handleMarkInstalled: actions.handleMarkInstalled,
		handleAttach3DScan: (o: DentalLabOrderData) => { modals.setOpenMenuOrderId(null); modals.setScanAttachOrder(o); modals.setScanAttachType(o.attachedImageUrl?.toLowerCase().includes(".ply") ? "ply" : "stl"); modals.setIsScanModalOpen(true); },
		handleAttachBitePhoto: (o: DentalLabOrderData) => { modals.setOpenMenuOrderId(null); modals.setScanAttachOrder(o); modals.setScanAttachType("photo"); modals.setIsScanModalOpen(true); },
		handleSaveAttachedFile: async (url: string) => {
			if (modals.scanAttachOrder?.id) {
				await actions.handleSaveAttachedFile(modals.scanAttachOrder.id, url, () => modals.setIsScanModalOpen(false));
			}
		},
		handleTechnicianComment: (o: DentalLabOrderData) => {
			modals.setOpenMenuOrderId(null);
			const orderId = o.id;
			if (!orderId) return;
			modals.setPromptState(createTechnicianCommentPrompt(o, async (comment) => {
				if (!comment.trim()) { modals.setPromptState(null); return; }
				await actions.handleStatusChange(orderId, o.status || "in_progress", comment.trim());
				modals.setPromptState(null);
			}));
		},
		handleRepeatFitting: (o: DentalLabOrderData) => {
			modals.setOpenMenuOrderId(null);
			const orderId = o.id;
			if (!orderId) return;
			modals.setPromptState(createRepeatFittingPrompt(o, async (reason) => {
				await actions.handleStatusChange(orderId, "fitting", reason.trim() || "Повторная примерка конструкции");
				modals.setPromptState(null);
			}));
		},
		handleReclamation: (o: DentalLabOrderData) => {
			modals.setOpenMenuOrderId(null);
			const orderId = o.id;
			if (!orderId) return;
			modals.setPromptState(createReclamationPrompt(o, async (reason) => {
				await actions.handleStatusChange(orderId, "refitting", `Рекламация (${formatCompactMinorDisplayMoney(0n)}): ${reason.trim() || "Гарантийная переделка"}`);
				modals.setPromptState(null);
			}));
		},
		handleCreateOrderFromPriceMatrix: (item: LabPriceMatrixItem) => {
			const draft = { patientId: "", patientName: "", material: item.material, constructionType: item.id, priceRub: item.suggestedCostRub, clinicalNotes: item.specialInstructions || "" };
			modals.setSelectedOrderForEdit(draft);
			modals.setModalInitialTab("main");
			useUiSurfaceStore.getState().openPrimaryModal("lab_order", {
				initialOrder: draft,
				editingOrder: draft,
				initialTab: "new_order",
				onOrderSaved: () => void data.fetchOrders(),
			});
		},
	};
}
