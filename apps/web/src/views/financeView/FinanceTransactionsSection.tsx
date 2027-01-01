import React from "react";
import { FamilyWalletModal } from "../../components/patients/family/FamilyWalletModal";
import { ServiceCatalogStrip } from "../../FinancePlanning";
import { useAppStore } from "../../store/appStore";
import { getFilteredAppViews } from "../../utils/routeUtils";
import { FinanceTransactionsTable } from "./FinanceTransactionsTable";
import type { FinanceViewState } from "./useFinanceView";

export interface FinanceTransactionsSectionProps {
	readonly s: FinanceViewState;
}

export function FinanceTransactionsSection({ s }: FinanceTransactionsSectionProps): React.JSX.Element {
	const selectedWorkspaceRole = useAppStore((state) => state.selectedWorkspaceRole);
	const clinicMode = s.dashboard?.clinicSettings?.profile?.mode;
	const allowedViews = getFilteredAppViews(selectedWorkspaceRole, {
		clinicMode: clinicMode ?? undefined,
		isSoloDoctor: clinicMode === "solo_doctor",
	});
	const canGoToVisit = allowedViews.includes("visit");
	const canManagePrices = allowedViews.includes("settings");

	const services = s.dashboard?.serviceCatalog ?? [];
	const hasPatient = Boolean(s.effectivePatient?.id || s.documentPatient?.id);

	return (
		<>
			<FinanceTransactionsTable
				categoryLabels={s.serviceCategoryLabels}
				{...s.createDocumentProp}
				documents={s.dashboard?.documents ?? []}
				formatDateTime={s.formatDateTime}
				money={s.money}
				onFocusPaymentCapture={s.focusPaymentCapture}
				onGoToVisit={s.onGoToVisit}
				canGoToVisit={canGoToVisit}
				onOpenTaxCertificate={() => s.setIsTaxModalOpen(true)}
				paymentFiscalReceiptLabel={s.paymentFiscalReceiptLabel}
				paymentMethodLabels={s.paymentMethodLabels}
				payments={s.activePayments ?? []}
				serviceCatalog={services}
				treatmentItems={s.activeTreatmentPlanItems ?? []}
				treatmentStatusLabels={s.treatmentStatusLabels}
			/>

			<div className={`mt-2.5 grid gap-3 items-start ${hasPatient && services.length > 0 ? "grid-cols-1 lg:grid-cols-2" : "grid-cols-1"}`}>
				{hasPatient && (
					<div className={services.length > 0 ? "lg:order-2" : ""}>
						<FamilyWalletModal
							isOpen={true}
							onClose={() => {}}
							inline={true}
							patientId={s.effectivePatient?.id || s.documentPatient?.id || ""}
							patientName={s.effectivePatient?.fullName || s.documentPatient?.fullName || ""}
							onFamilyDataChanged={s.reloadAfterFamilyPayment}
						/>
					</div>
				)}

				<div className={hasPatient && services.length > 0 ? "lg:order-1" : ""}>
					<ServiceCatalogStrip
						categoryLabels={s.serviceCategoryLabels}
						money={s.money}
						onGoToPrices={s.onGoToPrices}
						services={services}
						canManagePrices={canManagePrices}
					/>
				</div>
			</div>
		</>
	);
}
