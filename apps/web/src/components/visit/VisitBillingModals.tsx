/**
 * apps/web/src/components/visit/VisitBillingModals.tsx
 * DENTE Dental CRM — Modular Modal Dialogs for Visit Billing (Payment, BOM Deduction, DMS)
 * Mandate 8b: File line limit decomposition.
 */

import React from "react";
import { CashRegisterStudioModal } from "../cashbox/CashRegisterStudioModal.js";
import { ConsumablesBatchWriteoffModal } from "../inventory/ConsumablesBatchWriteoffModal";
import { DmsStudioModal } from "../insurance/DmsStudioModal.js";
import { PricelistStudioModal } from "../catalog/PricelistStudioModal.js";
import type { PricelistClinicalBundle, PricelistStudioItem } from "../catalog/pricelistCatalogData.js";
import { showToast } from "../GlobalToast.js";
import type { VisitBillingServiceItem, VisitBillingTotals } from "./visitBillingTypes.js";
import { rublesToKopecks, type DmsGuaranteeLetter, type PatientPaymentMethod } from "@dental/shared";
import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders.js";
import { emitClinicEvent } from "../../lib/clinicEventBus";

export interface VisitBillingModalsProps {
	isPaymentModalOpen: boolean;
	onClosePaymentModal: () => void;
	patientId: string;
	patientName: string;
	patientPhone: string;
	visitId?: string | undefined;
	totals: VisitBillingTotals;
	patientDepositRub: number;
	patientFamilyBalanceRub: number;
	cashierName?: string | undefined;
	doctorName: string;
	clinicLegalName: string;
	globalDiscountPercent: number;
	globalDiscountReason: string;
	effectiveDmsId?: string | undefined;
	effectiveDmsNumber?: string | undefined;
	effectiveDmsInsurer?: string | undefined;
	effectiveDmsCoverage: number;
	initialSplitDmsRub?: number | undefined;
	services: VisitBillingServiceItem[];
	onPaymentSuccess?: ((res?: unknown) => void) | undefined;

	selectedBomService: VisitBillingServiceItem | null;
	onCloseBomModal: () => void;

	isDmsModalOpen: boolean;
	onCloseDmsModal: () => void;
	onSaveDmsLetter: (savedLetter: DmsGuaranteeLetter) => void;

	isPricelistOpen?: boolean | undefined;
	onClosePricelist?: (() => void) | undefined;
	onApplyBundle?: ((bundle: PricelistClinicalBundle) => void) | undefined;
	onAddPricelistItem?: ((item: PricelistStudioItem) => void) | undefined;
	onApplySplitToCashbox?: ((splitData: {
		totalDueRub: number;
		dmsRub: number;
		patientRub: number;
		patientMethod: PatientPaymentMethod;
		patientCashRub?: number | undefined;
		patientCardRub?: number | undefined;
		letterId?: string | undefined;
		letterNumber?: string | undefined;
		insurerName?: string | undefined;
	}) => void) | undefined;
}

