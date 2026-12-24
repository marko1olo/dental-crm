/**
 * RefundServiceModal.tsx — 1-Click Partial Service Refund & Doctor Commission Clawback Modal.
 * Decomposed canonical UI facade (Mandate 8b <= 120 lines, DAG Layer 5).
 */

import React from "react";
import { ResponsiveModalSurface } from "../../ui";
import type { RefundServiceModalProps } from "./refundServiceModalModules/types";
import {
	RefundItemsSelectionTable,
	RefundModalFooter,
	RefundPaymentMethodSelector,
	RefundReceiptVerificationView,
	RefundSummaryCalculationPanel,
	useRefundServiceModalController,
} from "./refundServiceModalModules";

export type { RefundServiceModalProps };

export const RefundServiceModal: React.FC<RefundServiceModalProps> = (props) => {
	const {
		isOpen,
		onClose,
		invoiceNumber,
		patientName,
		doctorName = "",
		doctorCommissionPct = 0,
	} = props;
	const controller = useRefundServiceModalController(props);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Оформление частичного возврата"
			subtitle={[invoiceNumber ? `Счёт: ${invoiceNumber}` : null, patientName?.trim() ? `Пациент: ${patientName.trim()}` : null].filter(Boolean).join(" · ")}
			size="lg"
			mobilePresentation="bottom-sheet"
			testId="refund-service-modal"
			footer={
				<RefundModalFooter
					activeTab={controller.activeTab}
					setActiveTab={controller.setActiveTab}
					onClose={onClose}
					handleExecuteRefund={controller.handleExecuteRefund}
					onPrintReceipt={controller.handlePrintFiscalRefundReceipt}
					isProcessing={controller.isProcessing}
					hasSelection={controller.selectedItemIds.size > 0 && controller.rawServices.length > 0}
					calculation={controller.calculation}
				/>
			}
		>
			{controller.activeTab === "form" ? (
				<div className="space-y-4">
					<RefundItemsSelectionTable
						rawServices={controller.rawServices}
						selectedItemIds={controller.selectedItemIds}
						toggleSelectItem={controller.toggleSelectItem}
						doctorCommissionPct={doctorCommissionPct}
						doctorName={doctorName}
					/>

					<RefundPaymentMethodSelector
						reasonCategory={controller.reasonCategory}
						setReasonCategory={controller.setReasonCategory}
						paymentMethod={controller.paymentMethod}
						setPaymentMethod={controller.setPaymentMethod}
					/>

					<RefundSummaryCalculationPanel
						calculation={controller.calculation}
						doctorCommissionPct={doctorCommissionPct}
						doctorName={doctorName}
						itemPreview={controller.itemPreview}
						itemPreviewLoading={controller.itemPreviewLoading}
						itemPreviewError={controller.itemPreviewError}
						onRetryItemPreview={controller.retryItemPreview}
					/>
				</div>
			) : (
				controller.completedResult && (
					<RefundReceiptVerificationView
						completedResult={controller.completedResult}
						clinicInfo={controller.clinicInfo}
						receiptQrPayload={controller.receiptQrPayload}
						fiscalInfo={controller.fiscalInfo}
					/>
				)
			)}
		</ResponsiveModalSurface>
	);
};

export default RefundServiceModal;
