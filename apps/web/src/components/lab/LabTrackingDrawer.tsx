import React from "react";
import { showToast } from "../GlobalToast";
import { rublesToKopecks, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { DenteDrawer } from "../ui/index.js";
import { BankInstallmentQrModal } from "../payments/BankInstallmentQrModal";
import { formatGostOrderNumber, type LabTrackingDrawerProps } from "./labMath";
import { LabTrackingRestorationSummary } from "./trackingDrawerModules/LabTrackingRestorationSummary";
import { LabTrackingPipelineStages } from "./trackingDrawerModules/LabTrackingPipelineStages";
import { LabTrackingFittingDates } from "./trackingDrawerModules/LabTrackingFittingDates";
import { LabTrackingNotesSection } from "./trackingDrawerModules/LabTrackingNotesSection";
import { LabOrderDetailsAndEventsPanel } from "./trackingDrawerModules/LabOrderDetailsAndEventsPanel";
import { LabTrackingDrawerFooter } from "./trackingDrawerModules/LabTrackingDrawerFooter";
import { useLabTrackingState } from "./trackingDrawerModules/useLabTrackingState";

export function LabTrackingDrawer({
	isOpen, onClose, order, patientDepositRub, stageTotalRub, stagePaidRub,
	onStageUpdate, onFittingDateUpdate, onOpenWarrantyPassport,
	currencyCode, locale,
}: LabTrackingDrawerProps & {
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}): React.JSX.Element | null {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const state = useLabTrackingState({
		order, patientDepositRub, stageTotalRub, stagePaidRub, onStageUpdate, onFittingDateUpdate, onOpenWarrantyPassport,
	});

	if (!isOpen || !order) return null;

	if (state.isInstallmentModalOpen) {
		return (
			<BankInstallmentQrModal
				isOpen={state.isInstallmentModalOpen} onClose={() => state.setIsInstallmentModalOpen(false)}
				stageTitle={`Наряд ЗТЛ (${order.constructionType || "Протезирование"})`}
				stageAmountKopecks={rublesToKopecks(order.priceRub || 0)} patientId={order.patientId} patientName={order.patientName?.trim() || "—"}
				onInstallmentApproved={() => { showToast(`Рассрочка на ${formatMajorDisplayMoney(order.priceRub || 0, { currencyCode: effectiveCurrency, locale: effectiveLocale, trimWholeFraction: true })} одобрена!`, "success"); state.handleAdvanceStage(); }}
			/>
		);
	}

	const secureToken = order.secureToken || "ZTL-TOKEN-0000";
	const portalUrl = `${typeof window !== "undefined" ? window.location.origin : ""}/#/portal/lab-order/${secureToken}`;

	return (
		<DenteDrawer
			open={isOpen}
			onClose={onClose}
			title={formatGostOrderNumber(order.secureToken)}
			subtitle={`Пациент: ${order.patientName?.trim() || "—"} · Врач: ${order.doctorName?.trim() || "—"}`}
			widthPx={640}
			testId="lab-tracking-drawer"
			footer={
				<LabTrackingDrawerFooter
					onClose={onClose}
					onOpenPassport={onOpenWarrantyPassport ? () => onOpenWarrantyPassport(order) : undefined}
					onIssuePassport={() => { void state.handleIssueWarrantyPassport(); }}
					isIssuingPassport={state.isIssuingPassport}
					issuedCertificateNumber={state.issuedCertificateNumber}
					isInstalled={Boolean(
						order.status === "installed" ||
						order.status === "completed" ||
						order.isLockedInstalled ||
						order.currentStage === "completed"
					)}
				/>
			}
		>
			<div className="space-y-6">
				<LabTrackingRestorationSummary
					order={order} financialSplit={state.financialSplit} financialGateResult={state.financialGateResult}
					gateOverride={state.gateOverride} onConfirmOverride={(o) => { state.setGateOverride(o); const actor = o.doctorName.trim(); showToast(actor ? `Автономия: ${actor}` : "Наряд отправлен по решению врача", "success"); }}
					onOpenInstallmentModal={() => state.setIsInstallmentModalOpen(true)}
				/>
				<LabTrackingPipelineStages activeStage={state.activeStage} currentStageIndex={state.currentStageIndex} handleAdvanceStage={state.handleAdvanceStage} />
				<LabOrderDetailsAndEventsPanel key={order.id ?? "draft"} order={order} />
				<LabTrackingFittingDates
					frameworkTrialDate={state.frameworkTrialDate} setFrameworkTrialDate={state.setFrameworkTrialDate}
					ceramicTrialDate={state.ceramicTrialDate} setCeramicTrialDate={state.setCeramicTrialDate}
					deliveryDate={state.deliveryDate} setDeliveryDate={state.setDeliveryDate}
					handleSaveFittingDates={state.handleSaveFittingDates} isUpdating={state.isUpdating}
				/>
				<LabTrackingNotesSection
					stageNote={state.stageNote} setStageNote={state.setStageNote} handleAdvanceStage={state.handleAdvanceStage}
					isUpdating={state.isUpdating} secureToken={secureToken} portalUrl={portalUrl}
				/>
			</div>
		</DenteDrawer>
	);
}