export const VisitBillingModals: React.FC<VisitBillingModalsProps> = ({
	isPaymentModalOpen,
	onClosePaymentModal,
	patientId,
	patientName,
	patientPhone,
	visitId,
	totals,
	patientDepositRub,
	patientFamilyBalanceRub,
	cashierName,
	doctorName,
	clinicLegalName,
	globalDiscountPercent,
	globalDiscountReason,
	effectiveDmsId,
	effectiveDmsNumber,
	effectiveDmsInsurer,
	effectiveDmsCoverage,
	initialSplitDmsRub,
	services,
	onPaymentSuccess,
	selectedBomService,
	onCloseBomModal,
	isDmsModalOpen,
	onCloseDmsModal,
	onSaveDmsLetter,
	isPricelistOpen,
	onClosePricelist,
	onApplyBundle,
	onAddPricelistItem,
	onApplySplitToCashbox,
}) => {
	return (
		<>
			{/* Canonical Unified SSOT Cash Register Studio & 54-FZ (Cash, Card, SBP, Split, Deposit) */}
			{isPaymentModalOpen && (
				<CashRegisterStudioModal
					key={`cashbox-${patientId || visitId || "studio"}`}
					isOpen={isPaymentModalOpen}
					onClose={onClosePaymentModal}
					patientId={patientId}
					patientName={patientName}
					patientPhone={patientPhone}
					visitId={visitId}
					totalDueKopecks={rublesToKopecks(totals.totalDueRub)}
					amountKopecks={rublesToKopecks(totals.totalDueRub)}
					patientDepositKopecks={rublesToKopecks(patientDepositRub)}
					patientFamilyBalanceKopecks={rublesToKopecks(patientFamilyBalanceRub)}
					cashierFullName={cashierName || doctorName}
					doctorFullName={doctorName}
					clinicLegalName={clinicLegalName}
					initialWarranty100={totals.isWarranty100}
					serviceTitle={services[0]?.title || "Стоматологические услуги"}
					onSuccess={(res) => {
						onClosePaymentModal();
						showToast("Оплата принята", "success", 3000);
						onPaymentSuccess?.(res);
						if (typeof window !== "undefined") {
							emitClinicEvent("payment:completed", { visitId, patientId, result: res });
							emitClinicEvent("billing:refresh", { visitId, patientId });
						}
					}}
				/>
			)}

			{/* Chairside Consumables Deduction Modal (BOM per FEFO) */}
			{selectedBomService && (
				<ConsumablesBatchWriteoffModal
					key={`${patientId}-${selectedBomService?.id || "bom"}`}
					isOpen={Boolean(selectedBomService)}
					onClose={onCloseBomModal}
					procedureTitle={selectedBomService.title}
					service804nCode={selectedBomService.code804n}
					doctorName={doctorName}
					patientName={patientName}
					toothNumber={selectedBomService.toothCode ? Number(selectedBomService.toothCode) || null : null}
					getHeaders={getDenteAuthHeaders}
					onConfirmDeduction={() => {
						onCloseBomModal();
						showToast("Расходные материалы списаны со склада", "success", 3000);
					}}
				/>
			)}

			{/* Chairside DMS Guarantee Letter Modal (Mandates 8e, 8n) */}
			{isDmsModalOpen && (
				<DmsStudioModal
					key={`dms-${patientId || "studio"}`}
					isOpen={isDmsModalOpen}
					onClose={onCloseDmsModal}
					initialTab="policies"
					patient={{
						id: patientId,
						fullName: patientName,
					}}
					billItems={services.map((s, idx) => {
						const code804n = s.code804n?.trim();
						return {
							id: s.id || `item-${idx}`,
							...(code804n ? { serviceCode804n: code804n } : {}),
							serviceName: s.title,
							toothNumber: s.toothCode ? String(s.toothCode) : undefined,
							quantity: s.quantity || 1,
							unitPriceKopecks: rublesToKopecks(s.unitPriceRub || 0),
							discountPercent: s.discountPercent,
						};
					})}
					onApplySplitToCashbox={(splitData) => {
						onApplySplitToCashbox?.(splitData);
						onCloseDmsModal();
						showToast("ДМС-сплит передан в кассу визита", "success", 2500);
						if (typeof window !== "undefined") {
							emitClinicEvent("treatment-plan:dms-split-applied", { visitId, patientId, splitData });
						}
					}}
				/>
			)}

			{/* Chairside Pricelist & Turnkey Bundles Studio (Mandate 8e/8n) */}
			{isPricelistOpen && (
				<PricelistStudioModal
					key={`pricelist-${patientId || "studio"}`}
					isOpen={isPricelistOpen}
					onClose={onClosePricelist || (() => {})}
					onApplyBundleToVisit={onApplyBundle}
					onAddServiceToInvoice={onAddPricelistItem}
					clinicName={clinicLegalName}
				/>
			)}
		</>
	);
};
