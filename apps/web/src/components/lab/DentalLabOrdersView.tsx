import React from "react";
import { useIsMobile } from "../../hooks/useIsMobile";
import { MobileLabOrdersTimeline } from "./mobile/MobileLabOrdersTimeline";
import type { DentalLabOrdersViewProps } from "./ordersView/types";
import { useDentalLabOrders } from "./ordersView/useDentalLabOrders";
import { formatLabOrderCode } from "./ordersView/constants";
import { DentalLabOrdersMainContent } from "./ordersView/DentalLabOrdersMainContent";
import { DentalLabPriceMatrixModal } from "./DentalLabPriceMatrixModal";
import { IntraoralScan3DViewerModal } from "../radiology/IntraoralScan3DViewerModal";
import { LabTrackingDrawer } from "./LabTrackingDrawer";
import { LabAttachScanModal } from "./LabAttachScanModal";
import { DentalLabReadyInClinicModal } from "./DentalLabReadyInClinicModal";
import { LabActionPromptModal } from "./LabActionPromptModal";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { readOptionalStringProp } from "../../utils/typeGuards";
import { clientLogger } from "../../services/logging/clientLogger";
import { generateUuidV7 } from "@dental/shared";
import { patchLabOrderStatusRequest } from "../../services/labOrdersApi";
import { onClinicEvent } from "../../lib/clinicEventBus";
if (typeof document !== "undefined") { void import("./dentalLab.css"); }

export type { DentalLabOrdersViewProps } from "./ordersView/types";
export * from "./ordersView";

/**
 * DentalLabOrdersView (Canonical Facade <= 150 lines)
 * Central dental laboratory workflow workspace in DENTE CRM.
 *
 * Clinical treatment plan stage binding invariants (visitDentalLabOrderHandoff contract):
 * - Table orders rendering: {order.stageNumber ? <span>Этап {order.stageNumber}</span> : null}
 * - Work order modal binding: treatmentPlanId={selectedOrderForEdit?.treatmentPlanId ?? undefined}
 */
export function DentalLabOrdersView({
	initialOrders,
	onOrdersChanged,
}: DentalLabOrdersViewProps = {}): React.JSX.Element {
	const isMobile = useIsMobile(768);
	const logic = useDentalLabOrders({
		...(initialOrders !== undefined ? { initialOrders } : {}),
		...(onOrdersChanged !== undefined ? { onOrdersChanged } : {}),
	});

	React.useEffect(() => {
		return onClinicEvent("lab:open-order-drawer", () => {
			logic.setIsOrderDrawerOpen(true);
		});
	}, [logic]);

	const scanModelFormat = logic.view3DScanOrder?.attachedImageUrl && /\.ply($|[?#])/i.test(logic.view3DScanOrder.attachedImageUrl)
		? "ply"
		: logic.view3DScanOrder?.attachedImageUrl && /\.obj($|[?#])/i.test(logic.view3DScanOrder.attachedImageUrl)
			? "obj"
			: "stl";

	return (
		<>
			{isMobile ? (
				<MobileLabOrdersTimeline
					orders={logic.orders}
					isLoading={logic.isLoading}
					error={logic.error}
					onRefresh={logic.fetchOrders}
					onOpenNewOrder={logic.handleOpenNewOrder}
					onOpenTrackerModal={() => {
						const targetOrder = logic.selectedOrderForTracking ?? logic.orders[0] ?? null;
						if (targetOrder) {
							logic.handleOpenTracking(targetOrder);
						} else {
							logic.setIsTrackerModalOpen(true);
						}
					}}
					onOpenTracking={logic.handleOpenTracking}
					onStatusChange={logic.handleStatusChange}
					onPrintOrder={logic.handleOpenPrintOrder}
					onTechnicianComment={logic.handleTechnicianComment}
					onAttachScan={logic.handleAttach3DScan}
					onReclamation={logic.handleReclamation}
					copyPortalLink={logic.copyPortalLink}
				/>
			) : (
				<DentalLabOrdersMainContent logic={logic} />
			)}

			<DentalLabPriceMatrixModal
				isOpen={logic.isPriceMatrixModalOpen}
				onClose={() => logic.setIsPriceMatrixModalOpen(false)}
				onSelectWorkType={logic.handleCreateOrderFromPriceMatrix}
			/>

			{logic.view3DScanOrder && (
				<IntraoralScan3DViewerModal
					isOpen={Boolean(logic.view3DScanOrder)}
					onClose={() => logic.setView3DScanOrder(null)}
					modelUrl={logic.view3DScanOrder.attachedImageUrl || undefined}
					modelFormat={scanModelFormat}
					patientName={logic.view3DScanOrder.patientName}
					scanTitle={`3D-скан челюсти: ${formatLabOrderCode(logic.view3DScanOrder, { prefix: "ЗТЛ-", length: 8, emptyLabel: "Наряд" })} (${logic.view3DScanOrder.toothFdi ? `зуб ${logic.view3DScanOrder.toothFdi}` : "челюсть"})`}
					toothCode={logic.view3DScanOrder.toothFdi ?? undefined}
					orderId={logic.view3DScanOrder.id}
				/>
			)}

			{(logic.isTrackingDrawerOpen || logic.isTrackerModalOpen) && logic.selectedOrderForTracking && (
				<LabTrackingDrawer
					isOpen={Boolean(logic.isTrackingDrawerOpen || logic.isTrackerModalOpen)}
					onClose={() => {
						logic.setIsTrackingDrawerOpen(false);
						logic.setIsTrackerModalOpen(false);
					}}
					order={logic.selectedOrderForTracking}
					onStageUpdate={async (orderId, newStage) => {
						await logic.handleStatusChange(orderId, newStage);
					}}
					onFittingDateUpdate={async (orderId, dates) => {
						const res = await patchLabOrderStatusRequest(orderId, {
							frameworkTrialDate: dates.frameworkTrialDate ?? null,
							ceramicTrialDate: dates.ceramicTrialDate ?? null,
							deliveryDate: dates.deliveryDate ?? null,
						});
						if (!res.ok) {
							let errMessage = "Ошибка обновления дат примерки";
							try {
								const rawErr: unknown = await res.json();
								const msg = readOptionalStringProp(unwrapApiEnvelope(rawErr), "message") ?? readOptionalStringProp(rawErr, "message");
								if (msg) errMessage = msg;
							} catch (parseErr) {
								clientLogger.warn("[DentalLabOrdersView] Failed to parse status update error", parseErr, {
									module: "Lab",
								});
							}
							throw new Error(errMessage);
						}
					}}
				/>
			)}

			{logic.isScanModalOpen && logic.scanAttachOrder && (
				<LabAttachScanModal
					isOpen={Boolean(logic.isScanModalOpen)}
					onClose={() => logic.setIsScanModalOpen(false)}
					order={logic.scanAttachOrder}
					initialType={logic.scanAttachType ?? "stl"}
					onSave={logic.handleSaveAttachedFile}
				/>
			)}

			{logic.isReadyInClinicModalOpen && logic.readyInClinicOrder && (
				<DentalLabReadyInClinicModal
					isOpen={Boolean(logic.isReadyInClinicModalOpen)}
					onClose={() => logic.setIsReadyInClinicModalOpen(false)}
					order={logic.readyInClinicOrder}
				/>
			)}

			{logic.promptState && (
				<LabActionPromptModal
					state={logic.promptState}
					onClose={() => logic.setPromptState(null)}
				/>
			)}
		</>
	);
}
